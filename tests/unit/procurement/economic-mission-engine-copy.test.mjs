import test from 'node:test';
import assert from 'node:assert/strict';
import { missionOrigin, missionPriority, missionStages, closedReasonText, executeReasonText, missionActions } from '../../../lib/finance/economic-mission-copy.mjs';
import { sortDecisionQueue } from '../../../lib/api/domains/finance-economic-missions.mjs';

const policyMission = { origin_kind: 'policy', source_event_id: 'e', proposed_by: null, proposed_at: '2026-12-01T00:00:00Z', state: 'proposed',
  plan: { estimates: {}, proposal: {} }, priority: { tier: 'alta', materiality_multiple: '100.00', horizon_months: 12, material_exposures: 1, exposures: 1, coverage_gaps: 0 } };

test('origem automática é distinta da manual e nunca tem autor humano', () => {
  assert.equal(missionOrigin(policyMission).automatic, true);
  assert.match(missionOrigin(policyMission).detail, /não autoriza/);
  assert.equal(missionOrigin({ origin_kind: 'user' }).automatic, false);
  // Sem autor humano: qualquer aprovador pode decidir; o sistema não aparece como aprovador.
  assert.equal(missionActions(policyMission, { id: 'u', role: 'finance_manager' }).approve, true);
  assert.equal(missionActions(policyMission, { id: 'u', role: 'viewer' }).approve, false);
});

test('etapas distintas: proposta não é aprovação, aprovação não é efeito, efeito não é verificação', () => {
  const stages = (m) => Object.fromEntries(missionStages(m).map((s) => [s.key, s.done]));
  assert.deepEqual(stages(policyMission), { detected: true, estimated: true, recommended: true, proposed: true, approved: false, executed: false, verified: false });
  const approved = { ...policyMission, state: 'approved', approved_plan_hash: 'h', decided_at: 'x' };
  assert.equal(stages(approved).approved, true);
  assert.equal(stages(approved).executed, false);
  const executed = { ...approved, state: 'verifying', task_id: 't' };
  assert.equal(stages(executed).executed, true);
  assert.equal(stages(executed).verified, false);
  assert.equal(stages({ ...executed, state: 'completed', evidence: {} }).verified, true);
  assert.equal(missionStages(policyMission).length, 7);
});

test('prioridade explica fatores sem nota composta', () => {
  const p = missionPriority(policyMission);
  assert.equal(p.label, 'Prioridade alta');
  assert.equal(p.multiple, '100,00');
  assert.equal(missionPriority({ priority: { tier: 'inventada' } }), null);
});

test('motivos novos têm texto, sem enum na tela', () => {
  for (const reason of ['superseded_by_new_event', 'policy_revoked', 'policy_changed_after_proposal']) {
    assert.doesNotMatch(closedReasonText(reason), /_/);
  }
  assert.match(executeReasonText('policy_revoked'), /administrador/);
});

test('fila ordenada por faixa, depois magnitude, depois antiguidade', () => {
  const rows = [
    { id: 'base', priority: { tier: 'base', impact_cents: '999999' }, created_at: '2026-01-01' },
    { id: 'alta-menor', priority: { tier: 'alta', impact_cents: '10000' }, created_at: '2026-01-01' },
    { id: 'alta-maior', priority: { tier: 'alta', impact_cents: '90000' }, created_at: '2026-01-02' },
    { id: 'manual', materiality: { estimated_magnitude: '5000.00' }, created_at: '2026-01-01' },
    { id: 'media', priority: { tier: 'media', impact_cents: '1' }, created_at: '2026-01-03' }
  ];
  assert.deepEqual(sortDecisionQueue(rows).map((r) => r.id), ['alta-maior', 'alta-menor', 'media', 'base', 'manual']);
});

test('autorização de propostas: desligada por padrão, só permite propor', async () => {
  const { proposalAuthorizationText, closedReasonText, executeReasonText } = await import('../../../lib/finance/economic-mission-copy.mjs');
  assert.equal(proposalAuthorizationText(null).enabled, false);
  assert.equal(proposalAuthorizationText({ enabled: false }).enabled, false);
  assert.match(proposalAuthorizationText({ enabled: true }).detail, /só propor/);
  assert.match(closedReasonText('proposal_authorization_revoked'), /revogada/);
  assert.equal(executeReasonText('proposal_authorization_revoked'), closedReasonText('proposal_authorization_revoked'));
});
