import test from 'node:test';
import assert from 'node:assert/strict';
import { dueRows, monthDues, tightMonthLabel, tightMonths } from '../../../lib/finance/liquidity-month-dues.mjs';

const months = [{ month: '2027-01', known_total: null }, { month: '2027-02', known_total: '120.50' }, { month: '2027-03', known_total: '300.00' }, { month: '2027-04', known_total: '300.00' }];
const op = (id, flows) => ({ facility_id: id, operation: `Operação ${id}`, flows: flows.map(([due_on, principal, interest]) => ({ due_on, principal, interest })) });
const operations = [op('a', [['2027-02-10', 10000n, 2050n], ['2027-03-10', 5000n, 1000n]]), op('b', [['2027-03-05', 20000n, 4000n], ['2027-04-05', 30000n, 0n]])];
const at = (lowest) => ({ lowest: { month: lowest, balance: '1.00' } });
const run = (input = {}) => monthDues({ asOf: '2027-01-15', months, position: at('2027-02'), operations, ...input });

test('dois meses: o do menor saldo e o que mais leva caixa; quando são o mesmo, um só; sem saldo, só o mais pesado', () => {
  assert.deepEqual(tightMonths({ months, position: at('2027-02') }), [{ month: '2027-02', lowest_balance: true, heaviest: false }, { month: '2027-03', lowest_balance: false, heaviest: true, as_heavy: 1 }]);
  assert.deepEqual(tightMonths({ months, position: at('2027-03') }), [{ month: '2027-03', lowest_balance: true, heaviest: true, as_heavy: 1 }]);
  assert.deepEqual(tightMonths({ months, position: { status: 'not_computable' } }).map((row) => row.month), ['2027-03'], 'empate fica com o primeiro mês');
  assert.deepEqual(tightMonths({ months: months.slice(0, 1), position: {} }), []);
  assert.deepEqual([{ lowest_balance: true, heaviest: true }, { lowest_balance: true }, { heaviest: true }].map(tightMonthLabel), ['menor saldo e mês mais pesado', 'menor saldo', 'mês mais pesado']);
  // Com parcelas iguais nenhum mês é "o" mais pesado, e a tela diz.
  assert.equal(tightMonthLabel({ heaviest: true, as_heavy: 9 }), 'mês mais pesado, igual a outros 9 meses');
  assert.equal(tightMonthLabel({ lowest_balance: true, heaviest: true, as_heavy: 1 }), 'menor saldo e mês mais pesado, igual a outro mês');
});

test('cada mês é aberto por operação, da maior para a menor, e fecha com o total do plano', () => {
  const [low, heavy] = run();
  assert.deepEqual([low.total, low.operations], ['120.50', [{ facility_id: 'a', operation: 'Operação a', principal: '100.00', interest: '20.50', total: '120.50' }]]);
  assert.deepEqual(heavy.operations.map((row) => [row.facility_id, row.total]), [['b', '240.00'], ['a', '60.00']]);
});

test('total que não fecha com o plano não é mostrado', () => {
  assert.deepEqual(run({ operations: operations.slice(0, 1) }).map((row) => row.month), ['2027-02']);
});

test('parcela com data até o corte fica fora, como no plano, e mês sem dívida é dito como vazio', () => {
  const early = [...operations, op('c', [['2027-01-10', 9999n, 0n]])];
  assert.deepEqual(run({ operations: early, position: at('2027-01') })[0], { month: '2027-01', lowest_balance: true, heaviest: false, total: '0.00', other_interest: null, operations: [] });
});

test('juros que ninguém calculou continuam desconhecidos; o valor mensal da pessoa entra à parte e só quando há operação sem juros', () => {
  const unknown = [op('a', [['2027-02-10', 12050n, null]])], only = months.slice(0, 2);
  assert.deepEqual(run({ months: only, operations: unknown })[0].operations[0], { facility_id: 'a', operation: 'Operação a', principal: '120.50', interest: null, total: '120.50' });
  const [informed] = run({ months: [months[0], { month: '2027-02', known_total: '150.50' }], operations: unknown, otherInterestMonthly: '30.00' });
  assert.deepEqual([informed.other_interest, informed.total, informed.operations[0].interest], ['30.00', '150.50', null]);
  assert.equal(run({ otherInterestMonthly: '30.00' })[0].other_interest, null);
  // Corte no último dia do mês: os juros daquele mês já saíram do caixa declarado.
  assert.deepEqual(run({ asOf: '2027-01-31', months: [months[0], { month: '2027-02', known_total: '150.50' }], position: at('2027-01'), operations: unknown, otherInterestMonthly: '30.00' }).map((row) => [row.month, row.total]), [['2027-01', '0.00'], ['2027-02', '150.50']]);
});

test('lista longa: as maiores aparecem, as outras somam em uma linha, e a parte de cada uma é do total do mês', () => {
  const many = Array.from({ length: 7 }, (_, i) => op(String(i), [['2027-02-10', BigInt(1000 * (7 - i)), 0n]]));
  const [tight] = run({ months: [months[0], { month: '2027-02', known_total: '280.00' }], operations: many });
  const view = dueRows(tight);
  assert.deepEqual(view.operations.map((row) => row.share), [25, 21, 18, 14, 11]);
  assert.deepEqual([view.others, view.other_share], [{ count: 2, total: '30.00' }, null]);
  assert.equal(dueRows({ operations: [], other_interest: null, total: '0.00' }).others, null);
});
