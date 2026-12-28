import { fingerprint, IMPORT_LIMITS } from './structured-ingestion.mjs';
import { readSheet, refuseScaled, suggestColumns } from './sheet-reading.mjs';
import { facilityReference, parseAmount, parseDay, unreadableCell, usesDate1904 } from './facility-import.mjs';
import { fold } from './facility-import-fields.mjs';
import { REQUIRED_SCHEDULE_FIELDS, SCHEDULE_IMPORT_FIELDS, SCHEDULE_IMPORT_ROWS } from './schedule-import-fields.mjs';
import { declaredDebtSchedule } from './debt-intelligence.mjs';

// Importação de cronogramas de amortização por planilha (ARA-31): arquivo → parcelas por operação. Puro, sem banco.
//  - Uma linha com problema impede a operação inteira: cronograma pela metade é pior que cronograma ausente.
//  - O registro guarda só o principal. Juros não são lidos nem deduzidos da parcela.
//  - Substituir um cronograma cria outra versão; a anterior continua no histórico.
export const SCHEDULE_IMPORT_VERSION = 'schedule-import-v1';
const fail = (code) => { const error = new Error(code); error.code = code; throw error; };
const cents = (value) => Math.round(Number(value) * 100);
const label = (raw) => (raw.length > 200 || /[<>\u0000-\u001f]/.test(raw) ? { error: 'invalid_text' } : { value: raw.replace(/\s+/g, ' ') });
const PARSERS = { contract_number: label, provider: label, due_on: parseDay, principal_amount: parseAmount };

/** Colunas e sugestão de mapeamento; nunca devolve valores de célula. */
export function inspectScheduleFile(input) {
  const { rows, columns, reading } = readSheet({ ...input, maxRows: SCHEDULE_IMPORT_ROWS, fields: SCHEDULE_IMPORT_FIELDS, required: REQUIRED_SCHEDULE_FIELDS, detect: true });
  return { api_version: SCHEDULE_IMPORT_VERSION, columns, mapping: suggestColumns(SCHEDULE_IMPORT_FIELDS, columns), row_count: rows.length, reading, limits: { ...IMPORT_LIMITS, rows: SCHEDULE_IMPORT_ROWS } };
}

export function readScheduleRows({ bytes, format, delimiter = ';', mapping, number_format = 'br' }) {
  const { rows: sheet, columns } = readSheet({ bytes, format, delimiter, maxRows: SCHEDULE_IMPORT_ROWS, fields: SCHEDULE_IMPORT_FIELDS, required: REQUIRED_SCHEDULE_FIELDS });
  const fields = SCHEDULE_IMPORT_FIELDS.map(([key]) => key);
  const used = mapping && typeof mapping === 'object' && !Array.isArray(mapping) ? Object.values(mapping) : null;
  if (!used || Object.keys(mapping).some((key) => !fields.includes(key)) || used.some((column) => !columns.includes(column)) || new Set(used).size !== used.length) fail('invalid_column_mapping');
  if (REQUIRED_SCHEDULE_FIELDS.some((key) => !mapping[key])) fail('incomplete_column_mapping');
  refuseScaled(mapping, ['principal_amount']);
  const options = { format: number_format, xlsx: format === 'xlsx', date1904: format === 'xlsx' && usesDate1904(bytes) };
  const rows = sheet.map(({ cells, line }) => {
    const values = {}, errors = [];
    if (format === 'csv' && cells.slice(columns.length).some((cell) => cell.trim() !== '')) errors.push({ field: null, column: null, code: 'unexpected_columns' });
    for (const [key, column] of Object.entries(mapping)) {
      const cell = String(cells[columns.indexOf(column)] ?? '').trim();
      if (!cell) { if (REQUIRED_SCHEDULE_FIELDS.includes(key)) errors.push({ field: key, column, code: 'required' }); continue; }
      const unreadable = unreadableCell(cell);
      const parsed = unreadable ? { error: unreadable } : PARSERS[key](cell, options);
      if (parsed.error) errors.push({ field: key, column, code: parsed.error }); else values[key] = parsed.value;
    }
    return { line, values, errors };
  });
  return { rows, columns, file_fingerprint: fingerprint(bytes) };
}

export const contractKey = (values) => `${fold(values.provider ?? '')}|${fold(values.contract_number)}`;

