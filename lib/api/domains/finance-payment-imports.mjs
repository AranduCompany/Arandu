import { HttpError, json, readBody } from '../../api-core.mjs';
import { memberOrganization, requireUuid, rpc } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { fileOf, only, reading } from './finance-facility-imports.mjs';
import { currentRepaymentsFor } from './finance-portfolio-context.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { fingerprint } from '../../finance/structured-ingestion.mjs';
import { PAYMENT_IMPORT_VERSION, classifyPayments, inspectPaymentFile, paymentImportTotals, readPaymentRows } from '../../finance/payment-import.mjs';
import { COMPETENCE_RULES, PAYMENT_COMPONENT_FIELDS, PAYMENT_FILE_PROBLEMS, PAYMENT_IMPORT_ROWS, PAYMENT_IMPORT_SOURCES } from '../../finance/payment-import-fields.mjs';

// Importação de pagamentos de dívida por planilha: inspecionar → prévia → confirmar, no mesmo contrato das outras importações.
//  - Grava pela função do registro manual (fin_record_facility_payment), que confere papel, entidade, moeda e repetição.
//  - Cada pagamento entra sem conferência: quem lançou não confere (fin_verify_facility_payment recusa).
//  - Repetir é seguro: lançamento idêntico volta como já registrado, tenha entrado por planilha ou à mão.
const BASE = ['organization_id', 'file', 'delimiter'];
const PREVIEW = [...BASE, 'mapping', 'number_format', 'competence_rule', 'source_type', 'facility_map', 'facility_id'];
const ALLOWED = { inspect: BASE, preview: PREVIEW, confirm: [...PREVIEW, 'confirmation', 'preview_fingerprint', 'selected_lines'] };
const WRITABLE = ['new', 'review'];
const STATES = ['new', 'review', 'duplicate', 'unresolved', 'invalid'];
const invalid = (message = 'Confira o arquivo, as colunas e a seleção.', code = 'invalid_payment_import') => new HttpError(400, message, code);

async function buildPreview(token, org, body) {
  const { facility_map: map = {}, number_format = 'br', competence_rule = 'paid_on', source_type = 'other_import' } = body;
  if (!['br', 'intl'].includes(number_format) || !Object.hasOwn(COMPETENCE_RULES, competence_rule) || !Object.hasOwn(PAYMENT_IMPORT_SOURCES, source_type)
    || !map || typeof map !== 'object' || Array.isArray(map) || Object.keys(map).length > PAYMENT_IMPORT_ROWS) throw invalid();
  const facility_map = Object.fromEntries(Object.entries(map).map(([key, id]) => [key, requireUuid(id, 'facility_id')]));
  const default_facility = body.facility_id ? requireUuid(body.facility_id, 'facility_id') : null;
  const today = todayUtc();
  const parsed = reading(() => readPaymentRows({ ...fileOf(body), mapping: body.mapping, number_format, competence_rule, today }), PAYMENT_FILE_PROBLEMS);
  const [providers, facilities] = await Promise.all([
    completeRows(token, `fin_providers?select=id,name&organization_id=eq.${org}&order=id.asc&limit=1000`, 1000),
    completeRows(token, `fin_facilities?select=id,provider_id,name,legal_entity_id,currency,status,indexer,schedule_version,source_reference&organization_id=eq.${org}&order=id.asc&limit=2000`, 2000)
  ]);
  if (default_facility && !facilities.some((row) => row.id === default_facility)) throw new HttpError(404, 'Operação indisponível para esta conta.', 'payment_import_facility_not_found');
  const scope = { facilities, providers, facility_map, default_facility, source_type, file_name: body.file.name, today };
  // Só os lançamentos e parcelas das operações que a planilha cita. Sem eles não dá para dizer o que é repetido: a leitura falha.
  const cited = [...new Set(classifyPayments(parsed.rows, scope).rows.map((row) => row.facility_id).filter(Boolean))];
  const [payments, repayments] = cited.length ? await Promise.all([
    completeRows(token, `fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,currency,${PAYMENT_COMPONENT_FIELDS.map((key) => `${key}::text`).join(',')},source_type,source_reference,verification_status,verified_at,recorded_at`
      + `&organization_id=eq.${org}&facility_id=in.(${cited.join(',')})&order=recorded_at.asc,id.asc&limit=5000`, 5000),
    currentRepaymentsFor(token, org, cited)
  ]) : [[], []];
  const { rows, unresolved, schedule } = classifyPayments(parsed.rows, { ...scope, payments, repayments });
  return {
    api_version: PAYMENT_IMPORT_VERSION, rows, unresolved, schedule, totals: paymentImportTotals(rows),
    stats: Object.fromEntries(STATES.map((state) => [state, rows.filter((row) => row.state === state).length])),
    facilities: unresolved.length ? facilities.filter((row) => row.status === 'active').map(({ id, name, provider_id }) => ({ id, name, provider_name: providers.find((row) => row.id === provider_id)?.name ?? null })) : [],
    fingerprint: fingerprint(JSON.stringify([PAYMENT_IMPORT_VERSION, org, parsed.file_fingerprint, body.mapping, number_format, competence_rule, source_type, facility_map, default_facility, rows, unresolved]))
  };
}

