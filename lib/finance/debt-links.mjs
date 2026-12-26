// Caminho até as alternativas de estrutura de uma operação (Cenários). Separado do módulo de textos para que Carteira, Twin e
// Central levem só o link, não a tela inteira.
/** @param {{facility_id: string, legal_entity_id: string}} operation */
export const alternativesHref = ({ facility_id: id, legal_entity_id: entity }) => `/finance/economic-impact.html?${new URLSearchParams({ entidade: entity, operacao: id })}`;
/** Só operação em reais, em CDI, em IPCA ou prefixada, tem alternativas calculáveis. */
export const hasAlternatives = ({ indexer, currency }) => ['cdi', 'ipca', 'pre'].includes(indexer) && currency === 'BRL';

/** Cenários já no fator que move a dívida: o CDI tem aba própria; IPCA e câmbio ficam em "Vários fatores". Sem fator, só a empresa. */
export function factorHref(factor, entity) {
  const query = new URLSearchParams({ ...(entity ? { entidade: entity } : {}), ...(['ipca', 'fx'].includes(factor) ? { cenario: factor } : {}) }).toString();
  return `/finance/economic-impact.html${query ? `?${query}` : ''}#${factor === 'cdi' ? 'juros' : 'fatores'}`;
}
/** O fator com cenário que move esta operação: em dólar, o câmbio; em reais, o indexador. */
export const operationFactor = ({ currency, indexer }) => (currency === 'USD' ? 'fx' : currency === 'BRL' && ['cdi', 'ipca'].includes(indexer) ? indexer : null);
