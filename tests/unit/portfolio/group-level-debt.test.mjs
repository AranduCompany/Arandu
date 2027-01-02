import test from 'node:test';
import assert from 'node:assert/strict';
import { groupLevelDebt, groupLevelPayments, groupLevelPaymentsText, groupLevelText } from '../../../lib/finance/group-level-debt.mjs';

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

test('pagamentos do grupo: por moeda, sem componente não vira zero, e fonte que falha é dita', () => {
  const row = (currency, more) => ({ currency, entries: 2, cost_total: '1500.00', principal_paid: null, components: [], ...more });
  const level = groupLevelPayments({ currencies: [row('BRL'), row('USD', { entries: 1, cost_total: null, principal_paid: '900.00' }), row('EUR', { entries: 0 })], fees: { by_currency: [{ currency: 'BRL', count: 1, total: '80.00' }] } });
  assert.deepEqual(level.payments.map((x) => x.currency), ['BRL', 'USD'], 'moeda só da janela anterior não entra');
  assert.equal(groupLevelPaymentsText(level), 'No nível do grupo, sem uma empresa específica, há 3 lançamentos de pagamento (R$ 1.500,00 de custo informado, US$ 900,00 de principal) e R$ 80,00 em tarifas observadas no período. Nada disso entra nesta leitura.');
  assert.equal(groupLevelPayments({ currencies: [], fees: { by_currency: [] } }), null);
  // Tarifas não lidas: sem pagamento, não dá para dizer que não há nada.
  assert.match(groupLevelPaymentsText(groupLevelPayments({ currencies: [], fees: null })), /^Não foi possível verificar/);
  assert.match(groupLevelPaymentsText(groupLevelPayments({ currencies: [row('BRL')], fees: null })), /As tarifas do grupo não puderam ser lidas agora\.$/);
});

test('operação contratada que ainda não começou não é saldo faltando', () => {
  const next = op('BRL', null, { begins_on: '2027-04-15' });
  assert.equal(groupLevelText(groupLevelDebt([next])), '1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: ainda não começou.');
  assert.match(groupLevelText(groupLevelDebt([op('BRL', '10.00'), op('BRL', null), next])), /: R\$ 10,00 de saldo; 1 sem saldo registrado; 1 ainda não começou\.$/);
});
