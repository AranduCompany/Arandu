// Caminho até as alternativas de estrutura de uma operação (Cenários). Separado do módulo de textos para que Carteira, Twin e
// Central levem só o link, não a tela inteira.
/** @param {{facility_id: string, legal_entity_id: string}} operation */
export const alternativesHref = ({ facility_id: id, legal_entity_id: entity }) => `/finance/economic-impact.html?${new URLSearchParams({ entidade: entity, operacao: id })}`;
/** Só operação em reais ligada ao CDI ou ao IPCA tem alternativas calculáveis. */
export const hasAlternatives = ({ indexer, currency }) => ['cdi', 'ipca'].includes(indexer) && currency === 'BRL';
