import { termText } from './economic-twin-copy.mjs';

// Nome de cada consulta econômica para leitura. À parte do relatório da conversa, que só a Central monta.
export const TOOL_LABEL = {
  list_authorized_entities: 'Entidades autorizadas', get_company_context: 'Contexto da empresa', get_facilities: 'Operações de dívida', get_di_exposures: 'Exposições ao CDI',
  get_debt_concentration: 'Concentração da dívida', get_covenants: 'Covenants', get_market_observation: 'Observação de mercado (Banco Central)', calculate_cdi_impact: 'Impacto de choque no CDI',
  compare_cdi_scenarios: 'Comparação de cenários de CDI', compare_refinancing_alternative: 'Comparação de refinanciamento com condições informadas', compare_debt_alternatives: 'Alternativas de estrutura da operação', plan_investigation: 'Plano de investigação',
  list_economic_events: 'Acontecimentos econômicos', compare_debt_records: 'Documento, contrato e cadastro', get_debt_guarantees: 'Garantias da dívida', get_operation_endings: 'Operações que terminam logo', reconcile_debt_balances: 'Saldos e pagamentos', trace_economic_impact: 'Da economia à dívida', get_market_expectations: 'Expectativas de mercado (Focus)', get_data_quality: 'Qualidade dos dados', get_twin_changes: 'O que mudou na dívida', check_mission_estimate: 'Estimado e observado das missões', get_covenant_status: 'Situação dos covenants', list_credit_proposals: 'Propostas de crédito', compare_proposal_debt_effect: 'Propostas, dívida e covenant', compare_proposal_interest_coverage: 'Propostas e cobertura de juros',
  list_material_events: 'Eventos materiais', list_economic_missions: 'Missões', prepare_mission_proposal: 'Preparação de missão', read_financial: 'Registros financeiros', contract_terms: 'Termos do contrato', contracts_expiring: 'Contratos a vencer',
  get_ipca_exposures: 'Exposições ao IPCA', compare_ipca_scenarios: 'Comparação de cenários de IPCA', compare_multifactor_scenarios: 'Cenários combinados de CDI e IPCA',
  get_debt_service_profile: 'Principal declarado a vencer', project_liquidity_position: 'Calendário de liquidez', get_financial_costs: 'Custos financeiros observados', get_realized_payments: 'Pagamentos realizados', get_financial_performance: 'Desempenho do custo pago', get_payment_divergences: 'Divergências de pagamento', get_liquidity_commitments: 'Compromissos futuros', compare_covenant_ebitda: 'Covenant sob choque de EBITDA', compare_composite_scenarios: 'Quadro composto de cenários', get_projected_debt_service: 'Serviço projetado da dívida', get_capital_structure: 'Estrutura de capital', get_fx_exposures: 'Exposição cambial', compare_fx_scenarios: 'Cenários de câmbio'
};
// Áreas do plano de investigação: gravadas em inglês com a etapa, lidas em português.
const AREA_LABEL = { 'Financial Analysis': 'Análise financeira', 'Cost Intelligence': 'Custos', 'Liquidity Intelligence': 'Liquidez', 'Capital Structure': 'Estrutura de capital', 'Scenario & Stress Testing': 'Cenários e estresse' };
// Pendências de uma operação gravadas como lista de códigos ("di_percentage, di_calendar"). Só troca quando todos são conhecidos.
const gapCodes = (text) => {
  const found = /^[a-z][a-z0-9_]*(?:, [a-z][a-z0-9_]*)*$/.test(text) ? text.split(', ').map(termText) : [null];
  return found.every(Boolean) ? found.join('; ') : null;
};
/**
 * Texto de motor que cita outra ferramenta pelo código, ou um termo do modelo de dados, sai com o nome de tela. A troca é
 * só na apresentação: o texto original faz parte do hash das etapas guardadas e não pode mudar na origem.
 */
export const readableText = (text) => (typeof text !== 'string' ? text : Object.hasOwn(AREA_LABEL, text) ? AREA_LABEL[text] : gapCodes(text) ?? text
  .replace(/\b(?:get|compare|calculate|check|list|plan|prepare|read|trace)_[a-z_]+\b/g, (code) => (Object.hasOwn(TOOL_LABEL, code) ? `"${TOOL_LABEL[code]}"` : 'outra consulta'))
  .replace(/\b([Ff])acilit(y|ies)\b/g, (_, first, end) => `${first === 'F' ? 'O' : 'o'}pera${end === 'y' ? 'ção' : 'ções'}`));
