// Motor de missões econômicas (Frente A): drena a fila de eventos materiais do monitor DI.
// O servidor informa só a lease do job; evento, política, captura e plano são lidos e
// validados no banco (fin_economic_mission_intake_next). Propor não autoriza nada.
import { invalidResponse } from './operational-resilience.mjs';

export const INTAKE_OUTCOMES = Object.freeze(['proposed', 'duplicate', 'deferred', 'skipped_policy_inactive',
  'skipped_policy_changed', 'skipped_policy_revoked', 'rejected_evidence']);

export async function drainMissionIntake(call, lease, { now = () => Date.now(), budgetMs = 20000, limit = 50 } = {}) {
  const started = Number(new Date(now()));
  const outcomes = Object.fromEntries(INTAKE_OUTCOMES.map((key) => [key, 0]));
  let processed = 0;
  while (processed < limit && Number(new Date(now())) - started < budgetMs) {
    const result = await call('fin_economic_mission_intake_next', { p_run: lease.run_id, p_lease: lease.lease_token });
    if (result === null) break;
    if (!result || typeof result !== 'object' || !INTAKE_OUTCOMES.includes(result.outcome)) throw invalidResponse();
    outcomes[result.outcome] += 1;
    processed += 1;
  }
  return { status: 'succeeded', processed, failed: 0, error_code: null, outcomes, exhausted: processed >= limit };
}
