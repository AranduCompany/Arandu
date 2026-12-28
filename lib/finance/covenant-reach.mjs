// Que covenants alcançam uma dívida (ARA-44). São dois vínculos de natureza diferente, e a tela diz qual é:
//   * `contract`: a cláusula está no contrato da operação;
//   * `scope`: a cláusula mede a dívida (ou os juros) de toda a empresa ou do grupo em que a operação está, em qualquer contrato. A que
//     mede só a dívida em dólar ou em moeda estrangeira alcança só essas operações.
// O vínculo diz que a operação entra na conta. Não diz quanto pesa nem que mudou o índice: isso só um cenário responde.
// Pequeno de propósito: a leitura da fórmula fica em covenant-scenario-link.mjs, e o servidor já a entrega pronta em `reach`.

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/** @returns {'contract'|'scope'|null} */
export function covenantLink(item, operation) {
  if (operation.contract_id && item.contract_id && same(item.contract_id, operation.contract_id)) return 'contract';
  if (!item.reach || (item.reach.currency === 'USD' && operation.currency !== 'USD') || (item.reach.currency === 'foreign' && (!operation.currency || operation.currency === 'BRL'))) return null;
  // Sem lista de empresas, a cláusula é do grupo inteiro.
  if (!item.reach.entities) return 'scope';
  return operation.legal_entity_id && item.reach.entities.some((id) => same(id, operation.legal_entity_id)) ? 'scope' : null;
}

/** Os covenants que alcançam estas operações, os do contrato primeiro, cada um com o vínculo por operação. */
export function covenantsReaching(items, operations) {
  const found = items.map((item) => ({ item, links: operations.map((row) => ({ facility_id: row.facility_id, link: covenantLink(item, row) })).filter((row) => row.link) })).filter((row) => row.links.length)
    .map(({ item, links }) => ({ ...item, links, link: links.some((row) => row.link === 'contract') ? 'contract' : 'scope' }));
  return [...found.filter((row) => row.link === 'contract'), ...found.filter((row) => row.link === 'scope')];
}

/** O que muda de um título para o outro nas telas que listam os dois vínculos. */
export const REACH_TITLE = Object.freeze({ contract: 'Covenants dos mesmos contratos', scope: 'Covenants que incluem esta dívida na conta' });

/** "Mede a dívida de todo o grupo". Nulo quando a fórmula da cláusula não diz que a dívida entra. */
export const reachText = (item) => (item?.reach ? `Mede ${item.reach.counts === 'interest' ? 'os juros' : 'a dívida'}${{ USD: ' em dólar', foreign: ' em moeda estrangeira' }[item.reach.currency] ?? ''} de ${item.reach.entities ? item.entity ?? 'uma empresa' : 'todo o grupo'}` : null);
