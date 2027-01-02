import { HttpError, json, readBody } from '../../api-core.mjs';
import { memberOrganization, requireUuid, rest, rpc } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { fingerprint } from '../../finance/structured-ingestion.mjs';
import { FACILITY_IMPORT_VERSION, classifyFacilityRows, facilityImportTotals, facilityReference, inspectFacilityFile, parseDay, readFacilityRows } from '../../finance/facility-import.mjs';
import { FACILITY_IMPORT_ROWS, FILE_PROBLEMS, fold } from '../../finance/facility-import-fields.mjs';
import { scheduleItems } from '../../finance/import-schedule.mjs';
import { balancesFor } from './finance-portfolio-context.mjs';
import { FACILITY_KINDS } from '../../finance/portfolio.mjs';

// Importação de operações de dívida por planilha (ARA-58): inspecionar → prévia → confirmar.
//  - inspect e preview não gravam. A prévia relê o cadastro visível para a pessoa (RLS) e diz o que cada linha faria.
//  - confirm refaz a prévia e só grava se ela for idêntica à que a pessoa viu; grava pelas MESMAS funções do registro
//    manual (fin_save_facility, fin_record_facility_balance e fin_record_facility_schedule), que decidem papel e entidade.
//    Nenhuma tabela nova. O cronograma só entra em operação que ainda não tem um, com o saldo já gravado.
//  - Linha que difere do registro só entra pela escolha da pessoa (`updates`): só o saldo, as parcelas, ou o registro
//    atualizado com o que a planilha informa. O que a planilha não traz continua como está; o histórico da operação guarda o valor anterior.
//  - Falha parcial é relatada por linha. Repetir é seguro: contrato já gravado volta como "já registrada".
const BASE = ['organization_id', 'file', 'delimiter'];
const PREVIEW = [...BASE, 'mapping', 'defaults', 'number_format', 'rate_format', 'provider_map', 'facility_map', 'leave_blank'];
const ALLOWED = { inspect: BASE, preview: PREVIEW, confirm: [...PREVIEW, 'confirmation', 'preview_fingerprint', 'selected_lines', 'updates'] };
const WRITABLE = ['new', 'balance', 'schedule', 'review'];
const ACTIONS = ['balance', 'schedule', 'update'];
const invalid = (message = 'Confira o arquivo, as colunas e a seleção.', code = 'invalid_facility_import') => new HttpError(400, message, code);
export const only = (object, keys) => object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every((key) => keys.includes(key));

export function fileOf(body) {
  const file = body.file;
  if (!only(file, ['name', 'format', 'content_base64']) || typeof file.name !== 'string' || !/^[^<>\u0000-\u001f]{1,120}$/.test(file.name) || !['csv', 'xlsx'].includes(file.format)
    || typeof file.content_base64 !== 'string' || ![';', ','].includes(body.delimiter ?? ';')) throw invalid();
  const bytes = Buffer.from(file.content_base64, 'base64');
  if (bytes.toString('base64') !== file.content_base64) throw invalid();
  return { bytes, format: file.format, delimiter: body.delimiter ?? ';' };
}

// Erro de leitura vira o motivo em português; o que não é conhecido não vaza detalhe interno.
export function reading(run, problems = FILE_PROBLEMS) {
  try { return run(); } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, problems[error?.code] ?? 'Não foi possível ler a planilha. Confira o formato do arquivo.', problems[error?.code] ? error.code : 'unreadable_import_file');
  }
}

