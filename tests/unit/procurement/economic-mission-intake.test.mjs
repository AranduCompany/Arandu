import test from 'node:test';
import assert from 'node:assert/strict';
import { drainMissionIntake } from '../../../lib/finance/economic-mission-intake.mjs';

const lease = { run_id: 'run', lease_token: 'token' };

test('drena a fila só com a lease e conta cada desfecho', async () => {
  const queue = [{ outcome: 'proposed' }, { outcome: 'duplicate' }, { outcome: 'rejected_evidence' }, null];
  const calls = [];
  const result = await drainMissionIntake(async (name, args) => { calls.push([name, args]); return queue.shift(); }, lease);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.exhausted, false);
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
  assert.equal(timed.exhausted, true, 'limite de tempo deixa a existência de mais eventos desconhecida');
});

test('resposta inesperada do banco falha fechado', async () => {
  await assert.rejects(drainMissionIntake(async () => ({ outcome: 'approved' }), lease));
  await assert.rejects(drainMissionIntake(async () => true, lease));
});

test('evento com falha não interrompe a drenagem e marca a execução como falha parcial', async () => {
  const queue = [{ outcome: 'failed' }, { outcome: 'proposed' }, { outcome: 'dead' }, { outcome: 'skipped_not_authorized' }, null];
  const result = await drainMissionIntake(async () => queue.shift(), lease);
  assert.equal(result.status, 'failed');
  assert.equal(result.error_code, 'intake_partial_failure');
  assert.equal(result.processed, 2);
  assert.equal(result.failed, 2);
  assert.deepEqual([result.outcomes.failed, result.outcomes.dead, result.outcomes.skipped_not_authorized], [1, 1, 1]);
});
