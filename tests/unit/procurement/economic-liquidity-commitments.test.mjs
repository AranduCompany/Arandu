import test from 'node:test';
import assert from 'node:assert/strict';
import { liquidityCommitments } from '../../../lib/finance/liquidity-commitments.mjs';

const asOf = '2026-12-14';
const ob = (due_on, o = {}) => ({ facility_id: 'f1', operation: 'Giro', currency: 'BRL', due_on, nature: 'declared', principal: null, interest: null, monetary_correction: null, ...o });
const obligations = [
  ob('2027-01-15', { principal: '1000.00' }), ob('2027-02-15', { principal: '1000.00', interest: '100.00', nature: 'projected' }),
  ob('2027-02-20', { principal: '500.00' }), ob('2027-03-15', { principal: '3000.00' }), ob('2026-11-15', { principal: '9.00' }), ob('2028-06-15', { principal: '9.00' }),
  ob('2027-01-20', { currency: 'USD', principal: '77.00' })
];
const sumBps = (r) => r.share_of_known_in_top_3_bps;

test('mensal, por moeda, sem somar moedas; passado e fora do horizonte excluídos', () => {
  const r = liquidityCommitments({ asOf, horizonMonths: 6, obligations });
  assert.equal(r.ok, true);
  const brl = r.by_currency.find((c) => c.currency === 'BRL'), usd = r.by_currency.find((c) => c.currency === 'USD');
  assert.equal(brl.known_total, '5600.00');
  assert.equal(usd.known_total, '77.00');
  assert.deepEqual(r.excluded, { invalid: 0, outside_horizon: 1, past: 1 });
  const feb = brl.by_month.find((m) => m.month === '2027-02');
  assert.equal(feb.known_total, '1600.00');
  assert.equal(feb.components.interest.total, '100.00');
  assert.equal(feb.components.interest.entries_without_component, 1);
  assert.equal(feb.complete, false);
  assert.deepEqual(feb.natures, { declared: 1, projected: 1 });
});

test('concentração: meses de pico e participação sobre o total conhecido', () => {
  const brl = liquidityCommitments({ asOf, horizonMonths: 6, obligations }).by_currency.find((c) => c.currency === 'BRL');
  assert.deepEqual(brl.peak_months.map((p) => p.month), ['2027-03', '2027-02', '2027-01']);
  assert.equal(brl.peak_months[0].share_bps, 5357);
  assert.equal(sumBps({ share_of_known_in_top_3_bps: brl.share_of_known_in_top_3_bps }), 10000);
});

test('limite contratado nunca vira disponibilidade; sem caixa não há saldo nem déficit', () => {
  const brl = liquidityCommitments({ asOf, obligations }).by_currency[0];
  assert.equal(brl.credit_availability, 'not_assessed');
  assert.equal(brl.cash_position.status, 'not_computable');
  assert.ok(brl.cash_position.reasons.some((x) => /caixa disponível não declarado/.test(x)));
  assert.ok(!('path' in brl.cash_position));
});

test('saldo só com caixa, entradas e compromissos completos; senão cada lacuna é nomeada', () => {
  const complete = [ob('2027-01-15', { principal: '1000.00', interest: '100.00', monetary_correction: '0.00' }), ob('2027-02-15', { principal: '2000.00', interest: '100.00', monetary_correction: '0.00' })];
  const cash = { currency: 'BRL', amount: '1500.00', as_of: '2026-12-10', source: 'Extrato bancário sintético DEMO' };
  const inflows = ['2026-12', '2027-01', '2027-02'].map((month) => ({ currency: 'BRL', month, amount: month === '2026-12' ? '0.00' : '500.00', source: 'Recebimentos declarados DEMO' }));
  const ok = liquidityCommitments({ asOf, horizonMonths: 3, obligations: complete, declaredCash: cash, declaredInflows: inflows }).by_currency[0].cash_position;
  assert.equal(ok.status, 'computed_from_declared_premises');
  assert.deepEqual(ok.path.map((p) => p.balance), ['1500.00', '900.00', '-700.00']);
  assert.equal(ok.first_negative_month, '2027-02');
  assert.match(ok.note, /não é previsão/);
  const noInflow = liquidityCommitments({ asOf, horizonMonths: 3, obligations: complete, declaredCash: cash, declaredInflows: inflows.slice(0, 2) }).by_currency[0].cash_position;
  assert.equal(noInflow.status, 'not_computable');
  assert.ok(noInflow.reasons.some((x) => /entradas não declaradas/.test(x)));
  const partial = liquidityCommitments({ asOf, horizonMonths: 3, obligations: [ob('2027-01-15', { principal: '1.00' })], declaredCash: cash, declaredInflows: inflows }).by_currency[0].cash_position;
  assert.ok(partial.reasons.some((x) => /incompletos/.test(x)));
  const future = liquidityCommitments({ asOf, horizonMonths: 3, obligations: complete, declaredCash: { ...cash, as_of: '2027-01-01' }, declaredInflows: inflows }).by_currency[0].cash_position;
  assert.ok(future.reasons.some((x) => /posterior ao corte/.test(x)));
  const noSource = liquidityCommitments({ asOf, horizonMonths: 3, obligations: complete, declaredCash: { ...cash, source: 'x' }, declaredInflows: inflows }).by_currency[0].cash_position;
  assert.equal(noSource.status, 'not_computable');
});

test('entradas inválidas, valores malformados e horizonte inválido são recusados', () => {
  assert.equal(liquidityCommitments({ asOf: 'x' }).reason, 'invalid_as_of');
  assert.equal(liquidityCommitments({ asOf, horizonMonths: 0 }).reason, 'invalid_horizon');
  const r = liquidityCommitments({ asOf, obligations: [ob('2027-01-15', { principal: '10,5' }), ob('2027-01-15', { nature: 'palpite', principal: '1.00' })] });
  assert.equal(r.excluded.invalid, 2);
  assert.equal(r.by_currency.length, 0);
});