function settingsOf(body) {
  const { defaults = {}, provider_map: map = {}, facility_map: same = {}, number_format: number = 'br', rate_format: rate = 'percent', leave_blank: blank = false } = body;
  if (!only(defaults, ['kind', 'currency', 'legal_entity_id', 'balance_as_of']) || typeof blank !== 'boolean' || (defaults.balance_as_of !== undefined && parseDay(defaults.balance_as_of).value !== defaults.balance_as_of) || (defaults.kind !== undefined && !Object.hasOwn(FACILITY_KINDS, defaults.kind))
    || (defaults.currency !== undefined && !/^[A-Z]{3}$/.test(defaults.currency)) || !['br', 'intl'].includes(number) || !['percent', 'fraction'].includes(rate)
    || !map || typeof map !== 'object' || Array.isArray(map) || Object.keys(map).length > FACILITY_IMPORT_ROWS
    || !same || typeof same !== 'object' || Array.isArray(same) || Object.keys(same).length > FACILITY_IMPORT_ROWS) throw invalid();
  return {
    defaults, number_format: number, rate_format: rate, leave_blank: blank,
    provider_map: Object.fromEntries(Object.entries(map).map(([name, id]) => [fold(name), requireUuid(id, 'provider_id')])),
    facility_map: Object.fromEntries(Object.entries(same).map(([key, id]) => [key, requireUuid(id, 'facility_id')])),
    default_entity: defaults.legal_entity_id ? requireUuid(defaults.legal_entity_id, 'legal_entity_id') : null
  };
}

async function buildPreview(token, org, body) {
  const file = fileOf(body);
  const settings = settingsOf(body);
  const parsed = reading(() => readFacilityRows({ ...file, ...settings, mapping: body.mapping }));
  const [providers, entities, facilities] = await Promise.all([
    completeRows(token, `fin_providers?select=id,name&organization_id=eq.${org}&order=id.asc&limit=1000`, 1000),
    completeRows(token, `fin_legal_entities?select=id,legal_name,short_name,tax_identifier&organization_id=eq.${org}&status=eq.active&order=id.asc&limit=500`, 500),
    completeRows(token, `fin_facilities?select=id,provider_id,name,kind,legal_entity_id,currency,approved_limit,principal_amount,indexer,spread_pct_year,rate_pct_year,amortization,starts_on,maturity_on,source_reference,status,schedule_version,contract_id,owner_id,review_after_days,notes&organization_id=eq.${org}&order=id.asc&limit=2000`, 2000)
  ]);
  if (settings.default_entity && !entities.some((entity) => entity.id === settings.default_entity)) throw new HttpError(404, 'Empresa indisponível para esta conta.', 'facility_import_entity_not_found');
  // Saldos só das operações que a planilha cita, e só o último e os das datas dela: é o que distingue "nada a fazer" de "saldo novo", e o
  // histórico de uma carteira grande cresce todo mês.
  const references = new Set(parsed.rows.filter((row) => row.values.contract_number).map((row) => fold(facilityReference(row.values.contract_number))));
  const same = new Set(Object.values(settings.facility_map));
  const cited = facilities.filter((facility) => same.has(facility.id) || references.has(fold(facility.source_reference ?? ''))).map((facility) => facility.id);
  const days = [...new Set(parsed.rows.map((row) => row.values.balance_as_of).filter(Boolean))];
  const balances = cited.length ? (await Promise.all([balancesFor(token, org, cited),
    days.length ? completeRows(token, `fin_facility_balances?select=facility_id,as_of,outstanding_amount,used_limit_amount,recorded_at&organization_id=eq.${org}&as_of=in.(${days.join(',')})&order=id.asc&limit=5000`, 5000, { facilities: cited }) : []])).flat() : [];
  const { rows, unresolved_providers, absent } = classifyFacilityRows(parsed.rows, { providers, entities, facilities, balances, ...settings });
  const states = ['new', 'balance', 'schedule', 'review', 'duplicate', 'conflicting', 'unresolved', 'invalid'];
  return {
    api_version: FACILITY_IMPORT_VERSION, rows, unresolved_providers, absent, totals: facilityImportTotals(rows),
    stats: Object.fromEntries(states.map((state) => [state, rows.filter((row) => row.state === state).length])),
    file_fingerprint: parsed.file_fingerprint,
    fingerprint: fingerprint(JSON.stringify([FACILITY_IMPORT_VERSION, org, parsed.file_fingerprint, body.mapping, settings, rows]))
  };
}

