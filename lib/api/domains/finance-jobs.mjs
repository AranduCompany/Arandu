import { monitorDi } from '../../finance/di-monitor.mjs';
import { drainMissionIntake } from '../../finance/economic-mission-intake.mjs';
import { prepareSgsCapture } from '../../finance/sgs-capture.mjs';
import { fetchSgsSeriesRows, SGS_SERIES_IDS } from '../../finance/bcb-sgs-series.mjs';
import { fetchSgsDiRows } from '../../finance/bcb-sgs-di.mjs';
// Cron com autenticação fail-closed; cada job tem execução persistida e lease
// com fencing. Escritas não são repetidas automaticamente pelo transporte.
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { adminSupabaseRpc, hasSupabaseAccess } from '../../supabase.mjs';
import { json } from '../../api-core.mjs';
import { dispatchWebhooks } from '../../finance/webhook-dispatch.mjs';
import { withDeadline, safeFailure, countResult, invalidResponse } from '../../finance/operational-resilience.mjs';

export function authorizedCron(req, env = process.env) {
  const configured = Buffer.from(String(env.CRON_SECRET || ''));
  const supplied = Buffer.from(String(req.headers?.authorization || '').replace(/^Bearer\s+/i, ''));
  return configured.length >= 32 && supplied.length === configured.length && timingSafeEqual(supplied, configured);
}

export async function runJob(job, action, { rpc, requestId, now, timeoutMs }) {
  const call = (name, args) => withDeadline(signal => rpc(name, args, { signal }), timeoutMs);
  let lease;
  try {
    lease = await call('fin_job_begin', { p_job: job, p_request_id: requestId, p_started_at: new Date(now()).toISOString(), p_lease_seconds: 90 });
    if (lease === null) return { status: 'busy', processed: 0, failed: 0, error_code: 'job_busy' };
    if (!lease || typeof lease.run_id !== 'string' || typeof lease.lease_token !== 'string') throw invalidResponse();
  } catch (error) { return { status: 'failed', processed: 0, failed: 1, error_code: safeFailure(error, 'job_start_failed') }; }
  let result;
  try { result = await action(call, lease); }
  catch (error) { result = { status: 'failed', processed: 0, failed: 1, error_code: safeFailure(error, 'job_execution_failed') }; }
  try {
    const recorded = await call('fin_job_finish', { p_run: lease.run_id, p_lease: lease.lease_token, p_status: result.status,
      p_processed: result.processed, p_failed: result.failed, p_error_code: result.error_code || null });
    if (recorded !== true) throw invalidResponse();
  } catch { return { ...result, status: 'failed', error_code: 'job_record_failed' }; }
  return result;
}

// O acumulado de 12 meses até o mês anterior precisa de 13 competências, e uma consulta ao SGS traz no máximo um ano.
async function storeEarlierIpca(call, lease, { start, now, fetcher }) {
  const from = `${Number(start.slice(0, 4)) - 1}${start.slice(4)}`;
  const through = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
  const { rows, collectedAt, origin_url } = await fetchSgsSeriesRows({ seriesId: 433, from, through }, { now, fetcher });
  const capture = prepareSgsCapture({ seriesId: 433, from, through, rows, collectedAt, originUrl: origin_url });
  if (await call('fin_store_sgs_capture', { p_run: lease.run_id, p_lease: lease.lease_token, p_capture: capture }) !== true) throw invalidResponse();
}

