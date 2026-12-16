import test from 'node:test';
import assert from 'node:assert/strict';
import { realizedPaymentsAnalysis } from '../../../lib/finance/realized-payments.mjs';
import { financialPerformance } from '../../../lib/finance/financial-performance.mjs';

const F1 = 'f1', F2 = 'f2';
const facilities = [{ id: F1, name: 'Giro CDI', provider_id: 'p1', currency: 'BRL', indexer: 'cdi' }, { id: F2, name: 'Prefixado', provider_id: 'p1', currency: 'BRL', indexer: 'pre' }];
let n = 0;
const pay = (facility_id, competence, extra) => ({ id: `p${++n}`, facility_id, entry_kind: 'payment', competence, paid_on: competence.replace(/-01$/, '-15'), currency: 'BRL', verification_status: 'verified', ...extra });
const analyse = (payments, from, to) => realizedPaymentsAnalysis({ payments, facilities, from, to, asOf: to });
const payments = [
  pay(F1, '2026-01-01', { principal_amount: '1000.00', interest_amount: '100.00' }),
  pay(F2, '2026-02-01', { principal_amount: '500.00', interest_amount: '50.00' }),
  pay(F1, '2026-07-01', { principal_amount: '1000.00', interest_amount: '130.00' }),
  pay(F2, '2026-08-01', { principal_amount: '500.00', interest_amount: '40.00' })
];
const prev = analyse(payments, '2026-01-01', '2026-06-30');
const cur = analyse(payments, '2026-07-01', '2026-12-31');

test('variação do custo pago por componente, principal fora do custo', () => {
  const r = financialPerformance({ current: cur, previous: prev });
  assert.equal(r.ok, true);
  const c = r.by_currency[0];
  const interest = c.cost_components.find((x) => x.component === 'interest');
  assert.equal(interest.current, '170.00');
  assert.equal(interest.previous, '150.00');
  assert.equal(interest.comparison.delta, '20.00');
  assert.equal(interest.comparison.delta_pct, '13.3');
  assert.equal(c.cost_informed_total, '170.00');
  assert.equal(c.principal_amortized.total, '1500.00');
  assert.notEqual(c.cost_informed_total, '1670.00');
  const byOp = Object.fromEntries(interest.comparison.contribution_by_operation.map((o) => [o.operation, o.delta]));
  assert.deepEqual(byOp, { 'Giro CDI': '30.00', Prefixado: '-10.00' });
  assert.equal(r.drivers_not_inferred, true);
});

test('componente ausente nunca vira zero e bloqueia a comparação', () => {
  const r = financialPerformance({ current: cur, previous: prev });
  const fees = r.by_currency[0].cost_components.find((x) => x.component === 'fees');
  assert.equal(fees.current, null);
  assert.equal(fees.comparison.status, 'not_comparable');
  assert.equal(r.by_currency[0].cost_complete, false);
  assert.ok(r.notes.some((x) => /não é zero/.test(x)));
});

test('lançamento sem juros numa janela impede variação de juros', () => {
  const gap = [...payments, pay(F1, '2026-09-01', { principal_amount: '10.00' })];
  const r = financialPerformance({ current: analyse(gap, '2026-07-01', '2026-12-31'), previous: prev });
  const interest = r.by_currency[0].cost_components.find((x) => x.component === 'interest');
  assert.equal(interest.comparison.status, 'not_comparable');
  assert.match(interest.comparison.reason, /sem este componente/);
});

test('operação presente em só uma janela não tem contribuição comparável', () => {
  const only = payments.filter((p) => p.facility_id === F1 || p.competence < '2026-02-01');
  const r = financialPerformance({ current: analyse(only, '2026-07-01', '2026-12-31'), previous: prev });
  const comparison = r.by_currency[0].cost_components.find((x) => x.component === 'interest').comparison;
  assert.equal(comparison.status, 'not_comparable');
  assert.match(comparison.reason, /composição/);
  assert.equal(comparison.contribution_by_operation.find((o) => o.operation === 'Prefixado').status, 'not_comparable');
  assert.equal(comparison.delta, undefined);
});

test('janelas sobrepostas ou de duração diferente são recusadas', () => {
  assert.equal(financialPerformance({ current: cur, previous: cur }).reason, 'windows_overlap');
  assert.equal(financialPerformance({ current: cur, previous: analyse(payments, '2026-04-01', '2026-06-30') }).reason, 'windows_differ_in_length');
  assert.equal(financialPerformance({ current: { ok: false } }).reason, 'invalid_current_window');
});

test('sem janela anterior só descreve o realizado; moedas nunca se somam', () => {
  const usd = [...payments, { ...pay(F1, '2026-07-01', { interest_amount: '9.00' }), currency: 'USD' }];
  const r = financialPerformance({ current: analyse(usd, '2026-07-01', '2026-12-31') });
  assert.equal(r.previous_window, null);
  assert.ok(r.by_currency[0].cost_components.every((x) => !('comparison' in x)));
  assert.equal(r.by_currency.find((c) => c.currency === 'BRL').cost_informed_total, '170.00');
});


test('valores iguais não tornam comparáveis operações diferentes', () => {
  const one = analyse([pay(F1, '2026-07-01', { interest_amount: '50.00' })], '2026-07-01', '2026-12-31');
  const another = analyse([pay(F2, '2026-02-01', { interest_amount: '50.00' })], '2026-01-01', '2026-06-30');
  const row = financialPerformance({ current: one, previous: another }).by_currency[0].cost_components.find(x => x.component === 'interest');
  assert.equal(row.current, '50.00'); assert.equal(row.previous, '50.00');
  assert.equal(row.comparison.status, 'not_comparable');
  assert.equal(row.comparison.delta, undefined);
});

test('identidade de operação ausente ou duplicada não comprova a composição', () => {
  for (const by_operation of [
    [...cur.by_currency[0].by_operation, cur.by_currency[0].by_operation[0]],
    cur.by_currency[0].by_operation.map((o, i) => i ? o : { ...o, facility_id: null })
  ]) {
    const changed = { ...cur, by_currency: [{ ...cur.by_currency[0], by_operation }] };
    const row = financialPerformance({ current: changed, previous: prev }).by_currency[0].cost_components.find(x => x.component === 'interest');
    assert.equal(row.comparison.status, 'not_comparable');
    assert.equal(row.comparison.delta, undefined);
  }
});
