// Proposta escolhida → termos do contrato: o mesmo dado com outro nome. Só pares na mesma base (mensal com mensal, anual com
// anual): são os que o banco confere ao vincular o contrato à decisão (docs/supabase-financial-external-decision.sql).
// Nada é convertido, calculado ou completado; quem registra confere cada valor no contrato assinado.
import { contractTermFields } from './contract-terms.mjs';

export const PROPOSAL_TERM_PAIRS = Object.freeze([
  ['offered_amount', 'principal_amount'], ['interest_rate_month', 'rate_pct_month'], ['index_spread', 'spread_pct_year'], ['index', 'indexer'],
  ['amortization', 'amortization'], ['mdr_debit', 'mdr_debit_pct'], ['mdr_credit_cash', 'mdr_credit_pct'], ['mdr_credit_installment', 'mdr_installment_pct'],
  ['pix_fee', 'pix_pct'], ['anticipation_rate', 'anticipation_pct_month'], ['settlement_days', 'settlement_days']
]);

// O que só a proposta enviada pelo portal declara: o banco não confere, e quem registra confere no contrato assinado como os demais.
export const PORTAL_TERM_PAIRS = Object.freeze([['index_percentage', 'di_percentage']]);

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
export const contractTermsFromProposal = (product, terms) => matching(product, terms, [...PROPOSAL_TERM_PAIRS, ...PORTAL_TERM_PAIRS]);

/** Termos que a operação registrada informa. O número do contrato vem da referência gravada pela importação ("Contrato 123"). */
export const contractTermsFromOperation = (product, facility) => matching(product,
  { ...facility, contract_number: /^Contrato (\S.{0,79})$/.exec(facility?.source_reference ?? '')?.[1] ?? null }, OPERATION_TERM_PAIRS);

const FRACTION = 10n ** 18n;
/** Taxa mensal → efetiva anual equivalente, com 4 casas: (1 + i)^12 − 1, em inteiros. O cadastro da operação só tem a taxa ao ano. */
export function annualFromMonthly(value) {
  const match = /^(\d{1,3})(?:\.(\d{1,8}))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const monthly = (BigInt(match[1]) * 10n ** 8n + BigInt((match[2] ?? '').padEnd(8, '0'))) * (FRACTION / 10n ** 10n);
  let factor = FRACTION;
  for (let month = 0; month < 12; month += 1) factor = (factor * (FRACTION + monthly) + FRACTION / 2n) / FRACTION;
  const units = ((factor - FRACTION) * 1000000n + FRACTION / 2n) / FRACTION;
  return Number(units) / 10000;
}

/**
 * A proposta que a decisão registrou, como estava no momento dela: { version, terms, currency }. Null quando a
 * fotografia não a traz; nesse caso ninguém completa com a proposta de hoje, que pode ser outra.
 */
export function acceptedProposal(decision) {
  const found = decision?.external_proposal_id ? decision.snapshot?.selected_source && { ...decision.snapshot.selected_source, version: decision.external_proposal_version }
    : Array.isArray(decision?.snapshot?.proposals) ? decision.snapshot.proposals.find((row) => row.proposal_id === decision.proposal_id) : null;
  if (!found || !Number.isInteger(found.version) || found.version < 1 || !found.terms || typeof found.terms !== 'object' || Array.isArray(found.terms)) return null;
  return { version: found.version, terms: found.terms, currency: found.currency ?? null };
}

const OPERATION_FROM_PROPOSAL = Object.freeze(['principal_amount', 'indexer', 'spread_pct_year', 'amortization']);
/**
 * Proposta aceita → cadastro da operação. Os pares são os do contrato; a taxa mensal só vira anual na prefixada, onde ela é a taxa
 * da operação. Nas indexadas a taxa mensal é a estimativa da instituição, e o cadastro usa indexador e spread.
 */
export function operationFromProposal({ terms, currency = null }) {
  const paired = Object.fromEntries(contractTermsFromProposal('credit', terms).filter(({ key }) => OPERATION_FROM_PROPOSAL.includes(key)).map(({ key, value }) => [key, value]));
  const annual = paired.indexer === 'pre' ? annualFromMonthly(terms.interest_rate_month) : null;
  return { ...(typeof terms.product_name === 'string' && terms.product_name.trim() ? { name: terms.product_name.trim() } : {}), ...(currency ? { currency } : {}), ...paired, ...(annual ? { rate_pct_year: annual } : {}) };
}
