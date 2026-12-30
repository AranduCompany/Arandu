import test from 'node:test';
import assert from 'node:assert/strict';
import { conditionsFromContract, operationsWithoutSchedule, sameSchedule, scheduleFromOperation } from '../../../lib/finance/schedule-batch.mjs';
import { scheduleCheck } from '../../../lib/finance/schedule-fill.mjs';

const TODAY = '2026-12-25';
const facility = (id, over = {}) => ({ id, name: `Giro ${id}`, status: 'active', currency: 'BRL', indexer: 'cdi', maturity_on: '2028-03-01', schedule_version: 0, ...over });
const read = (facility_id, outstanding = 1200000.5, as_of = '2026-12-20') => ({ facility_id, as_of, outstanding });
const row = (over = {}) => ({ facility: facility('a', over.facility), as_of: '2026-12-20', outstanding: 1200000.5, ...over.row });
const sac = { system: 'sac', first: '2027-01-15', every: '1', count: '12' };

test('entram as operações ativas sem cronograma e com saldo; sem saldo, dizem à parte; quitada não aparece', () => {
  const out = operationsWithoutSchedule([facility('b'), facility('a'), facility('c', { schedule_version: 2 }), facility('d', { status: 'closed' }), facility('e'), facility('f'), facility('g')],
    [read('a'), read('b'), read('c'), read('e', null), read('g', 0)]);
  assert.deepEqual(out.ready.map((item) => item.facility.id), ['a', 'b']);
  assert.deepEqual(out.without_balance.map((item) => item.facility.id), ['e', 'f']);
});

test('SAC reparte o último saldo até o centavo, e o calendário aceita o resultado', () => {
  const { errors, notes, items } = scheduleFromOperation(row(), { ...sac, count: '14' }, TODAY);
  assert.deepEqual([errors, notes, items.length, items[0].due_on, items.at(-1).due_on], [{}, [], 14, '2027-01-15', '2028-02-15']);
  assert.equal(items.reduce((sum, item) => sum + Math.round(item.principal_amount * 100), 0), 120000050);
  const check = scheduleCheck(items, { balance: { as_of: '2026-12-20', recorded_at: '2026-12-20T10:00:00Z', outstanding_amount: '1200000.50' }, today: TODAY });
  assert.deepEqual([check.reasons, check.left_cents, check.repeated], [[], 0, null]);
});

test('o contrato adianta o que ele declara: mensal, dia da parcela e amortização; o que ninguém declarou fica em branco', () => {
  const contract = (over = {}) => ({ facility_id: 'a', contract_id: 'c1', contract_version: 2, monthly: true, amortization: 'sac', ...over });
  const read = (over = {}, of = contract(), asOf = '2026-12-20') => conditionsFromContract(facility('a', { starts_on: '2026-03-15', maturity_on: '2028-03-15', ...over }), of, asOf);
  assert.deepEqual(read(), { system: 'sac', every: '1', first: '2027-01-15', note: 'Do contrato, versão 2: amortização SAC; pagamento mensal, no dia 15. Confira.', own: null });
  assert.equal(read({}, contract(), '2026-12-10').first, '2026-12-15', 'parcela já vencida depois do saldo não é pulada: a conferência pede um saldo mais novo');
  assert.equal(read({}, contract(), '2026-12-15').first, '2027-01-15');
  assert.deepEqual([read({ starts_on: null }).first, read({ starts_on: '2026-03-10' }).first, read({ starts_on: '2026-01-31', maturity_on: '2028-01-31' }, contract(), '2027-01-31').first], ['', '', ''], 'sem o dia, quem diz é a pessoa');
  assert.deepEqual(read({}, contract({ monthly: false, amortization: null })), { system: '', every: '', first: '', note: null, own: null });
  assert.deepEqual(read({ amortization: 'bullet' }, contract({ amortization: 'bullet' })), { system: 'bullet', every: '', first: '', note: null, own: null }, 'pagamento único não tem próxima parcela');
  assert.match(read({ amortization: 'bullet' }).note, /^A amortização do contrato \(SAC\) é diferente da que está na operação\.$/);
  assert.equal(read({}, contract({ amortization: 'price' })).system, '', 'Price com índice variável não se escreve antes');
  assert.match(read({}, contract({ amortization: 'price' })).own, /^A operação está registrada com prestação fixa \(Price\)\. Com taxa variável, .*use a planilha da instituição\.$/, 'a lista só com SAC e pagamento único diz por quê');
  assert.match(read({ amortization: 'customizada' }).own, /amortização própria do contrato/);
  assert.equal(read({ indexer: 'pre', amortization: 'price' }, contract({ amortization: 'price' })).own, null, 'prefixada em Price é montada aqui');
  assert.deepEqual(conditionsFromContract(facility('a', { amortization: 'sac' }), null, '2026-12-20'), { system: 'sac', every: '', first: '', note: null, own: null });
});

