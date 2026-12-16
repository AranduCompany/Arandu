// Motor de missões econômicas (Frente A): drena a fila de eventos materiais do monitor DI.
// O servidor informa só a lease do job; evento, política, captura e plano são lidos e
// validados no banco (fin_economic_mission_intake_next). Propor não autoriza nada.
import { invalidResponse } from './operational-resilience.mjs';

export const INTAKE_OUTCOMES = Object.freeze(['proposed', 'duplicate', 'deferred', 'skipped_policy_inactive',
  'skipped_policy_changed', 'skipped_policy_revoked', 'skipped_not_authorized', 'rejected_evidence', 'failed', 'dead']);
// Falha isolada por evento: registrada no banco com retentativa delimitada; a drenagem segue.
const FAILED = new Set(['failed', 'dead']);

export async function drainMissionIntake(call, lease, { now = () => Date.now(), budgetMs = 20000, limit = 50 } = {}) {
  const started = Number(new Date(now()));
  const outcomes = Object.fromEntries(INTAKE_OUTCOMES.map((key) => [key, 0]));
  let processed = 0;
  let failed = 0;
  let empty = false;
  while (Number(new Date(now())) - started < budgetMs) {
    const result = await call('fin_economic_mission_intake_next', { p_run: lease.run_id, p_lease: lease.lease_token });
    if (result === null) { empty = true; break; }
    if (!result || typeof result !== 'object' || !INTAKE_OUTCOMES.includes(result.outcome)) throw invalidResponse();
    outcomes[result.outcome] += 1;
    if (FAILED.has(result.outcome)) failed += 1; else processed += 1;
    if (processed + failed >= limit) break;
  }
  // Sem resposta vazia, orçamento ou limite interrompeu a leitura: pode haver backlog.
  const exhausted = !empty;
  return failed
    ? { status: 'failed', processed, failed, error_code: 'intake_partial_failure', outcomes, exhausted }
    : { status: 'succeeded', processed, failed: 0, error_code: null, outcomes, exhausted };
}
