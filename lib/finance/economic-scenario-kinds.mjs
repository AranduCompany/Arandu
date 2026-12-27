// Tipos de cenário da página Cenários (ARA-51). Cada tipo aponta para UM motor determinístico já existente no servidor; aqui
// ficam só nome, explicação, o que a entidade precisa ter registrado e a tradução das recusas. Nenhum número nasce aqui.
export const SCENARIO_KINDS = Object.freeze({
  // `combined` usa a rota própria (economic-combined-scenario.mjs), que chama um motor por fator; `tool` é o de juros e inflação.
  combined: { tool: 'compare_multifactor_scenarios', label: 'Cenário combinado', needs: null, objective: 'scenario',
    about: 'Muda juros, inflação, câmbio e EBITDA ao mesmo tempo. A base é o que está registrado e o que o Banco Central publicou; cada alternativa muda um ou mais fatores.',
    missing: null },
  ipca: { tool: 'compare_ipca_scenarios', label: 'Inflação (IPCA)', needs: 'ipca', objective: 'inflation',
    about: 'Compara hipóteses de IPCA no serviço das operações corrigidas por inflação. O primeiro cenário é a base; meses com índice publicado não mudam.',
    missing: 'Nenhuma operação corrigida por IPCA registrada nesta entidade.' },
  fx: { tool: 'compare_fx_scenarios', label: 'Câmbio (dólar)', needs: 'usd', objective: 'scenario',
    about: 'Traduz para reais o saldo e o principal a vencer em dólar. A base é a taxa oficial na data de corte. Saldo e caixa são naturezas distintas e não se somam.',
    missing: 'Nenhuma operação em dólar registrada nesta entidade.' },
  covenant: { tool: 'compare_covenant_ebitda', label: 'EBITDA e covenants', needs: 'covenants', objective: 'covenants',
    about: 'Mostra como o índice de um covenant reage a quedas ou altas de EBITDA. EBITDA e denominador são valores seus; o resultado não confirma conformidade.',
    missing: 'Nenhum covenant financeiro ativo registrado nesta entidade.' },
  liquidity: { tool: 'project_liquidity_position', label: 'Liquidez', needs: null, objective: 'debt_service',
    about: 'Mostra o que vence por mês e, com o caixa e as entradas que você declarar, em que mês o saldo fica mais apertado. Sem esses valores, mostra só o calendário e o que falta.',
    missing: null },
  refinancing: { tool: 'compare_refinancing_alternative', label: 'Condições de crédito', needs: null, objective: 'refinancing',
    about: 'Compara a condição atual com uma alternativa que você informar. Não busca oferta, não indica instituição e não recomenda a troca.',
    missing: null }
});
export const isScenarioKind = (kind) => Object.hasOwn(SCENARIO_KINDS, kind);

const REFUSALS = Object.freeze({
  no_ipca_exposure: 'Nenhuma operação corrigida por IPCA registrada nesta entidade.',
  no_calculable_ipca_operation: 'As operações em IPCA não têm todos os termos necessários para o cálculo.',
  trailing_12m_unavailable: 'Faltam 12 meses consecutivos de IPCA publicado para usar como referência.',
  fx_rate_unavailable: 'A taxa oficial do dólar não está disponível na data de corte. Informe o dólar em reais em todos os cenários para converter sem ela.',
  no_calculable_channel: 'Nem o CDI nem o IPCA puderam ser calculados com os dados atuais.',
  no_fx_exposure: 'Nenhuma operação em dólar registrada nesta entidade.',
  source_unavailable: 'Uma fonte necessária para este fator não respondeu. Tente de novo em instantes.',
  covenant_not_found: 'O covenant escolhido não está registrado e ativo nesta entidade.',
  assumption_not_declared: 'Falta informar uma das hipóteses.',
  event_outside_horizon: 'Há recebimento ou gasto em um mês fora do período escolhido.',
  proposal_unavailable: 'Uma das propostas não está mais disponível para esta entidade. Atualize a lista e escolha de novo.',
  funding_date_invalid: 'A data do crédito precisa estar no período do plano, depois da data de corte e entre os dias 1 e 28.',
  settlement_basis_missing: 'A operação escolhida para quitar é prefixada. Escolha em Caixa e entradas como contar os juros dela.',
  settlement_not_calculated: 'A operação escolhida para quitar não tem um cronograma de parcelas que feche com o saldo registrado. Complete o registro dela ou escolha outra.',
  settlement_after_last_installment: 'Nessa data a operação escolhida já não tem parcela a vencer: quitar pagaria a mesma dívida duas vezes. Use uma data antes da última parcela dela.',
  line_loss_month_invalid: 'O mês da perda precisa estar no período do plano e terminar depois da data de corte.',
  institution_unavailable: 'Uma das instituições não tem mais operação ativa nesta entidade. Atualize a lista e escolha de novo.',
  institution_ambiguous: 'Há duas instituições registradas com este nome. Ajuste o cadastro para o estudo saber de qual se trata.',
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
