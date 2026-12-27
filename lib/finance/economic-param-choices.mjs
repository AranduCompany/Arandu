// O que a etapa aceita, tirado do que está registrado (ARA-31): cláusula e operação entram por lista, não por nome digitado de
// memória. Leitura que falhou não vira lista vazia: o campo volta a ser de texto, e o servidor confere o nome.
const DEBT = 'denominator_over_ebitda', COVERAGE = 'ebitda_over_denominator';
const NEEDS = Object.freeze({
  compare_covenant_ebitda: { clause: () => true, own: true, none: 'Nenhum covenant financeiro ativo nesta empresa nem no nível do grupo.' },
  compare_proposal_debt_effect: { clause: (row) => row.form === DEBT, none: 'Nenhum limite de dívida sobre EBITDA ativo nesta empresa nem no nível do grupo.', operation: (row) => row.currency === 'BRL' && row.outstanding !== null },
  compare_proposal_interest_coverage: { clause: (row) => row.form === COVERAGE, none: 'Nenhum covenant de cobertura de juros ativo nesta empresa nem no nível do grupo.', operation: () => true }
});

/** Quais leituras o formulário da ferramenta precisa. */
export const choiceSources = (tool) => ({ clauses: Boolean(NEEDS[tool]?.clause), operations: Boolean(NEEDS[tool]?.operation) });

const ABOVE = 'Cláusula da empresa desta unidade pede os valores da empresa inteira.';
const UNREAD = 'Não foi possível conferir se há cláusula na empresa desta unidade.';
const OF_COMPANY = 'Os covenants registrados são da empresa desta unidade. Faça esta conta numa investigação dela.';

/**
 * `company`: cláusulas da empresa, quando a investigação é de uma unidade dela. Onde os valores do índice são só os informados, elas
 * entram na lista; onde a conta soma dívida registrada, ficam com a empresa, e a dica diz isso.
 * @param {{clauses?: {title:string, form:string|null}[]|null, company?: {label:string, form:string|null}[]|null, operations?: {operation:string, currency:string, outstanding:string|null}[]|null}} records null: não lido
 * @returns {{choices: Record<string, string[]>, notes: Record<string, string>, clauses: {title:string, form:string|null, debt?:object|null}[]|null}}
 */
export function paramChoices(tool, { clauses = null, company = [], operations = null } = {}) {
  const need = NEEDS[tool], choices = {}, notes = {};
  // Sem saber se há cláusula da empresa acima, uma lista vazia pareceria ausência: o campo fica de texto.
  if (need?.clause && clauses && (company || clauses.some(need.clause))) {
    const own = clauses.filter(need.clause).map((row) => row.title), above = need.own ? [] : (company ?? []).filter(need.clause).map((row) => row.label);
    choices.covenant_title = [...own, ...above];
    if (above.length) notes.covenant_title = ABOVE;
    else if (!own.length) notes.covenant_title = need.own && company.length ? OF_COMPANY : need.none;
    else if (!company && !need.own) notes.covenant_title = UNREAD;
  }
  if (need?.operation && operations) {
    choices.settles_operation = [...new Set(operations.filter(need.operation).map((row) => row.operation).filter(Boolean))];
    notes.settles_operation = choices.settles_operation.length ? 'Sem escolha: dívida nova.' : 'Nenhuma operação registrada que esta conta possa quitar. A proposta entra como dívida nova.';
  }
  // A cláusula da empresa entra com o nome que está na lista, para quem lê a dívida dela pelo nome escolhido.
  return { choices, notes, clauses: need?.clause && clauses ? [...clauses, ...(need.own ? [] : company ?? []).map((row) => ({ ...row, title: row.label }))] : null };
}
