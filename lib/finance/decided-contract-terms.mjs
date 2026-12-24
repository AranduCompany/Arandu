// Proposta escolhida → termos do contrato: o mesmo dado com outro nome. Só pares na mesma base (mensal com mensal, anual com
// anual): são os que o banco confere ao vincular o contrato à decisão (docs/supabase-financial-external-decision.sql).
// Nada é convertido, calculado ou completado; quem registra confere cada valor no contrato assinado.
import { contractTermFields } from './contract-terms.mjs';

export const PROPOSAL_TERM_PAIRS = Object.freeze([
  ['offered_amount', 'principal_amount'], ['interest_rate_month', 'rate_pct_month'], ['index_spread', 'spread_pct_year'], ['index', 'indexer'],
  ['amortization', 'amortization'], ['mdr_debit', 'mdr_debit_pct'], ['mdr_credit_cash', 'mdr_credit_pct'], ['mdr_credit_installment', 'mdr_installment_pct'],
  ['pix_fee', 'pix_pct'], ['anticipation_rate', 'anticipation_pct_month'], ['settlement_days', 'settlement_days']
]);

/** Termos do contrato que a proposta escolhida informa: [{ key, value }]. Valor sem equivalente no contrato fica de fora. */
export function contractTermsFromProposal(product, terms) {
  const fields = new Map(contractTermFields(product).map((spec) => [spec.key, spec]));
  return PROPOSAL_TERM_PAIRS.flatMap(([source, key]) => {
    const value = terms?.[source], spec = fields.get(key);
    if (value === undefined || value === null || value === '' || !spec) return [];
    return spec.type === 'enum' && !spec.options.includes(value) ? [] : [{ key, value }];
  });
}
