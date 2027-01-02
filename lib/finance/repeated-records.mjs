// O mesmo registro entrando duas vezes (ARA-43, ARA-34). Operação, garantia e cláusula não têm chave de repetição no banco: se a
// resposta do servidor se perde e a pessoa envia de novo, a dívida, o valor comprometido ou o período a medir aparece em dobro.
// Aqui fica só a regra que reconhece o registro parecido. Ela nunca decide: a tela mostra o que já existe e a pessoa responde.
//   * valor e identidade precisam coincidir: mesma instituição, empresa e moeda, mesmo valor, e mesmo nome ou mesmo vencimento;
//   * qualquer dado informado nos dois lados e diferente (referência, contrato, início, índice, taxa) diz que são dívidas diferentes.
import { fold } from './facility-import-fields.mjs';

const given = (value) => value !== null && value !== undefined && value !== '';
const number = (a, b) => Number(a) === Number(b);
const words = (a, b) => fold(a) === fold(b);
const exact = (a, b) => String(a) === String(b);
/** Informado nos dois lados e diferente. */
const apart = (a, b, key, equal) => given(a[key]) && given(b[key]) && !equal(a[key], b[key]);
/** Informado nos dois lados e igual. */
const alike = (a, b, key, equal) => given(a[key]) && given(b[key]) && equal(a[key], b[key]);
/** O mesmo valor, ou ausente nos dois. */
const match = (a, b, key) => (a[key] || null) === (b[key] || null);

const DEBT_FACTS = [['principal_amount', number], ['approved_limit', number], ['maturity_on', exact], ['starts_on', exact], ['indexer', exact], ['spread_pct_year', number], ['rate_pct_year', number],
  ['contract_id', exact], ['source_reference', words]];
export function sameDebt(a, b) {
  return ['provider_id', 'currency', 'kind', 'legal_entity_id'].every((key) => match(a, b, key)) && !DEBT_FACTS.some(([key, equal]) => apart(a, b, key, equal))
    && ['principal_amount', 'approved_limit'].some((key) => alike(a, b, key, number)) && (words(a.name, b.name) || alike(a, b, 'maturity_on', exact));
}

export function sameGuarantee(a, b) {
  return ['kind', 'currency', 'legal_entity_id', 'facility_id', 'contract_id'].every((key) => match(a, b, key)) && words(a.description, b.description)
    && ![['committed_amount', number], ['provider_id', exact], ['starts_on', exact], ['ends_on', exact]].some(([key, equal]) => apart(a, b, key, equal));
}

/** Índice financeiro: a mesma medida com o mesmo limite no mesmo contrato. Entrega: o mesmo título e a mesma frequência. */
export function sameClause(a, b) {
  if (a.kind !== b.kind || !match(a, b, 'contract_id') || a.frequency !== b.frequency) return false;
  if (a.kind !== 'financial_covenant') return words(a.title, b.title) && !apart(a, b, 'first_due_on', exact);
  return words(a.metric, b.metric) && a.operator === b.operator && a.unit === b.unit && match(a, b, 'currency') && alike(a, b, 'threshold', number);
}

const oldestFirst = (a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')) || String(a.id).localeCompare(String(b.id));
/** O registro mais antigo que parece ser o mesmo, ou null. */
export const alreadyRegistered = (wanted, rows, same) => [...rows].sort(oldestFirst).find((row) => same(wanted, row)) ?? null;

/** Entre os já gravados: cada registro repetido aponta o primeiro. O primeiro não é apontado, para o assunto aparecer uma vez só. */
export function repeatedRows(rows, same) {
  const found = new Map(), firsts = [];
  for (const row of [...rows].sort(oldestFirst)) {
    const first = firsts.find((other) => same(other, row));
    if (first) found.set(row.id, first); else firsts.push(row);
  }
  return found;
}
