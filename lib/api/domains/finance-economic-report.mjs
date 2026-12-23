import { HttpError, json } from '../../api-core.mjs';
import { query, rest } from './finance-core.mjs';
import { scopeAccess, scopeFrom } from './finance-economic-twin.mjs';
import { entityLabel, INVESTIGATION_TOOLS, runInvestigationTool } from './finance-economic-investigations.mjs';
import { MISSION_COLUMNS, readOperationsQueue } from './finance-economic-missions.mjs';
import { resultOf } from './finance-economic-agent.mjs';
import { buildPeriodicReport, PERIOD_DAYS, REPORT_READS } from '../../finance/economic-periodic-report.mjs';

// Relatório executivo periódico (ARA-31), sem modelo de IA. Só leitura, sob o acesso do usuário (RLS): executa as mesmas
// ferramentas das investigações e lê eventos, missões e cenários já guardados. Leitura que falha vira null.
//
// GET /api/finance/economic-report?organization_id&legal_entity_id&as_of&period_days
const LIMITS = { events: 20, results: 10, scenarios: 6 };
const CONCURRENCY = 4;

const safe = async (work) => { try { return await work(); } catch { return null; } };
const rowsOf = (token, path) => safe(async () => { const rows = await rest(token, path); return Array.isArray(rows) ? rows : null; });
const cut = (rows, limit) => ({ rows: rows ? rows.slice(0, limit) : null, truncated: Boolean(rows && rows.length > limit) });

/** Executa em lotes pequenos: o relatório não pode disputar o banco com o uso normal. */
async function inBatches(items, work) {
  const out = [];
  for (let i = 0; i < items.length; i += CONCURRENCY) out.push(...await Promise.all(items.slice(i, i + CONCURRENCY).map(work)));
  return out;
}

async function savedScenarios(token, org, scope, since, until) {
  const investigations = await rowsOf(token, `fin_economic_investigations?select=id,title,as_of&${scope}&state=in.(open,paused,consolidated)&updated_at=gte.${since}&order=updated_at.desc&limit=50`);
  if (!investigations) return { rows: null, truncated: false };
  if (!investigations.length) return { rows: [], truncated: false };
  const tools = INVESTIGATION_TOOLS.scenarios.join(',');
  const steps = await rowsOf(token, `fin_economic_investigation_steps?select=investigation_id,seq,executed_at,blocks:result->blocks&organization_id=eq.${org}&investigation_id=in.(${investigations.map((i) => i.id).join(',')})&tool=in.(${tools})&status=eq.ok&executed_at=gte.${since}&executed_at=lt.${until}&order=executed_at.desc&limit=${LIMITS.scenarios + 1}`);
  const { rows, truncated } = cut(steps, LIMITS.scenarios);
  const byId = new Map(investigations.map((i) => [i.id, i]));
  return { rows: rows && rows.map((s) => ({ seq: s.seq, blocks: Array.isArray(s.blocks) ? s.blocks : [], title: byId.get(s.investigation_id).title, as_of: byId.get(s.investigation_id).as_of })), truncated: truncated || investigations.length === 50 };
}

export async function handleEconomicReport(req, res, { resource, sub, token, session, headers, enforceRateLimit = null, fetchSgs = fetch }) {
  if (resource !== 'economic-report') return false;
  if (req.method !== 'GET' || sub) throw new HttpError(405, 'Operação de relatório indisponível.', 'method_not_allowed');
  const params = query(req);
  const { org, entity } = await scopeAccess(token, params);
  const asOf = scopeFrom(params);
  const days = Number(params.get('period_days') ?? 90);
  if (!PERIOD_DAYS.includes(days)) throw new HttpError(400, 'Período do relatório inválido.', 'invalid_report_period');
  if (enforceRateLimit) {
    await enforceRateLimit(req, 'finance-economic-report-user', 20, 600000, session.user.id);
    await enforceRateLimit(req, 'finance-economic-report-organization', 80, 600000, org);
  }
  const shift = (n) => new Date(Date.parse(`${asOf}T00:00:00Z`) + n * 86400000).toISOString();
  const since = shift(-days), until = shift(1);
  const scope = `organization_id=eq.${org}&legal_entity_id=eq.${entity}`;
  const label = await entityLabel(token, { organization_id: org, legal_entity_id: entity });
  const investigation = { organization_id: org, legal_entity_id: entity, as_of: asOf, premises: {} };
  const readings = inBatches(REPORT_READS, async (tool) => ({ tool, result: await safe(() => runInvestigationTool({ token, investigation, label, tool, args: {}, fetchSgs })) }));
  const [events, policy, queue, completed, scenarios] = await Promise.all([
    rowsOf(token, `fin_events?select=id,happened_at,metadata&${scope}&event_type=eq.di_material&happened_at=gte.${since}&happened_at=lt.${until}&order=happened_at.desc,id.desc&limit=${LIMITS.events + 1}`).then((rows) => cut(rows, LIMITS.events)),
    rowsOf(token, `fin_events?select=id,metadata&${scope}&event_type=eq.di_monitor_policy&order=happened_at.desc,id.desc&limit=1`),
    safe(() => readOperationsQueue(token, org, entity)),
    rowsOf(token, `fin_economic_missions?select=${MISSION_COLUMNS}&${scope}&state=eq.completed&closed_at=gte.${since}&closed_at=lt.${until}&order=closed_at.desc&limit=${LIMITS.results + 1}`).then((rows) => cut(rows, LIMITS.results)),
    savedScenarios(token, org, scope, since, until)
  ]);
  const results = completed.rows && await inBatches(completed.rows, async (m) => ({ objective: m.plan?.objective || m.objective, closed_at: m.closed_at, ...(await resultOf(token, org, m)) }));
  const report = buildPeriodicReport({
    label, from: since.slice(0, 10), asOf, generatedOn: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }), readings: await readings,
    events: events.rows, eventsTruncated: events.truncated, queue, results, resultsTruncated: completed.truncated,
    scenarios: scenarios.rows, scenariosTruncated: scenarios.truncated, monitorOn: policy ? policy[0]?.metadata?.enabled === true : null
  });
  json(res, 200, { ok: true, model_used: false, period: { from: since.slice(0, 10), to: asOf, days }, ...report }, headers);
  return true;
}
