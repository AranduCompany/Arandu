import { fingerprint, IMPORT_LIMITS } from './structured-ingestion.mjs';
import { readSheet, refuseScaled, suggestColumns } from './sheet-reading.mjs';
import { parseAmount, parseDay, unreadableCell, usesDate1904 } from './facility-import.mjs';
import { fold } from './facility-import-fields.mjs';
import { contractKey, facilityMatcher } from './schedule-import.mjs';
import { COMPETENCE_RULES, PAYMENT_COMPONENT_FIELDS, PAYMENT_IMPORT_FIELDS, PAYMENT_IMPORT_ROWS, REQUIRED_PAYMENT_FIELDS } from './payment-import-fields.mjs';
import { realizedPaymentsAnalysis } from './realized-payments.mjs';

// Importação de pagamentos de dívida por planilha (ARA-34): arquivo → lançamentos por operação. Puro, sem banco.
//  - Componente que a planilha não traz fica não informado, nunca zero. O total só confere a linha: não é gravado nem dividido.
//  - Nada é classificado como erro do banco: a diferença contra o cronograma vem de realizedPaymentsAnalysis e só descreve.
//  - Lançar não é conferir: cada pagamento entra sem conferência, e outra pessoa confere depois.
export const PAYMENT_IMPORT_VERSION = 'payment-import-v1';
const fail = (code) => { const error = new Error(code); error.code = code; throw error; };
const cents = (value) => Math.round(Number(value) * 100);
const label = (raw) => (raw.length > 200 || /[<>\u0000-\u001f]/.test(raw) ? { error: 'invalid_text' } : { value: raw.replace(/\s+/g, ' ') });
/** "11/2026", "2026-11" ou uma data: o primeiro dia do mês. */
export function parseMonth(raw, options = {}) {
  const text = String(raw).trim();
  const [, year, month] = /^(\d{4})-(\d{2})$/.exec(text) ?? (/^(\d{1,2})\/(\d{4})$/.exec(text) ? [null, text.split('/')[1], text.split('/')[0].padStart(2, '0')] : []);
  const day = parseDay(year ? `${year}-${month}-01` : text, options);
  return day.error ? { error: day.error === 'invalid_date' ? 'invalid_month' : day.error } : { value: `${day.value.slice(0, 7)}-01` };
}
const currency = (raw) => { const known = { real: 'BRL', reais: 'BRL', r$: 'BRL', dolar: 'USD', us$: 'USD', euro: 'EUR' }[fold(raw)]; return known ? { value: known } : /^[A-Za-z]{3}$/.test(raw) ? { value: raw.toUpperCase() } : { error: 'invalid_currency' }; };
const PARSERS = {
  contract_number: label, provider: label, evidence_reference: label, paid_on: parseDay, schedule_due_on: parseDay, competence: parseMonth, currency, total_amount: parseAmount,
  ...Object.fromEntries(PAYMENT_COMPONENT_FIELDS.map((key) => [key, parseAmount]))
};

/** Colunas e sugestão de mapeamento; nunca devolve valores de célula. */
export function inspectPaymentFile(input) {
  const { rows, columns, reading } = readSheet({ ...input, maxRows: PAYMENT_IMPORT_ROWS, fields: PAYMENT_IMPORT_FIELDS, required: REQUIRED_PAYMENT_FIELDS, detect: true });
  return { api_version: PAYMENT_IMPORT_VERSION, columns, mapping: suggestColumns(PAYMENT_IMPORT_FIELDS, columns), row_count: rows.length, reading, limits: { ...IMPORT_LIMITS, rows: PAYMENT_IMPORT_ROWS } };
}

