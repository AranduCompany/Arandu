// Proposta escolhida → termos do contrato: o mesmo dado com outro nome. Só pares na mesma base (mensal com mensal, anual com
// anual): são os que o banco confere ao vincular o contrato à decisão (docs/supabase-financial-external-decision.sql).
// Nada é convertido, calculado ou completado; quem registra confere cada valor no contrato assinado.
import { contractTermFields } from './contract-terms.mjs';

export const PROPOSAL_TERM_PAIRS = Object.freeze([
  ['offered_amount', 'principal_amount'], ['interest_rate_month', 'rate_pct_month'], ['index_spread', 'spread_pct_year'], ['index', 'indexer'],
  ['amortization', 'amortization'], ['mdr_debit', 'mdr_debit_pct'], ['mdr_credit_cash', 'mdr_credit_pct'], ['mdr_credit_installment', 'mdr_installment_pct'],
  ['pix_fee', 'pix_pct'], ['anticipation_rate', 'anticipation_pct_month'], ['settlement_days', 'settlement_days']
]);

// Operação já registrada na carteira → termos do contrato dela. A condição é a que a empresa declarou, não a do documento.
export const OPERATION_TERM_PAIRS = Object.freeze([
  ['contract_number', 'contract_number'], ['currency', 'currency'], ['principal_amount', 'principal_amount'], ['approved_limit', 'limit_amount'], ['indexer', 'indexer'],
  ['spread_pct_year', 'spread_pct_year'], ['rate_pct_year', 'rate_pct_year'], ['amortization', 'amortization']
]);

function matching(product, terms, pairs) {
  const fields = new Map(contractTermFields(product).map((spec) => [spec.key, spec]));
  return pairs.flatMap(([source, key]) => {
    const value = terms?.[source], spec = fields.get(key);
    if (value === undefined || value === null || value === '' || !spec) return [];
    return spec.type === 'enum' && !spec.options.includes(value) ? [] : [{ key, value }];
  });
}

/** Termos do contrato que a proposta escolhida informa: [{ key, value }]. Valor sem equivalente no contrato fica de fora. */
export const contractTermsFromProposal = (product, terms) => matching(product, terms, PROPOSAL_TERM_PAIRS);

/** Termos que a operação registrada informa. O número do contrato vem da referência gravada pela importação ("Contrato 123"). */
export const contractTermsFromOperation = (product, facility) => matching(product,
  { ...facility, contract_number: /^Contrato (\S.{0,79})$/.exec(facility?.source_reference ?? '')?.[1] ?? null }, OPERATION_TERM_PAIRS);
