import { brDay } from './format.mjs';
import { PRODUCTS } from './product-fields.mjs';

// Nome do contrato na escolha de um formulário: nunca o identificador interno. O contrato que nasceu de uma solicitação
// costuma não ter título: vale o título dela. Sem nenhum dos dois, instituição, produto e fim da vigência, que se lê igual antes e depois da data.
export function contractOptionLabel(contract = {}) {
  const provider = contract.provider_name || null;
  const head = contract.title || contract.rfq_title || null;
  if (head) return [head, provider].filter(Boolean).join(' · ');
  const ends = contract.ends_on ? `até ${brDay(contract.ends_on)}` : null;
  return [provider, PRODUCTS[contract.product]?.label, ends].filter(Boolean).join(' · ') || 'Contrato sem título';
}

/** Opções do campo Contrato, em ordem alfabética e sem nenhum escolhido: o registro herda a empresa do contrato. */
export const contractOptions = (contracts) => [['', 'Selecione o contrato'],
  ...(contracts || []).map((contract) => [contract.id, contractOptionLabel(contract)]).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))];
