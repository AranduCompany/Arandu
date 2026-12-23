import test from 'node:test';
import assert from 'node:assert/strict';
import { neighborhood } from '../../../lib/finance/economic-neighborhood.mjs';

test('paginação sem juntar homônimos, duplicar arestas ou inferir entidade e indexador', () => {
  const operations = Array.from({ length: 11 }, (_, i) => ({
    facility_id: String(i), operation: 'Mesmo nome', contract_id: 'shared', indexer: 'other',
    legal_entity_id: '00000000-0000-0000-0000-000000000000'
  }));
  const structure = { operations: [...operations, operations[0]] };
  const focus = 'contract:shared';
  assert.equal(neighborhood(structure, { focus }).neighbors.length, 10);
  assert.equal(neighborhood(structure, { focus, offset: 10 }).neighbors[0].node.id, '10');
  assert.equal(neighborhood(structure, { focus: 'operation:0' }).total, 1);
  assert.equal(neighborhood(structure, { focus: 'indexer:other' }), null);
});