/** Operação cadastrada a que a linha se refere: contrato importado ou nome exato, na instituição informada. */
export function facilityMatcher({ facilities, providers, facility_map }) {
  const names = new Map(providers.map((row) => [row.id, fold(row.name)]));
  return (values) => {
    const chosen = facility_map[contractKey(values)];
    if (chosen) return facilities.find((row) => row.id === chosen) ?? null;
    const provider = values.provider ? fold(values.provider) : null;
    const pool = facilities.filter((row) => provider === null || names.get(row.provider_id) === provider);
    const by = (test) => { const hits = pool.filter(test); return hits.length === 1 ? hits[0] : hits.length ? 'ambiguous' : null; };
    const hit = by((row) => fold(row.source_reference ?? '') === fold(facilityReference(values.contract_number))) ?? by((row) => fold(row.name) === fold(values.contract_number));
    return hit === 'ambiguous' ? null : hit;
  };
}

/**
 * Situação de cada operação citada:
 *  new        sem cronograma registrado;      replace  tem outro cronograma (entra só se a pessoa marcar, como versão nova);
 *  duplicate  idêntico ao atual;              invalid  alguma parcela com problema: nada desta operação entra.
 * Contrato sem operação correspondente, ou com mais de uma, volta em `unresolved` para a pessoa escolher.
 */
export function classifySchedules(rows, { facilities, providers, repayments, balances, facility_map = {}, default_facility = null, today = new Date().toISOString().slice(0, 10) }) {
  const match = facilityMatcher({ facilities, providers, facility_map });
  const byId = new Map(facilities.map((row) => [row.id, row]));
  const groups = new Map(), unresolved = new Map(), loose = [];
  for (const row of rows) {
    const facility = row.values.contract_number ? match(row.values) : byId.get(default_facility) ?? null;
    if (facility) { const group = groups.get(facility.id) ?? { facility, rows: [] }; group.rows.push(row); groups.set(facility.id, group); continue; }
    if (!row.values.contract_number) { loose.push({ line: row.line, field: 'contract_number', column: null, code: 'contract_required' }); continue; }
    const key = contractKey(row.values);
    unresolved.set(key, { key, contract_number: row.values.contract_number, provider: row.values.provider ?? null, lines: [...(unresolved.get(key)?.lines ?? []), row.line] });
  }
  const operations = [...groups.values()].map(({ facility, rows: own }) => {
    const errors = own.flatMap((row) => row.errors.map((error) => ({ line: row.line, ...error })));
    if (facility.status !== 'active') errors.unshift({ line: null, field: null, column: null, code: 'facility_inactive' });
    const seen = new Set();
    for (const row of own) { if (!row.values.due_on) continue; if (seen.has(row.values.due_on)) errors.push({ line: row.line, field: 'due_on', column: null, code: 'repeated_due_date' }); seen.add(row.values.due_on); }
    const version = facility.schedule_version || 0;
    const current = repayments.filter((row) => row.facility_id === facility.id && row.schedule_version === version).sort((a, b) => a.due_on.localeCompare(b.due_on));
    const base = { facility_id: facility.id, name: facility.name, provider_name: providers.find((row) => row.id === facility.provider_id)?.name ?? null, legal_entity_id: facility.legal_entity_id ?? null, currency: facility.currency,
      expected_version: version, lines: own.map((row) => row.line), current: current.length ? { version, count: current.length, total: current.reduce((sum, row) => sum + cents(row.principal_amount), 0) / 100 } : null };
    if (errors.length) return { ...base, state: 'invalid', items: [], errors, coverage: null };
    const items = own.map((row) => ({ due_on: row.values.due_on, principal_amount: row.values.principal_amount })).sort((a, b) => a.due_on.localeCompare(b.due_on));
    const same = current.length === items.length && current.every((row, i) => row.due_on === items[i].due_on && cents(row.principal_amount) === cents(items[i].principal_amount));
    // A mesma regra do calendário diz se este cronograma será usado com o saldo que já existe.
    const [check] = declaredDebtSchedule({ facilities: [{ ...facility, schedule_version: version + 1 }], balances: balances.filter((row) => row.facility_id === facility.id),
      repayments: items.map((item) => ({ ...item, facility_id: facility.id, schedule_version: version + 1 })), today }).items;
    const future = items.filter((item) => item.due_on >= today).reduce((sum, item) => sum + cents(item.principal_amount), 0);
    return {
      ...base, state: same ? 'duplicate' : current.length ? 'replace' : 'new', items, errors: [],
      summary: { count: items.length, total: items.reduce((sum, item) => sum + cents(item.principal_amount), 0) / 100, first_due: items[0].due_on, last_due: items.at(-1).due_on, future_total: future / 100 },
      coverage: { usable: check.status === 'available', reasons: check.reasons, outstanding: check.outstanding, as_of: check.as_of, difference: check.outstanding === null ? null : (cents(check.outstanding) - future) / 100 }
    };
  });
  return { operations, unresolved: [...unresolved.values()], loose };
}
