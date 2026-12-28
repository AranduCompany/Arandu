import test from 'node:test';
import assert from 'node:assert/strict';
import { dependencyMap, GROUP_LEVEL, mapPositions, mapReach } from '../../../lib/finance/economic-dependency-map.mjs';

const operation = (id, more = {}) => ({ facility_id: id, operation: `Operação ${id}`, legal_entity_id: 'e1', entity: 'Indústria', institution_id: 'b1', institution: 'Banco A', indexer: 'cdi', indexer_label: 'CDI', contract_id: `c${id}`, currency: 'BRL', outstanding: '100.00', balance_state: 'known', ...more });
const clause = (id, contract) => ({ obligation_id: id, title: `Cláusula ${id}`, contract_id: contract, attention: 'ok' });
const data = (operations, items = [], more = {}) => ({ structure: { operations, by_currency: [], ...more }, covenants: { status: 'available', items } });
const labels = (rows) => rows.map((row) => row.label);

test('escolher um indexador alcança as operações dele e, pelo contrato, os covenants que as prendem', () => {
  const map = dependencyMap(data([operation('1'), operation('2', { indexer: 'ipca', indexer_label: 'IPCA', institution_id: 'b2', institution: 'Banco B' }), operation('3', { legal_entity_id: 'e2', entity: 'Logística' })], [clause('x', 'c1'), clause('y', 'c2')]));
  const reach = mapReach(map, 'indexer:cdi');
  assert.deepEqual(labels(reach.operations), ['Operação 1', 'Operação 3']);
  assert.deepEqual(labels(reach.entities), ['Indústria', 'Logística']);
  assert.deepEqual(labels(reach.institutions), ['Banco A']);
  assert.deepEqual(labels(reach.covenants), ['Cláusula x']);
  assert.equal(reach.keys.has('covenant:y'), false);
  // O item escolhido não se conta entre os alcançados.
  assert.deepEqual(reach.indexers, []);
  assert.equal(mapReach(map, 'indexer:selic'), null);
});

test('homônimos não se juntam, operação repetida entra uma vez e covenant sem contrato vinculado não liga nada', () => {
  const map = dependencyMap(data([operation('1', { operation: 'Giro' }), operation('2', { operation: 'Giro', institution_id: 'b9' }), operation('1', { operation: 'Giro' }), operation('3', { contract_id: null })], [clause('solta', null), clause('x', 'c1')]));
  assert.equal(map.operations.length, 3);
  // Dois bancos com o mesmo nome continuam dois.
  assert.equal(map.groups.institution.length, 2);
  assert.deepEqual(labels(map.groups.covenant), ['Cláusula x']);
  assert.deepEqual(mapReach(map, 'operation:3').covenants, []);
});

test('covenant não lido é dito como não lido; indexador ausente aparece como não informado', () => {
  const map = dependencyMap({ structure: { operations: [operation('1', { indexer: null, indexer_label: null })] }, covenants: { status: 'unavailable' } });
  assert.equal(map.covenants_read, false);
  assert.deepEqual(labels(map.groups.indexer), ['Não informado']);
  assert.equal(dependencyMap(data([])).covenants_read, true);
  assert.deepEqual(dependencyMap(undefined).operations, []);
});

test('só a dívida em outra moeda depende do câmbio, com o total nela mesma', () => {
  const full = data([operation('1', { currency: 'BRL' }), operation('2', { currency: 'USD' }), operation('3', { currency: 'EUR' }), operation('4', { currency: null })], [], { by_currency: [{ currency: 'USD', outstanding: '10.00' }, { currency: 'EUR', outstanding: null }] });
  const map = dependencyMap(full);
  assert.deepEqual(labels(map.groups.currency), ['Dólar americano', 'Euro']);
  assert.deepEqual(labels(mapReach(map, 'currency:USD').operations), ['Operação 2']);
  assert.deepEqual(labels(mapReach(map, 'operation:2').currencies), ['Dólar americano']);
  assert.deepEqual(mapPositions(full, { kind: 'currency', id: 'USD' }), [{ currency: 'USD', outstanding: '10.00', share_bps: null }]);
  assert.deepEqual(mapPositions(full, { kind: 'currency', id: 'EUR' }), []);
});

