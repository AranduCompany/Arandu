// O que as telas precisam saber dos cenários guardados sem carregar o módulo que monta o quadro.
export const SAVED_COMPARE_MIN = 2;
export const SAVED_COMPARE_MAX = 4;
/** Motores de cenário: a investigação com uma etapa deles aparece entre os cenários guardados. */
export const SCENARIO_TOOLS = Object.freeze(['compare_multifactor_scenarios', 'compare_cdi_scenarios', 'compare_ipca_scenarios', 'compare_fx_scenarios',
  'compare_covenant_ebitda', 'project_liquidity_position', 'compare_refinancing_alternative', 'compare_debt_alternatives']);
/** Cenários com as hipóteses de uma investigação já no formulário. */
export const reopenScenarioHref = ({ id, legal_entity_id }) => `/finance/economic-impact.html?${new URLSearchParams({ entidade: legal_entity_id, reabrir: id })}`;
