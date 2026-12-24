// Nome de cada consulta econômica para leitura. À parte do relatório da conversa, que só a Central monta.
export const TOOL_LABEL = {
  list_authorized_entities: 'Entidades autorizadas', get_company_context: 'Contexto da empresa', get_facilities: 'Operações de dívida', get_di_exposures: 'Exposições ao CDI',
  get_debt_concentration: 'Concentração da dívida', get_covenants: 'Covenants', get_market_observation: 'Observação de mercado (Banco Central)', calculate_cdi_impact: 'Impacto de choque no CDI',
  compare_cdi_scenarios: 'Comparação de cenários de CDI', compare_refinancing_alternative: 'Comparação de refinanciamento com condições informadas', compare_debt_alternatives: 'Alternativas de estrutura da operação', plan_investigation: 'Plano de investigação',
  list_material_events: 'Eventos materiais', list_economic_missions: 'Missões', prepare_mission_proposal: 'Preparação de missão', read_financial: 'Registros financeiros', contract_terms: 'Termos do contrato', contracts_expiring: 'Contratos a vencer',
  get_ipca_exposures: 'Exposições ao IPCA', compare_ipca_scenarios: 'Comparação de cenários de IPCA', compare_multifactor_scenarios: 'Cenários combinados de CDI e IPCA',
  get_debt_service_profile: 'Principal declarado a vencer', project_liquidity_position: 'Calendário de liquidez', get_financial_costs: 'Custos financeiros observados', get_realized_payments: 'Pagamentos realizados', get_financial_performance: 'Desempenho do custo pago', get_payment_divergences: 'Divergências de pagamento', get_liquidity_commitments: 'Compromissos futuros', compare_covenant_ebitda: 'Covenant sob choque de EBITDA', compare_composite_scenarios: 'Quadro composto de cenários', get_projected_debt_service: 'Serviço projetado da dívida', get_capital_structure: 'Estrutura de capital', get_fx_exposures: 'Exposição cambial', compare_fx_scenarios: 'Cenários de câmbio'
};
/**
 * Texto de motor que cita outra ferramenta pelo código sai com o nome de tela. A troca é só na apresentação: o texto
 * original faz parte do hash das etapas guardadas e não pode mudar na origem.
 */
export const readableText = (text) => (typeof text === 'string' ? text.replace(/\b(?:get|compare|calculate|list|plan|prepare|read)_[a-z_]+\b/g, (code) => (Object.hasOwn(TOOL_LABEL, code) ? `"${TOOL_LABEL[code]}"` : 'outra consulta')) : text);
