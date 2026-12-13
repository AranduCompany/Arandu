import test from 'node:test';
import assert from 'node:assert/strict';
import { drainMissionIntake } from '../../../lib/finance/economic-mission-intake.mjs';

const lease = { run_id: 'run', lease_token: 'token' };

test('drena a fila só com a lease e conta cada desfecho', async () => {
  const queue = [{ outcome: 'proposed' }, { outcome: 'duplicate' }, { outcome: 'rejected_evidence' }, null];
  const calls = [];
  const result = await drainMissionIntake(async (name, args) => { calls.push([name, args]); return queue.shift(); }, lease);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.processed, 3);
  assert.deepEqual([result.outcomes.proposed, result.outcomes.duplicate, result.outcomes.rejected_evidence], [1, 1, 1]);
  assert.ok(calls.every(([name, args]) => name === 'fin_economic_mission_intake_next'
    && JSON.stringify(args) === JSON.stringify({ p_run: 'run', p_lease: 'token' })), 'nenhum dado do evento vem do servidor de aplicação');
});

test('respeita limite e orçamento de tempo', async () => {
  const limited = await drainMissionIntake(async () => ({ outcome: 'proposed' }), lease, { limit: 2 });
  assert.equal(limited.processed, 2);
  assert.equal(limited.exhausted, true);
  let t = 0;
  const timed = await drainMissionIntake(async () => ({ outcome: 'proposed' }), lease, { now: () => (t += 10000), budgetMs: 25000 });
  assert.ok(timed.processed < 3);
});

test('resposta inesperada do banco falha fechado', async () => {
  await assert.rejects(drainMissionIntake(async () => ({ outcome: 'approved' }), lease));
  await assert.rejects(drainMissionIntake(async () => true, lease));
});
