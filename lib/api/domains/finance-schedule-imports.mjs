import { HttpError, json, readBody } from '../../api-core.mjs';
import { memberOrganization, requireUuid, rpc } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { fileOf, only, reading } from './finance-facility-imports.mjs';
import { balancesFor, currentRepaymentsFor } from './finance-portfolio-context.mjs';
import { fingerprint } from '../../finance/structured-ingestion.mjs';
import { SCHEDULE_IMPORT_VERSION, classifySchedules, inspectScheduleFile, readScheduleRows } from '../../finance/schedule-import.mjs';
import { SCHEDULE_FILE_PROBLEMS, SCHEDULE_IMPORT_ROWS } from '../../finance/schedule-import-fields.mjs';

// Importação de cronogramas de amortização por planilha: inspecionar → prévia → confirmar, no mesmo contrato da importação
// de dívidas. Grava pela função do registro manual (fin_record_facility_schedule), que confere papel, entidade e versão.
// Repetir é seguro: cronograma idêntico ao atual volta como já registrado.
const BASE = ['organization_id', 'file', 'delimiter'];
const PREVIEW = [...BASE, 'mapping', 'number_format', 'facility_map', 'facility_id'];
const ALLOWED = { inspect: BASE, preview: PREVIEW, confirm: [...PREVIEW, 'confirmation', 'preview_fingerprint', 'selected_facilities'] };
const WRITABLE = ['new', 'replace'];
const invalid = (message = 'Confira o arquivo, as colunas e a seleção.', code = 'invalid_schedule_import') => new HttpError(400, message, code);

async function buildPreview(token, org, body) {
  const { facility_map: map = {}, number_format = 'br' } = body;
  if (!['br', 'intl'].includes(number_format) || !map || typeof map !== 'object' || Array.isArray(map) || Object.keys(map).length > SCHEDULE_IMPORT_ROWS) throw invalid();
  const facility_map = Object.fromEntries(Object.entries(map).map(([key, id]) => [key, requireUuid(id, 'facility_id')]));
  const default_facility = body.facility_id ? requireUuid(body.facility_id, 'facility_id') : null;
  const parsed = reading(() => readScheduleRows({ ...fileOf(body), mapping: body.mapping, number_format }), SCHEDULE_FILE_PROBLEMS);
  const [providers, facilities] = await Promise.all([
    completeRows(token, `fin_providers?select=id,name&organization_id=eq.${org}&order=id.asc&limit=1000`, 1000),
    completeRows(token, `fin_facilities?select=id,provider_id,name,legal_entity_id,currency,status,schedule_version,source_reference&organization_id=eq.${org}&order=id.asc&limit=2000`, 2000)
  ]);
  if (default_facility && !facilities.some((row) => row.id === default_facility)) throw new HttpError(404, 'Operação indisponível para esta conta.', 'schedule_import_facility_not_found');
  const scope = { facilities, providers, facility_map, default_facility };
  const cited = classifySchedules(parsed.rows, { ...scope, repayments: [], balances: [] }).operations.map((row) => row.facility_id);
  const [repayments, balances] = cited.length ? await Promise.all([currentRepaymentsFor(token, org, cited), balancesFor(token, org, cited)]) : [[], []];
  const { operations, unresolved, loose } = classifySchedules(parsed.rows, { ...scope, repayments, balances });
  const states = ['new', 'replace', 'duplicate', 'invalid'];
  return {
    api_version: SCHEDULE_IMPORT_VERSION, row_count: parsed.rows.length, operations, unresolved, loose,
    stats: Object.fromEntries(states.map((state) => [state, operations.filter((row) => row.state === state).length])),
    // Para escolher a operação de um contrato não reconhecido.
    facilities: unresolved.length || loose.length ? facilities.filter((row) => row.status === 'active').map(({ id, name, provider_id }) => ({ id, name, provider_name: providers.find((row) => row.id === provider_id)?.name ?? null })) : [],
    fingerprint: fingerprint(JSON.stringify([SCHEDULE_IMPORT_VERSION, org, parsed.file_fingerprint, body.mapping, number_format, facility_map, default_facility, operations, unresolved, loose]))
  };
}

export async function handleScheduleImports(req, res, { resource, sub, token, session, headers, enforceRateLimit = null }) {
  if (resource !== 'schedule-imports') return false;
  if (req.method !== 'POST' || !Object.hasOwn(ALLOWED, sub ?? '')) throw new HttpError(405, 'Operação de importação indisponível.', 'method_not_allowed');
  const body = await readBody(req);
  if (!only(body, ALLOWED[sub])) throw invalid();
  const { id: org } = await memberOrganization(token, requireUuid(body.organization_id, 'organization_id'), ['BUYER']);
  if (enforceRateLimit) await enforceRateLimit(req, 'finance-schedule-import-user', 60, 600000, session.user.id);
  if (sub === 'inspect') {
    json(res, 200, { ok: true, inspection: reading(() => inspectScheduleFile(fileOf(body)), SCHEDULE_FILE_PROBLEMS) }, headers);
    return true;
  }
  if (sub === 'confirm') {
    const ids = body.selected_facilities;
    if (body.confirmation !== true || !Array.isArray(ids) || !ids.length || ids.length > SCHEDULE_IMPORT_ROWS || new Set(ids).size !== ids.length) throw invalid();
  }
  const preview = await buildPreview(token, org, body);
  if (sub === 'preview') { json(res, 200, { ok: true, preview }, headers); return true; }
  if (body.preview_fingerprint !== preview.fingerprint) throw new HttpError(409, 'O cadastro ou a planilha mudou desde a prévia. Nada foi gravado: gere a prévia de novo.', 'schedule_import_changed');
  const selected = body.selected_facilities.map((id) => preview.operations.find((row) => row.facility_id === id));
  if (selected.some((row) => !row || !WRITABLE.includes(row.state))) throw invalid('Só cronogramas prontos podem ser gravados.', 'schedule_import_not_writable');

  // A primeira operação vai sozinha: acesso negado nela sai como erro, com nada gravado. Depois, lotes de 4.
  const attempt = async (row) => {
    const base = { facility_id: row.facility_id, name: row.name };
    try {
      const version = await rpc(token, 'fin_record_facility_schedule', { p_facility: row.facility_id, p_items: row.items, p_expected: row.expected_version });
      return { ...base, state: 'recorded', version };
    } catch (error) {
      if (row === selected[0] && [401, 403].includes(error?.status)) throw error;
      const refused = error?.status >= 400 && error.status < 500;
      return { ...base, state: refused ? 'failed' : 'unknown', reason: refused ? error.message : null };
    }
  };
  const rows = [await attempt(selected[0])];
  for (let i = 1; i < selected.length; i += 4) rows.push(...await Promise.all(selected.slice(i, i + 4).map(attempt)));
  const count = (state) => rows.filter((row) => row.state === state).length;
  json(res, 200, { ok: true, rows, recorded: count('recorded'), failed: count('failed'), unknown: count('unknown') }, headers);
  return true;
}
