import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceDatesText, debtForIndex, debtOfClause, missingGroups, missingText, outsideTexts, refusedText, registeredDebt, registryOf } from '../../../lib/finance/registered-debt.mjs';

// Dívida registrada numa data, para quem mede um covenant (ARA-51). Dados sintéticos.
const on = '2026-11-30';
const op = (id, more = {}) => ({ id, name: `Operação ${id}`, kind: 'term_loan', legal_entity_id: 'e1', currency: 'BRL', status: 'active', starts_on: '2026-01-10', maturity_on: '2028-01-10', schedule_version: 1, ...more });
const balance = (facility_id, as_of, outstanding_amount, recorded_at = `${as_of}T10:00:00Z`) => ({ facility_id, as_of, outstanding_amount, recorded_at });
const read = (facilities, balances, more = {}) => registeredDebt({ on, facilities, balances, ...more });

test('vale o último saldo até a data, por moeda, sem somar dólar com real', () => {
  const out = read([op('A'), op('B'), op('U', { currency: 'USD' })], [balance('A', '2026-10-31', '900.00'), balance('A', '2026-11-30', '800.10'), balance('A', '2026-12-15', '10.00'), balance('B', '2026-11-20', '199.90'), balance('U', '2026-11-30', '50.00'),
    // Correção registrada depois, para a mesma data.
    balance('B', '2026-11-20', '200.00', '2026-12-01T10:00:00Z')]);
  assert.equal(out.status, 'complete');
  assert.deepEqual(out.currencies, [{ currency: 'BRL', total: '1000.10', operations: 2 }, { currency: 'USD', total: '50.00', operations: 1 }]);
  assert.deepEqual([out.oldest, out.newest, balanceDatesText(out)], ['2026-11-20', '2026-11-30', 'Saldos de 20/11/2026 a 30/11/2026.']);
});

test('dívida que parece registrada duas vezes continua na soma, com o par apontado só quando os dois saldos contam', () => {
  const first = op('A', { name: 'Giro' }), repeated = new Map([['B', first]]), both = [balance('A', '2026-11-30', '100.00'), balance('B', '2026-11-30', '100.00')];
  const out = read([first, op('B', { name: 'Giro' })], both, { repeated });
  assert.deepEqual([out.status, out.currencies[0].total], ['complete', '200.00']);
  assert.deepEqual(out.operations.map((row) => row.repeats ?? null).filter(Boolean), [{ facility_id: 'A', operation: 'Giro' }]);
  assert.ok(registryOf(out, 'foreign').operations.every((row) => !row.repeats));
  // Só um dos dois tem saldo na data: nada conta em dobro.
  assert.ok(read([first, op('B')], both.slice(1), { repeated }).operations.every((row) => !row.repeats));
});

test('saldo que falta, que já mudou ou que passou da revisão tem nome e motivo, e a soma deixa de ser completa', () => {
  const out = read([op('A'), op('B'), op('C'), op('D', { review_after_days: 30 }), op('E')],
    [balance('A', '2026-12-24', '6000.00'), balance('B', '2026-10-15', '100.00'), balance('C', '2026-10-15', '100.00'), balance('D', '2026-10-20', '100.00'), balance('E', '2026-10-15', '100.00')],
    { repayments: [{ facility_id: 'B', schedule_version: 1, due_on: '2026-11-15' }, { facility_id: 'E', schedule_version: 0, due_on: '2026-11-15' }],
      payments: [{ id: 'p1', facility_id: 'C', entry_kind: 'payment', paid_on: '2026-11-10', principal_amount: null }, { id: 'p2', facility_id: 'E', entry_kind: 'payment', paid_on: '2026-11-10', principal_amount: '0.00' },
        { id: 'p3', facility_id: 'E', entry_kind: 'payment', paid_on: '2026-11-11', principal_amount: '5.00' }, { id: 'p4', facility_id: 'E', entry_kind: 'reversal', reverses_payment_id: 'p3', paid_on: '2026-11-11', principal_amount: '5.00' }] });
  assert.equal(out.status, 'partial');
  assert.deepEqual(out.missing.map((row) => [row.facility_id, missingText(row, on)]), [
    ['A', 'Sem saldo registrado até 30/11/2026; o primeiro é de 24/12/2026.'], ['B', 'Saldo de 15/10/2026, com parcela ou pagamento depois dele, em 15/11/2026.'],
    ['C', 'Saldo de 15/10/2026, com parcela ou pagamento depois dele, em 10/11/2026.'], ['D', 'Saldo de 20/10/2026, além dos 30 dias de revisão desta operação.']],
  'parcela de cronograma antigo, pagamento só de juros e pagamento estornado não mudam o saldo');
  assert.deepEqual(debtForIndex({ registry: out, net: false }), { ok: false, reason: 'incomplete' });
});

