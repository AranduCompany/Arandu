import test from 'node:test';
import assert from 'node:assert/strict';
import { planDivergenceMission } from '../../../lib/finance/economic-divergence-mission.mjs';

const item = { category: 'confirmed_difference', currency: 'BRL', difference: '100.00' };
const input = { organizationId: 'org', entityId: 'entity', asOf: '2026-12-16',
  thresholdAmount: '50.00', thresholdSource: 'política declarada', coverage: 'recorded_payments_vs_declared_schedule',
  result: { evidence_hash: 'a'.repeat(64), as_of: '2026-12-16', methodology: 'payment-divergence-v1', truncated: false, counts: { confirmed_difference: 1, explainable_difference: 0, insufficient_data: 0 }, items: [item] } };

test('diferença comprovada origina plano interno sem atribuir causa', () => {
  const plan = planDivergenceMission(input);
  assert.equal(plan.ok, true);
  assert.equal(plan.plan.kind, 'payment_divergence_review');
  assert.match(plan.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(plan.plan.proposal.decision, 'pending_human_approval');
  assert.match(plan.plan.limitations.join(' '), /não comprova cobrança indevida/);
});

test('aceita a evidência das duas versões da comparação e guarda qual foi; outra é recusada', () => {
  const plan = (methodology) => planDivergenceMission({ ...input, result: { ...input.result, methodology } });
  assert.deepEqual(['payment-divergence-v1', 'payment-divergence-v2'].map((id) => plan(id).plan.facts.methodology), ['payment-divergence-v1', 'payment-divergence-v2']);
  assert.equal(plan('payment-divergence-v3').reason, 'insufficient_data');
});

test('recusa dados incompletos, resultado truncado e limiar inválido', () => {
  for (const partial of [
    { coverage: 'unavailable' },
    { thresholdAmount: '0.00' },
    { result: { ...input.result, truncated: true } },
    { result: { ...input.result, counts: { confirmed_difference: 2 } } },
    { result: { ...input.result, items: [{ ...item, category: 'insufficient_data' }] } }
  ]) assert.equal(planDivergenceMission({ ...input, ...partial }).ok, false);
});

test('diferenças em moedas ou sinais distintos não são compensadas', () => {
  const result = { ...input.result, counts: { confirmed_difference: 2, explainable_difference: 0, insufficient_data: 0 },
    items: [item, { ...item, currency: 'USD', difference: '-100.00' }] };
  assert.equal(planDivergenceMission({ ...input, result }).reason, 'mixed_currency_materiality');
  const sameCurrency = { ...result, items: [item, { ...item, difference: '-100.00' }] };
  assert.equal(planDivergenceMission({ ...input, result: sameCurrency }).ok, true);
  assert.equal(planDivergenceMission({ ...input, result: sameCurrency, thresholdAmount: '101.00' }).reason, 'below_materiality');
});
