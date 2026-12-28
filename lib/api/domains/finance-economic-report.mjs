import { HttpError, json } from '../../api-core.mjs';
import { clauseHomes, entityOrGroup, markGroupLevel, query, rest } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { approvalReadContext } from './finance-approval-context.mjs';
import { rfqPageContext } from './finance-rfq-pages.mjs';
import { readGuaranteePanel, readScope, readStructure } from './finance-economic-structure.mjs';
import { CALENDAR_ENTRY_LIMIT, readFinancialCalendar } from './finance-calendar.mjs';
import { readScopeEndings, readScopeLeftovers } from './finance-operation-endings.mjs';
import { readGroupPayments, readPaymentHistory, readUnitPayments } from './finance-payment-history.mjs';
import { readDataQuality } from './finance-data-quality.mjs';
import { readSavedEvidence } from './finance-economic-scenarios.mjs';
import { MISSION_COLUMNS, readOperationsQueue } from './finance-economic-missions.mjs';
import { resultOf } from './finance-economic-agent.mjs';
import { approvalSummaryLine, needsNewRequest, offeredAmount } from '../../finance/approval-turn.mjs';
import { requestValidity, validityLine } from '../../finance/proposal-validity.mjs';
import { requestTurn } from '../../finance/request-turn.mjs';
import { covenantBoard } from '../../finance/covenant-board.mjs';
import { QUALITY_MONTHS } from '../../finance/data-quality.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { buildExecutiveReport } from '../../finance/executive-report.mjs';
import { REPORT_MONTHS } from '../../finance/executive-report-copy.mjs';
import { historyWindows } from '../../finance/payment-history.mjs';
import { SCENARIO_TOOLS } from '../../finance/saved-scenarios-copy.mjs';

// Relatório executivo (ARA-31, ARA-51), sem modelo de IA. Só leitura, sob o acesso do usuário (RLS).
//
// GET /api/finance/economic-report?organization_id[&legal_entity_id][&as_of][&months=1|3|6|12]
//   Sem legal_entity_id o relatório é do grupo: as entidades que a pessoa enxerga. O servidor lê tudo e a tela escolhe as
//   seções, para trocar o recorte do documento sem ler de novo. Cada fonte é lida à parte: a que falha volta null e é escrita
//   como não lida.
const LIMITS = { events: 20, results: 10, scenarios: 3, scenarioSteps: 200, covenants: 1000, approvals: 100, requests: 100, steps: 1000 };

const attempt = async (work) => { try { return await work(); } catch { return null; } };
const rowsOf = (token, path) => attempt(async () => { const rows = await rest(token, path); return Array.isArray(rows) ? rows : null; });
const cut = (rows, limit) => ({ rows: rows ? rows.slice(0, limit) : null, truncated: Boolean(rows && rows.length > limit) });

/** Cláusulas do recorte, com as das unidades da empresa ou as da empresa acima da unidade, e, quando ele é uma entidade, à parte, as do nível do grupo. */
async function readBoard(token, { org, entity, units, parent }, today) {
  const homes = clauseHomes({ units, parent });
  const rows = await completeRows(token, `fin_obligation_monitor?select=id,obligation_id,contract_id,provider_id,legal_entity_id,owner_id,title,kind,source_clause,period_start,period_end,due_on,cancellation_reason,facts`
    + `&organization_id=eq.${org}${entityOrGroup(entity, homes)}&order=due_on.asc,id.asc&limit=${LIMITS.covenants}`, LIMITS.covenants);
  const waivers = await attempt(() => completeRows(token, `fin_covenant_waivers?select=period_id,status&organization_id=eq.${org}&status=eq.requested&limit=${LIMITS.covenants}`, LIMITS.covenants));
  const own = entity ? rows.filter((row) => row.legal_entity_id) : rows;
  return { board: covenantBoard({ rows: markGroupLevel(own, entity, homes), waivers, today }), above: entity ? covenantBoard({ rows: rows.filter((row) => !row.legal_entity_id), waivers, today }) : null };
}