test('o mesmo motivo é dito uma vez, com as operações dele juntas e a frase no plural', () => {
  const out = read([op('A'), op('B'), op('C', { status: 'matured' }), op('D', { status: 'matured' }), op('E', { review_after_days: 30 })],
    [balance('A', '2026-12-24', '60.00'), balance('B', '2026-12-24', '70.00'), balance('C', '2026-11-30', '5.00'), balance('D', '2026-11-30', '6.00'), balance('E', '2026-10-20', '9.00')]);
  assert.deepEqual(missingGroups(out.missing, on).map(({ text, rows }) => [rows.map((row) => row.facility_id).join(), text]), [
    ['A,B', 'Sem saldo registrado até 30/11/2026; o primeiro é de 24/12/2026.'], ['C,D', 'Encerradas sem saldo zero registrado: não dá para dizer se ainda eram devidas em 30/11/2026.'],
    ['E', 'Saldo de 20/10/2026, além dos 30 dias de revisão desta operação.']]);
});

test('operação futura, já quitada ou de prazo encerrado antes da data fica fora; quitada depois ainda era devida', () => {
  const closed = { status: 'matured' };
  const out = read([op('futura', { starts_on: '2026-12-10' }), op('quitada', closed), op('depois', closed), op('sem-zero', closed), op('antiga', { ...closed, maturity_on: '2026-03-01' }), op('sem-saldo', closed), op('proposta', { status: 'prospective' })],
    [balance('quitada', '2026-10-01', '0.00'), balance('depois', '2026-11-30', '70.00'), balance('depois', '2026-12-10', '0.00'), balance('sem-zero', '2026-11-30', '30.00')]);
  assert.deepEqual(out.operations.map((row) => row.facility_id), ['depois', 'sem-zero']);
  assert.deepEqual(out.missing.map((row) => [row.facility_id, row.reason]), [['sem-zero', 'closed'], ['sem-saldo', 'no_balance']]);
});

test('fiança fica à parte; sem cronograma ou pagamentos lidos, a soma não se diz completa; nada devido é dito', () => {
  const out = { ...read([op('A'), op('F', { kind: 'guarantee_line', name: 'Fiança locatícia' })], [balance('A', on, '10.00')]), scope: 'entity', group_level: 2 };
  assert.deepEqual([out.status, out.currencies[0].total], ['complete', '10.00']);
  assert.deepEqual(outsideTexts(out), ['Fora da soma: 1 linha de fiança ou garantia (Fiança locatícia). Confira se a cláusula conta garantias como dívida.', 'Fora da soma: 2 operações no nível do grupo, sem uma empresa específica.']);
  assert.match(outsideTexts({ ...out, group_level: null })[1], /^Não foi possível conferir/);
  assert.equal(read([op('A')], [balance('A', on, '10.00')], { payments: null }).status, 'partial');
  assert.equal(read([], []).status, 'none');
  const group = { ...read([op('A'), op('B', { legal_entity_id: 'e2' })], [balance('A', on, '1.00'), balance('B', on, '1.00')]), scope: 'group', group_level: 0 };
  assert.deepEqual(outsideTexts(group), ['Soma de todas as empresas. Empréstimo entre elas não é descontado.']);
});

