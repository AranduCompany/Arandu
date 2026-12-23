import test from 'node:test';
import assert from 'node:assert/strict';
import { missionTimeline, approvalComparison } from '../../../lib/finance/mission-timeline.mjs';

const formatDateTime = (v) => `[${v}]`;
test('cronologia: ordem, razões, efeito reaproveitado, autor do sistema e observações', () => {
  const rows = missionTimeline({ formatDateTime,
    followups: [{ seq: 1, observed_at: '2026-12-20T10:00:00Z', recorded_by: 'u2' }],
    events: [
      { event_type: 'mission_completed', happened_at: '2026-11-01T10:05:00Z', actor_id: 'u1', metadata: { reason: 'effect_verified' } },
      { event_type: 'mission_proposed', happened_at: '2026-11-01T09:00:00Z', actor_id: null, metadata: {} },
      { event_type: 'mission_approved', happened_at: '2026-11-01T10:00:00Z', actor_id: 'u1', metadata: { expires_at: '2026-11-01T14:00:00Z' } },
      { event_type: 'mission_effect_recorded', happened_at: '2026-11-01T10:05:00Z', actor_id: 'u1', metadata: { reconciled: true } }] });
  assert.deepEqual(rows.map((r) => r.title), ['Proposta registrada', 'Aprovada', 'Resultado verificado e missão concluída', 'Tarefa de revisão registrada', 'Observação registrada']);
  assert.equal(rows[0].automatic, true);
  assert.deepEqual(rows[1].details, ['Vale até [2026-11-01T14:00:00Z].']);
  assert.match(rows[3].details[0], /reaproveitada/);
});

test('comparação: vazia antes da aprovação, igual, divergente e bloqueada por leitura alterada', () => {
  assert.deepEqual(approvalComparison({ state: 'proposed', plan_hash: 'a' }), []);
  const base = { plan_hash: 'a', approved_plan_hash: 'a', reading_fingerprint: 'r' };
  assert.match(approvalComparison({ ...base, state: 'approved' })[1][1], /imediatamente antes de executar/);
  assert.match(approvalComparison({ ...base, state: 'approved', plan_hash: 'b' })[0][1], /difere do aprovado/);
  assert.match(approvalComparison({ ...base, state: 'completed', evidence: { reading_fingerprint: 'r' } })[1][1], /igual à aprovada/);
  assert.match(approvalComparison({ ...base, state: 'completed', evidence: {} })[1][1], /não consta/);
  assert.match(approvalComparison({ ...base, state: 'blocked', closed_reason: 'economic_context_changed' })[1][1], /bloqueada/);
  assert.match(approvalComparison({ ...base, state: 'expired', closed_reason: 'approval_expired' })[1][1], /Não chegou/);
});
