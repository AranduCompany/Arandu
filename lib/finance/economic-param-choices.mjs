// O que a etapa aceita, tirado do que está registrado (ARA-31): cláusula e operação entram por lista, não por nome digitado de
// memória. Leitura que falhou não vira lista vazia: o campo volta a ser de texto, e o servidor confere o nome.
const DEBT = 'denominator_over_ebitda', COVERAGE = 'ebitda_over_denominator';
const NEEDS = Object.freeze({
  compare_covenant_ebitda: { clause: () => true, none: 'Nenhum covenant financeiro ativo nesta empresa nem no nível do grupo.' },
  compare_proposal_debt_effect: { clause: (row) => row.form === DEBT, none: 'Nenhum limite de dívida sobre EBITDA ativo nesta empresa nem no nível do grupo.', operation: (row) => row.currency === 'BRL' && row.outstanding !== null },
  compare_proposal_interest_coverage: { clause: (row) => row.form === COVERAGE, none: 'Nenhum covenant de cobertura de juros ativo nesta empresa nem no nível do grupo.', operation: () => true }
});

/** Quais leituras o formulário da ferramenta precisa. */
export const choiceSources = (tool) => ({ clauses: Boolean(NEEDS[tool]?.clause), operations: Boolean(NEEDS[tool]?.operation) });

/**
 * @param {{clauses?: {title:string, form:string|null}[]|null, operations?: {operation:string, currency:string, outstanding:string|null}[]|null}} records null: não lido
 * @returns {{choices: Record<string, string[]>, notes: Record<string, string>, clauses: {title:string, form:string|null}[]|null}}
 */
export function paramChoices(tool, { clauses = null, operations = null } = {}) {
  const need = NEEDS[tool], choices = {}, notes = {};
  if (need?.clause && clauses) {
    choices.covenant_title = clauses.filter(need.clause).map((row) => row.title);
    if (!choices.covenant_title.length) notes.covenant_title = need.none;
  }
  if (need?.operation && operations) {
    choices.settles_operation = [...new Set(operations.filter(need.operation).map((row) => row.operation).filter(Boolean))];
    notes.settles_operation = choices.settles_operation.length ? 'Sem escolha: dívida nova.' : 'Nenhuma operação registrada que esta conta possa quitar. A proposta entra como dívida nova.';
  }
  return { choices, notes, clauses: need?.clause ? clauses : null };
}
