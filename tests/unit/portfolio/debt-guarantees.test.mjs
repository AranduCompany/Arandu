import test from 'node:test';
import assert from 'node:assert/strict';
import { guaranteeFor, guaranteeNote, guaranteePanel, guaranteeSituation } from '../../../lib/finance/debt-guarantees.mjs';

const TODAY = '2026-12-26';
const op = (id, more = {}) => ({ facility_id: id, operation: `Operação ${id}`, legal_entity_id: 'e1', contract_id: 'c1', maturity_on: '2028-06-30', ...more });
const row = (id, more = {}) => ({ id, description: `Garantia ${id}`, kind: 'aval', currency: 'BRL', committed_amount: '100.00', legal_entity_id: 'e1', facility_id: null, contract_id: null, ends_on: null, ...more });
const panel = (rows, operations, more = {}) => guaranteePanel({ rows, operations, today: TODAY, ...more });
const date = (value) => value;

test('a operação indicada vale mais que o contrato; só com contrato, cobre todas as operações dele', () => {
  const { items } = panel([row('a', { facility_id: '1', contract_id: 'c1' }), row('b', { contract_id: 'c1' })], [op('1'), op('2'), op('3', { contract_id: 'c9' })]);
  assert.deepEqual(items.map((i) => [i.id, i.basis, i.facility_ids]), [['a', 'operation', ['1']], ['b', 'contract', ['1', '2']]]);
});

test('garantia de operação fora do recorte não vira lacuna; sem operação nem contrato é contada, na entidade certa', () => {
  const rows = [row('fora', { facility_id: '9' }), row('solta'), row('de outra', { legal_entity_id: 'e2' })];
  assert.deepEqual(panel(rows, [op('1')], { entity: 'e1' }), { items: [], unlinked: 1 });
  assert.equal(panel(rows, [op('1')]).unlinked, 2);
});

test('situação sai só das datas: vencida e ativa, antes da dívida, sem término e a que acompanha', () => {
  const rows = [row('ok', { facility_id: '1', ends_on: '2028-06-30' }), row('sem', { facility_id: '1' }), row('antes', { facility_id: '1', ends_on: '2027-01-31' }), row('vencida', { facility_id: '1', ends_on: '2026-12-25' })];
  const { items } = panel(rows, [op('1')]);
  assert.deepEqual(items.map((i) => [i.id, i.attention]), [['vencida', 'expired'], ['antes', 'ends_before_debt'], ['sem', 'no_end'], ['ok', 'dated']]);
  // Termina hoje: ainda vale hoje.
  assert.equal(panel([row('hoje', { facility_id: '1', ends_on: TODAY })], [op('1', { maturity_on: TODAY })]).items[0].attention, 'dated');
  // Sem vencimento da dívida não há comparação, e isso não vira alerta.
  assert.equal(panel([row('x', { facility_id: '1', ends_on: '2027-01-31' })], [op('1', { maturity_on: null })]).items[0].attention, 'dated');
  assert.deepEqual(guaranteeSituation(items[0], date), ['Venceu em 2026-12-25', 'warning']);
  assert.equal(guaranteeNote(items[1], { date, maturities: [['Operação 1', '2028-06-30']] }), 'Termina em 2027-01-31, antes de Operação 1 (2028-06-30). O contrato diz se ela precisa ser renovada.');
  assert.equal(guaranteeNote(items[1], { date, own: '2028-06-30' }), 'Termina em 2027-01-31, antes do vencimento desta operação, em 2028-06-30. O contrato diz se ela precisa ser renovada.');
  assert.equal(guaranteeNote(items[3], { date }), null);
});

test('vista de uma operação, terminar antes de outra não é alerta dela', () => {
  const [item] = panel([row('b', { contract_id: 'c1', ends_on: '2027-06-30' })], [op('1', { maturity_on: '2027-03-31' }), op('2')]).items;
  assert.deepEqual(item.ends_before, ['2']);
  assert.equal(guaranteeFor(item, '1').attention, 'dated');
  assert.equal(guaranteeFor(item, '2').attention, 'ends_before_debt');
});

test('valor ausente continua ausente e tipo desconhecido não some', () => {
  const [item] = panel([row('a', { facility_id: '1', committed_amount: null, kind: 'novo' })], [op('1')]).items;
  assert.equal(item.amount, null);
  assert.equal(item.kind_label, 'Outra');
});
