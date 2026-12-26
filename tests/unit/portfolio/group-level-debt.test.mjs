import test from 'node:test';
import assert from 'node:assert/strict';
import { groupLevelDebt, groupLevelText } from '../../../lib/finance/group-level-debt.mjs';

const op = (currency, outstanding, more = {}) => ({ status: 'active', currency, balance: outstanding === null ? null : { outstanding }, ...more });

test('dívida do grupo: soma por moeda, conta o que não tem saldo e ignora a encerrada', () => {
  const debt = groupLevelDebt([op('BRL', '6000000.00'), op('BRL', '0.10'), op('USD', '250000.00'), op('BRL', null), op('BRL', '9.00', { balance: { outstanding: '9.00', conflict: true } }), op('BRL', '1.00', { status: 'closed' })]);
  assert.deepEqual(debt, { operations: 5, without_balance: 2, totals: [{ currency: 'BRL', outstanding: '6000000.10' }, { currency: 'USD', outstanding: '250000.00' }] });
  assert.equal(groupLevelText(debt), '5 operações no nível do grupo, sem uma empresa específica, ficam fora desta leitura: R$ 6.000.000,10 e US$ 250.000,00 de saldo; 2 sem saldo registrado.');
});

test('sem saldo conhecido não vira zero, e sem operação não há aviso', () => {
  const debt = groupLevelDebt([op('BRL', null)]);
  assert.deepEqual(debt.totals, []);
  assert.equal(groupLevelText(debt), '1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: sem saldo registrado.');
  assert.equal(groupLevelDebt([]), null);
  assert.equal(groupLevelDebt([op('BRL', '1.00', { status: 'closed' })]), null);
  assert.equal(groupLevelText(null), null);
});
