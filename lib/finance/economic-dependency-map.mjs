// Mapa de dependências do Digital Twin: entidade e instituição de um lado, indexador, câmbio, covenant e garantia do outro, operações no meio.
// Só religa o que economic-twin/structure já entregou, por identificador e nunca por nome. Não soma saldo nem estima efeito:
// a participação mostrada é a que o servidor calculou para aquele item.

import { covenantLink } from './covenant-reach.mjs';

/** Operação registrada no grupo, sem entidade jurídica: aparece pelo nome, mas não é uma entidade. */
export const GROUP_LEVEL = '00000000-0000-0000-0000-000000000000';
/** Lado da tela em que cada tipo aparece. A ordem é a de leitura: quem deve, a quem, o que move o custo e o que foi prometido. */
export const MAP_SIDES = Object.freeze({ left: Object.freeze(['entity', 'institution']), right: Object.freeze(['indexer', 'currency', 'covenant', 'guarantee']) });
export const MAP_KINDS = Object.freeze({ entity: 'Entidades', institution: 'Instituições', indexer: 'Indexadores', currency: 'Câmbio', covenant: 'Covenants', guarantee: 'Garantias' });
const DIMENSION = Object.freeze({ entity: 'entity', institution: 'institution', indexer: 'indexer' });
/** O mapa é lido em reais: só a dívida em outra moeda depende do câmbio. */
const HOME = 'BRL';
const currencyNames = new Intl.DisplayNames('pt-BR', { type: 'currency' });
const currencyName = (code) => { try { return currencyNames.of(code).replace(/^./, (c) => c.toUpperCase()); } catch { return code; } };
const byName = (a, b) => String(a.label).localeCompare(String(b.label), 'pt-BR');

export function dependencyMap(data) {
  const structure = data?.structure;
  const covenants = data?.covenants?.status === 'available' ? data.covenants.items : null;
  const guarantees = data?.guarantees?.status === 'available' ? data.guarantees.items : null;
  const operations = [], nodes = new Map(), seen = new Set();
  const link = (operation, kind, id, label, extra = {}) => {
    const key = `${kind}:${id}`;
    if (!nodes.has(key)) nodes.set(key, { key, kind, id, label, operations: [], ...extra });
    nodes.get(key).operations.push(operation.key);
    operation.links.push(key);
  };
  for (const row of structure?.operations ?? []) {
    if (seen.has(row.facility_id)) continue;
    seen.add(row.facility_id);
    const operation = { key: `operation:${row.facility_id}`, kind: 'operation', id: row.facility_id, label: row.operation, row, links: [] };
    operations.push(operation);
    if (row.legal_entity_id) link(operation, 'entity', row.legal_entity_id, row.entity);
    if (row.institution_id) link(operation, 'institution', row.institution_id, row.institution);
    link(operation, 'indexer', row.indexer ?? 'unknown', row.indexer_label ?? 'Não informado');
    if (row.currency && row.currency !== HOME) link(operation, 'currency', row.currency, currencyName(row.currency));
    // O covenant alcança a operação pelo contrato dela ou por medir a dívida de toda a empresa ou do grupo em que ela está.
    for (const item of covenants ?? []) if (covenantLink(item, row)) link(operation, 'covenant', item.obligation_id, item.title, { row: item });
    // A garantia já vem do servidor ligada às operações que cobre.
    for (const item of guarantees ?? []) if (item.facility_ids.includes(row.facility_id)) link(operation, 'guarantee', item.id, item.title, { row: item });
  }
  // Cada item fica na altura das próprias operações, para os traços se cruzarem menos. Não é ordem de importância.
  const place = new Map(operations.map((operation, index) => [operation.key, index]));
  const height = (node) => node.operations.reduce((sum, key) => sum + place.get(key), 0) / node.operations.length;
  const groups = Object.fromEntries(Object.keys(MAP_KINDS).map((kind) => [kind, [...nodes.values()].filter((node) => node.kind === kind).sort((a, b) => height(a) - height(b) || byName(a, b))]));
  return { operations, groups, nodes, covenants_read: covenants !== null, covenants_loose: (covenants ?? []).filter((item) => !nodes.has(`covenant:${item.obligation_id}`)).length, guarantees_read: guarantees !== null };
}

/** O que acende ao escolher um item: as operações dele e tudo o que elas tocam. Item que saiu do recorte, null. */
export function mapReach(map, key) {
  const operation = map.operations.find((row) => row.key === key), node = map.nodes.get(key);
  if (!operation && !node) return null;
  const operations = operation ? [operation] : map.operations.filter((row) => node.operations.includes(row.key));
  const reached = new Set(operations.flatMap((row) => row.links));
  const others = (kind) => map.groups[kind].filter((row) => reached.has(row.key) && row.key !== key);
  return { focus: operation ?? node, operations, keys: new Set([...operations.map((row) => row.key), ...reached]),
    entities: others('entity'), institutions: others('institution'), indexers: others('indexer'), currencies: others('currency'), covenants: others('covenant'), guarantees: others('guarantee') };
}

/** O que acende para um conjunto de operações escolhido fora do mapa, como o caminho de um acontecimento econômico. */
export function mapPath(map, ids) {
  const wanted = new Set(ids), operations = map.operations.filter((row) => wanted.has(row.id));
  return operations.length ? { operations, keys: new Set(operations.flatMap((row) => [row.key, ...row.links])) } : null;
}

/** Saldo e participação que o servidor já calculou para o item, por moeda. Item agregado em "outros", covenant ou garantia não tem participação na dívida. */
export function mapPositions(data, focus) {
  // O total da moeda, nela mesma: sem participação e sem conversão.
  if (focus.kind === 'currency') return (data?.structure?.by_currency ?? []).filter((c) => c.currency === focus.id && c.outstanding !== null).map((c) => ({ currency: c.currency, outstanding: c.outstanding, share_bps: null }));
  const dimension = DIMENSION[focus.kind];
  if (!dimension) return [];
  return (data?.structure?.by_currency ?? []).flatMap((c) => (c.dimensions?.[dimension] ?? []).filter((item) => item.key === focus.id && item.outstanding !== null)
    .map((item) => ({ currency: c.currency, outstanding: item.outstanding, share_bps: item.share_bps })));
}