export async function handleFinanceJobs(req, res, job, {
  env = process.env, rpc = adminSupabaseRpc, databaseReady = () => hasSupabaseAccess('admin'), now = () => new Date(),
  fetcher = fetch, dispatch = dispatchWebhooks, timeoutMs = 8000
} = {}) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!['renewals', 'webhooks', 'governance', 'sgs'].includes(job)) return json(res, 404, { ok: false, error: 'Tarefa desconhecida.', code: 'job_not_found' }, headers);
  if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'Método não permitido.' }, headers);
  if (!authorizedCron(req, env)) return json(res, 401, { ok: false, error: 'Cron não autorizado.', code: 'cron_unauthorized' }, headers);
  if (!databaseReady()) return json(res, 503, { ok: false, error: 'Banco indisponível.', code: 'database_unconfigured' }, headers);
  const requestId = String(req.headers?.['x-vercel-id'] || '').replace(/[^A-Za-z0-9-]/g, '-').slice(0, 80) || randomUUID();
  const deps = { rpc, requestId, now, timeoutMs };
  const day = new Date(now()).toISOString().slice(0, 10);
  if (job === 'sgs') {
    const jobs = {};
    const from = new Date(Date.parse(day) - 366 * 86400000).toISOString().slice(0, 10);
    await Promise.all([12, ...SGS_SERIES_IDS].map(async seriesId => {
      jobs[seriesId] = await runJob('sgs_' + seriesId, async (call, lease) => {
        const fetchRows = seriesId === 12 ? fetchSgsDiRows : fetchSgsSeriesRows;
        // O SGS mensal recebe competências no dia 01; não presume que o mês atual foi publicado.
        const through = seriesId === 433 ? `${day.slice(0, 7)}-01` : day;
        const start = seriesId === 433 ? `${Number(day.slice(0, 4)) - 1}-${day.slice(5, 7)}-01` : from;
        const { rows, collectedAt, origin_url } = await fetchRows({ seriesId, from: start, through }, { now, fetcher });
        const capture = prepareSgsCapture({ seriesId, from: start, through, rows, collectedAt, originUrl: origin_url });
        const stored = await call('fin_store_sgs_capture', {
          p_run: lease.run_id, p_lease: lease.lease_token, p_capture: capture
        });
        if (stored !== true) throw invalidResponse();
        // O ano anterior só completa o acumulado: se a fonte falhar, a captura do dia vale e o resultado diz que faltou.
        const earlier = seriesId === 433 ? await storeEarlierIpca(call, lease, { start, now, fetcher }).then(() => 'stored', () => 'unavailable') : null;
        const monitor = seriesId === 12 ? await monitorDi(call, lease) : null;
        if (monitor?.failed || monitor?.pending) return {
          status: 'failed', processed: rows.length, failed: monitor.failed + Number(monitor.pending),
          error_code: monitor.failed ? 'monitor_partial_failure' : 'monitor_pending', monitor
        };
        return { status: 'succeeded', monitor, processed: rows.length, failed: 0, error_code: null, hash: capture.content_hash, ...(earlier ? { earlier } : {}) };
      }, deps);
    }));
    // Depois do monitor: eventos materiais viram propostas de missão para decisão humana.
    jobs.economic_missions = await runJob('economic_missions', (call, lease) => drainMissionIntake(call, lease, { now }), deps);
    const results = Object.values(jobs);
    const ok = results.every(result => result.status === 'succeeded');
    return json(res, ok ? 200 : results.some(result => result.status === 'failed') ? 502 : 202,
      { ok, job, day, jobs, request_id: requestId }, headers);
  }
  if (job === 'webhooks') {
    const result = await runJob(job, async call => {
      const totals = await dispatch({ rpc, env, limit: 50, budgetMs: 45000 });
      for (const key of ['claimed', 'succeeded', 'failed', 'dead', 'completion_failed', 'deferred']) countResult(totals?.[key]);
      if (totals.claimed !== totals.succeeded + totals.failed + totals.dead + totals.completion_failed + totals.deferred) throw invalidResponse();
      const purged = countResult(await call('fin_api_purge_idempotency', {}));
      const failed = totals.failed + totals.dead + totals.completion_failed + totals.deferred;
      return { ...totals, delivery_failed: totals.failed, status: failed ? 'failed' : 'succeeded', processed: totals.succeeded, failed,
        error_code: failed ? 'webhooks_partial_failure' : null, idempotency_purged: purged };
    }, deps);
    return json(res, result.status === 'busy' ? 202 : result.status === 'succeeded' ? 200 : 502,
      { ok: result.status === 'succeeded', job, ...result, request_id: requestId }, headers);
  }
  if (job === 'governance') {
    const [status, payload] = governanceResponse(await runGovernance({ deps, now }));
    return json(res, status, { ...payload, request_id: requestId }, headers);
  }
  const jobs = {};
  const definitions = [['renewals', 'fin_run_renewal_schedule', { p_day: day }], ['contract_milestones', 'fin_run_contract_milestones', { p_day: day }], ['approval_deadlines', 'fin_run_approval_deadlines', {}], ['opportunities', 'fin_run_opportunity_engine', { p_day: day, p_org_limit: 50 }]];
  // Falha parcial não desfaz trabalho já commitado; continua os outros jobs e
  // retorna falha ao agendador. O rerun retoma a fila idempotente no banco.
  for (const [name, rpcName, args] of definitions) jobs[name] = await runJob(name, async call => {
    const processed = countResult(await call(rpcName, args));
    if (name !== 'contract_milestones') return { status: 'succeeded', processed, failed: 0, error_code: null };
    // Lifecycle maintenance shares the existing milestone lease, as do
    // implementation, obligations and performance in its canonical RPC.
    // A missing/failed expiry RPC fails the run; no success-shaped fallback.
    const result = await call('fin_run_qualification_expiry', { p_today: day });
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw invalidResponse();
    const expiry = {
      qualifications_expired: countResult(result.qualifications_expired),
      evidence_expired: countResult(result.evidence_expired),
      tasks_created: countResult(result.tasks_created)
    };
    const total = countResult(processed + expiry.qualifications_expired + expiry.evidence_expired + expiry.tasks_created);
    return { status: 'succeeded', processed: total, failed: 0, error_code: null,
      milestone_tasks_created: processed, qualification_expiry: expiry };
  }, deps);
  const ok = Object.values(jobs).every(result => result.status === 'succeeded');
  const busy = Object.values(jobs).some(result => result.status === 'busy');
  return json(res, ok ? 200 : busy && Object.values(jobs).every(result => result.status !== 'failed') ? 202 : 502,
    { ok, job, day, tasks_created: jobs.renewals.status === 'succeeded' ? jobs.renewals.processed : null,
      milestone_tasks_created: jobs.contract_milestones.status === 'succeeded' ? jobs.contract_milestones.milestone_tasks_created : null,
      qualification_expiry: jobs.contract_milestones.status === 'succeeded' ? jobs.contract_milestones.qualification_expiry : null,
      approval_deadline_actions: jobs.approval_deadlines.status === 'succeeded' ? jobs.approval_deadlines.processed : null,
      opportunities_touched: jobs.opportunities.status === 'succeeded' ? jobs.opportunities.processed : null,
      ...(!ok ? { code: busy ? 'job_busy' : 'renewal_job_failed' } : {}), jobs, request_id: requestId }, headers);
}