/** Pedidos de aprovação em andamento no recorte e, quando ele é uma entidade, os que ficaram no nível do grupo. O valor é o da proposta enviada. */
async function readApprovals(token, { org, entity }, today) {
  const rows = await completeRows(token, `fin_approval_requests?select=id,rfq_id,proposal_id,external_proposal_id,external_rfq_revision,proposal_version,rfq_updated_at,requested_at,status,snapshot,expires_at`
    + `&organization_id=eq.${org}&status=eq.pending&order=requested_at.asc,id.asc&limit=${LIMITS.approvals}`, LIMITS.approvals);
  if (!rows.length) return { items: [], above: [] };
  const ids = [...new Set(rows.map((row) => row.rfq_id))];
  const [rfqs, steps] = await Promise.all([
    rest(token, `fin_rfqs?select=id,title,status,updated_at,legal_entity_id&organization_id=eq.${org}&id=in.(${ids.join(',')})&limit=${ids.length}`),
    completeRows(token, `fin_approval_steps?select=request_id,position,status&request_id=in.(${rows.map((row) => row.id).join(',')})&limit=${LIMITS.steps}`, LIMITS.steps)
  ]);
  const byId = new Map(rfqs.map((row) => [row.id, row]));
  const items = (await approvalReadContext(token, org, rows, { rfqs })).filter((row) => byId.has(row.rfq_id)).map((row) => {
    const rfq = byId.get(row.rfq_id), terms = row.snapshot?.terms ?? {}, validity = requestValidity(row, null, today);
    return { id: row.id, rfq_id: rfq.id, title: rfq.title, legal_entity_id: rfq.legal_entity_id ?? null, provider: terms.institution ?? null, offered: offeredAmount(row),
      validity: validityLine(validity), validity_expired: Boolean(validity?.expired), since: row.requested_at, open: !needsNewRequest(row), progress: row.stale ? 'Contexto não conferido' : approvalSummaryLine({ ...row, steps: steps.filter((step) => step.request_id === row.id) }) };
  });
  return entity ? { items: items.filter((row) => row.legal_entity_id === entity), above: items.filter((row) => !row.legal_entity_id) } : { items, above: [] };
}

/** Solicitações enviadas em que falta um passo da empresa, pela regra da lista de solicitações. Rascunho é de quem escreve e fica fora do relatório. */
async function readRequests(token, { org, entity }, today) {
  const rows = await completeRows(token, `fin_rfqs?select=id,title,product,status,revision,response_deadline,demand,legal_entity_id,owner_id,updated_at&organization_id=eq.${org}`
    + `${entity ? `&or=(legal_entity_id.eq.${entity},legal_entity_id.is.null)` : ''}&status=in.(open,collecting,comparing,decided)&order=response_deadline.asc.nullslast,id.asc&limit=${LIMITS.requests}`, LIMITS.requests);
  const items = (await rfqPageContext(token, org, rows)).flatMap((rfq) => {
    const turn = requestTurn(rfq, today);
    return turn ? [{ id: rfq.id, title: rfq.title || 'Solicitação sem título', legal_entity_id: rfq.legal_entity_id ?? null, state: turn.status.label, turn: turn.turn, late: turn.late, deadline: turn.deadline,
      asked: rfq.product === 'credit' && Number(rfq.demand?.amount) > 0 ? { amount: String(rfq.demand.amount), currency: 'BRL' } : null }] : [];
  });
  return entity ? { items: items.filter((row) => row.legal_entity_id === entity), above: items.filter((row) => !row.legal_entity_id) } : { items, above: [] };
}

/** Cenários calculados e guardados no período, dos mais recentes aos mais antigos, com a evidência conferida. */
async function readSaved(token, { org, entity }, since, until) {
  const steps = await completeRows(token, `fin_economic_investigation_steps?select=investigation_id&organization_id=eq.${org}${entity ? `&legal_entity_id=eq.${entity}` : ''}&tool=in.(${SCENARIO_TOOLS.join(',')})&status=eq.ok`
    + `&executed_at=gte.${since}&executed_at=lt.${until}&order=executed_at.desc,seq.desc&limit=${LIMITS.scenarioSteps}`, LIMITS.scenarioSteps);
  const ids = [...new Set(steps.map((step) => step.investigation_id))];
  if (!ids.length) return { items: [], more: 0 };
  const open = new Set((await rest(token, `fin_economic_investigations?select=id&organization_id=eq.${org}&id=in.(${ids.join(',')})&state=neq.cancelled&limit=${ids.length}`)).map((row) => row.id));
  const kept = ids.filter((id) => open.has(id));
  return { items: kept.length ? await readSavedEvidence(token, org, entity, kept.slice(0, LIMITS.scenarios)) : [], more: Math.max(0, kept.length - LIMITS.scenarios) };
}

