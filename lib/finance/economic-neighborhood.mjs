// One hop at a time over an already scoped structure. No joins by display name.
export const relations = Object.freeze({
  entity: 'Entidade', institution: 'Instituição', contract: 'Contrato', indexer: 'Indexador'
});
const group = '00000000-0000-0000-0000-000000000000';
const indices = new Set(['cdi', 'ipca', 'selic', 'tr', 'tjlp', 'sofr', 'usd']);
export function neighborhood(structure, { focus, relation, offset = 0 } = {}) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000 ||
      (relation && !Object.hasOwn(relations, relation))) throw new RangeError('Filtro inválido');
  const nodes = new Map();
  const edges = new Map();
  function add(kind, id, label) {
    const key = kind + ':' + id;
    if (!nodes.has(key)) nodes.set(key, { key, kind, id, label });
    return nodes.get(key);
  }
  for (const row of structure.operations) {
    const op = add('operation', row.facility_id, row.operation);
    function connect(kind, id, label) {
      if (!id) return;
      const target = add(kind, id, label);
      edges.set(op.key + '/' + target.key, { op, target, row });
    }
    if (row.legal_entity_id !== group) connect('entity', row.legal_entity_id, row.entity);
    connect('institution', row.institution_id, row.institution);
    connect('contract', row.contract_id, 'Contrato de ' + row.operation);
    if (indices.has(row.indexer)) connect('indexer', row.indexer, row.indexer_label);
  }
  const root = nodes.get(focus);
  if (!root) return null;
  const matches = [];
  for (const { op, target, row } of edges.values()) {
    if ((op !== root && target !== root) || (relation && target.kind !== relation)) continue;
    matches.push({ node: op === root ? target : op, relation: target.kind,
      entity: row.entity, entity_id: row.legal_entity_id === group ? null : row.legal_entity_id,
      contract_id: row.contract_id, balance_state: row.balance_state, balance_as_of: row.balance_as_of, ...(row.starts_on ? { starts_on: row.starts_on } : {}) });
  }
  return { root, as_of: structure.as_of, total: matches.length, offset, neighbors: matches.slice(offset, offset + 10) };
}