export async function handlePaymentImports(req, res, { resource, sub, token, session, headers, enforceRateLimit = null }) {
  if (resource !== 'payment-imports') return false;
  if (req.method !== 'POST' || !Object.hasOwn(ALLOWED, sub ?? '')) throw new HttpError(405, 'Operação de importação indisponível.', 'method_not_allowed');
  const body = await readBody(req);
  if (!only(body, ALLOWED[sub])) throw invalid();
  const { id: org } = await memberOrganization(token, requireUuid(body.organization_id, 'organization_id'), ['BUYER']);
  if (enforceRateLimit) await enforceRateLimit(req, 'finance-payment-import-user', 60, 600000, session.user.id);
  if (sub === 'inspect') {
    json(res, 200, { ok: true, inspection: reading(() => inspectPaymentFile(fileOf(body)), PAYMENT_FILE_PROBLEMS) }, headers);
    return true;
  }
  if (sub === 'confirm') {
    const lines = body.selected_lines;
    if (body.confirmation !== true || !Array.isArray(lines) || !lines.length || lines.length > PAYMENT_IMPORT_ROWS || new Set(lines).size !== lines.length || !lines.every(Number.isInteger)) throw invalid();
  }
  const preview = await buildPreview(token, org, body);
  if (sub === 'preview') { json(res, 200, { ok: true, preview }, headers); return true; }
  if (body.preview_fingerprint !== preview.fingerprint) throw new HttpError(409, 'Os lançamentos ou a planilha mudaram desde a prévia. Nada foi gravado: gere a prévia de novo.', 'payment_import_changed');
  const selected = body.selected_lines.map((line) => preview.rows.find((row) => row.line === line));
  if (selected.some((row) => !row || !WRITABLE.includes(row.state))) throw invalid('Só pagamentos prontos podem ser gravados.', 'payment_import_not_writable');

  // A primeira linha vai sozinha: acesso negado nela sai como erro, com nada gravado. Depois, lotes de 4.
  const attempt = async (row) => {
    const { values } = row, base = { line: row.line, facility_id: row.facility_id, name: row.name };
    try {
      const id = await rpc(token, 'fin_record_facility_payment', { p_facility: row.facility_id, p_input: {
        competence: values.competence, paid_on: values.paid_on, currency: row.currency, source_type: body.source_type ?? 'other_import', source_reference: row.source_reference, evidence_reference: row.evidence_reference,
        ...(values.schedule_due_on ? { schedule_due_on: values.schedule_due_on } : {}), ...Object.fromEntries(PAYMENT_COMPONENT_FIELDS.filter((key) => values[key] !== undefined).map((key) => [key, values[key]]))
      } });
      return { ...base, state: 'recorded', payment_id: id };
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