export async function handleEconomicReport(req, res, { resource, sub, token, session, headers, enforceRateLimit = null }) {
  if (resource !== 'economic-report') return false;
  if (req.method !== 'GET' || sub) throw new HttpError(405, 'Operação de relatório indisponível.', 'method_not_allowed');
  const params = query(req);
  const months = Number(params.get('months') ?? 3);
  if (!REPORT_MONTHS.includes(months)) throw new HttpError(400, 'Período do relatório: 1, 3, 6 ou 12 meses.', 'invalid_report_period');
  const scope = await readScope(token, params);
  const { org, entity, asOf, names } = scope;
  if (enforceRateLimit) {
    await enforceRateLimit(req, 'finance-economic-report-user', 20, 600000, session.user.id);
    await enforceRateLimit(req, 'finance-economic-report-organization', 80, 600000, org);
  }
  const today = todayUtc();
  const past = asOf < today;
  const { from } = historyWindows(asOf, months);
  const since = `${from}T00:00:00.000Z`, until = new Date(Date.parse(`${asOf}T00:00:00Z`) + 86400000).toISOString();
  const scoped = `organization_id=eq.${org}${entity ? `&legal_entity_id=eq.${entity}` : ''}`;
  // Em etapas: o relatório não pode disputar o banco com o uso normal, e as últimas reaproveitam as primeiras.
  const [structure, paid, groupPaid, unitPaid, covenants, queue, approvals, endings, leftovers] = await Promise.all([
    attempt(() => readStructure(token, scope, { entryLimit: CALENDAR_ENTRY_LIMIT })), attempt(() => readPaymentHistory(token, scope, months)), readGroupPayments(token, scope, months), readUnitPayments(token, scope, months),
    past ? null : attempt(() => readBoard(token, scope, today)), past ? null : attempt(() => readOperationsQueue(token, org, entity)), past ? null : attempt(() => readApprovals(token, scope, today)), past ? null : attempt(() => readScopeEndings(token, scope)), past ? null : attempt(() => readScopeLeftovers(token, scope))
  ]);
  const [events, policy, completed, saved, requests] = await Promise.all([
    rowsOf(token, `fin_events?select=id,happened_at,metadata&${scoped}&event_type=eq.di_material&happened_at=gte.${since}&happened_at=lt.${until}&order=happened_at.desc,id.desc&limit=${LIMITS.events + 1}`).then((rows) => cut(rows, LIMITS.events)),
    // A política é por entidade: a mais recente de cada uma diz se o acompanhamento está ligado em algum lugar do recorte.
    rowsOf(token, `fin_events?select=id,legal_entity_id,metadata&${scoped}&event_type=eq.di_monitor_policy&order=happened_at.desc,id.desc&limit=200`),
    rowsOf(token, `fin_economic_missions?select=${MISSION_COLUMNS}&${scoped}&state=eq.completed&closed_at=gte.${since}&closed_at=lt.${until}&order=closed_at.desc&limit=${LIMITS.results + 1}`).then((rows) => cut(rows, LIMITS.results)),
    attempt(() => readSaved(token, scope, since, until)), past ? null : attempt(() => readRequests(token, scope, today))
  ]);
  const [calendar, quality, guarantees, results] = await Promise.all([
    past ? null : attempt(() => readFinancialCalendar(token, scope, 12, structure)),
    past || !structure ? null : attempt(() => readDataQuality(token, scope, { structure, ...(months === QUALITY_MONTHS && paid ? { paid } : {}) })),
    past || !structure ? null : attempt(() => readGuaranteePanel(token, scope, structure)),
    completed.rows && Promise.all(completed.rows.map(async (row) => ({ id: row.id, objective: row.plan?.objective || row.objective, closed_at: row.closed_at, ...(await resultOf(token, org, row)) })))
  ]);
  const policies = policy && [...policy.reduce((seen, row) => (seen.has(row.legal_entity_id) ? seen : seen.set(row.legal_entity_id, row.metadata?.enabled === true)), new Map()).values()];
  const report = buildExecutiveReport({
    asOf, today, group: !entity, entityNames: names, structure, guarantees, calendar, endings, leftovers, board: covenants?.board ?? null, boardAbove: covenants?.above ?? null, history: paid ? { ...paid.history, group_level: groupPaid, unit_level: unitPaid } : null,
    events: events.rows, eventsTruncated: events.truncated, monitorOn: policies && policies.length > 0 && policies.every(Boolean), queue, approvals, requests, results, resultsTruncated: completed.truncated,
    saved: saved?.items ?? null, savedMore: saved?.more ?? 0, quality
  });
  const label = (iso) => iso.split('-').reverse().join('/');
  json(res, 200, { ok: true, model_used: false, scope: entity ? 'entity' : 'group', scope_label: entity ? names.get(entity) : names.size === 1 ? [...names.values()][0] : 'Grupo: todas as entidades', period: { from, to: asOf, months }, period_label: `${label(from)} a ${label(asOf)}`,
    as_of_label: label(asOf), generated_at: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }), ...report }, headers);
  return true;
}
