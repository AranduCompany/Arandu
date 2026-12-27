// Contrato × operações de dívida (ARA-31, inteligência contratual): compara o que o contrato vigente diz, o que o documento
// revisado confirmou e o que a operação registra. Pura: não calcula economia, não escolhe a fonte certa e não corrige nada.
// Diferença é um fato entre dois registros; a causa (aditivo, erro de digitação, versão antiga) não está nos dados.
import { annualFromMonthly, operationFromProposal } from './decided-contract-terms.mjs';

// [chave da linha, rótulo, tipo, termo do contrato, campo da operação]
const FIELDS = Object.freeze([
  ['currency', 'Moeda', 'text', 'currency', 'currency'], ['principal', 'Principal contratado', 'money', 'principal_amount', 'principal_amount'],
  ['limit', 'Limite', 'money', 'limit_amount', 'approved_limit'], ['indexer', 'Indexador', 'enum', 'indexer', 'indexer'],
  ['spread', 'Spread (% a.a.)', 'percent', 'spread_pct_year', 'spread_pct_year'], ['rate', 'Taxa (% a.a.)', 'percent', 'rate_pct_year', 'rate_pct_year'],
  ['amortization', 'Amortização', 'enum', 'amortization', 'amortization'], ['starts_on', 'Início', 'date', null, 'starts_on'], ['ends_on', 'Vencimento', 'date', null, 'maturity_on']
]);
const NUMERIC = new Set(['money', 'percent']);
const blank = (value) => value === undefined || value === null || value === '';
const equal = (type, a, b) => (NUMERIC.has(type) ? Number(a) === Number(b) : String(a) === String(b));

/**
 * Uma linha por campo que ao menos uma das fontes informa.
 * state: same | different | only_contract | only_operation | not_comparable (valor do contrato cobre mais de uma operação).
 */
export function compareContractOperation({ contract, terms = null, operation, operations = 1 }) {
  const rows = [];
  for (const [key, label, type, term, field] of FIELDS) {
    const agreed = term ? terms?.[term] ?? (term === 'currency' ? contract.currency : null) : contract[key];
    const recorded = operation[field];
    if (blank(agreed) && blank(recorded)) continue;
    const row = { key, label, type, contract: blank(agreed) ? null : agreed, operation: blank(recorded) ? null : recorded };
    if (row.contract === null) row.state = 'only_operation';
    else if (row.operation === null) row.state = 'only_contract';
    else if (type === 'money' && operations > 1 && !equal(type, agreed, recorded)) row.state = 'not_comparable';
    else row.state = equal(type, agreed, recorded) ? 'same' : 'different';
    rows.push(row);
  }
  return rows;
}

/** Fato confirmado em documento que difere do termo vigente. Termo ausente é lacuna, não diferença. */
export function documentDifferences({ terms = null, suggestions = [], conflicts = [] }) {
  const numeric = (value) => value !== '' && Number.isFinite(Number(value));
  const differs = (a, b) => (numeric(a) && numeric(b) ? Number(a) !== Number(b) : String(a).toLowerCase() !== String(b).toLowerCase());
  return {
    different: suggestions.filter((item) => !blank(terms?.[item.key]) && differs(terms[item.key], item.value)).map((item) => ({ key: item.key, label: item.label, contract: terms[item.key], document: item.value, source: item.source })),
    missing_in_terms: suggestions.filter((item) => blank(terms?.[item.key])).map((item) => ({ key: item.key, label: item.label, document: item.value, source: item.source })),
    conflicts: conflicts.map((item) => ({ key: item.key, label: item.label }))
  };
}

const digits = (value) => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Operações sem contrato que podem ser deste: mesma instituição e mesma empresa. Número igual vem primeiro; quem vincula é a pessoa. */
export function linkCandidates({ contract, terms = null, facilities }) {
  const number = digits(terms?.contract_number);
  return facilities
    .filter((row) => !row.contract_id && row.status === 'active' && row.provider_id === contract.provider_id && (row.legal_entity_id ?? null) === (contract.legal_entity_id ?? null))
    .map((row) => ({ id: row.id, name: row.name, reference: row.source_reference ?? null, same_number: Boolean(number) && digits(row.source_reference).endsWith(number) }))
    .sort((a, b) => Number(b.same_number) - Number(a.same_number) || a.name.localeCompare(b.name, 'pt-BR'));
}

const fromProposal = (version) => `condições da proposta aceita, versão ${version}`;
/**
 * Registro inicial de uma operação a partir do contrato: o que a versão vigente informa, com a origem declarada. `accepted` é a
 * proposta que a decisão registrou (acceptedProposal): completa só o que o contrato não diz. `from_proposal` lista os campos que
 * vieram dela e `monthly_rate_pct` a taxa mensal que virou anual, para a tela dizer e a pessoa conferir no documento.
 */
export function operationFromContract(contract, effective, accepted = null) {
  const terms = effective?.terms ?? {};
  const converted = blank(terms.rate_pct_year) && terms.indexer === 'pre' ? annualFromMonthly(terms.rate_pct_month) : null;
  const own = Object.fromEntries(Object.entries({
    name: contract.title || null, provider_id: contract.provider_id, legal_entity_id: contract.legal_entity_id ?? null, contract_id: contract.id,
    currency: terms.currency || contract.currency || null, approved_limit: terms.limit_amount, principal_amount: terms.principal_amount, indexer: terms.indexer,
    spread_pct_year: terms.spread_pct_year, rate_pct_year: terms.rate_pct_year ?? converted, amortization: terms.amortization, starts_on: contract.starts_on, maturity_on: contract.ends_on
  }).filter(([, value]) => !blank(value)));
  // Só proposta de crédito vira dívida: nos outros produtos os mesmos campos têm outro sentido.
  const offered = accepted && contract.product === 'credit' ? operationFromProposal(accepted) : {};
  // Taxa e spread só fazem sentido com o indexador deles: se o contrato diz outro, os da proposta ficam de fora.
  const other = !blank(own.indexer) && own.indexer !== offered.indexer;
  const borrowed = Object.entries(offered).filter(([key]) => blank(own[key]) && !(other && ['spread_pct_year', 'rate_pct_year'].includes(key)));
  const from_proposal = borrowed.map(([key]) => key);
  const reference = [terms.contract_number ? `Contrato ${terms.contract_number}` : 'Contrato', effective?.version ? `versão ${effective.version}` : null,
    from_proposal.some((key) => key !== 'name') ? fromProposal(accepted.version) : null].filter(Boolean).join(', ');
  return { draft: { ...own, ...Object.fromEntries(borrowed), source: 'contract', source_reference: reference }, from_proposal,
    monthly_rate_pct: from_proposal.includes('rate_pct_year') ? Number(accepted.terms.interest_rate_month) : converted ? Number(terms.rate_pct_month) : null };
}