export function readPaymentRows({ bytes, format, delimiter = ';', mapping, number_format = 'br', competence_rule = 'paid_on', today = new Date().toISOString().slice(0, 10) }) {
  const { rows: sheet, columns } = readSheet({ bytes, format, delimiter, maxRows: PAYMENT_IMPORT_ROWS, fields: PAYMENT_IMPORT_FIELDS, required: REQUIRED_PAYMENT_FIELDS });
  const fields = PAYMENT_IMPORT_FIELDS.map(([key]) => key);
  const used = mapping && typeof mapping === 'object' && !Array.isArray(mapping) ? Object.values(mapping) : null;
  if (!used || Object.keys(mapping).some((key) => !fields.includes(key)) || used.some((column) => !columns.includes(column)) || new Set(used).size !== used.length || !Object.hasOwn(COMPETENCE_RULES, competence_rule)) fail('invalid_column_mapping');
  if (REQUIRED_PAYMENT_FIELDS.some((key) => !mapping[key])) fail('incomplete_column_mapping');
  refuseScaled(mapping, [...PAYMENT_COMPONENT_FIELDS, 'total_amount']);
  const options = { format: number_format, xlsx: format === 'xlsx', date1904: format === 'xlsx' && usesDate1904(bytes) };
  const rows = sheet.map(({ cells, line }) => {
    const values = {}, errors = [];
    const problem = (field, code) => errors.push({ field, column: mapping[field] ?? null, code });
    if (format === 'csv' && cells.slice(columns.length).some((cell) => cell.trim() !== '')) errors.push({ field: null, column: null, code: 'unexpected_columns' });
    for (const [key, column] of Object.entries(mapping)) {
      const cell = String(cells[columns.indexOf(column)] ?? '').trim();
      if (!cell) { if (REQUIRED_PAYMENT_FIELDS.includes(key)) problem(key, 'required'); continue; }
      const unreadable = unreadableCell(cell);
      const parsed = unreadable ? { error: unreadable } : PARSERS[key](cell, options);
      if (parsed.error) problem(key, parsed.error); else values[key] = parsed.value;
    }
    const failed = new Set(errors.map((error) => error.field));
    if (values.paid_on > today) problem('paid_on', 'future_payment');
    // Competência que a linha não traz: a regra é a que a pessoa declarou para a planilha.
    const stated = values.competence !== undefined;
    if (!stated && !failed.has('competence')) {
      const from = competence_rule === 'none' ? undefined : values[competence_rule === 'due_on' ? 'schedule_due_on' : 'paid_on'];
      if (from) values.competence = `${from.slice(0, 7)}-01`; else if (competence_rule !== 'paid_on') problem('competence', 'competence_required');
    }
    if (values.competence && values.paid_on && !failed.has('paid_on')) {
      const limit = new Date(Date.parse(`${values.paid_on}T00:00:00Z`) + 31 * 86400000).toISOString().slice(0, 10);
      if (values.competence > today || values.competence > limit) problem('competence', 'future_competence');
    }
    const parts = PAYMENT_COMPONENT_FIELDS.filter((key) => values[key] !== undefined);
    const wrong = PAYMENT_COMPONENT_FIELDS.some((key) => failed.has(key));
    if (!parts.length && !wrong) problem(values.total_amount === undefined ? 'principal_amount' : 'total_amount', values.total_amount === undefined ? 'components_required' : 'only_total');
    else if (!wrong && values.total_amount !== undefined && parts.reduce((sum, key) => sum + cents(values[key]), 0) !== cents(values.total_amount)) problem('total_amount', 'total_mismatch');
    return { line, values, errors, competence_stated: stated };
  });
  return { rows, columns, file_fingerprint: fingerprint(bytes) };
}

const signature = (row) => PAYMENT_COMPONENT_FIELDS.map((key) => ((row[key] ?? null) === null ? '-' : cents(row[key]))).join('|');
/** Situação real de um lançamento já gravado: o estorno é outro lançamento, que aponta para o original. */
const stateOf = (row, reversed) => (reversed.has(row.id) ? 'reversed' : row.verification_status === 'rejected' ? 'rejected' : 'live');

/**
 * Situação de cada linha:
 *  new        pagamento ainda não lançado;       duplicate  idêntico a um lançamento que vale: nada a fazer;
 *  review     parecido com outro (entra só se a pessoa marcar; `reason` diz por quê);   invalid  não entra.
 * Contrato sem operação correspondente, ou com mais de uma, volta em `unresolved` para a pessoa escolher.
 * `schedule`: por operação e mês, o principal pago contra o cronograma contando as linhas novas da planilha.
 */
