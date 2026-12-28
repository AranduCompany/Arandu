import test from 'node:test';
import assert from 'node:assert/strict';
import { shapedImpactSignature } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { exposureReasonText } from '../../../lib/finance/economic-impact-copy.mjs';

const shaped = (exposures, coverage = { eligible_exposures: exposures.length, eligible_outstanding_brl: 'R$ 2.000,00' }) => ({
  calculation: { status: 'calculated' }, baseline: { window: '2026-11-17 a 2026-12-15', annual_di: '13,42% a.a.' }, alternative: { annual_di: '14,42% a.a.' },
  totals: { delta_installments_brl: 'R$ 200,00', horizon_months: 12 }, coverage, exposures, pending_exposures: []
});
const op = (contract_id, outstanding_brl, delta_installments_brl) => ({ contract_id, outstanding_brl, delta_installments_brl, horizon_months: 12, premises_origin: 'contrato', operation: 'Nome' });

test('mesmo total, composição diferente: assinaturas diferentes', () => {
  const a = shaped([op('c1', 'R$ 1.000,00', 'R$ 100,00'), op('c2', 'R$ 1.000,00', 'R$ 100,00')]);
  const b = shaped([op('c1', 'R$ 1.500,00', 'R$ 150,00'), op('c3', 'R$ 500,00', 'R$ 50,00')]);
  assert.notEqual(shapedImpactSignature(a), shapedImpactSignature(b));
});

test('ordem de chaves do jsonb, nome da operação e instante de coleta não mudam a assinatura', () => {
  const a = shaped([op('c1', 'R$ 1.000,00', 'R$ 100,00')]);
  const b = { ...a, baseline: { ...a.baseline, collected_at: '2026-12-15T10:00:00Z' }, totals: { horizon_months: 12, delta_installments_brl: 'R$ 200,00' },
    coverage: { eligible_outstanding_brl: 'R$ 2.000,00', eligible_exposures: 1 }, exposures: [{ ...a.exposures[0], operation: 'Outro nome' }] };
  assert.equal(shapedImpactSignature(a), shapedImpactSignature(b));
});

test('pendência nova muda a assinatura mesmo sem mudar o total', () => {
  const a = shaped([op('c1', 'R$ 1.000,00', 'R$ 100,00')]);
  assert.notEqual(shapedImpactSignature(a), shapedImpactSignature({ ...a, pending_exposures: [{ status: 'incompleta', reason: 'sem cronograma' }] }));
});

test('a mesma pendência gravada antes de o saldo antigo ter nome próprio não vira mudança', () => {
  const at = (reason) => ({ ...shaped([op('c1', 'R$ 1.000,00', 'R$ 100,00')]), pending_exposures: [{ status: 'incompleta', reason: exposureReasonText(reason) }] });
  assert.equal(shapedImpactSignature(at('balance_behind_schedule')), shapedImpactSignature(at('schedule_premises_missing')));
  assert.notEqual(shapedImpactSignature(at('balance_behind_schedule')), shapedImpactSignature(at('contract_terms_incomplete')));
});
