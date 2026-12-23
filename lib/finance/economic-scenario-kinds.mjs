// Tipos de cenário da página Cenários (ARA-51). Cada tipo aponta para UM motor determinístico já existente no servidor; aqui
// ficam só nome, explicação, o que a entidade precisa ter registrado e a tradução das recusas. Nenhum número nasce aqui.
export const SCENARIO_KINDS = Object.freeze({
  ipca: { tool: 'compare_ipca_scenarios', label: 'Inflação (IPCA)', needs: 'ipca', objective: 'inflation',
    about: 'Compara hipóteses de IPCA no serviço das operações corrigidas por inflação. O primeiro cenário é a base; meses com índice publicado não mudam.',
    missing: 'Nenhuma operação corrigida por IPCA registrada nesta entidade.' },
  fx: { tool: 'compare_fx_scenarios', label: 'Câmbio (dólar)', needs: 'usd', objective: 'scenario',
    about: 'Traduz para reais o saldo e o principal a vencer em dólar. A base é a taxa oficial na data de corte. Saldo e caixa são naturezas distintas e não se somam.',
    missing: 'Nenhuma operação em dólar registrada nesta entidade.' },
  combined: { tool: 'compare_multifactor_scenarios', label: 'Juros e inflação juntos', needs: null, objective: 'scenario',
    about: 'Aplica hipóteses de CDI e de IPCA ao mesmo tempo. O primeiro cenário é a base e todos usam os mesmos fatores. Cada canal aparece separado; a soma só existe quando é defensável.',
    missing: null },
  covenant: { tool: 'compare_covenant_ebitda', label: 'EBITDA e covenants', needs: 'covenants', objective: 'covenants',
    about: 'Mostra como o índice de um covenant reage a quedas ou altas de EBITDA. EBITDA e denominador são valores seus; o resultado não confirma conformidade.',
    missing: 'Nenhum covenant financeiro ativo registrado nesta entidade.' },
  refinancing: { tool: 'compare_refinancing_alternative', label: 'Condições de crédito', needs: null, objective: 'refinancing',
    about: 'Compara a condição atual com uma alternativa que você informar. Não busca oferta, não indica instituição e não recomenda a troca.',
    missing: null }
});
export const isScenarioKind = (kind) => Object.hasOwn(SCENARIO_KINDS, kind);

const REFUSALS = Object.freeze({
  no_ipca_exposure: 'Nenhuma operação corrigida por IPCA registrada nesta entidade.',
  no_calculable_ipca_operation: 'As operações em IPCA não têm todos os termos necessários para o cálculo.',
  trailing_12m_unavailable: 'Faltam 12 meses consecutivos de IPCA publicado para usar como referência.',
  fx_rate_unavailable: 'A taxa oficial do dólar não está disponível na data de corte.',
  no_calculable_channel: 'Nem o CDI nem o IPCA puderam ser calculados com os dados atuais.',
  covenant_not_found: 'O covenant escolhido não está registrado e ativo nesta entidade.',
  assumption_not_declared: 'Falta informar uma das hipóteses.',
  engine_rejected: 'O cálculo não aceita esta combinação de valores.'
});
/** Texto da recusa. Código desconhecido não aparece na tela. */
export const scenarioRefusalText = (code) => REFUSALS[code] ?? 'O cálculo não foi feito com os dados e as hipóteses atuais.';

/** Se o tipo pode ser calculado com o que está registrado: true, false ou null (não consultado). */
export function scenarioApplicable(kind, factors) {
  const need = SCENARIO_KINDS[kind]?.needs;
  if (!need) return true;
  const value = factors?.[need];
  if (value === null || value === undefined) return null;
  return Array.isArray(value) ? value.length > 0 : value > 0;
}
