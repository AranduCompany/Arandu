import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDebtAlternatives, rateValue } from '../../../lib/finance/debt-alternatives.mjs';
import { projectDiServiceImpact } from '../../../lib/finance/di-impact.mjs';

const exposure = {
  classification: 'calculable_di_252', currency: 'BRL', facility_id: 'f1', contract_id: 'c1', contract_version: 1,
  balance: { outstanding: '1000000.00', as_of: '2026-12-20' },
  declared_terms: { di_convention: 'di_252_effective_multiplicative', di_percentage: 100, spread_pct_year: 3 }
};
const premises = { startDate: '2026-12-23', firstPaymentDate: '2027-01-10', termMonths: 24, system: 'sac', holidays: '2027-01-01,2027-02-08,2027-02-09', feesAmount: 0, graceMonths: 0, settlement: 'period_end', source: 'contrato' };
const project = (alternatives, extra = {}) => projectDebtAlternatives({ exposure, premises, asOf: '2026-12-23', annualDiPct: '14.15', alternatives, ...extra });
const one = (alternative, extra) => { const out = project([{ label: 'A', cost_brl: 0, ...alternative }], extra); assert.equal(out.ok, true, out.reason); return out; };
const n = Number;

test('manter é a mesma projeção que a leitura de impacto do CDI já mostra', () => {
  const out = one({ term_months: 36 });
  const impact = projectDiServiceImpact({ exposure, premises, baselineAnnualDiPct: '14.15', alternativeAnnualDiPct: '15.15' });
  assert.equal(out.current.payments_brl, impact.baseline.installments);
  assert.equal(out.current.interest_brl, impact.baseline.interest);
  assert.equal(out.current.first_payment_on, '2027-01-10');
  assert.equal(out.current.last_payment_on, '2028-12-10');
});

test('amortizar agora: caixa de hoje, parcela menor e menos juros; as contas fecham em centavos', () => {
  const out = one({ prepayment_brl: 400000, cost_brl: 5000.5 });
  const [a] = out.alternatives;
  assert.equal(a.balance_after_brl, '600000.00');
  assert.equal(a.upfront_brl, '405000.50');
  assert.deepEqual(a.changes, { prepayment_brl: '400000.00' });
  assert.ok(n(a.delta.first_payment_brl) < 0 && n(a.delta.interest_and_cost_brl) < 0);
  assert.equal((n(a.payments_brl) - n(a.interest_brl)).toFixed(2), '600000.00', 'o principal que resta é pago inteiro');
  assert.equal((n(a.upfront_brl) + n(a.payments_brl)).toFixed(2), a.outlay_brl);
  assert.equal((n(a.outlay_brl) - n(out.current.outlay_brl)).toFixed(2), a.delta.outlay_brl);
  // Em doze meses pesa mais no caixa, mesmo com parcela menor: a leitura mostra os dois lados.
  assert.ok(n(a.delta.next_12_months_brl) > 0);
});

test('alongar alivia o ano e aumenta os juros; o custo informado entra nos dois', () => {
  const [a] = one({ term_months: 48, cost_brl: 1000 }).alternatives;
  assert.ok(n(a.delta.next_12_months_brl) < 0 && n(a.delta.interest_and_cost_brl) > 0);
  assert.equal(a.payments_count, 48);
  assert.equal(a.delta.payments_count, 24);
  assert.equal(a.last_payment_on, '2030-12-10');
  const [free] = one({ term_months: 48 }).alternatives;
  assert.equal((n(a.interest_and_cost_brl) - n(free.interest_and_cost_brl)).toFixed(2), '1000.00');
});

test('taxa prefixada não depende do CDI; CDI com spread menor paga menos juros', () => {
  const low = project([{ label: 'Pre', cost_brl: 0, fixed_rate_pct_year: '15,5' }], { annualDiPct: '10' });
  const high = project([{ label: 'Pre', cost_brl: 0, fixed_rate_pct_year: '15,5' }], { annualDiPct: '18' });
  assert.equal(low.alternatives[0].payments_brl, high.alternatives[0].payments_brl);
  assert.notEqual(low.current.payments_brl, high.current.payments_brl);
  assert.deepEqual(low.alternatives[0].changes, { rate: { kind: 'fixed', annual_pct: '15.5' } });
  assert.ok(n(one({ spread_pct_year: 1.5 }).alternatives[0].delta.interest_and_cost_brl) < 0);
});

