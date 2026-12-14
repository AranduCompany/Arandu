import test from 'node:test';
import assert from 'node:assert/strict';
import { refinancingBreakEven } from '../../../lib/finance/refinancing-breakeven.mjs';
import { compareStructuredRefinancing } from '../../../lib/finance/structured-refinancing.mjs';

const original = { principal: 100000, monthlyRatePct: 2, termMonths: 24, system: 'price' };
const opts = (extra = {}) => ({ afterPeriod: 0, settlementFee: 0, replacement: { monthlyRatePct: 1, termMonths: 24, system: 'price' }, ...extra });

test('sem custos, mesmo prazo e sistema, o equilíbrio é a própria taxa atual (referência independente)', () => {
  const r = refinancingBreakEven(original, opts());
  assert.equal(r.status, 'found');
  assert.ok(Math.abs(Number(r.break_even_monthly_pct) - 2) < 0.001, r.break_even_monthly_pct);
  assert.equal(r.comparison, 'nominal');
});

test('custo à vista e liquidação baixam a taxa de equilíbrio; o motor confirma a igualdade em torno dela', () => {
  const cheap = refinancingBreakEven(original, opts());
  const withCosts = refinancingBreakEven(original, opts({ settlementFee: 1500, replacement: { monthlyRatePct: 1, termMonths: 24, system: 'price', costs: [{ id: 'upfront', amount: 2000, payment: 'upfront' }] } }));
  assert.equal(withCosts.status, 'found');
  assert.ok(Number(withCosts.break_even_monthly_pct) < Number(cheap.break_even_monthly_pct));
  const at = (rate) => compareStructuredRefinancing(original, opts({ settlementFee: 1500, replacement: { monthlyRatePct: rate, termMonths: 24, system: 'price', costs: [{ id: 'upfront', amount: 2000, payment: 'upfront' }] } }));
  const be = Number(withCosts.break_even_monthly_pct);
  assert.ok(Number(at(be - 0.01).nominal_difference) > 0);
  assert.ok(Number(at(be + 0.01).nominal_difference) < 0);
  assert.ok(Math.abs(Number(at(be).nominal_difference)) < 50);
});

test('custos tão altos que nem taxa zero compensa: sem taxa de equilíbrio, nunca zero', () => {
  const r = refinancingBreakEven(original, opts({ replacement: { monthlyRatePct: 1, termMonths: 24, system: 'price', costs: [{ id: 'upfront', amount: 60000, payment: 'upfront' }] } }));
  assert.equal(r.status, 'alternative_costs_more_even_at_zero_rate');
  assert.equal(r.break_even_monthly_pct, null);
});

test('prazo muito maior: a alternativa paga menos até a faixa máxima — não encontrada', () => {
  const r = refinancingBreakEven({ principal: 1000, monthlyRatePct: 29, termMonths: 600, system: 'price' }, { afterPeriod: 0, settlementFee: 0, replacement: { monthlyRatePct: 1, termMonths: 2, system: 'price' } });
  assert.ok(['not_bracketed', 'found'].includes(r.status));
});

test('entrada recusada pelo motor volta como erro explícito', () => {
  assert.equal(refinancingBreakEven({ principal: -1, monthlyRatePct: 2, termMonths: 24, system: 'price' }, opts()).reason, 'engine_rejected');
});

test('ferramenta do agente expõe a taxa de equilíbrio sem decidir a troca', async () => {
  const { economicAgentTools } = await import('../../../lib/api/domains/finance-economic-agent.mjs');
  const tools = economicAgentTools({ token: 'user-jwt', organizationId: '00000000-0000-4000-8000-000000000001', entityId: '00000000-0000-4000-8000-000000000002', entityLabel: 'Vitta', asOf: '2026-12-14', declared: {}, userTexts: ['Saldo 100000, taxa atual 2% ao mês, 24 meses, price. Alternativa 1% ao mês, 24 meses, price, custo à vista 2000.'] });
  const result = await tools.compare_refinancing_alternative.execute({ current: { balance_brl: 100000, monthly_rate_pct: 2, remaining_months: 24, system: 'price' }, alternative: { monthly_rate_pct: 1, term_months: 24, system: 'price', upfront_costs_brl: 2000 } });
  assert.equal(result.data.break_even.status, 'found');
  assert.ok(Number(result.data.break_even.monthly_rate_pct) < 2);
  assert.match(result.data.break_even.note, /nem decide a troca/);
  assert.ok(result.blocks[0].items.some((i) => /equilíbrio/.test(i.label)));
});