test('nada é presumido: cada condição que falta tem o seu erro', () => {
  assert.deepEqual(Object.keys(scheduleFromOperation(row(), {}, TODAY).errors), ['system', 'first', 'every', 'count']);
  assert.deepEqual(Object.keys(scheduleFromOperation(row(), { system: 'bullet' }, TODAY).errors), ['first']);
  assert.deepEqual(Object.keys(scheduleFromOperation(row({ facility: { indexer: 'pre' } }), { ...sac, system: 'price' }, TODAY).errors), ['rate']);
  assert.deepEqual(Object.keys(scheduleFromOperation(row(), { ...sac, count: '1.5' }, TODAY).errors), ['count']);
});

test('parcela que o saldo não explica é recusada antes de gravar', () => {
  assert.match(scheduleFromOperation(row(), { ...sac, first: '2026-12-20' }, TODAY).errors.first, /depois do saldo, que é de 20\/12\/2026/);
  assert.match(scheduleFromOperation(row(), { ...sac, first: '2026-12-22' }, TODAY).errors.first, /Já venceu depois do último saldo/);
  assert.equal(scheduleFromOperation(row(), { ...sac, first: TODAY }, TODAY).errors.first, undefined);
});

test('última parcela fora do vencimento registrado é avisada, e a pessoa decide', () => {
  const notes = (over, input) => scheduleFromOperation(row(over), input, TODAY).notes;
  assert.match(notes({}, { ...sac, count: '20' })[0], /passa do vencimento registrado, 01\/03\/2028/);
  assert.match(notes({}, { ...sac, count: '6' })[0], /fica antes do vencimento registrado/);
  assert.deepEqual(notes({}, { system: 'bullet', first: '2028-03-01' }), []);
  assert.match(notes({}, { system: 'bullet', first: '2027-03-01' })[0], /O vencimento registrado é 01\/03\/2028/);
  assert.deepEqual(notes({ facility: { maturity_on: null } }, sac), []);
});

test('Price só com a taxa do contrato; parcela única leva o saldo inteiro', () => {
  const price = scheduleFromOperation(row({ facility: { indexer: 'pre' } }), { ...sac, system: 'price', rate: '1.1' }, TODAY).items;
  assert.equal(price.reduce((sum, item) => sum + Math.round(item.principal_amount * 100), 0), 120000050);
  assert.ok(price[0].principal_amount < price.at(-1).principal_amount);
  assert.deepEqual(scheduleFromOperation(row(), { system: 'bullet', first: '2028-03-01' }, TODAY).items, [{ due_on: '2028-03-01', principal_amount: 1200000.5 }]);
});

test('o cronograma lido do servidor é comparado por data e centavo', () => {
  const mine = [{ due_on: '2027-01-15', principal_amount: 100.1 }];
  assert.equal(sameSchedule([{ due_on: '2027-01-15', principal_amount: '100.10' }], mine), true);
  assert.equal(sameSchedule([{ due_on: '2027-01-15', principal_amount: '100.11' }], mine), false);
  assert.equal(sameSchedule([], mine), false);
});