// Governança de dados (P0.11): retenção, montagem de export e avanço do
// offboarding, cada um com lease/fencing próprio em fin_job_runs. Falha parcial
// de um não desfaz o trabalho já commitado dos outros; o rerun retoma.
export async function runGovernance({ deps, now, exportBudgetMs = 20000 }) {
  const jobs = {};
  jobs.retention = await runJob('retention', async call => {
    const result = await call('fin_governance_retention_run', { p_dry_run: false, p_limit: 500, p_org: null, p_request_id: deps.requestId });
    if (!result || typeof result !== 'object' || !Array.isArray(result.items)) throw invalidResponse();
    return { status: 'succeeded', processed: countResult(result.processed) + countResult(result.exports_expired), failed: 0, error_code: null,
      held: countResult(result.held) };
  }, deps);
  jobs.data_exports = await runJob('data_exports', async call => {
    const started = Number(new Date(now()));
    let processed = 0, failed = 0;
    // Um pacote por chamada; no máximo cinco por execução e dentro do orçamento.
    for (let i = 0; i < 5 && Number(new Date(now())) - started < exportBudgetMs; i += 1) {
      const result = await call('fin_governance_build_export', { p_max_dataset_bytes: 4000000 });
      if (!result || typeof result !== 'object') throw invalidResponse();
      if (countResult(result.processed) === 0) break;
      if (result.status === 'ready') processed += 1; else failed += 1;
    }
    return { status: failed ? 'failed' : 'succeeded', processed, failed, error_code: failed ? 'export_partial_failure' : null };
  }, deps);
  jobs.offboarding = await runJob('offboarding', async call => {
    const result = await call('fin_governance_offboarding_advance', { p_limit: 50 });
    if (!result || typeof result !== 'object') throw invalidResponse();
    return { status: 'succeeded', processed: countResult(result.export_ready) + countResult(result.scheduled_for_deletion), failed: 0, error_code: null,
      held: countResult(result.held) };
  }, deps);
  return jobs;
}

function governanceResponse(jobs) {
  const ok = Object.values(jobs).every(result => result.status === 'succeeded');
  const busy = Object.values(jobs).some(result => result.status === 'busy');
  const status = ok ? 200 : busy && Object.values(jobs).every(result => result.status !== 'failed') ? 202 : 502;
  return [status, { ok, job: 'governance', jobs, ...(!ok ? { code: busy ? 'job_busy' : 'governance_job_failed' } : {}) }];
}