/** Atualiza a operação com o que a planilha informa. O resto é relido agora e volta igual: a função grava o registro inteiro. */
async function updateFacility(token, org, row, origin) {
  const [now] = await rest(token, `fin_facilities?select=*&organization_id=eq.${org}&id=eq.${row.facility_id}&limit=1`);
  if (!now) throw new HttpError(404, 'Operação indisponível para esta conta.', 'facility_not_found');
  if (row.changes.some(({ field, current }) => String(now[field] ?? '') !== String(current ?? ''))) throw new HttpError(409, 'A operação mudou desde a prévia.', 'facility_import_changed');
  const next = { ...now, ...Object.fromEntries(row.changes.map(({ field, incoming }) => [field, incoming])) };
  // A nota da pessoa fica. Só a origem deixada por uma importação anterior é trocada pela desta.
  const notes = !now.notes || /^Planilha [^\n]{1,160}, linha \d+$/.test(now.notes) ? origin : now.notes;
  await rpc(token, 'fin_save_facility', {
    p_org: org, p_facility: now.id, p_entity: next.legal_entity_id, p_provider: next.provider_id, p_kind: next.kind, p_name: next.name, p_currency: next.currency,
    p_approved_limit: next.approved_limit, p_principal: next.principal_amount, p_indexer: next.indexer, p_spread: next.spread_pct_year, p_rate: next.rate_pct_year,
    p_amortization: next.amortization, p_starts: next.starts_on, p_maturity: next.maturity_on, p_status: next.status, p_contract: next.contract_id, p_source: 'import',
    // Operação registrada à mão passa a guardar o número do contrato: o próximo arquivo a reconhece sozinho.
    p_source_reference: next.source_reference || facilityReference(row.values.contract_number), p_review_days: next.review_after_days, p_notes: notes, p_owner: next.owner_id
  });
}

async function saveRow(token, org, row, origin, action) {
  const { values } = row;
  let facility = row.facility_id ?? null;
  const created = !facility;
  const updated = action === 'update';
  if (updated) await updateFacility(token, org, row, origin);
  if (created) {
    facility = await rpc(token, 'fin_save_facility', {
      p_org: org, p_facility: null, p_entity: values.legal_entity_id, p_provider: values.provider_id, p_kind: values.kind, p_name: values.name, p_currency: values.currency,
      p_approved_limit: values.approved_limit ?? null, p_principal: values.principal_amount ?? null, p_indexer: values.indexer ?? null, p_spread: values.spread_pct_year ?? null,
      p_rate: values.rate_pct_year ?? null, p_amortization: values.amortization ?? null, p_starts: values.starts_on ?? null, p_maturity: values.maturity_on ?? null, p_status: 'active',
      p_contract: null, p_source: 'import', p_source_reference: facilityReference(values.contract_number), p_review_days: 90, p_notes: origin, p_owner: null
    });
  }
  const balance = created ? values.outstanding_amount !== undefined || values.used_limit_amount !== undefined : Boolean(row.balance);
  if (balance) {
    try {
      await rpc(token, 'fin_record_facility_balance', {
        p_facility: facility, p_as_of: values.balance_as_of, p_outstanding: values.outstanding_amount ?? null, p_used_limit: values.used_limit_amount ?? null, p_source: 'import', p_source_reference: origin
      });
    } catch (error) {
      if (!created && !updated) throw error;
      return { state: updated ? 'updated_without_balance' : 'imported_without_balance', facility_id: facility }; // não esconder o que ficou gravado
    }
  }
  const state = created ? 'imported' : updated ? 'updated' : balance ? 'balance_recorded' : 'schedule_recorded';
  if (!row.schedule?.count || action === 'balance') return { state, facility_id: facility };
  try {
    await rpc(token, 'fin_record_facility_schedule', { p_facility: facility, p_items: scheduleItems(row.schedule), p_expected: 0 });
  } catch (error) {
    if (state === 'schedule_recorded') throw error;
    return { state, facility_id: facility, schedule: 'failed' };
  }
  return { state, facility_id: facility, schedule: 'recorded' };
}