test('garantia liga só as operações que o servidor disse que ela cobre; não lida é dita como não lida', () => {
  const cover = (id, facility_ids) => ({ id, title: `Garantia ${id}`, facility_ids, attention: 'dated' });
  const map = dependencyMap({ ...data([operation('1'), operation('2', { indexer: 'ipca', indexer_label: 'IPCA' })]), guarantees: { status: 'available', items: [cover('g', ['1']), cover('fora', ['9'])] } });
  assert.deepEqual(labels(map.groups.guarantee), ['Garantia g']);
  assert.deepEqual(labels(mapReach(map, 'guarantee:g').operations), ['Operação 1']);
  assert.deepEqual(labels(mapReach(map, 'indexer:cdi').guarantees), ['Garantia g']);
  assert.deepEqual(mapReach(map, 'indexer:ipca').guarantees, []);
  assert.equal(map.guarantees_read, true);
  assert.equal(dependencyMap(data([operation('1')])).guarantees_read, false);
});

test('valor e participação são os do servidor, por moeda; sem número próprio, nada é somado', () => {
  const by_currency = [{ currency: 'BRL', dimensions: { indexer: [{ key: 'cdi', outstanding: '100.00', share_bps: 5000 }, { key: 'others', outstanding: '9.00', share_bps: 1 }] } }, { currency: 'USD', dimensions: { indexer: [{ key: 'cdi', outstanding: null, share_bps: null }] } }];
  const full = data([operation('1')], [clause('x', 'c1')], { by_currency });
  assert.deepEqual(mapPositions(full, { kind: 'indexer', id: 'cdi' }), [{ currency: 'BRL', outstanding: '100.00', share_bps: 5000 }]);
  assert.deepEqual(mapPositions(full, { kind: 'indexer', id: 'ipca' }), []);
  assert.deepEqual(mapPositions(full, { kind: 'covenant', id: 'x' }), []);
});

test('covenant do grupo ou da empresa liga as operações cuja dívida ele mede, e o que não alcança nenhuma é contado fora do mapa', () => {
  const wide = (id, entities, contract = null) => ({ ...clause(id, contract), reach: { counts: 'debt', entities } });
  const rows = [operation('1'), operation('2', { contract_id: null }), operation('3', { legal_entity_id: 'e2', entity: 'Logística' }), operation('4', { legal_entity_id: GROUP_LEVEL, entity: 'Nível de grupo' })];
  const map = dependencyMap(data(rows, [wide('grupo', null), wide('empresa', ['e1', 'u1'], 'c3'), wide('unidade', ['u1']), clause('solta', null)]));
  assert.deepEqual(labels(mapReach(map, 'covenant:grupo').operations), ['Operação 1', 'Operação 2', 'Operação 3', 'Operação 4']);
  assert.deepEqual(labels(mapReach(map, 'covenant:empresa').operations), ['Operação 1', 'Operação 2', 'Operação 3'], 'as da empresa pela conta e a do contrato dela');
  assert.deepEqual(labels(mapReach(map, 'operation:2').covenants).sort(), ['Cláusula empresa', 'Cláusula grupo'], 'sem contrato, a operação ainda entra na conta');
  assert.equal(map.covenants_loose, 2);
  // Cláusula sobre a dívida em dólar ou em moeda estrangeira não acende a dívida em reais, nem a de moeda não informada.
  const only = (currency) => dependencyMap(data([operation('1'), operation('2', { currency: 'USD' }), operation('3', { currency: 'EUR' }), operation('4', { currency: null })], [{ ...clause('m', null), reach: { counts: 'debt', currency, entities: null } }]));
  assert.deepEqual(labels(mapReach(only('USD'), 'covenant:m').operations), ['Operação 2']);
  assert.deepEqual(labels(mapReach(only('foreign'), 'covenant:m').operations), ['Operação 2', 'Operação 3']);
  assert.equal(dependencyMap(data(rows)).covenants_loose, 0);
});