test('valor presente: descontar à própria taxa devolve o saldo; sem taxa declarada não existe', () => {
  const [a] = one({ fixed_rate_pct_year: '15.5' }, { discountPct: '15.5' }).alternatives;
  assert.ok(Math.abs(n(a.present_value_brl) - 1000000) < 1, a.present_value_brl);
  const plain = one({ term_months: 36 });
  assert.equal(plain.current.present_value_brl, null);
  assert.equal(plain.alternatives[0].delta.present_value_brl, null);
  assert.equal(project([{ label: 'A', cost_brl: 0, term_months: 36 }], { discountPct: 'x' }).reason, 'discount_invalid');
});

test('quitar zera o que vem depois; quitar junto com outra mudança é recusado', () => {
  const [a] = one({ prepayment_brl: 1000000, cost_brl: 20000 }).alternatives;
  assert.deepEqual([a.payments_brl, a.interest_brl, a.last_payment_on, a.payments_count, a.outlay_brl, a.next_12_months_brl], ['0.00', '0.00', null, 0, '1020000.00', '1020000.00']);
  assert.equal(a.delta.first_payment_brl, null, 'sem próxima parcela não há diferença de parcela');
  assert.equal(project([{ label: 'A', cost_brl: 0, prepayment_brl: 1000000, term_months: 12 }]).reason, 'payoff_with_other_changes');
});

test('agenda mensal cobre a união dos vencimentos e soma os pagamentos de cada estrutura', () => {
  const out = project([{ label: 'Curta', cost_brl: 0, term_months: 12 }, { label: 'Única', cost_brl: 0, system: 'bullet' }]);
  assert.equal(out.monthly.length, 24);
  const sum = (pick) => out.monthly.reduce((total, row) => total + Math.round(n(pick(row)) * 100), 0) / 100;
  assert.equal(sum((row) => row.current).toFixed(2), out.current.payments_brl);
  out.alternatives.forEach((item, index) => assert.equal(sum((row) => row.alternatives[index]).toFixed(2), item.payments_brl));
  assert.equal(out.alternatives[1].payments_count, 1);
  assert.equal(out.alternatives[1].first_payment_on, '2028-12-10');
  assert.equal(out.alternatives[1].delta.first_payment_brl, null, 'próximos pagamentos em meses diferentes não se comparam');
});

test('sem custo declarado, sem mudança ou fora do que a operação permite, não há número', () => {
  const reason = (alternative) => project([{ label: 'A', cost_brl: 0, ...alternative }]).reason;
  assert.equal(project([{ label: 'A', term_months: 36 }]).reason, 'cost_required', 'custo zero precisa ser dito');
  assert.equal(reason({}), 'alternative_without_change');
  assert.equal(reason({ term_months: 24, system: 'sac', spread_pct_year: '3,0' }), 'alternative_without_change', 'repetir o de hoje não é mudança');
  assert.equal(reason({ prepayment_brl: 1000000.01 }), 'prepayment_invalid');
  assert.equal(reason({ prepayment_brl: 10.005 }), 'prepayment_invalid');
  assert.equal(reason({ term_months: 121 }), 'term_invalid');
  assert.equal(reason({ system: 'americano' }), 'system_invalid');
  assert.equal(reason({ fixed_rate_pct_year: '12', spread_pct_year: '1' }), 'rate_invalid');
  assert.equal(project([]).reason, 'alternatives_invalid');
  assert.equal(projectDebtAlternatives({ exposure: { ...exposure, classification: 'candidate_incomplete' }, premises, asOf: '2026-12-23', annualDiPct: '14', alternatives: [] }).reason, 'operation_not_calculable');
  assert.equal(projectDebtAlternatives({ exposure, premises: null, asOf: '2026-12-23', annualDiPct: '14', alternatives: [] }).reason, 'schedule_unavailable');
  assert.equal(projectDebtAlternatives({ exposure, premises: { ...premises, startDate: '2027-01-05' }, asOf: '2026-12-23', annualDiPct: '14', alternatives: [] }).reason, 'schedule_not_at_cutoff');
  assert.equal(rateValue('2,5000'), '2.5');
  assert.equal(rateValue('101'), null);
});
