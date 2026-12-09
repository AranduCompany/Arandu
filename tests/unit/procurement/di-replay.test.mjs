import assert from 'node:assert/strict';
import test from 'node:test';
import { replayDi } from '../../../lib/finance/di-replay.mjs';

const capture = (collectedAt, valor) => ({ collectedAt, rows: [{ data: '02/01/2024', valor }] });
const early = capture('2024-01-03T12:00:00.000Z', '0.043739');
const late = capture('2024-01-03T18:00:00.000Z', '0.050005');
const input = { cutoff: '2024-01-03T15:00:00.000Z', expectedDates: ['2024-01-02', '2024-01-03'] };

test('replay ignora revisão coletada depois do corte e preserva lacunas', () => {
  const result = replayDi({ ...input, captures: [late, early, early] });
  assert.deepEqual(result.observations, [{ date: '2024-01-02', dailyRate: '0.00043739', observedAt: early.collectedAt }]);
  assert.deepEqual(result.missingDates, ['2024-01-03']);
  assert.equal(result.publicationHistory, 'unknown');
  assert.equal(replayDi({ ...input, cutoff: late.collectedAt, captures: [late, early] }).observations[0].dailyRate, '0.00050005');
});

test('replay recusa conflito entre valores coletados no mesmo instante', () => {
  assert.throws(() => replayDi({ ...input, captures: [early, capture(early.collectedAt, '0.05')] }), /conflitantes/);
});