export async function handleFacilityImports(req, res, { resource, sub, token, session, headers, enforceRateLimit = null }) {
  if (resource !== 'facility-imports') return false;
  if (req.method !== 'POST' || !Object.hasOwn(ALLOWED, sub ?? '')) throw new HttpError(405, 'Operação de importação indisponível.', 'method_not_allowed');
  const body = await readBody(req);
  if (!only(body, ALLOWED[sub])) throw invalid();
  const { id: org } = await memberOrganization(token, requireUuid(body.organization_id, 'organization_id'), ['BUYER']);
  if (enforceRateLimit) await enforceRateLimit(req, 'finance-facility-import-user', 60, 600000, session.user.id);
  if (sub === 'inspect') {
    json(res, 200, { ok: true, inspection: reading(() => inspectFacilityFile(fileOf(body))) }, headers);
    return true;
  }
  if (sub === 'confirm') {
    const lines = body.selected_lines, updates = body.updates ?? {};
    if (body.confirmation !== true || !Array.isArray(lines) || lines.length > FACILITY_IMPORT_ROWS || new Set(lines).size !== lines.length || !lines.every(Number.isInteger)
      || !updates || typeof updates !== 'object' || Array.isArray(updates) || !Object.values(updates).every((action) => ACTIONS.includes(action)) || !(lines.length + Object.keys(updates).length)) throw invalid();
  }
  const preview = await buildPreview(token, org, body);
  if (sub === 'preview') { json(res, 200, { ok: true, preview }, headers); return true; }
  if (body.preview_fingerprint !== preview.fingerprint) throw new HttpError(409, 'O cadastro ou a planilha mudou desde a prévia. Nada foi gravado: gere a prévia de novo.', 'facility_import_changed');
  const selected = body.selected_lines.map((line) => preview.rows.find((row) => row.line === line));
  if (selected.some((row) => !row || !WRITABLE.includes(row.state) || row.incomplete)) throw invalid('Só linhas prontas podem ser gravadas.', 'facility_import_not_writable');
  const actions = new Map(Object.entries(body.updates ?? {}).map(([line, action]) => [preview.rows.find((row) => String(row.line) === line), action]));
  if ([...actions].some(([row, action]) => row?.state !== 'conflicting' || !row.options.includes(action))) throw invalid('Esta linha não aceita a escolha feita. Gere a prévia de novo.', 'facility_import_not_writable');
  selected.push(...actions.keys());

  // A primeira linha vai sozinha: se o acesso for negado nela, nada foi gravado e a recusa sai como erro. Depois, lotes de 4.
  const attempt = async (row) => {
    try { return { line: row.line, name: row.values.name, ...await saveRow(token, org, row, `Planilha ${body.file.name}, linha ${row.line}`, actions.get(row)) }; } catch (error) {
      if (row === selected[0] && [401, 403].includes(error?.status)) throw error;
      const refused = error?.status >= 400 && error.status < 500;
      return { line: row.line, name: row.values.name, state: refused ? 'failed' : 'unknown', reason: refused ? error.message : null };
    }
  };
  const rows = [await attempt(selected[0])];
  for (let i = 1; i < selected.length; i += 4) rows.push(...await Promise.all(selected.slice(i, i + 4).map(attempt)));
  const count = (...states) => rows.filter((row) => states.includes(row.state)).length;
  json(res, 200, {
    ok: true, rows, imported: count('imported', 'imported_without_balance'), balances: count('balance_recorded'), updated: count('updated', 'updated_without_balance'),
    failed: count('failed'), unknown: count('unknown'), without_balance: count('imported_without_balance', 'updated_without_balance'),
    schedules: rows.filter((row) => row.schedule === 'recorded').length, without_schedule: rows.filter((row) => row.schedule === 'failed').length
  }, headers);
  return true;
}