test('valor para o índice: dólar pela cotação informada, menos o caixa informado, e recusa em vez de valor parcial', () => {
  const both = read([op('A'), op('U', { currency: 'USD' })], [balance('A', on, '1000.00'), balance('U', on, '100.01')]);
  assert.deepEqual(debtForIndex({ registry: both, net: false, usdRate: '5.4321' }), { ok: true, gross: '1543.26', cash: null, debt: '1543.26' });
  assert.deepEqual(debtForIndex({ registry: both, net: true, usdRate: '5', cash: '500.05' }), { ok: true, gross: '1500.05', cash: '500.05', debt: '1000.00' });
  assert.equal(debtForIndex({ registry: both, net: false }).reason, 'rate_missing');
  assert.equal(debtForIndex({ registry: both, net: false, usdRate: '0' }).reason, 'rate_missing');
  assert.equal(debtForIndex({ registry: both, net: true, usdRate: '5' }).reason, 'cash_missing');
  assert.equal(debtForIndex({ registry: both, net: true, usdRate: '5', cash: '1500.05' }).reason, 'net_not_positive');
  assert.equal(debtForIndex({ registry: read([op('E', { currency: 'EUR' })], [balance('E', on, '1.00')]), net: false }).reason, 'other_currency');
  assert.equal(debtForIndex({ registry: read([op('A')], [balance('A', on, '0.00')]), net: false }).reason, 'no_debt');
  for (const reason of ['incomplete', 'no_debt', 'other_currency', 'rate_missing', 'cash_missing', 'net_not_positive']) assert.doesNotMatch(refusedText(reason), /_|undefined/);
});

test('cláusula que fala de parte da dívida: a em dólar conta só dólar, e a de curto prazo não é respondida pela soma inteira', () => {
  const of = (metric, title = null) => debtOfClause({ metric: `${metric} / EBITDA`, operator: 'le', threshold: '3.0000', unit: 'ratio' }, title), part = (...args) => of(...args).part;
  for (const name of ['Dívida líquida', 'dívida bruta', 'Dívida', 'Dívida financeira líquida', 'Dívida total', 'Dívida líquida consolidada']) assert.equal(part(name), 'all', name);
  for (const name of ['Dívida em dólar', 'Dívida bruta em US$', 'dívida em dólares']) assert.equal(part(name), 'usd', name);
  assert.equal(part('Dívida em moeda estrangeira'), 'foreign');
  for (const name of ['Dívida de curto prazo', 'Dívida com garantia real', 'Dívida líquida ajustada']) assert.equal(part(name), 'part', name);
  // O título restringe uma métrica genérica; nome de fantasia não muda nada.
  assert.deepEqual(of('Dívida', 'Dívida em dólar / EBITDA da filial'), { net: false, part: 'usd', said: 'Dívida em dólar / EBITDA da filial', entity: null });
  assert.deepEqual(of('Dívida', 'Endividamento de curto prazo'), { net: false, part: 'part', said: 'Endividamento de curto prazo', entity: null });
  assert.deepEqual(of('Dívida líquida', 'Covenant de alavancagem'), { net: true, part: 'all', said: 'Dívida líquida', entity: null });
  assert.equal(debtOfClause({ metric: 'EBITDA / despesa financeira', operator: 'ge', threshold: '2', unit: 'ratio' }, 'Cobertura'), null);
  assert.equal(debtOfClause(null), null);
  const all = { ...read([op('A'), op('S'), op('U', { currency: 'USD' }), op('E', { currency: 'EUR' })], [balance('A', '2026-11-20', '900.00'), balance('U', on, '100.00'), balance('E', on, '7.00')]), scope: 'group', group_level: 0 };
  assert.equal(all.status, 'partial');
  const usd = registryOf(all, part('Dívida em dólar'));
  // O saldo que falta é de uma operação em reais: não impede a conta de quem só lê dólar.
  assert.deepEqual([usd.status, usd.currencies, usd.missing, usd.oldest, usd.scope], ['complete', [{ currency: 'USD', total: '100.00', operations: 1 }], [], on, 'group']);
  assert.deepEqual(debtForIndex({ registry: usd, net: false, usdRate: '5' }), { ok: true, gross: '500.00', cash: null, debt: '500.00' });
  assert.equal(debtForIndex({ registry: registryOf(all, 'foreign'), net: false, usdRate: '5' }).reason, 'other_currency');
  assert.equal(registryOf(all, 'part'), all);
  assert.equal(registryOf(read([op('A')], [balance('A', on, '1.00')]), 'usd').status, 'none');
});