export function classifyPayments(rows, { facilities, providers, payments = [], repayments = [], facility_map = {}, default_facility = null, source_type = 'other_import', file_name = 'planilha', today = new Date().toISOString().slice(0, 10) }) {
  const match = facilityMatcher({ facilities, providers, facility_map });
  const byId = new Map(facilities.map((row) => [row.id, row]));
  const names = new Map(providers.map((row) => [row.id, row.name]));
  const reversed = new Set(payments.filter((row) => row.entry_kind === 'reversal').map((row) => row.reverses_payment_id));
  const recorded = payments.filter((row) => row.entry_kind === 'payment');
  const taken = new Set(recorded.map((row) => [row.facility_id, row.source_type, fold(row.source_reference), row.competence, row.paid_on].join('|')));
  const unresolved = new Map(), inFile = new Map();
  const out = rows.map((row) => {
    const { total_amount: _total, ...values } = row.values;
    const base = { line: row.line, state: 'new', reason: null, repeats: null, facility_id: null, name: null, provider_name: values.provider ?? null, legal_entity_id: null, currency: values.currency ?? null, values, competence_stated: row.competence_stated, errors: row.errors };
    const facility = values.contract_number ? match(values) : byId.get(default_facility) ?? null;
    if (!facility) {
      if (!values.contract_number) return { ...base, state: 'invalid', errors: [...row.errors, { field: 'contract_number', column: null, code: 'contract_required' }] };
      const key = contractKey(values);
      unresolved.set(key, { key, contract_number: values.contract_number, provider: values.provider ?? null, lines: [...(unresolved.get(key)?.lines ?? []), row.line] });
      return { ...base, state: 'unresolved' };
    }
    const found = { ...base, facility_id: facility.id, name: facility.name, provider_name: names.get(facility.provider_id) ?? null, legal_entity_id: facility.legal_entity_id ?? null, currency: facility.currency };
    const errors = values.currency && values.currency !== facility.currency ? [...row.errors, { field: 'currency', column: null, code: 'currency_differs' }] : row.errors;
    if (errors.length) return { ...found, state: 'invalid', errors };
    const mine = recorded.filter((item) => item.facility_id === facility.id).map((item) => ({ ...item, state: stateOf(item, reversed), signature: signature(item) }));
    const own = signature(values);
    const same = mine.filter((item) => item.paid_on === values.paid_on && item.competence === values.competence && item.signature === own);
    if (same.some((item) => item.state === 'live')) return { ...found, state: 'duplicate' };
    const identity = [facility.id, values.paid_on, values.competence, own].join('|');
    const twin = inFile.get(identity) ?? null;
    if (twin === null) inFile.set(identity, row.line);
    const live = mine.filter((item) => item.state === 'live');
    const reason = twin !== null ? 'repeated_in_file' : same.length ? same.at(-1).state : live.some((item) => item.paid_on === values.paid_on) ? 'same_day' : live.some((item) => item.signature === own && item.competence === values.competence) ? 'same_values' : null;
    // A referência identifica a linha da planilha. Se um lançamento que não vale mais já a usou, esta recebe um número.
    const origin = `Planilha ${file_name}, linha ${row.line}`;
    let source_reference = origin;
    for (let n = 2; taken.has([facility.id, source_type, fold(source_reference), values.competence, values.paid_on].join('|')); n += 1) source_reference = `${origin} (${n})`;
    return { ...found, state: reason ? 'review' : 'new', reason, repeats: twin, source_reference, evidence_reference: values.evidence_reference?.length >= 3 ? values.evidence_reference : origin };
  });
  return { rows: out, unresolved: [...unresolved.values()], schedule: scheduleCheck(out, { facilities, payments, repayments, today }) };
}

/** O principal de cada mês da planilha contra o cronograma, com o que já estava lançado mais as linhas novas. */
function scheduleCheck(rows, { facilities, payments, repayments, today }) {
  const fresh = rows.filter((row) => row.state === 'new');
  if (!fresh.length) return [];
  const ids = new Set(fresh.map((row) => row.facility_id));
  const covered = new Set(repayments.map((row) => row.facility_id));
  const months = new Set(fresh.map((row) => `${row.facility_id}|${row.values.competence.slice(0, 7)}`));
  const [year, month] = today.split('-').map(Number);
  const analysis = realizedPaymentsAnalysis({
    facilities: facilities.filter((row) => ids.has(row.id)), repayments: repayments.filter((row) => ids.has(row.facility_id)),
    payments: [...payments.filter((row) => ids.has(row.facility_id)), ...fresh.map((row) => ({ id: `linha-${row.line}`, facility_id: row.facility_id, entry_kind: 'payment', currency: row.currency, competence: row.values.competence, paid_on: row.values.paid_on,
      verification_status: 'unverified', ...Object.fromEntries(PAYMENT_COMPONENT_FIELDS.map((key) => [key, row.values[key] === undefined ? null : row.values[key].toFixed(2)])) }))],
    from: fresh.map((row) => row.values.competence).sort()[0], to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10), asOf: today
  });
  if (!analysis.ok) return [];
  const found = new Map(analysis.reconciliation.rows.map((row) => [`${row.facility_id}|${row.month}`, row]));
  return [...months].map((key) => {
    const [facility_id, at] = key.split('|');
    const row = found.get(key);
    const status = !covered.has(facility_id) ? 'no_schedule' : row?.status ?? 'principal_not_informed';
    return { facility_id, month: at, status, scheduled_principal: row?.scheduled_principal ?? null, realized_principal: row?.realized_principal ?? null, difference: row?.difference ?? null, days_late: row?.days_late ?? null };
  });
}

/** Totais para conferência, por moeda e componente, das linhas que entram ou já entraram. Componente ausente é contado, não somado. */
export function paymentImportTotals(rows) {
  const totals = new Map();
  for (const row of rows) {
    if (!['new', 'duplicate', 'review'].includes(row.state)) continue;
    const total = totals.get(row.currency) ?? { currency: row.currency, rows: 0, components: Object.fromEntries(PAYMENT_COMPONENT_FIELDS.map((key) => [key, { cents: 0, informed: 0 }])) };
    total.rows += 1;
    for (const key of PAYMENT_COMPONENT_FIELDS) if (row.values[key] !== undefined) { total.components[key].cents += cents(row.values[key]); total.components[key].informed += 1; }
    totals.set(row.currency, total);
  }
  return [...totals.values()].map((total) => ({ currency: total.currency, rows: total.rows,
    components: Object.fromEntries(Object.entries(total.components).map(([key, item]) => [key, { total: item.informed ? item.cents / 100 : null, informed: item.informed }])) }));
}
