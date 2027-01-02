import { economicImpactCents } from '../../finance/economic-impact-read.mjs';
import { buildCdiScenarioEvidence } from '../../finance/economic-cdi-scenario-evidence.mjs';
import { HttpError, json, readBody } from '../../api-core.mjs';
import { applyApiSecurityHeaders } from '../../http-security.mjs';
import { clauseHomes, entityFilter, entityOrGroup, memberOrganization, requireUuid, query, rest, UUID, GUARANTEE_DEBT } from './finance-core.mjs';
import { guaranteeOwner } from '../../finance/debt-guarantees.mjs';
import { loadSnapshotSources, projectSnapshot, readIpcaReplay, readEconomicImpact, prepareEconomicImpact, scopeAccess, scopeFrom, premisesFrom, covenantPremisesFrom, readMarketObservation } from './finance-economic-twin.mjs';
import { MISSION_COLUMNS, loadMission, missionEvents, sortDecisionQueue, readOperationsQueue, readOutcome } from './finance-economic-missions.mjs';
import { eventLabel, missionOrigin } from '../../finance/economic-mission-copy.mjs';
import { missionFollowUp } from '../../finance/mission-follow-up.mjs';
import { missionHref, missionStateLabel } from '../../finance/mission-state.mjs';
import { eventDisposition, eventInvestigation } from '../../finance/economic-event-disposition.mjs';
import { financialCopilotTools } from './finance-copilot.mjs';
import { planEconomicMission } from '../../finance/economic-mission-plan.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { SGS_SERIES, SGS_SERIES_IDS } from '../../finance/bcb-sgs-series.mjs';
import { MULTIFACTOR_METHODOLOGY, channelByHorizon, commonWindow, effectByHorizon, serviceByMonth } from '../../finance/multifactor-window.mjs';
import { interestWindows } from '../../finance/covenant-scenario-factors.mjs';
import { projectIpcaExposures, projectIpcaImpact } from '../../finance/economic-twin-ipca.mjs';
import { fetchIpcaObservations, trailing12mPct, IPCA_SERIES } from '../../finance/bcb-sgs-ipca.mjs';
import { ipcaMoney, IPCA_CONVENTION, IPCA_METHODOLOGY } from '../../finance/ipca-indexed-credit.mjs';
import { analyzeDebtConcentration } from '../../finance/debt-concentration.mjs';
import { moneyText } from '../../finance/display-text.mjs';
import { rateStructure, temporalConcentration, RATE_CLASS_LABEL } from '../../finance/capital-structure.mjs';
import { composeProjectedDebtService, addMonthsClamped, serviceMoneyCents } from '../../finance/projected-debt-service.mjs';
import { simulateIpcaCredit } from '../../finance/ipca-indexed-credit.mjs';
import { financialCostBreakdown } from '../../finance/financial-cost-intelligence.mjs';
import { createHash } from 'node:crypto';
import { pagedRows } from './finance-paged-rows.mjs';
import { endingUntil } from '../../finance/operation-endings.mjs';
import { monitorCalendarGap, monitorCalendarText } from '../../finance/di-monitor-calendar.mjs';
import { translateFx, FX_METHODOLOGY, FX_NO_BASELINE_GAP } from '../../finance/fx-translation.mjs';
import { cdiOutside, eachOutside, fxGaps, fxOutside, ipcaLater, ipcaOutside } from '../../finance/scenario-outside.mjs';
import { paymentVerificationAtCutoff, realizedPaymentsAnalysis } from '../../finance/realized-payments.mjs';
import { financialPerformance } from '../../finance/financial-performance.mjs';
import { investigatePaymentDivergences } from '../../finance/payment-divergence.mjs';
import { unevenMonths, unevenTotal } from '../../finance/payment-history.mjs';
import { competenceStart } from '../../finance/divergence-evidence.mjs';
import { completeRows, facilityIds } from './finance-economic-twin.mjs';
import { readDeclaredProfile } from './finance-declared-schedule.mjs';
import { OWN_ENTITY, covenantReading, registeredAt, twinReadTools } from './finance-agent-reads.mjs';
import { GROUP_LEVEL, readCovenants, readRelatives, unitDebt, withGroupLevel } from './finance-economic-structure.mjs';
import { repeatedBrief } from '../../finance/repeated-debt-copy.mjs';
import { repeatedRows, sameDebt } from '../../finance/repeated-records.mjs';
import { balancesByCurrency, groupLevelDebt, groupLevelPayments, outsidePaymentsTexts, outsideTexts } from '../../finance/group-level-debt.mjs';
import { OPERATORS } from '../../finance/covenants.mjs';
import { FIXED_BASES, FIXED_INTEREST_METHODOLOGY, basisStated, fixedBasis, fixedInterestText, fixedRateChannel, rateUnits } from '../../finance/fixed-rate-interest.mjs';
import { clausesNamed, covenantClauses, proposalDebtTools, registeredTitles } from './finance-agent-proposal-debt.mjs';
import { covenantBlocks, covenantNumbers, structureClause, structureCovenant, structureCovenantReasonText, validCovenantStudy } from '../../finance/structure-covenant.mjs';
import { coverageClauses, periodSaid, proposalCoverageTools } from './finance-agent-proposal-coverage.mjs';
import { COMBINED_NOTE_COPY, combinedTitle, covenantAcross, covenantAllNature } from '../../finance/economic-combined-scenario.mjs';
import { buildCommitmentEvidence } from '../../finance/economic-commitment-evidence.mjs';
import { liquidityCommitments } from '../../finance/liquidity-commitments.mjs';
import { cashProposals, proposalPlans, FUNDING_MAX } from './finance-proposal-cash.mjs';
import { settlementInterestNote } from '../../finance/proposal-plan-checks.mjs';
import { liquidityPosition, quietMonths, validLiquidityEvents, LIQUIDITY_EVENTS_MAX, LIQUIDITY_POSITION_METHODOLOGY } from '../../finance/liquidity-position.mjs';
import { notStartedText, startsText } from '../../finance/operation-start.mjs';
import { INFLOW_MARGIN_METHODOLOGY, droppedInflow, marginText, stressText, validInflowDrop } from '../../finance/liquidity-stress.mjs';
import { monthDues, tightMonthLabel } from '../../finance/liquidity-month-dues.mjs';
import { LINE_LOSS_MAX, LINE_LOSS_METHODOLOGY, LOSS_WITH_PROPOSAL_METHODOLOGY, institutionKey, lineLossPlans, lossDate, unusedLimit, validLineLoss } from '../../finance/line-loss.mjs';
import { REVOLVING_KINDS } from '../../finance/balance-reconciliation.mjs';
import { covenantEbitdaSensitivity } from '../../finance/covenant-ebitda-sensitivity.mjs';
import { refinancingBreakEven } from '../../finance/refinancing-breakeven.mjs';
import { buildScenarioBoard, SCENARIO_NATURES } from '../../finance/scenario-board.mjs';
import { compareStructuredRefinancing } from '../../finance/structured-refinancing.mjs';
import { projectFixedAlternatives } from '../../finance/debt-alternatives-fixed.mjs';
import { DEBT_ALTERNATIVES_MAX, alternativeNumbers, projectDebtAlternatives, projectIpcaAlternatives, rateValue, validAlternatives } from '../../finance/debt-alternatives.mjs';
import { STRUCTURE_CASH_METHODOLOGY, STRUCTURE_NOTE, structurePlans, validStructureStudy } from '../../finance/structure-cash.mjs';
import { alternativesBlocks, alternativesReasonText, changeTexts } from '../../finance/debt-alternatives-copy.mjs';
import { exposureView } from '../../finance/economic-twin-copy.mjs';
import { IMPACT_BOUNDARY, CALCULATION_COPY, nothingInCdi, exposureReasonText, recordedReasonText, covenantReasonText, brl, ratePercent, coveragePercent } from '../../finance/economic-impact-copy.mjs';
import { closedSchema, agentAvailability, agentProvider, runEconomicAgent, AgentFailure, AGENT_LIMITS } from '../../finance/economic-agent.mjs';

// Mês AAAA-MM para a tela ("janeiro de 2027"): nenhuma data ISO aparece para a pessoa.
const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const monthText = (value) => { const m = /^(\d{4})-(\d{2})$/.exec(String(value ?? '')); return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${MONTH_NAMES[Number(m[2]) - 1]} de ${m[1]}` : String(value ?? ''); };

// Economic Agent (ARA-31/43/44). O escopo (organização, entidade, data de corte) e as premissas declaradas
// vêm da REQUISIÇÃO autenticada e da pessoa, nunca do modelo. As ferramentas validam argumentos em esquema
// fechado, leem sob o JWT da pessoa (RLS) e não gravam nada. A única "ação" é preparar uma proposta de
// missão, que a pessoa confirma na interface pelo endpoint existente (economic-missions/propose).
//
// GET  /api/finance/economic-agent/status    disponibilidade real do modelo (sem expor configuração)
// GET  /api/finance/economic-agent/briefing  resumo proativo determinístico (sem modelo)
// POST /api/finance/economic-agent/ask       pergunta em linguagem natural → análise com ferramentas

const SHOCK = /^-?\d{1,2}(?:[.,]\d{1,4})?$/;
const normalizeShock = (value) => String(value).trim().replace(',', '.').replace(/^-0(?:\.0+)?$/, '0');
const validShock = (value) => (typeof value === 'string' || typeof value === 'number') && SHOCK.test(String(value).trim()) && Math.abs(Number(normalizeShock(value))) <= 50;
const shockProperty = { type: ['string', 'number'], description: 'Choque paralelo no CDI, em pontos percentuais (ex.: 1, -2, 0,5). Entre -50 e 50, até 4 casas.' };
const shockSchema = closedSchema({ shock_pp: shockProperty }, ['shock_pp'], (v) => validShock(v.shock_pp));
const compositionHash = (tuples) => createHash('sha256').update(JSON.stringify(tuples.map((tuple) => JSON.stringify(tuple)).sort())).digest('hex');
const emptySchema = closedSchema({}, [], () => true);
const LEVEL = /^\d{1,2}(?:[.,]\d{1,4})?$/;
const validLevel = (value) => (typeof value === 'string' || typeof value === 'number') && LEVEL.test(String(value).trim()) && Number(String(value).replace(',', '.')) > 0 && Number(String(value).replace(',', '.')) <= 60;
const levelProperty = { type: ['string', 'number'], description: 'Nível ABSOLUTO do CDI anual em % (ex.: 10, 12,5). O servidor converte em choque sobre o CDI observado; não calcule o choque por conta própria.' };
const scale4 = (text) => { const [i, f = ''] = String(text).trim().replace(',', '.').split('.'); return BigInt(i) * 10000n + BigInt((f + '0000').slice(0, 4)); };
/** Choque (p.p., 4 casas) que leva o CDI observado ao nível alvo. Aritmética inteira; sem ponto flutuante. */
export function shockForLevel(observedPct, targetPct) {
  const d = scale4(targetPct) - scale4(observedPct);
  const sign = d < 0n ? '-' : '';
  const abs = d < 0n ? -d : d;
  const text = `${sign}${abs / 10000n}.${String(abs % 10000n).padStart(4, '0')}`;
  return text.replace(/^-0\.0000$/, '0.0000');
}
const href = {
  contract: (id) => `/finance/contracts.html?abrir=contrato#contract-${id}`,
  portfolio: '/finance/portfolio.html', impact: '/finance/economic-impact.html', covenants: '/finance/covenants.html',
  mission: (id, entity) => missionHref({ mission_id: id, legal_entity_id: entity })
};
const src = (source_id, label, basis, link, extra = {}) => ({ source_id, label, basis, href: link ?? null, ...extra });
const pct = (bps) => (bps === null || bps === undefined ? null : coveragePercent(bps));
const money = (text) => (text === null || text === undefined ? 'Não informado' : brl(text));
/** Saldos por moeda numa frase, cada um na sua. Nenhum saldo conhecido não é zero. */
const byCurrencyText = (totals) => Object.entries(totals).map(([currency, value]) => moneyText(value, currency)).join(' · ') || 'Nenhum saldo registrado';
/** Saldo registrado só das operações em CDI. O total do snapshot inclui IPCA, prefixada e as demais. */
const registeredInCdi = (exposures) => Object.fromEntries(balancesByCurrency(exposures.filter((row) => row.indexer === 'cdi')).totals.map((row) => [row.currency, row.outstanding]));

/** Premissas declaradas pela pessoa para esta sessão; validadas pelos mesmos parsers das rotas existentes. */
export function declaredContext(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'declared: objeto.', 'invalid_declared');
  const allowed = ['premises', 'covenant_premises', 'window_business_days', 'holidays', 'threshold_amount', 'threshold_source'];
  if (Object.keys(input).some((key) => !allowed.includes(key))) throw new HttpError(400, 'declared: campo desconhecido.', 'invalid_declared');
  const window = input.window_business_days ?? 21;
  if (!Number.isInteger(window) || window < 5 || window > 252) throw new HttpError(400, 'window_business_days: de 5 a 252.', 'invalid_window');
  const holidays = input.holidays ?? 'nenhum';
  if (typeof holidays !== 'string' || holidays.length > 2000) throw new HttpError(400, 'holidays: texto.', 'invalid_calendar');
  const threshold = input.threshold_amount ?? null;
  if (threshold !== null && (typeof threshold !== 'string' || !/^\d{1,14}(?:\.\d{1,2})?$/.test(threshold))) throw new HttpError(400, 'threshold_amount: decimal em reais.', 'invalid_materiality');
  const thresholdSource = input.threshold_source ?? null;
  if (thresholdSource !== null && (typeof thresholdSource !== 'string' || thresholdSource.trim().length < 3 || thresholdSource.length > 300)) throw new HttpError(400, 'threshold_source: de 3 a 300 caracteres.', 'invalid_materiality');
  return {
    premises: premisesFrom(input.premises),
    covenant_premises: input.covenant_premises === undefined ? null : covenantPremisesFrom(input.covenant_premises),
    window_business_days: window, holidays, threshold_amount: threshold, threshold_source: thresholdSource
  };
}

/** Assinatura econômica da leitura de choque no CDI, no formato gravado pela etapa (janela, taxas e diferença nas parcelas). */
/**
 * Assinatura econômica de um impacto já moldado (resultado gravado da etapa ou leitura nova). Cobre janela, taxas,
 * totais, cobertura e a composição por operação (contrato, saldo, delta, horizonte, origem da premissa) e as pendências:
 * duas leituras com o mesmo total e composição diferente não coincidem. O nome da operação e o instante da coleta
 * ficam fora (apresentação e operação, não economia).
 */
const sortedEntries = (obj) => (obj && typeof obj === 'object' ? Object.keys(obj).sort().map((k) => [k, obj[k] ?? null]) : null);

export function shapedImpactSignature(shaped) {
  const s = shaped ?? {};
  return JSON.stringify({
    calc: s.calculation?.status ?? null, window: s.baseline?.window ?? null, base: s.baseline?.annual_di ?? null, alt: s.alternative?.annual_di ?? null,
    // jsonb não preserva a ordem das chaves: totais e cobertura entram em ordem canônica.
    totals: sortedEntries(s.totals), coverage: sortedEntries(s.coverage),
    exposures: (s.exposures ?? []).map((e) => [e.contract_id ?? null, e.outstanding_brl ?? null, e.delta_installments_brl ?? null, e.horizon_months ?? null, e.premises_origin ?? null]),
    pending: (s.pending_exposures ?? []).map((e) => [e.status ?? null, recordedReasonText(e.reason) ?? null])
  });
}

export function impactSignature(reading) {
  return shapedImpactSignature(shapeImpact(reading, { shock: reading?.alternative?.shock_pp ?? '0', sourceStatus: null }));
}

export function impactBody(declared, shock) {
  return {
    shock_pp: normalizeShock(shock), window_business_days: declared.window_business_days, holidays: declared.holidays, premises: declared.premises,
    ...(declared.covenant_premises ? { covenant_premises: declared.covenant_premises } : {})
  };
}

function shapeImpact(reading, { shock, sourceStatus, names = new Map() }) {
  const nameOf = (row) => row.name || names.get(row.facility_id) || 'Operação sem nome';
  const calculated = reading.calculation?.status === 'calculated';
  const totals = reading.totals;
  // Sem operação em CDI não falta premissa: não há o que calcular, e o motivo diz isso.
  const copy = (calculated ? null : nothingInCdi(reading)) ?? CALCULATION_COPY[reading.calculation?.status] ?? null;
  const eligible = (reading.exposures?.eligible ?? []).map((row) => ({
    operation: nameOf(row), outstanding_brl: money(row.outstanding), delta_installments_brl: money(row.impact?.delta_installments),
    delta_cents: Math.round(Number(row.impact?.delta_installments ?? 0) * 100), horizon_months: row.impact?.horizon_months ?? null,
    premises_origin: row.premises_origin === 'contract' ? 'contrato' : 'declarada pela empresa', contract_id: row.contract_id ?? null
  })).sort((a, b) => Math.abs(b.delta_cents) - Math.abs(a.delta_cents));
  const pending = [...(reading.exposures?.incomplete ?? []), ...(reading.exposures?.excluded ?? [])].map((row) => ({ operation: nameOf(row), status: reading.exposures.excluded.includes(row) ? 'fora do escopo' : 'incompleta', reason: exposureReasonText(row.reason) }));
  return {
    methodology: reading.methodology, as_of: reading.as_of, cutoff: reading.cutoff, source_status: sourceStatus,
    calculation: { status: reading.calculation?.status ?? null, title: copy?.title ?? null, text: copy ? `${copy.title}. ${copy.text}` : null, reason: reading.calculation?.reason ?? null },
    shock_pp: normalizeShock(shock),
    baseline: reading.baseline ? { annual_di: ratePercent(reading.baseline.annual_di_pct), source: reading.baseline.source, collected_at: reading.baseline.collected_at, window: `${reading.baseline.window_from} a ${reading.baseline.window_to}`, business_days: reading.baseline.window_business_days, reference_lag_business_days: reading.baseline.reference_lag_business_days ?? 0 } : null,
    alternative: reading.alternative ? { annual_di: ratePercent(reading.alternative.annual_di_pct) } : null,
    totals: calculated && totals ? {
      baseline_installments_brl: money(totals.baseline_installments), alternative_installments_brl: money(totals.alternative_installments),
      delta_installments_brl: money(totals.delta_installments), delta_interest_brl: money(totals.delta_interest), horizon_months: totals.horizon_months, last_period_end: totals.last_period_end
    } : null,
    coverage: {
      di_registered_outstanding_brl: money(reading.coverage?.di_registered_outstanding_brl), eligible_outstanding_brl: money(reading.coverage?.eligible_outstanding_brl),
      eligible_share: pct(reading.coverage?.ratio_bps), eligible_exposures: reading.exposures?.counts?.eligible ?? 0,
      incomplete_exposures: reading.exposures?.counts?.incomplete ?? 0, excluded_exposures: reading.exposures?.counts?.excluded ?? 0
    },
    exposures: eligible.slice(0, 12), pending_exposures: pending.slice(0, 12),
    maturities: calculated ? (reading.maturities ?? []).slice(0, 36).map((row) => ({ period_end: row.period_end, baseline_installment_brl: money(row.baseline_installment), alternative_installment_brl: money(row.alternative_installment), delta_installment_brl: money(row.delta_installment) })) : [],
    limitations: reading.limitations ?? [], boundary: IMPACT_BOUNDARY
  };
}

function impactBlocks(shaped, reading) {
  const calculated = shaped.calculation.status === 'calculated';
  const basis = Number(shaped.shock_pp) === 0 ? 'computed' : 'simulated';
  const blocks = [];
  if (!calculated) {
    blocks.push({ type: 'callout', tone: 'attention', text: shaped.calculation.text || 'Cálculo indisponível com os dados atuais.', tool: 'calculate_cdi_impact' });
  } else {
    blocks.push({ type: 'metrics', title: `Choque de ${shaped.shock_pp.replace('.', ',')} p.p. no CDI`, basis, tool: 'calculate_cdi_impact', items: [
      { label: 'CDI observado', value: shaped.baseline.annual_di, hint: `${shaped.baseline.source}, janela ${shaped.baseline.window}${shaped.baseline.reference_lag_business_days > 0 ? `; termina ${shaped.baseline.reference_lag_business_days} dia(s) útil(eis) antes da data da leitura, porque o CDI mais recente ainda não estava publicado no corte` : ''}` },
      { label: 'CDI com choque', value: shaped.alternative.annual_di },
      { label: 'Variação das parcelas no horizonte', value: shaped.totals.delta_installments_brl, hint: `${shaped.totals.horizon_months} meses` },
      { label: 'Saldo elegível', value: shaped.coverage.eligible_outstanding_brl, hint: `Cobertura ${shaped.coverage.eligible_share ?? 'não calculada'}` }
    ] });
    if (shaped.exposures.length) {
      blocks.push({ type: 'table', title: 'Contratos mais sensíveis', basis, tool: 'calculate_cdi_impact', columns: [
        { key: 'operation', label: 'Operação' }, { key: 'outstanding', label: 'Saldo', align: 'end' }, { key: 'delta', label: 'Diferença nas parcelas', align: 'end' }, { key: 'origin', label: 'Premissas' }
      ], rows: shaped.exposures.map((row) => ({ operation: row.operation, outstanding: row.outstanding_brl, delta: row.delta_installments_brl, origin: row.premises_origin, href: row.contract_id ? href.contract(row.contract_id) : null })) });
    }
    if (shaped.maturities.length) {
      const raw = reading.maturities ?? [];
      blocks.push({ type: 'chart', title: 'Parcelas: base versus choque', kind: 'line', unit: 'BRL', basis, tool: 'calculate_cdi_impact',
        series: [
          { label: 'Base', points: raw.slice(0, 36).map((r) => ({ x: r.period_end, y: Number(r.baseline_installment) })) },
          { label: 'Com choque', points: raw.slice(0, 36).map((r) => ({ x: r.period_end, y: Number(r.alternative_installment) })) }
        ], note: 'Estimativa sob premissas declaradas; CDI constante no horizonte.' });
    }
  }
  if (shaped.pending_exposures.length) {
    blocks.push({ type: 'table', title: 'Exposições fora do cálculo', basis: 'declared', tool: 'calculate_cdi_impact', columns: [
      { key: 'operation', label: 'Operação' }, { key: 'status', label: 'Situação' }, { key: 'reason', label: 'Motivo' }
    ], rows: shaped.pending_exposures });
  }
  blocks.push({ type: 'callout', tone: 'info', text: IMPACT_BOUNDARY, tool: 'calculate_cdi_impact' });
  return blocks;
}

const impactSources = (reading, shaped, entityId, names = new Map()) => [
  src(`impact:${entityId}:${shaped.as_of}:${shaped.shock_pp}`, `Impacto do CDI, choque ${shaped.shock_pp.replace('.', ',')} p.p.`, Number(shaped.shock_pp) === 0 ? 'computed' : 'simulated', href.impact, { methodology: reading.methodology }),
  ...(reading.baseline ? [src('series:sgs-12', 'CDI diário, BCB SGS 12', 'observed', 'https://dadosabertos.bcb.gov.br/dataset/12-taxa-de-juros---cdi', { collected_at: reading.baseline.collected_at })] : []),
  ...((reading.exposures?.eligible ?? []).slice(0, 12).map((row) => src(`facility:${row.facility_id}`, row.name || names.get(row.facility_id) || 'Operação', 'declared', href.portfolio)))
];

/**
 * Catálogo de ferramentas econômicas. `scope` vem da requisição autenticada; nenhum argumento do modelo
 * escolhe organização, entidade, data ou premissa.
 */
/** Números que a pessoa escreveu (formato pt-BR ou máquina), para provar que uma hipótese de crédito foi declarada por ela. */
export function numbersDeclaredBy(texts) {
  const out = [];
  for (const text of texts) for (const m of String(text).matchAll(/(?<![\w.,])(-?(?:\d{1,3}(?:\.\d{3})+(?!\d)(?:,\d+)?|\d+(?:[.,]\d+)?))/g)) {
    const raw = m[1];
    const v = raw.includes(',') ? Number(raw.replace(/\./g, '').replace(',', '.')) : /^-?\d{1,3}(\.\d{3})+$/.test(raw) ? Number(raw.replace(/\./g, '')) : Number(raw);
    if (Number.isFinite(v)) out.push(v);
    if (/^-?\d+\.\d+$/.test(raw) && !/^-?\d{1,3}(\.\d{3})+$/.test(raw)) out.push(Number(raw));
  }
  return out;
}

const SYSTEM_ENUM = ['price', 'sac'];
// Alternativas de estrutura de uma operação: a mesma forma na comparação e no plano de caixa.
const alternativesSchema = () => ({ type: 'array', minItems: 1, maxItems: DEBT_ALTERNATIVES_MAX, items: { type: 'object', additionalProperties: false, required: ['label', 'cost_brl'], properties: {
  label: { type: 'string' }, prepayment_brl: refiNumber(1e11), cost_brl: refiNumber(1e11), term_months: { type: 'integer', minimum: 1, maximum: 120 }, system: { type: 'string', enum: [...SYSTEM_ENUM, 'bullet'] },
  di_percentage: { type: 'string' }, spread_pct_year: { type: 'string' }, real_rate_pct_year: { type: 'string' }, fixed_rate_pct_year: { type: 'string' }
} } });
const IPCA_ANNUAL = /^-?\d{1,2}(?:[.,]\d{1,4})?$/;
const IPCA_TERM_TEXT = {
  contract: 'contrato vinculado', contract_version_known_at_cutoff: 'versão do contrato conhecida no corte', indexer_in_contract_terms: 'indexador nos termos do contrato',
  spread_in_contract_terms: 'juros reais nos termos do contrato', spread_precision_unsupported: 'juros reais com precisão suportada', ipca_convention: 'convenção de atualização pelo IPCA',
  ipca_convention_supported: 'convenção de atualização suportada (a do contrato é diferente da modelada)', ipca_lag_months: 'defasagem do índice', ipca_lag_months_supported: 'defasagem de 0 a 2 meses',
  ipca_negative_policy: 'regra para inflação negativa', amortization_supported: 'sistema de amortização price, SAC ou bullet', payment_schedule_monthly_period_end: 'pagamento mensal no fim do período, sem carência',
  currency_brl: 'moeda em reais', balance_known_at_cutoff: 'saldo conhecido no corte', balance_amount_unavailable: 'valor do saldo', term_dates: 'datas de início e vencimento compatíveis', maturity_passed: 'vencimento depois da data de corte',
  due_day_after_28: 'parcelas até o dia 28 do mês (a conta ainda não cobre dias depois)', term_over_120_months: 'prazo restante de até 120 meses (a conta ainda não cobre mais)',
  balance_older_than_last_due_date: 'saldo posterior ao último vencimento', shared_contract_split_not_declared: 'divisão de contrato compartilhado', spread_mismatch: 'juros divergentes entre cadastro e contrato',
  indexer_mismatch: 'indexador divergente entre cadastro e contrato', amortization_mismatch: 'amortização divergente entre cadastro e contrato', contract_version_conflict: 'versões do contrato em conflito',
  balance_conflict_same_instant: 'saldos divergentes no mesmo instante', facility_history_ambiguous: 'histórico da operação ambíguo'
};
const DEBT_SERVICE_REASON = {
  balance_missing_or_invalid: 'saldo registrado ausente ou inválido', balance_date_missing: 'data do saldo ausente', balance_date_in_future: 'saldo com data futura',
  payment_on_balance_date_unknown: 'não se sabe se a parcela da data do saldo já foi paga', payments_since_balance_unknown: 'há parcelas vencidas desde o saldo, sem baixa registrada',
  future_schedule_missing: 'cronograma futuro ausente', principal_missing_or_invalid: 'parcela de principal inválida', principal_exceeds_balance: 'parcelas somam mais que o saldo registrado'
};
const ipcaTerms = (list) => list.map((k) => IPCA_TERM_TEXT[k] ?? k).join('; ');
const fmtPct = (text) => (text === null || text === undefined ? 'Indisponível' : `${Number(text).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`);
// O mês de um recebimento ou gasto também é da pessoa: "2027-03", "03/2027" ou "março" precisam estar no que ela escreveu.
const MONTH_WORDS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const monthWritten = (texts, value) => {
  const [year, month] = value.split('-');
  const word = MONTH_WORDS[Number(month) - 1];
  // Palavra inteira: "maior" não é maio.
  const spelled = new RegExp(`(?<!\\p{L})(?:${word}|${word.replace('ç', 'c')})(?!\\p{L})`, 'u'), numbered = new RegExp(`(?<!\\d)0?${Number(month)}/${year}(?!\\d)`);
  return texts.some((text) => text.includes(value) || numbered.test(text) || spelled.test(text));
};
const plain = (text) => String(text).toLowerCase().replace(/\s+/g, ' ').trim();
const refiNumber = (max) => ({ type: 'number', minimum: 0, maximum: max });
const onlyKeys = (value, keys) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key));
const realDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
/** Propostas em estudo no plano de caixa: quais, quando o crédito entra e, se houver, a operação quitada com o valor da quitação. */
const validFunding = (v) => onlyKeys(v, ['proposal_ids', 'received_on', 'settles']) && Array.isArray(v.proposal_ids) && v.proposal_ids.length >= 1 && v.proposal_ids.length <= FUNDING_MAX
  && v.proposal_ids.every((id) => typeof id === 'string' && UUID.test(id)) && new Set(v.proposal_ids.map((id) => id.toLowerCase())).size === v.proposal_ids.length && realDay(v.received_on)
  && (!Object.hasOwn(v, 'settles') || onlyKeys(v.settles, ['facility_id', 'amount_brl']) && typeof v.settles.facility_id === 'string' && UUID.test(v.settles.facility_id)
    && typeof v.settles.amount_brl === 'number' && Number.isFinite(v.settles.amount_brl) && v.settles.amount_brl >= 0.01 && v.settles.amount_brl <= 1e13);

// Leituras que percorrem a dívida desta empresa inteira. "Nenhuma operação" ou "todas as operações" vale só para ela: o que está no
// nível do grupo é dito ao lado, com a mesma frase das telas, e não entra em nenhum número.
const DEBT_READS = Object.freeze(['get_di_exposures', 'get_ipca_exposures', 'get_fx_exposures', 'get_capital_structure', 'get_liquidity_commitments', 'get_debt_service_profile', 'get_projected_debt_service']);
// Pagamentos também são lidos por operação: sem o aviso, "nenhum pagamento" pareceria valer para a dívida do grupo.
const PAYMENT_READS = Object.freeze(['get_realized_payments', 'get_payment_divergences', 'get_financial_performance', 'get_financial_costs']);

export function economicAgentTools({ token, organizationId, entityId, entityLabel, asOf, declared, fetchSgs = fetch, now = () => new Date(), userTexts = [], recordsKnownUntil = null, paymentsMethodology }) {
  let sourcesPromise = null, snapshotPromise = null, bookPromise = null, relativesPromise = null;
  const snapshotSources = () => (sourcesPromise ||= loadSnapshotSources(token, organizationId, asOf));
  const snapshot = () => (snapshotPromise ||= snapshotSources().then((sources) => projectSnapshot(sources, organizationId, entityId, asOf)));
  // Dívida sem uma empresa específica não entra na conta desta entidade. As mesmas fontes dizem quantas são, no mesmo corte.
  // Leitura que falha é dita como tal e não derruba a conta da empresa.
  const relativesOf = () => (relativesPromise ||= readRelatives(token, { org: organizationId, entity: entityId }));
  const unitsOf = () => relativesOf().then(({ units }) => units);
  const CLAUSES_OF = (homes) => `&legal_entity_id=${entityFilter(homes.map((home) => home.id))}&kind=eq.financial_covenant&status=eq.active`;
  /** Onde está a cláusula com este título quando não é desta entidade: numa unidade dela ou na empresa acima; null se em nenhuma. */
  const homeOfClause = async (title) => {
    const { units, parent } = await relativesOf(), homes = clauseHomes({ units, parent });
    if (!homes.length) return null;
    const rows = await rest(token, `fin_obligations?select=title,legal_entity_id&organization_id=eq.${organizationId}${CLAUSES_OF(homes)}&order=id.asc&limit=200`) || [];
    const found = rows.find((row) => String(row.title ?? '').trim().toLowerCase() === title), home = found && homes.find((row) => row.id === String(found.legal_entity_id).toLowerCase());
    return home ? { name: home.name, above: home === parent } : null;
  };
  // Recorte das leituras de cláusula, mudanças e qualidade: a empresa e, com o nome de cada uma, as unidades dela ou a empresa acima.
  const scopeOf = async () => {
    const { units, parent } = await relativesOf();
    return { org: organizationId, entity: entityId, asOf, names: new Map([[entityId, entityLabel], ...clauseHomes({ units, parent }).map((home) => [home.id, home.name])]), units, parent };
  };
  // Operações ativas das unidades ligadas aos fatores que mudam um covenant: saldo em dólar e juros em CDI.
  const unitOperations = async () => {
    const [sources, units] = await Promise.all([snapshotSources(), unitsOf()]);
    const active = units.flatMap((unit) => projectSnapshot(sources, organizationId, unit.id, asOf).exposures).filter((row) => row.status === 'active' && !row.begins_on);
    return { cdi: active.filter((row) => row.indexer === 'cdi' && row.currency === 'BRL').length, fx: active.filter((row) => row.currency === 'USD').length };
  };
  const outsideEntity = async () => {
    try {
      const [sources, units] = await Promise.all([snapshotSources(), unitsOf()]);
      return outsideTexts({ group_level: groupLevelDebt(projectSnapshot(withGroupLevel(sources), organizationId, GROUP_LEVEL, asOf).exposures), unit_level: unitDebt(sources, { org: organizationId, entity: entityId, asOf, units }) });
    } catch { return ['não foi possível verificar se há operação no nível do grupo ou nas unidades desta empresa']; }
  };
  const book = () => (bookPromise ||= (async () => {
    const facilities = await completeRows(token, `fin_facilities?select=id,name,kind,provider_id,contract_id,currency,indexer,spread_pct_year,rate_pct_year::text,principal_amount::text,approved_limit::text,source_reference,created_at,amortization,starts_on,maturity_on,status&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&order=id.asc&limit=500`, 500);
    const providerIds = [...new Set(facilities.map((f) => f.provider_id).filter(Boolean))];
    const providers = providerIds.length
      ? await rest(token, `fin_providers?select=id,name&organization_id=eq.${organizationId}&id=in.(${providerIds.join(',')})&limit=200`) : [];
    const names = new Map((providers || []).map((p) => [p.id, p.name]));
    return { facilities, names, truncated: facilities.length >= 500 };
  })());
  // Quem lê um total da dívida sabe o que pode estar contado em dobro. Num corte passado, o registro de hoje não diz nada.
  const aroundDebt = async () => {
    const [{ facilities }, snap, outside] = await Promise.all([book(), snapshot(), outsideEntity()]);
    const balances = new Map(snap.exposures.map((row) => [row.facility_id, row.balance?.outstanding ?? null]));
    const pairs = asOf < todayUtc() ? [] : [...repeatedRows(facilities.filter((row) => row.status === 'active'), sameDebt)];
    const twins = pairs.map(([id, first]) => { const row = facilities.find((item) => item.id === id); return { operation: row.name, currency: row.currency, outstanding: balances.get(id) ?? null, first: { operation: first.name } }; });
    return [...twins.map((row) => repeatedBrief(row).replace(/\.$/, '')), ...outside];
  };
  const isObserved = (status) => status === 'consulted' || status === 'replayed';
  let ipcaPromise = null;
  // IPCA: leitura oficial direta (sem captura persistida). Para corte histórico não há prova do que estava publicado.
  const ipcaObservations = () => (ipcaPromise ||= (async () => {
    if (asOf < todayUtc()) {
      // Corte passado: só capturas persistidas com instante de coleta <= fim do dia do corte. Nunca consulta o BCB ao vivo.
      try {
        const replay = await readIpcaReplay(token, { cutoff: `${asOf}T23:59:59.999Z` });
        if (!replay.observations.length) return { observations: [], status: 'historical_cutoff_not_provable' };
        return { observations: replay.observations, status: 'replayed', replay: { cutoff: replay.cutoff, publication_history: replay.publication_history, first_known_at: replay.observations.map((o) => o.known_at).sort()[0], last_known_at: replay.observations.map((o) => o.known_at).sort().at(-1) } };
      } catch { return { observations: [], status: 'replay_unavailable' }; }
    }
    try { return { ...(await fetchIpcaObservations({ through: asOf, fetcher: fetchSgs, now })), status: 'consulted' }; } catch { return { observations: [], status: 'unavailable' }; }
  })());
  // Sem nenhum IPCA lido, o motor aplica a hipótese a todos os meses, até aos que já podem ter índice publicado. O resultado diz quais.
  const unreadIpcaMonths = (obs, calculated) => {
    if (obs.observations.length) return null;
    const months = [...new Set(calculated.flatMap((r) => r.comparison.projected_competences))].filter((m) => m < asOf.slice(0, 7)).sort().map((m) => m.split('-').reverse().join('/'));
    return months.length ? `O IPCA publicado não foi lido para esta data de corte. A hipótese também foi aplicada a ${months.join(', ')}, ${months.length === 1 ? 'mês que já pode' : 'meses que já podem'} ter índice publicado.` : null;
  };
  const declaredProfile = (active) => readDeclaredProfile(token, { organizationId, entityId, asOf }, active);
  // Contexto cambial: taxa oficial (SGS 1) conhecida no corte + operações em USD com saldo e cronograma declarados.
  const fxContext = async ({ withoutBaseline = false } = {}) => {
    const { facilities, names } = await book();
    const { reading, sourceStatus } = await readMarketObservation(token, { seriesId: 1, historical: asOf < todayUtc(), through: asOf, fetchSgs, now });
    const read = reading.status !== 'unavailable' && Boolean(reading.observation?.value);
    if (!read && !withoutBaseline) {
      return { error: { error: 'fx_rate_unavailable', data: { source_status: sourceStatus, reason: reading.reason ?? null }, coverage: 'unavailable', coverage_gaps: ['dólar venda oficial indisponível no corte: sem taxa-base não há tradução cambial'], sources: [] } };
    }
    const active = facilities.filter((f) => f.status === 'active' && f.currency !== 'BRL');
    const profile = active.length ? await declaredProfile(active) : { items: [] };
    const byId = new Map(profile.items.map((i) => [i.facility_id, i]));
    const exposures = active.map((f) => { const i = byId.get(f.id); return { facility_id: f.id, name: f.name || 'Operação sem nome', institution: names.get(f.provider_id) ?? null, currency: f.currency, outstanding: i?.outstanding ?? null, status: i?.status ?? 'unavailable', reasons: i?.reasons ?? ['balance_missing_or_invalid'], cashflows: i?.cashflows ?? [] }; });
    const baseline = !read ? null : { rate: String(reading.observation.value), date: reading.observation.date, source: 'SGS 1 — dólar venda (BCB)' };
    return { baseline, exposures, facilities: active, stale: reading.status === 'stale', sources: read ? [src('series:sgs-1', SGS_SERIES[1].name, 'observed', SGS_SERIES[1].page, { status: reading.status })] : [] };
  };
  // Pagamentos realizados (fin_facility_payments): leitura point-in-time — só o que já estava registrado e pago até o corte.
  const PAYMENTS_LIMIT = 2000;
  // Até quando os registros são conhecidos: o fim do dia do corte. Só o acompanhamento de uma missão informa um instante depois, para
  // reler as mesmas competências, pagas até o mesmo corte, com o que foi registrado ou corrigido desde então.
  const paymentCutoff = new Date(Math.max(Date.parse(asOf) + 86400000, recordsKnownUntil ? Date.parse(recordsKnownUntil) : 0)).toISOString();
  const monthsWindow = (months) => ({ months, from: competenceStart(asOf, months) });
  const loadPayments = async (from, facilityId, requireComplete = false) => {
    const resource = `fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,currency,principal_amount::text,interest_amount::text,monetary_correction_amount::text,fees_amount::text,charges_amount::text,verification_status,verified_at,recorded_at&organization_id=eq.${organizationId}&competence=gte.${from}&competence=lte.${asOf}${recordsKnownUntil ? `&or=(paid_on.lte.${asOf},entry_kind.eq.reversal)` : `&paid_on=lte.${asOf}`}&recorded_at=lt.${paymentCutoff}${facilityId ? `&facility_id=eq.${facilityId}` : ''}&order=competence.asc&limit=${PAYMENTS_LIMIT}`;
    const scope = async () => ({ facilities: facilityId ? null : await facilityIds(token, { org: organizationId, entity: entityId }) });
    // A fonte pode devolver menos linhas do que o limite pedido; só o total dela diz se a leitura está inteira.
    const whole = facilityId || requireComplete;
    const response = whole ? { rows: await completeRows(token, resource, PAYMENTS_LIMIT, await scope()) } : await scope().then((only) => pagedRows(token, resource, PAYMENTS_LIMIT, only)).catch(() => null);
    const unavailable = !Array.isArray(response?.rows), read = unavailable ? [] : response.rows;
    // Estorno de pagamento feito depois do corte: nenhum dos dois entra.
    const paid = recordsKnownUntil ? new Set(read.filter((row) => row.entry_kind === 'payment').map((row) => row.id)) : null;
    const list = paid ? read.filter((row) => row.entry_kind !== 'reversal' || paid.has(row.reverses_payment_id)) : read;
    return { rows: list, truncated: read.length >= PAYMENTS_LIMIT || (!whole && response?.count > read.length), cut: read.length >= PAYMENTS_LIMIT ? 'truncated_at_2000' : 'truncated_source', unavailable };
  };
  // Corte passado: pagamentos e cronogramas são filtrados pelo que estava registrado no corte, mas as operações são lidas no estado de hoje.
  // Sem inventar a carteira da época, declara o que a leitura não consegue provar: operações criadas ou alteradas depois do corte.
  // Corte passado: o que se PODE afirmar sobre a carteira da época com os registros que existem (cada categoria vem de um
  // registro próprio e datado) e o que permanece indeterminado, com os registros que seriam necessários.
  const CONTRACT_FIELDS = new Set(['name', 'kind', 'currency', 'indexer', 'spread_pct_year', 'rate_pct_year', 'amortization', 'starts_on', 'maturity_on', 'principal_amount', 'approved_limit', 'contract_id', 'provider_id']);
  const historicalPortfolioGaps = async (facilities) => {
    if (asOf >= todayUtc() || !facilities.length) return [];
    const only = { facilities: facilities.map((f) => f.id) }, mine = new Set(only.facilities);
    const after = `${asOf}T23:59:59.999Z`;
    const later = (resource) => pagedRows(token, `${resource}&organization_id=eq.${organizationId}&limit=500`, 500, only).then(({ rows }) => rows, () => null);
    const [created, changed, revised, reversed] = await Promise.all([
      rest(token, `fin_facilities?select=id&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&created_at=gt.${after}&limit=500`).then((rows) => rows.filter((row) => mine.has(row.id))).catch(() => null),
      later(`fin_facility_history?select=facility_id,previous,current&changed_at=gt.${after}`),
      later(`fin_facility_repayments?select=facility_id&recorded_at=gt.${after}`),
      later(`fin_facility_payments?select=facility_id&entry_kind=eq.reversal&recorded_at=gt.${after}`)
    ]);
    if (![created, changed, revised, reversed].every(Array.isArray)) return ['carteira da época não verificável: o histórico de operações não pôde ser consultado'];
    const newIds = new Set(created.map((row) => row.id));
    const closedIds = new Set(), statusIds = new Set(), contractIds = new Set();
    for (const row of changed) {
      if (newIds.has(row.facility_id)) continue;
      const keys = Object.keys(row.current || {});
      if (keys.includes('status')) (['matured', 'cancelled'].includes(row.current.status) ? closedIds : statusIds).add(row.facility_id);
      if (keys.some((key) => CONTRACT_FIELDS.has(key))) contractIds.add(row.facility_id);
    }
    const scheduleIds = new Set(revised.map((row) => row.facility_id).filter((id) => !newIds.has(id)));
    const reversedIds = new Set(reversed.map((row) => row.facility_id));
    const gaps = ['corte passado: nome, moeda, indexador e situação das operações são os de hoje, não os da época'];
    if (newIds.size) gaps.push(`${newIds.size} operação(ões) criada(s) depois do corte: a carteira da época era menor`);
    if (closedIds.size) gaps.push(`${closedIds.size} operação(ões) vencida(s) ou cancelada(s) depois do corte: constavam como em vigor na época`);
    if (statusIds.size) gaps.push(`${statusIds.size} operação(ões) com situação alterada depois do corte`);
    if (contractIds.size) gaps.push(`${contractIds.size} operação(ões) com dados contratuais alterados depois do corte: os da época podem ser outros`);
    // Com registros conhecidos depois do corte, cronograma revisado e estorno já entram na leitura.
    if (scheduleIds.size && !recordsKnownUntil) gaps.push(`${scheduleIds.size} operação(ões) com cronograma revisado depois do corte: vale a versão registrada até o corte`);
    if (reversedIds.size && !recordsKnownUntil) gaps.push(`${reversedIds.size} operação(ões) com estorno registrado depois do corte: o estorno não entra nesta leitura`);
    if ([created, changed, revised, reversed].some((rows) => rows.length >= 500)) gaps.push('histórico limitado a 500 registros por categoria; a contagem pode estar incompleta');
    gaps.push('refinanciamento e amortização extraordinária não são identificáveis: seriam necessários o vínculo declarado entre operação de origem e de destino e o tipo do pagamento (ordinário ou extraordinário)');
    return gaps;
  };
  // Leitura do CDI para o serviço da dívida: a fonte e a fotografia são lidas uma vez, e cada choque ou operação reaproveita a mesma. Falha não fica guardada.
  let cdiEngine = null;
  const cdiProjection = async () => {
    cdiEngine ??= snapshot().then((loadedSnapshot) => prepareEconomicImpact(token, { org: organizationId, entity: entityId, asOf, fetchSgs, body: impactBody(declared, '0'), loadedSnapshot }));
    try { return (await cdiEngine).project; } catch (error) { cdiEngine = null; throw error; }
  };
  // Canais do serviço projetado: motor de CDI, motor de IPCA (acumulado observado de 12 meses mantido) e cronograma
  // declarado das demais operações. Uma leitura só para o serviço projetado e para a liquidez; `cdiShock` move apenas o CDI.
  const serviceChannels = async (active, { cdiShock = '0' } = {}) => {
    let cdi = { status: 'unavailable', periods: [], facility_ids: [], annual_di_pct: null };
    try {
      const reading = (await cdiProjection())(cdiShock);
      cdi.annual_di_pct = reading.baseline?.annual_di_pct ?? null;
      cdi.scenario_di_pct = reading.alternative?.annual_di_pct ?? null;
      if (reading.calculation?.status === 'calculated') cdi = { ...cdi, status: 'calculated', facility_ids: (reading.exposures?.eligible ?? []).map((e) => e.facility_id),
        periods: (reading.maturities ?? []).map((m) => ({ period_end: m.period_end, installment_cents: serviceMoneyCents(m.alternative_installment), interest_cents: serviceMoneyCents(m.alternative_interest) })) };
      else cdi.status = reading.calculation?.status ?? 'unavailable';
    } catch { cdi.status = 'unavailable'; }
    // Canal IPCA: acumulado observado de 12 meses mantido (hipótese rotulada).
    let ipca = { status: 'unavailable', periods: [], facility_ids: [], flows: {} };
    try {
      const snap = await snapshot();
      const exposure = projectIpcaExposures(snap);
      const obs = await ipcaObservations();
      const trailing = ipca.trailing = trailing12mPct(obs.observations);
      const withContract = exposure.exposures.filter((r) => r.contract);
      if (!withContract.length) ipca.status = exposure.exposures.length ? 'no_calculable_operation' : 'none_registered';
      else if (!trailing) ipca.status = 'trailing_12m_unavailable';
      else {
        const cutoff = now().toISOString();
        const byPeriod = new Map();
        for (const r of withContract) {
          const run = simulateIpcaCredit({ ...r.contract, observations: obs.observations, cutoff, assumption: { kind: 'annual_pct', value: trailing.value } });
          if (!run.ok) continue;
          ipca.facility_ids.push(r.facility_id);
          ipca.flows[r.facility_id] = run.periods.map((p) => ({ due_on: `${p.period_end}-${r.payment_day}`, principal: p.principal_cents, interest: p.interest_cents, correction: p.correction_cents }));
          for (const p of run.periods) {
            const dueOn = `${p.period_end}-${r.payment_day}`;
            const period = byPeriod.get(dueOn) ?? { period_end: dueOn, principal_cents: 0n, interest_cents: 0n, correction_cents: 0n };
            period.principal_cents += p.principal_cents;
            period.interest_cents += p.interest_cents;
            period.correction_cents += p.correction_cents;
            byPeriod.set(dueOn, period);
          }
        }
        ipca.periods = [...byPeriod.values()]; ipca.status = ipca.facility_ids.length ? 'calculated' : 'no_calculable_operation';
        if (ipca.periods.length) ipca.baseline = trailing;
        ipca.hypothesis = `IPCA acumulado observado de ${trailing.from} a ${trailing.through} (${fmtPct(trailing.value)} a.a.) mantido nos meses sem observação`;
      }
    } catch { ipca.status = 'unavailable'; }
    const profile = await declaredProfile(active);
    return { cdi, ipca, profile };
  };
  // Parcelas de UMA operação, no mesmo motor do canal agregado; null quando ela não tem juros calculados.
  const operationFlows = async (id, { cdi, ipca, fixed = null }, shock = '0') => {
    if (fixed?.facility_ids.includes(id)) return { channel: 'fixed', flows: fixed.flows[id] };
    if (ipca.facility_ids.includes(id)) return { channel: 'ipca', flows: ipca.flows[id] };
    if (!cdi.facility_ids.includes(id)) return null;
    const project = await cdiProjection();
    return { channel: 'cdi', flows: (project(shock, [id]).maturities ?? []).map((m) => ({ due_on: m.period_end, principal: serviceMoneyCents(m.alternative_installment) - serviceMoneyCents(m.alternative_interest), interest: serviceMoneyCents(m.alternative_interest) })) };
  };
  // Estruturas de UMA operação, no motor do índice dela. A taxa do índice é de quem chama: a comparação aceita a declarada; o plano, só a dele.
  const structuresOf = async ({ exposure, snap, basis, alternatives, annualDiPct, annualIpcaPct, discountPct, interestMonths }) => {
    const common = { asOf, alternatives, ...(discountPct === undefined ? {} : { discountPct }), ...(interestMonths === undefined ? {} : { interestMonths }) };
    if (exposure.indexer === 'pre') {
      // Taxa, saldo e parcelas do cadastro; a contagem de dias é da pessoa.
      const facility = (await book()).facilities.find((row) => row.id === exposure.facility_id), { items } = await declaredProfile([facility]);
      return projectFixedAlternatives({ facility, item: items.find((row) => row.facility_id === facility.id), basis, ...common });
    }
    if (exposure.indexer === 'ipca') return projectIpcaAlternatives({ exposure: projectIpcaExposures(snap).exposures.find((row) => row.facility_id === exposure.facility_id), observations: (await ipcaObservations()).observations,
      cutoff: asOf < todayUtc() ? `${asOf}T23:59:59.999Z` : now().toISOString(), annualIpcaPct, ...common });
    return projectDebtAlternatives({ exposure, premises: declared.premises?.[exposure.facility_id] ?? exposure.contract_schedule ?? null, annualDiPct, ...common });
  };
  const facilityNames = async () => { const { facilities } = await book(); return new Map(facilities.map((f) => [f.id, f.name])); };
  const entityLink = href.portfolio;
  const copilot = financialCopilotTools({ token, organizationId });

  const tools = {
    ...twinReadTools({ token, organizationId, entityId, entityLabel, asOf, now, fetchSgs, scopeOf }),
    ...((scope) => ({ ...proposalDebtTools(scope), ...proposalCoverageTools(scope) }))({ token, organizationId, entityId, entityLabel, asOf, written: () => numbersDeclaredBy(userTexts), said: (months) => periodSaid(userTexts, months), quoted: (text) => userTexts.some((said) => plain(said).includes(plain(text)) || plain(said).includes(plain(JSON.stringify(text).slice(1, -1)))) }),
    list_authorized_entities: {
      description: 'Lista (por nome) as entidades empresariais autorizadas para a pessoa e indica qual está selecionada. Não permite trocar de entidade.',
      schema: emptySchema,
      async execute() {
        const rows = await rest(token, `fin_legal_entities?select=id,legal_name,short_name,kind&organization_id=eq.${organizationId}&order=legal_name.asc&limit=26`);
        const list = (rows || []).slice(0, 25).map((row) => ({ name: row.short_name || row.legal_name, kind: row.kind === 'business_unit' ? 'unidade' : 'entidade jurídica', selected: String(row.id).toLowerCase() === entityId }));
        return { data: { entities: list, truncated: (rows || []).length > 25, note: 'A entidade em análise é escolhida pela pessoa na interface.' }, sources: [src('entities:authorized', 'Entidades autorizadas', 'declared', '/finance/settings.html')] };
      }
    },
    get_company_context: {
      description: 'Resumo econômico-financeiro da entidade selecionada: quantidade e composição das facilities ativas por indexador e moeda, exposições ao DI por classificação, decisões pendentes e premissas declaradas nesta sessão.',
      schema: emptySchema,
      async execute() {
        const [{ facilities }, snap, outside, queue] = await Promise.all([book(), snapshot(), aroundDebt(), rest(token, `fin_economic_missions?select=id&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&state=eq.proposed&limit=100`)]);
        const active = facilities.filter((f) => f.status === 'active');
        const by = (key) => Object.entries(active.reduce((acc, f) => ({ ...acc, [f[key] || 'não informado']: (acc[f[key] || 'não informado'] ?? 0) + 1 }), {})).map(([label, count]) => ({ label, count }));
        const summary = snap.summary, inCdi = registeredInCdi(snap.exposures);
        const data = {
          entity: entityLabel, as_of: asOf,
          facilities: { active: active.length, by_indexer: by('indexer'), by_currency: by('currency') },
          registered_debt_by_currency: summary.registered_outstanding_by_currency,
          di_exposures: { counts: summary.counts, registered_outstanding_by_currency: inCdi, calculable_outstanding_by_currency: summary.calculable_outstanding_by_currency, consolidated: summary.consolidated_di_exposure },
          pending_mission_proposals: (queue || []).length,
          declared_in_session: { schedule_premises_facilities: Object.keys(declared.premises).length, covenant_premises: declared.covenant_premises ? Object.keys(declared.covenant_premises).length : 0, materiality_threshold: declared.threshold_amount !== null }
        };
        const blocks = [{ type: 'metrics', title: `Situação de ${entityLabel}`, basis: 'declared', tool: 'get_company_context', items: [
          { label: 'Operações ativas', value: String(active.length) },
          { label: 'Exposições ao CDI', value: String(summary.di_rows) },
          { label: 'Saldo registrado da dívida', value: byCurrencyText(summary.registered_outstanding_by_currency) },
          { label: 'Saldo em CDI registrado', value: byCurrencyText(inCdi) },
          { label: 'Propostas aguardando decisão', value: String((queue || []).length) }
        ] }];
        return { data, blocks, coverage: facilities.length >= 500 ? 'truncated_at_500' : 'complete_for_entity', coverage_gaps: outside, sources: [src(`entity:${entityId}`, `Cadastro de ${entityLabel}`, 'declared', entityLink)] };
      }
    },
    get_facilities: {
      description: 'Lista as facilities (dívida) da entidade: instituição, tipo, indexador, moeda, limite aprovado, saldo registrado no corte e vencimento final declarado.',
      schema: emptySchema,
      async execute() {
        const [{ facilities, names, truncated }, snap, outside] = await Promise.all([book(), snapshot(), aroundDebt()]);
        const balances = new Map(snap.exposures.map((e) => [e.facility_id, e.balance?.outstanding ?? null]));
        const rows = facilities.filter((f) => f.status === 'active').slice(0, 40).map((f) => ({
          operation: f.name, institution: names.get(f.provider_id) || 'Instituição não informada', kind: f.kind, indexer: f.indexer || 'não informado', currency: f.currency,
          approved_limit: f.approved_limit === null ? null : (f.currency === 'BRL' ? money(f.approved_limit) : `${f.currency} ${f.approved_limit}`),
          outstanding: balances.get(f.id) == null ? null : (f.currency === 'BRL' ? money(balances.get(f.id)) : `${f.currency} ${balances.get(f.id)}`), maturity_on: f.maturity_on, facility_id: f.id
        }));
        const blocks = [{ type: 'table', title: 'Operações ativas', basis: 'declared', tool: 'get_facilities', columns: [
          { key: 'operation', label: 'Operação' }, { key: 'institution', label: 'Instituição' }, { key: 'indexer', label: 'Indexador' }, { key: 'outstanding', label: 'Saldo', align: 'end' }, { key: 'maturity_on', label: 'Vencimento final' }
        ], rows: rows.map((r) => ({ ...r, outstanding: r.outstanding ?? 'Sem saldo conhecido' })) }];
        return { data: { facilities: rows.map(({ facility_id, ...rest_ }) => rest_), truncated, as_of: asOf },
          blocks, coverage: truncated ? 'truncated_at_500' : 'complete_for_entity', coverage_gaps: outside, sources: rows.map((r) => src(`facility:${r.facility_id}`, r.operation, 'declared', href.portfolio)) };
      }
    },
    get_di_exposures: {
      description: 'Exposições ao CDI/DI da entidade no corte: classificação (calculável, incompleta, fora de DI, indexador desconhecido, conflito), saldo conhecido, termos faltantes e total consolidado quando for completo.',
      schema: emptySchema,
      async execute() {
        const snap = await snapshot();
        const rows = snap.exposures.filter((e) => e.classification !== 'out_of_scope' || e.begins_on).slice(0, 30).map((e) => ({
          operation: e.name || 'Operação sem nome', classification: e.classification, indexer: e.indexer || 'não informado', outstanding: e.balance?.outstanding == null ? null : (e.currency === 'BRL' ? money(e.balance.outstanding) : `${e.currency} ${e.balance.outstanding}`),
          missing_terms: e.missing_terms, conflicts: e.conflicts, facility_id: e.facility_id, ...(e.schedule_gaps ? { schedule_gaps: e.schedule_gaps } : {}), ...(e.begins_on ? { begins_on: e.begins_on } : {})
        }));
        const label = { calculable_di_252: 'Calculável', candidate_incomplete: 'Termos incompletos', outside_di: 'Fora de DI', unknown_indexer: 'Indexador não confirmado', evidence_conflict: 'Evidências conflitantes' };
        const blocks = [{ type: 'table', title: 'Exposições ao DI', basis: 'declared', tool: 'get_di_exposures', columns: [
          { key: 'operation', label: 'Operação' }, { key: 'status', label: 'Situação' }, { key: 'outstanding', label: 'Saldo', align: 'end' }, { key: 'gaps', label: 'Pendências' }
        ], rows: rows.map((r) => ({ operation: r.operation, status: r.schedule_gaps || r.begins_on ? exposureView(r).label : label[r.classification] ?? r.classification, outstanding: r.outstanding ?? (r.begins_on ? startsText(r.begins_on) : 'Sem saldo conhecido'), gaps: [...r.missing_terms, ...r.conflicts, ...(r.schedule_gaps ?? [])].join(', ') || '—' })) }];
        return { data: { as_of: snap.as_of, methodology: snap.methodology, summary: { ...snap.summary, registered_debt_by_currency: snap.summary.registered_outstanding_by_currency, registered_outstanding_by_currency: registeredInCdi(snap.exposures) }, exposures: rows.map(({ facility_id, ...rest_ }) => rest_), limitations: snap.limitations },
          blocks, coverage: snap.summary.consolidated_di_exposure.status, sources: [src(`twin:${entityId}:${snap.as_of}`, 'Economic Digital Twin: exposições ao DI', 'declared', href.impact, { methodology: snap.methodology }), ...rows.map((r) => src(`facility:${r.facility_id}`, r.operation, 'declared', href.portfolio))] };
      }
    },
    get_debt_concentration: {
      description: 'Concentração da dívida por indexador e por instituição e calendário de vencimentos finais declarados nos próximos 12 meses, com saldo registrado e participação percentual. Não é fluxo de amortização.',
      schema: closedSchema({ horizon_months: { type: 'integer', minimum: 1, maximum: 36 } }, [], (v) => !Object.hasOwn(v, 'horizon_months') || Number.isInteger(v.horizon_months) && v.horizon_months >= 1 && v.horizon_months <= 36),
      async execute(input) {
        const [{ facilities, names }, snap, outside] = await Promise.all([book(), snapshot(), aroundDebt()]);
        const registry = Object.fromEntries(facilities.map((f) => [f.id, { maturity_on: f.maturity_on, provider: names.get(f.provider_id) }]));
        const result = analyzeDebtConcentration({ exposures: snap.exposures, registry, asOf, horizonMonths: input.horizon_months ?? 12 });
        if (!result.ok) return { error: result.reason, data: {} };
        const fmt = (currency, v) => (currency === 'BRL' ? money(v) : `${currency} ${v}`);
        const portfolio = snap.exposures.filter((row) => row.status === 'active');
        const portfolio_hash = compositionHash(portfolio.map((row) => [row.facility_id, row.contract_id, row.contract_version, row.currency, row.indexer]));
        const data = { ...result, portfolio_hash, by_currency: result.by_currency.map((c) => ({ ...c,
          outstanding_display: fmt(c.currency, c.outstanding),
          by_indexer: c.by_indexer.map((i) => ({ ...i, outstanding_display: fmt(c.currency, i.outstanding), share: pct(i.share_bps) })),
          by_institution: c.by_institution.map((i) => ({ ...i, outstanding_display: fmt(c.currency, i.outstanding), share: pct(i.share_bps) })),
          maturities: c.maturities.map((m) => ({ ...m, outstanding_display: fmt(c.currency, m.outstanding), share: pct(m.share_bps) })) })) };
        const blocks = result.by_currency.flatMap((c) => [
          { type: 'table', title: `Concentração por instituição (${c.currency})`, basis: 'computed', tool: 'get_debt_concentration', columns: [{ key: 'label', label: 'Instituição' }, { key: 'outstanding', label: 'Saldo', align: 'end' }, { key: 'share', label: 'Participação', align: 'end' }],
            rows: c.by_institution.map((i) => ({ label: i.label, outstanding: fmt(c.currency, i.outstanding), share: pct(i.share_bps) })) },
          ...(c.maturities.length ? [{ type: 'chart', title: `Vencimentos finais declarados (${c.currency})`, kind: 'bar', unit: c.currency, basis: 'computed', tool: 'get_debt_concentration',
            series: [{ label: 'Saldo vencendo', points: c.maturities.map((m) => ({ x: m.month, y: Number(m.outstanding) })) }], note: 'Saldo registrado no vencimento final declarado; não é cronograma de amortização.' }] : [])
        ]);
        return { data, blocks, coverage: 'registered_balances_only', coverage_gaps: [...(result.skipped.unknown_balance ? [`${result.skipped.unknown_balance} facility(ies) sem saldo conhecido no corte ficaram fora`] : []), ...outside],
          sources: [src(`concentration:${entityId}:${asOf}`, 'Concentração de dívida e vencimentos', 'computed', href.portfolio, { methodology: result.methodology })] };
      }
    },
    get_covenants: {
      description: 'Covenants financeiros ativos da entidade (limite registrado) e, havendo premissas de covenant declaradas pela pessoa, a margem estimada no cenário base e no choque de CDI informado.',
      schema: closedSchema({ shock_pp: shockProperty }, [], (v) => !Object.hasOwn(v, 'shock_pp') || validShock(v.shock_pp)),
      async execute(input) {
        const scope = await scopeOf();
        const obligations = await rest(token, `fin_obligations?select=id,title,kind,status,first_due_on,frequency,legal_entity_id&organization_id=eq.${organizationId}${entityOrGroup(entityId, clauseHomes(scope))}&kind=eq.financial_covenant&status=eq.active&order=id.asc&limit=30`);
        const list = obligations || [];
        const terms = list.length ? await rest(token, `fin_covenants?select=obligation_id,metric,operator,threshold::text,unit,currency&organization_id=eq.${organizationId}&obligation_id=in.(${list.map((o) => o.id).join(',')})&limit=30`) : [];
        const byId = new Map((terms || []).map((t) => [t.obligation_id, t]));
        const registered = list.map((o) => ({ title: o.title, metric: byId.get(o.id)?.metric ?? null, operator: byId.get(o.id)?.operator ?? null, threshold: byId.get(o.id)?.threshold ?? null, unit: byId.get(o.id)?.unit ?? null, frequency: o.frequency, registered_at: registeredAt(o.legal_entity_id, scope), obligation_id: o.id }));
        // Medição e próximo prazo vêm dos períodos, lidos na data de hoje. Leitura que falha ou corte passado é lacuna, não "sem medição".
        const panel = list.length ? await readCovenants(token, scope).catch(() => ({ status: 'unavailable', reason: 'source_unavailable' })) : null;
        const periods = new Map((panel?.items ?? []).map((item) => [item.obligation_id, item]));
        const reading = (c) => (panel.status !== 'available' ? { measured: 'Não lida', next: 'Não lido' } : periods.has(c.obligation_id) ? covenantReading(periods.get(c.obligation_id)) : { measured: 'Sem medição', next: 'Nenhum período aberto' });
        const limitOf = (c) => covenantReading({ operator: OPERATORS[c.operator] ?? null, threshold: c.threshold, unit: c.unit, currency: byId.get(c.obligation_id)?.currency ?? null }).limit;
        const sources = registered.map((c) => src(`covenant:${c.obligation_id}`, c.title, 'declared', href.covenants));
        const data = { covenants: registered.map((c) => { const { obligation_id, ...r } = c, { measured, next } = reading(c); return { ...r, last_measurement: measured, next_period: next }; }), margin: null };
        const gaps = panel && panel.status !== 'available' ? [panel.reason === 'historical_cutoff_not_provable' ? 'Medições e prazos são lidos na data de hoje; para um corte passado não é possível provar o que valia.' : 'Medições e prazos dos covenants não lidos agora.'] : [];
        const blocks = [];
        if (registered.length) blocks.push({ type: 'table', title: 'Covenants financeiros registrados', basis: 'declared', tool: 'get_covenants', columns: [{ key: 'title', label: 'Covenant' }, { key: 'limit', label: 'Limite' }, { key: 'measured', label: 'Última medição' }, { key: 'next', label: 'Próximo prazo' }],
          rows: registered.map((c) => { const { measured, next } = reading(c); return { title: c.registered_at === OWN_ENTITY ? c.title : `${c.title} (${c.registered_at})`, limit: limitOf(c), measured, next }; }) });
        if (!registered.length) gaps.push('Nenhum covenant financeiro ativo registrado para esta entidade nem no nível do grupo.');
        else if (!declared.covenant_premises) gaps.push('Margem de covenant não calculada: faltam premissas declaradas pela pessoa (fórmula e valores do índice).');
        else {
          const shock = input.shock_pp ?? '0';
          const { reading, covenantStress, sourceStatus } = await readEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, shock), fetchSgs });
          data.margin = { shock_pp: normalizeShock(shock), source_status: sourceStatus, calculation: reading.calculation?.status, items: (covenantStress?.covenants ?? []).slice(0, 20).map((item) => item.status !== 'evaluated'
            ? { title: item.registered?.title ?? 'Covenant', status: 'não avaliado', reason: covenantReasonText(item.reason) }
            : { title: item.registered.title, status: 'avaliado', base_ratio: item.baseline.ratio, base_status: item.baseline.status, shock_ratio: item.alternative.ratio, shock_status: item.alternative.status, headroom_with_shock: item.alternative.headroom, crosses_threshold_under_shock: Boolean(item.crosses_threshold_under_alternative), formula: item.formula?.expression ?? null }) };
          sources.push(src(`covenant-stress:${entityId}:${asOf}:${normalizeShock(shock)}`, 'Margem de covenant sob premissas declaradas', Number(shock) === 0 ? 'computed' : 'simulated', href.covenants));
          // A dívida das unidades é da empresa, e a margem é da conta de uma empresa só: sem dizer, a folga pareceria completa.
          const units = (await unitsOf()).length ? await unitOperations() : null;
          const measured = data.margin.items.filter((item) => item.status === 'avaliado'), side = (status) => (status === 'within_threshold' ? 'Dentro do limite' : status === 'beyond_threshold' ? 'Além do limite' : 'Não comparável');
          if (measured.length) blocks.push({ type: 'table', title: `Margem com os valores declarados e choque de ${data.margin.shock_pp.replace('.', ',')} p.p. no CDI`, basis: Number(shock) === 0 ? 'computed' : 'simulated', tool: 'get_covenants',
            columns: [{ key: 'title', label: 'Covenant' }, { key: 'base', label: 'Índice na base', align: 'end' }, { key: 'shock', label: 'Índice com o choque', align: 'end' }, { key: 'status', label: 'Situação com o choque' }],
            rows: measured.map((item) => ({ title: item.title, base: item.base_ratio, shock: item.shock_ratio, status: side(item.shock_status) })) });
          if (measured.length && units?.cdi) {
            data.margin.units_not_counted = units.cdi;
            gaps.push(`A margem não conta ${units.cdi === 1 ? '1 operação em CDI registrada' : `${units.cdi} operações em CDI registradas`} nas unidades desta empresa: os juros delas também mudam com o choque e não estão no índice. O cenário combinado da página Cenários soma as unidades.`);
          }
        }
        return { data, blocks, coverage_gaps: gaps, coverage: registered.length ? (data.margin?.items.some((item) => item.status === 'avaliado') ? 'margin_computed_with_declared_premises' : 'registered_only') : 'none_registered', sources };
      }
    },
    get_market_observation: {
      description: 'Última observação oficial do Banco Central conhecida no corte para Selic diária (11), Meta Selic (432) ou dólar venda (1). Selic não é CDI. O CDI diário entra pelo cálculo de impacto.',
      schema: closedSchema({ series_id: { type: 'integer', enum: [...SGS_SERIES_IDS] } }, ['series_id'], (v) => SGS_SERIES_IDS.includes(v.series_id)),
      async execute({ series_id }) {
        const historical = asOf < todayUtc();
        const { reading, sourceStatus, window } = await readMarketObservation(token, { seriesId: series_id, historical, through: asOf, fetchSgs, now });
        const def = SGS_SERIES[series_id];
        if (reading.status === 'unavailable') return { error: 'no_observation_known_at_cutoff', data: { series: def.name, status: reading.status, reason: reading.reason, source_status: sourceStatus, window }, sources: [] };
        return { data: { series: def.name, unit: def.unit, status: reading.status, observation: reading.observation, source_status: sourceStatus, window },
          blocks: [{ type: 'metrics', title: def.name, basis: 'observed', tool: 'get_market_observation', items: [{ label: `Última observação (${reading.observation?.date ?? 'data indisponível'})`, value: `${reading.observation?.value ?? 'n/d'} ${def.unit}`, hint: reading.status === 'stale' ? 'Desatualizada em relação ao corte' : 'Publicada pelo Banco Central' }] }],
          sources: [src(`series:sgs-${series_id}`, def.name, 'observed', def.page, { status: reading.status })] };
      }
    },
    calculate_cdi_impact: {
      description: 'Motor determinístico: impacto de um choque paralelo no CDI (em pontos percentuais) sobre o serviço da dívida DI da entidade, a partir do CDI observado e das premissas declaradas pela pessoa. Devolve variação das parcelas, contratos mais sensíveis, vencimentos, cobertura e exposições fora do cálculo. Choque 0 devolve o cenário base.',
      schema: shockSchema,
      async execute({ shock_pp }) {
        const { reading, sourceStatus } = await readEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, shock_pp), fetchSgs });
        const shaped = shapeImpact(reading, { shock: shock_pp, sourceStatus, names: await facilityNames() });
        const calculated = shaped.calculation.status === 'calculated', names = await facilityNames();
        // A variação só soma as operações calculáveis. Cada uma das outras é dita, com o que falta: sem isso o efeito passaria pelo da dívida inteira.
        const outside = cdiOutside(reading.exposures, (row) => row.name || names.get(row.facility_id) || 'Operação sem nome');
        return { data: shaped, blocks: impactBlocks(shaped, reading), outside, sources: impactSources(reading, shaped, entityId, names),
          ...(calculated ? {} : { error: shaped.calculation.reason || shaped.calculation.status }),
          coverage: !calculated ? shaped.calculation.status : outside.length ? 'partial' : 'calculated',
          coverage_gaps: [...outside.map((row) => row.gap), ...(shaped.limitations ?? []).slice(0, 4)] };
      }
    },
    compare_cdi_scenarios: {
      description: 'Compara de 2 a 4 cenários com o cenário base, usando o mesmo motor e as mesmas premissas declaradas. Cada cenário tem um rótulo e UM de: shock_pp (choque paralelo em pontos percentuais) ou cdi_pct (nível absoluto do CDI anual, convertido pelo servidor em choque sobre o CDI observado).',
      schema: closedSchema({ scenarios: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'object', properties: { label: { type: 'string' }, shock_pp: shockProperty, cdi_pct: levelProperty }, required: ['label'], additionalProperties: false } } }, ['scenarios'],
        (v) => Array.isArray(v.scenarios) && v.scenarios.length >= 2 && v.scenarios.length <= 4 && v.scenarios.every((s) => s && Object.keys(s).every((k) => ['label', 'shock_pp', 'cdi_pct'].includes(k)) && typeof s.label === 'string' && /^[\p{L}\p{N} .,+%/-]{1,40}$/u.test(s.label)
          && (Object.hasOwn(s, 'shock_pp') !== Object.hasOwn(s, 'cdi_pct')) && (Object.hasOwn(s, 'shock_pp') ? validShock(s.shock_pp) : validLevel(s.cdi_pct)))),
      async execute({ scenarios }) {
        const { project, sourceStatus } = await prepareEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, '0'), fetchSgs });
        const baselineReading = project('0');
        const observed = baselineReading.baseline?.annual_di_pct ?? null;
        if (observed === null && scenarios.some((s) => Object.hasOwn(s, 'cdi_pct'))) {
          throw new HttpError(409, 'CDI observado indisponível para converter o nível em choque.', 'baseline_unavailable');
        }
        const shocks = [{ label: 'Base', shock_pp: '0' }, ...scenarios.map((s) => {
          const shock = Object.hasOwn(s, 'cdi_pct') ? shockForLevel(observed, s.cdi_pct) : normalizeShock(s.shock_pp);
          if (Math.abs(Number(shock)) > 50) throw new HttpError(400, 'Choque fora do limite.', 'invalid_shock');
          return { label: s.label, shock_pp: normalizeShock(shock), target_cdi_pct: Object.hasOwn(s, 'cdi_pct') ? String(s.cdi_pct).replace(',', '.') : null };
        })];
        const names = await facilityNames();
        const results = shocks.map((scenario, index) => {
          const reading = index === 0 ? baselineReading : project(scenario.shock_pp);
          return { scenario, reading, shaped: shapeImpact(reading, { shock: scenario.shock_pp, sourceStatus, names }) };
        });
        const evidence = buildCdiScenarioEvidence(results);
        // O quadro só soma as operações calculáveis: as outras são ditas como lacuna, fora do resultado gravado.
        const outside = cdiOutside(baselineReading.exposures, (row) => row.name || names.get(row.facility_id) || 'Operação sem nome');
        const rows = results.map(({ scenario, shaped }, index) => ({
          scenario: scenario.label, shock_pp: scenario.shock_pp, status: shaped.calculation.status === 'calculated' ? 'calculado' : (shaped.calculation.title || 'não calculado'),
          alternative_annual_di: shaped.alternative?.annual_di ?? 'Indisponível', delta_installments_brl: index === 0 || evidence.alternatives[index - 1].comparable ? (shaped.totals?.delta_installments_brl ?? 'Indisponível') : 'Indisponível', alternative_installments_brl: shaped.totals?.alternative_installments_brl ?? 'Indisponível'
        }));
        const chartPoints = results.filter(({ shaped }, index) => shaped.totals && (index === 0 || evidence.alternatives[index - 1].comparable)).map(({ scenario, reading }) => ({ x: scenario.label, y: Number(reading.totals.delta_installments) }));
        const blocks = [
          { type: 'table', title: 'Comparação de cenários', basis: 'simulated', tool: 'compare_cdi_scenarios', columns: [
            { key: 'scenario', label: 'Cenário' }, { key: 'shock', label: 'Choque (p.p.)', align: 'end' }, { key: 'cdi', label: 'CDI', align: 'end' }, { key: 'delta', label: 'Variação das parcelas', align: 'end' }
          ], rows: rows.map((r) => ({ scenario: r.scenario, shock: r.shock_pp.replace('.', ','), cdi: r.alternative_annual_di, delta: r.delta_installments_brl })) },
          ...(chartPoints.length > 1 ? [{ type: 'chart', title: 'Variação das parcelas por cenário', kind: 'bar', unit: 'BRL', basis: 'simulated', tool: 'compare_cdi_scenarios', series: [{ label: 'Variação', points: chartPoints }], note: 'Em relação ao cenário base; estimativa sob premissas declaradas.' }] : []),
          { type: 'callout', tone: 'info', text: IMPACT_BOUNDARY, tool: 'compare_cdi_scenarios' }
        ];
        return { data: { scenarios: rows, evidence, boundary: IMPACT_BOUNDARY, coverage: results[0].shaped.coverage }, blocks, outside,
          coverage: !outside.length && evidence.alternatives.every((r) => r.comparable) && results.every((r) => r.shaped.calculation.status === 'calculated') ? 'calculated' : 'partial',
          coverage_gaps: [...evidence.alternatives.filter((r) => !r.comparable).map((r) => r.label + ': contexto de projeção indisponível ou diferente do cenário de referência.'), ...outside.map((row) => row.gap)],
          sources: [src(`compare:${entityId}:${asOf}:${shocks.map((s) => s.shock_pp).join(',')}`, 'Comparação de cenários de CDI', 'simulated', href.impact), ...impactSources(results[0].reading, results[0].shaped, entityId, await facilityNames()).slice(1)] };
      }
    },
    get_financial_costs: {
      description: 'Custos financeiros OBSERVADOS (tarifas e encargos lançados) da entidade nos últimos N meses até o corte: por moeda, serviço, instituição e mês, separando verificados de não verificados. Juros e correção monetária pagos vêm do registro de pagamentos realizados quando houver lançamento; sem lançamento aparecem como "não registrados", nunca como zero. Não inclui amortização nem saldo. Custo projetado vem das ferramentas de CDI e IPCA.',
      schema: closedSchema({ months: { type: 'integer', minimum: 1, maximum: 36 } }, [], (v) => !Object.hasOwn(v, 'months') || Number.isInteger(v.months) && v.months >= 1 && v.months <= 36),
      async execute(input) {
        const months = input.months ?? 12;
        const end = new Date(`${asOf}T00:00:00Z`);
        const from = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months + 1, 1)).toISOString().slice(0, 10);
        const LIMIT = 2000;
        const during = `&period_end=gte.${from}&period_start=lte.${asOf}&ingested_at=lte.${asOf}T23:59:59Z&order=period_start.asc&limit=${LIMIT}`;
        const feesOf = (scope) => completeRows(token, `fin_fee_observations?select=provider_id,service,currency,period_start,period_end,observed_amount::text,verification_status&organization_id=eq.${organizationId}&legal_entity_id=${entityFilter(scope)}${during}`, LIMIT).catch(() => null);
        const [response, ...outsideFees] = await Promise.all([
          pagedRows(token, `fin_fee_observations?select=id,contract_id,provider_id,service,charging_unit,currency,period_start,period_end,observed_amount::text,verification_status&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}${during}`, LIMIT),
          // Tarifa lançada sem uma empresa específica ou numa unidade: fica fora do total e é dita ao lado, como em Custos financeiros.
          feesOf('group'), unitsOf().then((units) => (units.length ? feesOf(units.map((unit) => unit.id)) : [])).catch(() => null)
        ]);
        const [group_level, unit_level] = outsideFees.map((rows) => groupLevelPayments({ currencies: [], fees: rows && financialCostBreakdown({ observations: rows, from, to: asOf }) }));
        const list = response.rows ?? [];
        const source_complete = list.length > 0 && response.count === list.length && list.length < LIMIT;
        const truncated = list.length >= LIMIT || response.count > list.length;
        const portfolio_hash = source_complete && list.every((row) => UUID.test(row.id ?? ''))
          ? compositionHash(list.map((row) => [row.id, row.contract_id, row.provider_id, row.service, row.charging_unit, row.currency, row.period_start, row.period_end]))
          : null;
        const ids = [...new Set(list.map((r) => r.provider_id).filter(Boolean))].slice(0, 200);
        const provs = ids.length ? await rest(token, `fin_providers?select=id,name&organization_id=eq.${organizationId}&id=in.(${ids.join(',')})&limit=200`) : [];
        const result = financialCostBreakdown({ observations: list, providerNames: new Map((provs || []).map((p) => [p.id, p.name])), from, to: asOf });
        if (!result.ok) return { error: result.reason, data: {} };
        // Juros e correção pagos vêm do registro de pagamentos realizados, quando houver; sem lançamento seguem "não registrados".
        const loadedPayments = await loadPayments(from);
        const { facilities: bookFacilities, names: bookNames } = await book();
        const realized = realizedPaymentsAnalysis({ payments: loadedPayments.rows, facilities: bookFacilities, providerNames: bookNames, from, to: asOf, asOf });
        // Pagamento não lido não é pagamento que não existe.
        const paymentsUnread = loadedPayments.unavailable, unreadNote = 'Os pagamentos não puderam ser lidos agora.';
        const paidComponent = (key, missingNote) => {
          const perCurrency = realized.ok ? realized.by_currency.filter((c) => c.components[key].informed_entries > 0).map((c) => ({ currency: c.currency, total: c.components[key].total, informed_entries: c.components[key].informed_entries, entries_without_component: c.components[key].entries_without_component })) : [];
          return perCurrency.length ? { status: 'recorded', by_currency: perCurrency, note: 'Valor pago lançado com evidência (get_realized_payments traz o detalhe); lançamentos sem este componente não contam como zero.' } : paymentsUnread ? { status: 'not_read', note: unreadNote } : { status: 'not_recorded', note: missingNote };
        };
        result.components.interest_paid = paidComponent('interest', 'Não há lançamento de juros pagos; ausência não é custo zero.');
        result.components.monetary_correction_paid = paidComponent('monetary_correction', 'Não há lançamento de correção monetária paga.');
        result.components.realized_payments = { status: paymentsUnread ? 'not_read' : realized.ok && realized.by_currency.length ? 'recorded' : 'none_recorded', entries: realized.ok ? realized.by_currency.reduce((n, c) => n + c.entries, 0) : 0, note: 'Tarifas pagas no registro de pagamentos não se somam às tarifas observadas acima: são fontes distintas e a duplicidade só se resolve com a conferência humana.' };
        result.limitations = result.limitations.filter((l) => l !== 'juros_pagos_nao_registrados' || result.components.interest_paid.status !== 'recorded');
        const fmt = (currency, v) => (currency === 'BRL' ? money(v) : `${currency} ${v}`);
        const sourcesBase = [src(`financial-costs:${entityId}:${asOf}`, 'Tarifas e encargos observados', 'observed', href.portfolio, { methodology: result.methodology })];
        const missingPaid = [result.components.interest_paid.status === 'not_recorded' ? 'juros pagos' : null, result.components.monetary_correction_paid.status === 'not_recorded' ? 'correção monetária paga' : null].filter(Boolean);
        const gapNote = `${paymentsUnread ? `${unreadNote} Juros e correção pagos ficam sem resposta, e isso não é zero. ` : missingPaid.length ? `Sem lançamento de ${missingPaid.join(' e ')} no período; não são zero. ` : 'Juros e correção pagos vêm do registro de pagamentos (veja get_realized_payments). '}Amortização e saldo não são custo.`;
        const blocks = [
          ...result.by_currency.flatMap((c) => [
            { type: 'metrics', title: `Tarifas e encargos observados (${c.currency}) — ${months} meses`, basis: 'observed', tool: 'get_financial_costs', items: [
              { label: 'Total lançado', value: fmt(c.currency, c.total) }, { label: 'Verificado', value: fmt(c.currency, c.verified_total) }, { label: 'Ainda não verificado', value: fmt(c.currency, c.unverified_total) } ] },
            { type: 'table', title: `Por serviço (${c.currency})`, basis: 'observed', tool: 'get_financial_costs', columns: [{ key: 'service', label: 'Serviço' }, { key: 'total', label: 'Valor', align: 'end' }, { key: 'share', label: 'Participação', align: 'end' }],
              rows: c.by_service.slice(0, 15).map((r) => ({ service: r.service, total: fmt(c.currency, r.total), share: pct(r.share_bps) })) },
            { type: 'table', title: `Por instituição (${c.currency})`, basis: 'observed', tool: 'get_financial_costs', columns: [{ key: 'institution', label: 'Instituição' }, { key: 'total', label: 'Valor', align: 'end' }, { key: 'share', label: 'Participação', align: 'end' }],
              rows: c.by_institution.slice(0, 15).map((r) => ({ institution: r.institution, total: fmt(c.currency, r.total), share: pct(r.share_bps) })) },
            ...(c.by_month.length > 1 ? [{ type: 'chart', title: `Tarifas observadas por mês (${c.currency})`, kind: 'bar', unit: c.currency, basis: 'observed', tool: 'get_financial_costs', series: [{ label: 'Valor lançado', points: c.by_month.map((m) => ({ x: m.month, y: Number(m.total) })) }] }] : [])
          ]),
          { type: 'callout', tone: 'warning', text: `${result.by_currency.length ? '' : 'Nenhuma tarifa lançada no período para esta entidade. '}${gapNote}${result.notes.length ? ` ${result.notes.join('; ')}.` : ''}${truncated ? ' A fonte devolveu uma lista incompleta; o total pode estar incompleto.' : ''}${loadedPayments.truncated ? ' Os pagamentos foram lidos em parte; juros e correção pagos podem estar incompletos.' : ''}`, tool: 'get_financial_costs' }
        ];
        const data = { as_of: asOf, months, ...result, source_complete, portfolio_hash, by_currency: result.by_currency.map((c) => ({ ...c, by_institution: c.by_institution.map(({ provider_id, ...r }) => r) })), truncated };
        return { data, blocks, coverage: truncated ? (list.length >= LIMIT ? 'truncated_at_2000' : 'truncated_source') : (realized.ok && realized.by_currency.length ? 'observed_fees_and_realized_payments' : 'observed_fees_only'), coverage_gaps: [...(paymentsUnread ? ['pagamentos não lidos agora'] : []), ...(loadedPayments.truncated ? ['pagamentos lidos em parte'] : []), ...missingPaid.map((m) => `${m} não registrados`), ...(result.by_currency.length ? [] : ['nenhuma tarifa lançada no período']), ...outsidePaymentsTexts({ group_level, unit_level })], sources: sourcesBase };
      }
    },
    get_realized_payments: {
      description: 'Pagamentos REALIZADOS (principal, juros, correção monetária, tarifas e encargos efetivamente pagos e lançados com evidência) da entidade nos últimos N meses até o corte: por moeda, operação, instituição, indexador e mês, e a conciliação do principal pago com o cronograma declarado. Componente não informado aparece como "Não informado", nunca como zero; moedas não se somam. Diferença contra o cronograma é descrita, nunca chamada de cobrança indevida. Não é projeção (veja get_projected_debt_service) nem substitui o extrato. Para recuperar detalhe, filtre pelo nome exato em operation ou pelo facility_id de uma fonte facility: já recebida. O total filtrado cobre só essa operação.',
      schema: closedSchema({
        months: { type: 'integer', minimum: 1, maximum: 36 },
        operation: { type: 'string', minLength: 1, maxLength: 160 },
        facility_id: { type: 'string', format: 'uuid' }
      }, [], (v) => (!Object.hasOwn(v, 'months') || Number.isInteger(v.months) && v.months >= 1 && v.months <= 36)
        && (!Object.hasOwn(v, 'operation') || typeof v.operation === 'string' && v.operation.trim().length > 0 && v.operation.length <= 160)
        && (!Object.hasOwn(v, 'facility_id') || typeof v.facility_id === 'string' && UUID.test(v.facility_id))
        && !(Object.hasOwn(v, 'operation') && Object.hasOwn(v, 'facility_id'))),
      async execute(input) {
        const { months, from } = monthsWindow(input.months ?? 12);
        let detail = null;
        let facilities, names;
        if (input.operation || input.facility_id) {
          const filter = input.facility_id ? `id=eq.${input.facility_id}` : `name=eq.${encodeURIComponent(input.operation.trim())}`;
          facilities = await completeRows(token, `fin_facilities?select=id,name,provider_id,currency,indexer&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&${filter}&limit=3`, 3);
          if (facilities.length !== 1) return { data: {}, blocks: [], coverage: 'unavailable',
            coverage_gaps: ['operação não identificada de forma única na entidade selecionada'], sources: [] };
          const facility = facilities[0];
          detail = { facility_id: facility.id, operation: facility.name };
          const providers = facility.provider_id
            ? await rest(token, `fin_providers?select=id,name&organization_id=eq.${organizationId}&id=eq.${facility.provider_id}&limit=1`) : [];
          names = new Map(providers.map((provider) => [provider.id, provider.name]));
        } else {
          ({ facilities, names } = await book());
        }
        const repaymentResource = `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text,recorded_at&organization_id=eq.${organizationId}${detail ? `&facility_id=eq.${detail.facility_id}` : ''}&due_on=gte.${from}&due_on=lte.${asOf}&recorded_at=lt.${paymentCutoff}&order=due_on.asc&limit=5000`;
        const [loaded, repayments] = await Promise.all([
          loadPayments(from, detail?.facility_id),
          detail ? completeRows(token, repaymentResource, 5000) : completeRows(token, repaymentResource, 5000, { facilities: facilities.map((f) => f.id) }).catch(() => null)
        ]);
        // Sem um dos dois lados inteiro não há comparação: parcela paga sairia como "sem pagamento", e pagamento, como "sem parcela".
        const uncompared = loaded.unavailable ? null : loaded.truncated ? 'os pagamentos foram lidos em parte' : repayments === null ? 'o cronograma não pôde ser lido por inteiro agora' : null;
        const result = realizedPaymentsAnalysis({ payments: loaded.rows, facilities, providerNames: names, repayments: loaded.unavailable || uncompared ? null : repayments, from, to: asOf, asOf, methodology: paymentsMethodology });
        if (!result.ok) return { error: result.reason, data: {} };
        const none = loaded.unavailable ? 'Os pagamentos não puderam ser lidos agora: isso não quer dizer que não haja lançamento. ' : result.by_currency.length ? '' : 'Nenhum pagamento lançado no período para esta entidade. ';
        const sources = [src(detail ? `realized-payments:${detail.facility_id}:${asOf}:${from}` : `realized-payments:${entityId}:${asOf}`,
          detail ? `Pagamentos realizados de ${detail.operation}` : 'Pagamentos realizados lançados', 'observed', href.portfolio, { methodology: result.methodology })];
        const label = (c, v) => (v === null ? 'Não informado' : (c === 'BRL' ? money(v) : `${c} ${v}`));
        const COMP = [['principal', 'Principal'], ['interest', 'Juros'], ['monetary_correction', 'Correção monetária'], ['fees', 'Tarifas'], ['charges', 'Encargos']];
        const STATUS = { matched: 'Igual ao cronograma', matched_paid_late: 'Igual ao cronograma, pago com atraso', below_schedule: 'Abaixo do cronograma', above_schedule: 'Acima do cronograma', no_payment_record: 'Sem pagamento lançado', not_yet_due: 'Ainda não vencida', principal_not_informed: 'Principal não informado', principal_without_schedule: 'Principal sem parcela declarada', currency_mismatch: 'Moeda diferente da operação' };
        const blocks = [
          ...result.by_currency.flatMap((c) => [
            { type: 'metrics', title: `Pagamentos realizados${detail ? ` de ${detail.operation}` : ''} (${c.currency}) — ${months} meses`, basis: 'observed', tool: 'get_realized_payments', items: COMP.map(([k, l]) => ({ label: l, value: label(c.currency, c.components[k].total) })) },
            { type: 'table', title: `Por operação (${c.currency})`, basis: 'observed', tool: 'get_realized_payments', columns: [{ key: 'operation', label: 'Operação' }, { key: 'institution', label: 'Instituição' }, { key: 'principal', label: 'Principal', align: 'end' }, { key: 'interest', label: 'Juros', align: 'end' }, { key: 'correction', label: 'Correção', align: 'end' }],
              rows: c.by_operation.slice(0, 15).map((r) => ({ operation: r.operation, institution: r.institution, principal: label(c.currency, r.components.principal.total), interest: label(c.currency, r.components.interest.total), correction: label(c.currency, r.components.monetary_correction.total) })) },
            ...(c.by_month.length > 1 ? [{ type: 'chart', title: `Juros pagos por mês (${c.currency})`, kind: 'bar', unit: c.currency, basis: 'observed', tool: 'get_realized_payments', series: [{ label: 'Juros pagos', points: c.by_month.filter((m) => m.components.interest.total !== null).map((m) => ({ x: m.month, y: Number(m.components.interest.total) })) }], note: 'Meses sem juros informados ficam fora do gráfico; ausência não é zero.' }] : [])
          ]),
          ...(result.reconciliation.rows.length ? [{ type: 'table', title: 'Principal pago × cronograma declarado', basis: 'observed', tool: 'get_realized_payments', columns: [{ key: 'month', label: 'Mês' }, { key: 'operation', label: 'Operação' }, { key: 'scheduled', label: 'Cronograma', align: 'end' }, { key: 'paid', label: 'Pago', align: 'end' }, { key: 'status', label: 'Situação' }],
            rows: result.reconciliation.rows.slice(0, 40).map((r) => ({ month: r.month, operation: r.operation, scheduled: label(r.currency, r.scheduled_principal), paid: label(r.currency, r.realized_principal), status: r.reversed_entries && r.status === 'no_payment_record' ? 'Estornado, sem outro lançamento' : STATUS[r.status] ?? r.status })) }] : []),
          { type: 'callout', tone: 'warning', text: `${none}${uncompared ? `O principal pago não foi comparado com o cronograma: ${uncompared}. ` : ''}Diferenças contra o cronograma não são, por si, cobrança indevida: podem refletir atraso, alteração contratual, amortização extraordinária ou cronograma desatualizado. Componente não informado não é zero.${result.notes.length ? ` ${result.notes.join('; ')}.` : ''}${loaded.truncated ? ' A fonte devolveu só parte dos lançamentos; o total pode estar incompleto.' : ''}${loaded.unavailable ? ' Registro de pagamentos indisponível nesta leitura.' : ''}`, tool: 'get_realized_payments' }
        ];
        const slim = { ...result, by_currency: result.by_currency.map((c) => ({ ...c, by_operation: c.by_operation.map(({ facility_id, ...r }) => r), by_institution: c.by_institution.map(({ provider_id, ...r }) => r) })), reconciliation: { ...result.reconciliation, rows: result.reconciliation.rows.map(({ facility_id, ...r }) => r) } };
        return { data: { as_of: asOf, months, ...slim, truncated: loaded.truncated, ...(detail ? { operation_scope: detail } : {}) }, blocks, coverage: loaded.truncated ? loaded.cut : (loaded.unavailable ? 'unavailable' : (result.by_currency.length ? 'recorded_payments' : 'none_recorded')),
          coverage_gaps: [...(loaded.unavailable ? ['pagamentos não lidos agora'] : result.by_currency.length ? [] : ['nenhum pagamento lançado no período']), ...(uncompared ? [`principal pago não comparado com o cronograma: ${uncompared}`] : []), 'juros realizados não são comparados com a projeção de períodos passados'], sources };
      }
    },
    get_financial_performance: {
      description: 'Custo financeiro REALMENTE PAGO (juros, correção monetária, tarifas e encargos lançados com evidência) nos últimos N meses comparado com os N meses anteriores, por moeda e componente, com a contribuição aritmética de cada operação. Principal amortizado não é custo e fica à parte. Componente não informado não é zero e bloqueia a comparação daquele componente. Não identifica causa da variação, não soma com tarifa observada nem com serviço projetado.',
      schema: closedSchema({ months: { type: 'integer', minimum: 1, maximum: 18 } }, [], (v) => !Object.hasOwn(v, 'months') || Number.isInteger(v.months) && v.months >= 1 && v.months <= 18),
      async execute(input) {
        const months = input.months ?? 6;
        const { from: currentFrom } = monthsWindow(months);
        const { from: previousFrom } = monthsWindow(months * 2);
        const previousTo = new Date(Date.parse(`${currentFrom}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
        const { facilities, names } = await book();
        const loaded = await loadPayments(previousFrom);
        const analyse = (from, to) => realizedPaymentsAnalysis({ payments: loaded.rows, facilities, providerNames: names, repayments: [], from, to, asOf });
        const result = financialPerformance({ current: analyse(currentFrom, asOf), 
          // Leitura cortada perde as competências mais novas: comparar as janelas mostraria uma queda que não houve.
          previous: loaded.truncated ? null : analyse(previousFrom, previousTo) });
        if (!result.ok) return { error: result.reason, data: {} };
        const sources = [src(`realized-payments:${entityId}:${asOf}`, 'Pagamentos realizados lançados', 'observed', href.portfolio, { methodology: result.methodology })];
        const fmt = (c, v) => (v === null || v === undefined ? 'Não informado' : (c === 'BRL' ? money(v) : `${c} ${v}`));
        // Mesmas janelas, número diferente de meses lançados: o percentual pareceria queda ou alta do custo.
        const windowsOf = new Map(loaded.truncated ? [] : facilities.map((f) => [f.id, [[currentFrom, asOf], [previousFrom, previousTo]].map(([from, to]) => realizedPaymentsAnalysis({ payments: loaded.rows.filter((row) => row.facility_id === f.id), facilities, providerNames: names, repayments: [], from, to, asOf }))]));
        for (const c of result.by_currency) for (const r of c.cost_components) {
          if (!r.comparison?.contribution_by_operation) continue;
          const rows = r.comparison.contribution_by_operation.map((o) => ({ ...o, months_note: o.status === 'comparable' && windowsOf.has(o.facility_id) ? unevenMonths(...windowsOf.get(o.facility_id), c.currency, r.component) : null }));
          r.comparison = { ...r.comparison, contribution_by_operation: rows, months_note: r.comparison.status === 'comparable' ? unevenTotal(rows) : null };
        }
        const blocks = [
          ...result.by_currency.flatMap((c) => [{ type: 'table', title: `Custo pago — ${months} meses × ${months} meses anteriores (${c.currency})`, basis: 'observed', tool: 'get_financial_performance',
            columns: [{ key: 'component', label: 'Componente' }, { key: 'current', label: 'Janela atual', align: 'end' }, { key: 'previous', label: 'Janela anterior', align: 'end' }, { key: 'delta', label: 'Variação', align: 'end' }],
            rows: c.cost_components.map((r) => ({ component: r.label, current: fmt(c.currency, r.current), previous: fmt(c.currency, r.previous), delta: r.comparison?.status === 'comparable' ? `${fmt(c.currency, r.comparison.delta)}${r.comparison.months_note ? `, com ${r.comparison.months_note}` : r.comparison.delta_pct === null ? '' : ` (${r.comparison.delta_pct.replace('.', ',')}%)`}` : 'Sem comparação' })) },
          { type: 'metrics', title: `Principal amortizado (${c.currency}) — fora do custo`, basis: 'observed', tool: 'get_financial_performance', items: [{ label: 'Principal pago na janela atual', value: fmt(c.currency, c.principal_amortized.total) }] }]),
          { type: 'callout', tone: 'warning', text: `${loaded.unavailable ? 'Os pagamentos não puderam ser lidos agora: isso não quer dizer que não haja lançamento. ' : result.by_currency.length ? '' : 'Nenhum pagamento lançado nas janelas. '}${result.notes.join(' ')} Variação não identifica causa; componente não informado não é zero.${loaded.truncated ? ' A fonte devolveu só parte dos lançamentos; os totais podem estar incompletos.' : ''}`, tool: 'get_financial_performance' }
        ];
        const slim = { ...result, by_currency: result.by_currency.map((c) => ({ ...c, cost_components: c.cost_components.map((r) => (r.comparison?.contribution_by_operation ? { ...r, comparison: { ...r.comparison, contribution_by_operation: r.comparison.contribution_by_operation.map(({ facility_id, ...o }) => o) } } : r)) })) };
        return { data: { as_of: asOf, months, ...slim, truncated: loaded.truncated }, blocks, coverage: loaded.truncated ? loaded.cut : (loaded.unavailable ? 'unavailable' : (result.by_currency.length ? 'recorded_payments' : 'none_recorded')),
          coverage_gaps: [...(loaded.unavailable ? ['pagamentos não lidos agora'] : result.by_currency.length ? [] : ['nenhum pagamento lançado nas janelas']), ...(loaded.truncated ? ['janelas não comparadas: os pagamentos foram lidos em parte'] : []), ...(result.by_currency.some((c) => !c.cost_complete) ? ['há componentes de custo não informados (não são zero)'] : [])], sources };
      }
    },
    get_payment_divergences: {
      description: 'Investiga diferenças entre o principal efetivamente pago (lançamentos com evidência) e o cronograma declarado, por operação e mês: diferença confirmada (lançamentos verificados), diferença explicável (atraso ou deslocamento entre meses) ou dado insuficiente. Nunca conclui cobrança indevida, inadimplência ou causa; indica a evidência que falta.',
      schema: closedSchema({ months: { type: 'integer', minimum: 1, maximum: 36 } }, [], (v) => !Object.hasOwn(v, 'months') || Number.isInteger(v.months) && v.months >= 1 && v.months <= 36),
      async execute(input) {
        const { months, from } = monthsWindow(input.months ?? 12);
        const { facilities, names } = await book();
        const [loaded, repayments] = await Promise.all([
          loadPayments(from, null, true),
          completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text,recorded_at&organization_id=eq.${organizationId}&due_on=gte.${from}&due_on=lte.${asOf}&recorded_at=lt.${paymentCutoff}&order=due_on.asc&limit=5000`, 5000, { facilities: facilities.map((f) => f.id) })
        ]);
        const analysis = realizedPaymentsAnalysis({ payments: loaded.rows, facilities, providerNames: names, repayments: Array.isArray(repayments) ? repayments : [], from, to: asOf, asOf, knownUntil: paymentCutoff, methodology: paymentsMethodology });
        if (!analysis.ok) return { error: analysis.reason, data: {} };
        const historicalGaps = await historicalPortfolioGaps(facilities);
        const result = investigatePaymentDivergences(analysis);
        if (!result.ok) return { error: result.reason, data: {} };
        const sources = [src(`payment-divergence:${entityId}:${asOf}`, 'Pagamentos realizados × cronograma declarado', 'observed', href.portfolio, { methodology: result.methodology })];
        const CAT = { confirmed_difference: 'Diferença confirmada', explainable_difference: 'Diferença explicável', insufficient_data: 'Dado insuficiente' };
        const blocks = [
          { type: 'metrics', title: `Divergências de principal — ${months} meses`, basis: 'observed', tool: 'get_payment_divergences', items: Object.entries(CAT).map(([k, l]) => ({ label: l, value: String(result.counts[k]) })).concat([{ label: 'Meses conciliados', value: String(result.matched_months) }]) },
          ...(result.items.length ? [{ type: 'table', title: 'Meses a investigar', basis: 'observed', tool: 'get_payment_divergences', columns: [{ key: 'month', label: 'Mês' }, { key: 'operation', label: 'Operação' }, { key: 'category', label: 'Classificação' }, { key: 'difference', label: 'Diferença', align: 'end' }, { key: 'detail', label: 'Leitura' }],
            rows: result.items.slice(0, 40).map((i) => ({ month: i.month, operation: i.operation, category: CAT[i.category], difference: i.difference ? (i.currency === 'BRL' ? money(i.difference) : `${i.currency} ${i.difference}`) : '—', detail: i.explanation ?? i.reason ?? i.note })) }] : []),
          { type: 'callout', tone: 'warning', text: `${result.items.length ? '' : 'Nenhuma divergência de principal no período. '}Diferença contra o cronograma não é, por si, cobrança indevida; ausência de registro não prova inadimplência. Só o principal é conciliado com o cronograma.${loaded.truncated ? ' Leitura limitada a 2.000 lançamentos; pode estar incompleta.' : ''}`, tool: 'get_payment_divergences' }
        ];
        const evidence_hash = compositionHash([
          ...facilities.map((row) => ['facility', row.id, row.currency, row.indexer]),
          ...loaded.rows.map((row) => ['payment', row.id, row.facility_id, row.entry_kind, row.reverses_payment_id,
            row.competence, row.paid_on, row.currency, row.principal_amount, paymentVerificationAtCutoff(row, Date.parse(paymentCutoff))]),
          ...repayments.map((row) => ['installment', row.facility_id, row.schedule_version, row.due_on, row.principal_amount, row.recorded_at])
        ]);
        // Composição da carteira lida (operações, nome, tipo, moeda, indexador, vencimento e situação hoje): permite ao acompanhamento
        // saber se a carteira mudou entre as leituras. É o estado ATUAL das operações, não uma fotografia histórica.
        const portfolio_hash = compositionHash(facilities.map((row) => [row.id, row.name, row.kind, row.currency, row.indexer, row.maturity_on, row.status]));
        const slim = { ...result, evidence_hash, portfolio_hash, items: result.items.slice(0, 60) };
        return { data: { as_of: asOf, months, ...slim, truncated: loaded.truncated }, blocks, coverage: loaded.truncated ? loaded.cut : (loaded.unavailable ? 'unavailable' : 'recorded_payments_vs_declared_schedule'),
          coverage_gaps: ['só o principal é conciliado; juros e tarifas pagos não têm cronograma declarado para comparação', ...historicalGaps], sources };
      }
    },
    get_liquidity_commitments: {
      description: 'Compromissos futuros declarados (principal do cronograma vigente) por mês e moeda, meses de maior concentração e o que falta para falar de cobertura de caixa. Não há caixa nem entradas registrados: sem eles não existe saldo projetado nem déficit. Limite contratado não é disponibilidade de crédito. Juros e correção não informados não são zero.',
      schema: closedSchema({ horizon_months: { type: 'integer', minimum: 1, maximum: 36 } }, [], (v) => !Object.hasOwn(v, 'horizon_months') || Number.isInteger(v.horizon_months) && v.horizon_months >= 1 && v.horizon_months <= 36),
      async execute(input) {
        if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'O cronograma declarado é a versão vigente hoje; para um corte passado não é possível provar qual versão valia. Use a data de hoje.', tool: 'get_liquidity_commitments' }], coverage: 'unavailable', coverage_gaps: ['cronograma de corte histórico não comprovável'], sources: [] };
        const horizon = input.horizon_months ?? 12;
        const { facilities } = await book();
        const active = facilities.filter((f) => f.status === 'active');
        if (!active.length) return { data: { status: 'no_active_facilities' }, blocks: [{ type: 'callout', tone: 'info', text: 'Nenhuma facility ativa registrada; sem dívida registrada não há compromissos.', tool: 'get_liquidity_commitments' }], coverage: 'none', coverage_gaps: ['nenhuma facility ativa'], sources: [] };
        const profile = await declaredProfile(active);
        const nameOf = new Map(active.map((f) => [f.id, f.name || 'Operação sem nome']));
        const obligations = profile.items.filter((i) => i.status === 'available').flatMap((i) => i.cashflows.map((cf) => ({ facility_id: i.facility_id, operation: nameOf.get(i.facility_id), currency: i.currency, due_on: cf.due_on, nature: 'declared', principal: Number(cf.principal).toFixed(2), interest: null, monetary_correction: null })));
        const result = liquidityCommitments({ asOf, horizonMonths: horizon, obligations });
        if (!result.ok) return { error: result.reason, data: {} };
        const principal_evidence = await snapshot()
          .then((snap) => buildCommitmentEvidence({ profile, snapshot: snap, asOf, window: result.by_currency[0]?.horizon }))
          .catch((error) => {
            if (!['invalid_operational_response', 'operational_response_truncated', 'di_snapshot_too_large'].includes(error.code)) throw error;
            return { status: 'unavailable', reason: error.code };
          });
        const unavailable = profile.items.filter((i) => i.status !== 'available').slice(0, 30).map((i) => ({ operation: nameOf.get(i.facility_id), reasons: i.reasons }));
        const fmt = (c, v) => (c === 'BRL' ? money(v) : `${c} ${v}`);
        const blocks = [
          ...result.by_currency.flatMap((c) => [
            { type: 'metrics', title: `Compromissos de principal declarados (${c.currency}) — ${horizon} meses`, basis: 'declared', tool: 'get_liquidity_commitments', items: [{ label: 'Total conhecido (só principal)', value: fmt(c.currency, c.known_total) }, { label: 'Meses com compromisso', value: String(c.months_with_commitments) }, ...(c.share_of_known_in_top_3_bps === null ? [] : [{ label: 'Participação dos 3 maiores meses', value: `${(c.share_of_known_in_top_3_bps / 100).toFixed(1).replace('.', ',')}%` }])] },
            ...(c.peak_months.length ? [{ type: 'table', title: `Meses de maior concentração (${c.currency})`, basis: 'declared', tool: 'get_liquidity_commitments', columns: [{ key: 'month', label: 'Mês' }, { key: 'total', label: 'Principal', align: 'end' }, { key: 'share', label: 'Participação', align: 'end' }], rows: c.peak_months.map((p) => ({ month: p.month, total: fmt(c.currency, p.known_total), share: `${(p.share_bps / 100).toFixed(1).replace('.', ',')}%` })) }] : [])
          ]),
          { type: 'callout', tone: 'warning', text: `${result.by_currency.length ? '' : 'Nenhum compromisso de principal declarado no horizonte. '}Sem caixa e entradas registrados não há saldo projetado nem déficit; limite contratado não é disponibilidade de crédito; juros e correção não informados não são zero; obrigação futura não prova necessidade de captação.${unavailable.length ? ` ${unavailable.length} operação(ões) sem cronograma utilizável ficaram de fora.` : ''}`, tool: 'get_liquidity_commitments' }
        ];
        return { data: { as_of: asOf, horizon_months: horizon, ...result, principal_evidence, operations_without_usable_schedule: unavailable }, blocks, coverage: unavailable.length ? 'partial_declared_principal' : (result.by_currency.length ? 'declared_principal_only' : 'none'),
          coverage_gaps: ['caixa disponível não registrado', 'entradas operacionais não registradas', 'juros e correção dos períodos futuros não incluídos neste total', ...unavailable.map((u) => `${u.operation}: sem cronograma utilizável`)], sources: [src(`liquidity:${entityId}:${asOf}`, 'Compromissos futuros declarados', 'declared', href.portfolio, { methodology: result.methodology })] };
      }
    },
    project_liquidity_position: {
      description: 'Calendário de liquidez: serviço da dívida por mês (principal e juros dos motores, mais o cronograma declarado) e, SÓ com premissas escritas pela pessoa, o saldo de caixa mês a mês, o menor saldo e o primeiro mês abaixo de zero ou do caixa mínimo. cash_brl é o caixa na data de corte; inflow_monthly_brl é a entrada operacional líquida mensal; cada um com a fonte. outflow_source confirma que os compromissos listados são todos. As fontes e a confirmação são trechos literais do que a pessoa escreveu. fixed_rate_basis calcula os juros das prefixadas pela taxa e pelo cronograma do cadastro, na contagem de dias que a pessoa disse (30/360, 252 dias úteis, 360 ou 365 corridos); sem ela, pergunte. other_interest_monthly_brl declara os juros e a correção mensais das operações sem cálculo. cdi_shock_pp e inflow_drop_pct (queda da entrada mensal, em %) refazem a conta com o estresse que a pessoa escreveu; juntos, valem ao mesmo tempo, inclusive sobre propostas e perda de instituição. inflow_margin, no resultado, diz quanto a entrada mensal pode cair antes de o caixa ficar abaixo do mínimo: use para "quanto a receita pode cair". tight_months diz quais operações vencem no mês do menor saldo e no mês em que a dívida mais leva caixa: use para "quais vencimentos coincidem com maior pressão de liquidez"; vencer nesse mês não prova que a operação causou o aperto. events traz recebimentos e gastos de um mês (mês, descrição e um valor), todos escritos pela pessoa. funding refaz o plano com cada proposta que a pessoa escolheu na tela, a data do crédito e, se houver, a operação quitada e o valor da quitação; não compara nem indica instituição. line_loss mostra o caixa se uma instituição deixar de manter a dívida: pelo nome registrado (até 3, cada uma em separado) e o mês, ela cobra no fim do mês o principal que falta, sem crédito novo no lugar; use quando a pessoa perguntar o que acontece sem um banco, e só com nome e mês escritos por ela. Com funding e uma instituição só em line_loss, mostra também cada proposta no lugar dela. restructure refaz o plano com até 3 formas de pagar UMA operação registrada (facility_id e alternatives, com as mesmas hipóteses de compare_debt_alternatives: amortizar, prazo, sistema ou taxa, e custo, todas escritas pela pessoa); use para "alongar esta dívida resolve o mês apertado?", diga também o que passa a vencer depois do período e não combine com funding nem line_loss. Sem as premissas devolve só o calendário e o que falta. Não é previsão de caixa nem prova de necessidade de captação.',
      schema: closedSchema({
        horizon_months: { type: 'integer', minimum: 1, maximum: 36 }, cash_brl: refiNumber(1e13), cash_source: { type: 'string', minLength: 10, maxLength: 200 },
        inflow_monthly_brl: refiNumber(1e13), inflow_source: { type: 'string', minLength: 10, maxLength: 200 }, outflow_source: { type: 'string', minLength: 10, maxLength: 200 },
        other_interest_monthly_brl: refiNumber(1e13), minimum_cash_brl: refiNumber(1e13), cdi_shock_pp: shockProperty, inflow_drop_pct: refiNumber(100), fixed_rate_basis: { type: 'string', enum: Object.keys(FIXED_BASES) },
        events: { type: 'array', minItems: 1, maxItems: LIQUIDITY_EVENTS_MAX, items: { type: 'object', additionalProperties: false, required: ['month', 'label'],
          properties: { month: { type: 'string' }, label: { type: 'string' }, inflow_brl: refiNumber(1e13), outflow_brl: refiNumber(1e13) } } },
        funding: { type: 'object', additionalProperties: false, required: ['proposal_ids', 'received_on'], properties: {
          proposal_ids: { type: 'array', minItems: 1, maxItems: FUNDING_MAX, items: { type: 'string' } }, received_on: { type: 'string' },
          settles: { type: 'object', additionalProperties: false, required: ['facility_id', 'amount_brl'], properties: { facility_id: { type: 'string' }, amount_brl: refiNumber(1e13) } } } },
        line_loss: { type: 'object', additionalProperties: false, required: ['month', 'institutions'], properties: { month: { type: 'string' }, institutions: { type: 'array', minItems: 1, maxItems: LINE_LOSS_MAX, items: { type: 'string' } } } },
        restructure: { type: 'object', additionalProperties: false, required: ['facility_id', 'alternatives'], properties: { facility_id: { type: 'string', format: 'uuid' }, alternatives: alternativesSchema() } }
      }, [], (v) => {
        const amounts = ['cash_brl', 'inflow_monthly_brl', 'other_interest_monthly_brl', 'minimum_cash_brl'], sources = ['cash_source', 'inflow_source', 'outflow_source'];
        const has = (key) => Object.hasOwn(v, key);
        return Object.keys(v).every((key) => ['horizon_months', 'cdi_shock_pp', 'inflow_drop_pct', 'fixed_rate_basis', 'events', 'funding', 'line_loss', 'restructure', ...amounts, ...sources].includes(key))
          && (!has('horizon_months') || Number.isInteger(v.horizon_months) && v.horizon_months >= 1 && v.horizon_months <= 36)
          && amounts.every((key) => !has(key) || typeof v[key] === 'number' && Number.isFinite(v[key]) && v[key] >= 0 && v[key] <= 1e13)
          && sources.every((key) => !has(key) || typeof v[key] === 'string' && v[key].trim().length >= 10 && v[key].length <= 200 && !/[<>]/.test(v[key]))
          && has('cash_brl') === has('cash_source') && has('inflow_monthly_brl') === has('inflow_source') && (!has('cdi_shock_pp') || validShock(v.cdi_shock_pp)) && (!has('inflow_drop_pct') || has('inflow_monthly_brl') && validInflowDrop(v.inflow_drop_pct)) && (!has('fixed_rate_basis') || fixedBasis(v.fixed_rate_basis) !== null) && (!has('events') || validLiquidityEvents(v.events)) && (!has('funding') || validFunding(v.funding))
          && (!has('line_loss') || validLineLoss(v.line_loss) && (!has('funding') || v.line_loss.institutions.length === 1))
          // Uma pergunta por vez: a estrutura é vista contra a dívida de hoje, sem proposta nem perda junto.
          && (!has('restructure') || validStructureStudy(v.restructure) && !has('funding') && !has('line_loss'));
      }),
      async execute(input) {
        const TOOL = 'project_liquidity_position';
        if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'O cronograma e as taxas usam a versão vigente hoje. Para montar o calendário de liquidez, use a data de hoje.', tool: TOOL }], coverage: 'historical_cutoff_not_provable', coverage_gaps: ['cronograma de corte histórico não comprovável'], sources: [] };
        const written = numbersDeclaredBy(userTexts);
        const events = input.events ?? [];
        // Zero também precisa ter sido escrito: caixa que ninguém informou não é caixa zero. Só o choque nulo dispensa.
        const values = [input.cash_brl, input.inflow_monthly_brl, input.other_interest_monthly_brl, input.minimum_cash_brl, ...events.flatMap((e) => [e.inflow_brl, e.outflow_brl]), input.funding?.settles?.amount_brl, input.inflow_drop_pct, Number(normalizeShock(input.cdi_shock_pp ?? '0')) || undefined, ...alternativeNumbers(input.restructure?.alternatives ?? [])].filter((x) => x !== undefined);
        const flat = (x) => String(x).toLowerCase().replace(/\s+/g, ' ').trim();
        const texts = userTexts.map(flat);
        // Fonte e confirmação de cobertura são afirmações da pessoa: só valem como trecho do que ela escreveu.
        const quoted = [input.cash_source, input.inflow_source, input.outflow_source, ...events.map((e) => e.label), ...(input.line_loss?.institutions ?? [])].filter((x) => x !== undefined).every((x) => texts.some((t) => t.includes(flat(x)) || t.includes(flat(JSON.stringify(x).slice(1, -1)))));
        // A contagem de dias é cláusula do contrato: vale quando a pessoa a disse, pelo nome da opção ou pela base.
        const basis = input.fixed_rate_basis ?? null, basisSaid = basis === null || basisStated(basis, texts);
        if (!quoted || !basisSaid || [...events.map((event) => event.month), ...(input.funding ? [input.funding.received_on.slice(0, 7)] : []), ...(input.line_loss ? [input.line_loss.month] : [])].some((value) => !monthWritten(texts, value)) || values.some((x) => !written.some((w) => Math.abs(w - x) <= Math.max(1e-9, Math.abs(x) * 1e-9)))) return { error: 'assumption_not_declared', data: { message: 'Há valor, fonte ou confirmação que a pessoa não escreveu nesta conversa. Pergunte em vez de assumir.' }, coverage: 'needs_user_input', coverage_gaps: ['Caixa, entradas, juros declarados, contagem dos juros prefixados, choque, fontes e confirmação de saídas precisam ser escritos pela pessoa.'], sources: [] };
        const [{ facilities, names: providers }, outside] = await Promise.all([book(), outsideEntity()]);
        const active = facilities.filter((f) => f.status === 'active');
        // Quem ainda não tem dívida estuda a primeira proposta: aí o plano é só o dela.
        if (!active.length && !input.funding) return { data: { status: 'no_active_facilities' }, blocks: [{ type: 'callout', tone: 'info', text: 'Nenhuma operação ativa registrada; sem dívida registrada não há calendário.', tool: TOOL }], coverage: 'none_registered', coverage_gaps: outside, sources: [] };
        const horizon = input.horizon_months ?? 12;
        const shock = input.cdi_shock_pp === undefined ? null : normalizeShock(input.cdi_shock_pp);
        const amount = (x) => (x === undefined ? null : x.toFixed(2));
        const premises = {
          cash: input.cash_brl === undefined ? null : { amount: amount(input.cash_brl), source: input.cash_source }, inflow: input.inflow_monthly_brl === undefined ? null : { amount: amount(input.inflow_monthly_brl), source: input.inflow_source },
          outflows: input.outflow_source ? { source: input.outflow_source } : null, minimumCash: amount(input.minimum_cash_brl), otherInterestMonthly: amount(input.other_interest_monthly_brl),
          events: events.map((e) => ({ month: e.month, inflow: amount(e.inflow_brl), outflow: amount(e.outflow_brl), label: e.label.trim() }))
        };
        const named = active.map((f) => ({ id: f.id, name: f.name || 'Operação sem nome', currency: f.currency, starts_on: f.starts_on ?? null, contract_id: f.contract_id ?? null }));
        const drop = input.inflow_drop_pct ?? null;
        const lowered = drop === null ? premises.inflow : { ...premises.inflow, amount: droppedInflow(premises.inflow.amount, drop) };
        const project = (channels, study = null, worse = false) => liquidityPosition({ asOf, horizonMonths: horizon, active: named, cdi: channels.cdi, ipca: channels.ipca, fixed: channels.fixed, declared: channels.profile.items, ...premises, ...(worse ? { inflow: lowered } : {}),
          ...(study ? { events: [...premises.events, ...study.events], hypothesis: study.hypothesis } : {}) });
        const [service, offers] = await Promise.all([serviceChannels(active), input.funding ? cashProposals(token, { org: organizationId, entity: entityId, from: asOf }) : null]);
        const channels = { ...service, fixed: fixedRateChannel({ asOf, basis, active, declared: service.profile.items, covered: [...service.cdi.facility_ids, ...service.ipca.facility_ids] }) };
        const base = project(channels);
        if (base.ok && input.funding && !base.months.length) base.months = quietMonths(asOf, horizon);
        // Operação sem juros: o índice não pôde ser lido, o contrato não está completo, ou a prefixada está sem taxa ou com parcelas que não cobrem o saldo.
        // São tarefas diferentes.
        const scheduled = (f) => f.currency === 'BRL' && service.profile.items.some((item) => item.facility_id === f.id && item.status === 'available');
        if (base.ok) base.coverage.interest_gaps = [...[['cdi', 'CDI', channels.cdi, ['unavailable', 'baseline_unavailable']], ['ipca', 'IPCA', channels.ipca, ['unavailable', 'trailing_12m_unavailable']]].flatMap(([indexer, indicator, channel, unread]) =>
          active.filter((f) => f.indexer === indexer && scheduled(f) && !channel.facility_ids.includes(f.id))
            .map((f) => ({ operation: f.name || 'Operação sem nome', indicator, reason: unread.includes(channel.status) ? 'not_read' : 'incomplete' }))),
        ...active.filter((f) => f.indexer === 'pre' && scheduled(f) && !channels.fixed.operations.some((row) => row.facility_id === f.id))
          .map((f) => ({ operation: f.name || 'Operação sem nome', indicator: null, reason: rateUnits(f.rate_pct_year) === null ? 'rate_missing' : 'schedule_short' }))];
        if (!base.ok) return { error: base.reason, data: base.reason === 'event_outside_horizon' ? { message: 'Há recebimento ou gasto em um mês fora do período escolhido.' } : {}, coverage: 'none', sources: [] };
        // O que vence no mês do menor saldo e no mais pesado, com as parcelas dos mesmos canais.
        const scheduledFlows = new Map(channels.profile.items.filter((item) => item.status === 'available').map((item) => [item.facility_id, item.cashflows]));
        const dues = monthDues({ asOf, months: base.months, position: base.position, otherInterestMonthly: premises.otherInterestMonthly, operations: await Promise.all(named.filter((f) => f.currency === 'BRL')
          .map(async (f) => ({ facility_id: f.id, operation: f.name, flows: (await operationFlows(f.id, channels))?.flows ?? (scheduledFlows.get(f.id) ?? []).map((flow) => ({ due_on: flow.due_on, principal: BigInt(flow.principal_cents), interest: null })) }))) });
        // Estresse declarado: o choque no CDI e a queda das entradas valem juntos, ou nenhum vale. O choque só entra se o motor de CDI
        // calculou as mesmas operações nos dois lados.
        const shocked = shock !== null && Number(shock) !== 0;
        let stressed = null, worse = null, shockGap = null;
        if (shocked) {
          const moved = await serviceChannels(active, { cdiShock: shock });
          const ids = (channel) => JSON.stringify([...channel.facility_ids].sort());
          if (channels.cdi.status !== 'calculated' || moved.cdi.status !== 'calculated') shockGap = 'choque no CDI não aplicado: o serviço das operações em CDI não pôde ser calculado';
          else if (ids(channels.cdi) !== ids(moved.cdi)) shockGap = 'choque no CDI não aplicado: a cobertura de operações mudou entre os cenários';
          else worse = { ...channels, cdi: moved.cdi };
          if (shockGap && drop !== null) shockGap += '; a queda das entradas também ficou fora, porque as duas valem juntas';
        } else if (drop !== null) worse = channels;
        if (worse) stressed = project(worse, null, true);
        const projectWorse = worse ? (study) => project(worse, study, true) : null;
        const refuse = (error) => ({ error, data: {}, coverage: 'none', sources: [] });
        // Propostas em estudo: o mesmo motor, com as taxas atuais, somando o crédito e as parcelas de cada uma.
        let fundingWith = null;
        if (input.funding) {
          const { proposal_ids: ids, received_on: receivedOn, settles } = input.funding;
          const chosen = ids.map((id) => offers.proposals.find((row) => row.id === id.toLowerCase()));
          if (chosen.includes(undefined)) return refuse('proposal_unavailable');
          if (receivedOn <= asOf || Number(receivedOn.slice(8)) > 28 || !base.months.some((row) => row.month === receivedOn.slice(0, 7))) return refuse('funding_date_invalid');
          let settled = null, settledWorse = null;
          if (settles) {
            const id = settles.facility_id.toLowerCase(), operation = named.find((row) => row.id === id), item = channels.profile.items.find((row) => row.facility_id === id);
            // Sem juros calculados (índice não lido, contrato incompleto), vale o cronograma registrado: a quitação só precisa do principal e das datas,
            // e os juros até lá vêm no valor que o banco cobra.
            const waitsBasis = channels.fixed.status === 'basis_not_declared' && channels.fixed.operations.some((row) => row.facility_id === id);
            const part = !operation ? null : await operationFlows(id, channels) ?? (!waitsBasis && operation.currency === 'BRL' && item?.status === 'available' && (item.currency ?? 'BRL') === 'BRL'
              ? { channel: 'declared', flows: item.cashflows.map((flow) => ({ due_on: flow.due_on, principal: BigInt(flow.principal_cents), interest: 0n })),
                interest_note: settlementInterestNote({ operation: operation.name, on: receivedOn, declaredInterest: base.coverage.interest_declared_by_person, others: base.coverage.without_interest.length - 1 }) } : null);
            if (!part) return refuse(waitsBasis ? 'settlement_basis_missing' : 'settlement_not_calculated');
            // Sem parcela depois da data não há o que tirar do plano: o vencimento e a quitação pagariam a mesma dívida duas vezes.
            if (!part.flows.some((flow) => flow.due_on > receivedOn)) return refuse('settlement_after_last_installment');
            settled = { ...part, facility_id: id, operation: operation.name, amount: amount(settles.amount_brl) };
            if (worse) settledWorse = { ...settled, flows: (await operationFlows(id, channels, shocked ? shock : '0'))?.flows ?? part.flows };
          }
          fundingWith = (lost) => proposalPlans({ chosen, asOf, receivedOn, settles: settled, annualDiPct: channels.cdi.annual_di_pct, annualIpca: channels.ipca.trailing ?? null, project: (study) => project(channels, study), loss: lost,
            stress: worse ? { project: projectWorse, annualDiPct: shocked ? worse.cdi.scenario_di_pct : channels.cdi.annual_di_pct, settles: settledWorse } : null });
        }
        // Estrutura em estudo: as parcelas de hoje da operação saem do plano e entram as de cada alternativa, com o índice do plano.
        let structure = null;
        if (input.restructure) {
          const notApplied = (reason, label = null) => ({ error: 'structure_not_applied', data: { message: alternativesReasonText(reason, label), reason }, coverage: 'none', sources: [] });
          const id = input.restructure.facility_id.toLowerCase(), operation = named.find((row) => row.id === id), snap = await snapshot();
          const exposure = snap.exposures.find((row) => row.facility_id === id && row.status === 'active');
          if (!operation || !exposure) return notApplied('operation_not_found');
          const read = (diPct) => structuresOf({ exposure, snap, basis, alternatives: input.restructure.alternatives, annualDiPct: diPct, annualIpcaPct: channels.ipca.trailing?.value ?? null });
          if (exposure.indexer === 'cdi' && channels.cdi.annual_di_pct === null) return notApplied('baseline_unavailable');
          if (exposure.indexer === 'ipca' && !channels.ipca.trailing) return notApplied('ipca_unavailable');
          const study = await read(channels.cdi.annual_di_pct), part = await operationFlows(id, channels);
          if (!study.ok) return notApplied(study.detail === 'observation_missing' ? 'ipca_month_missing' : study.reason, study.label);
          if (!part) return notApplied('operation_not_calculable');
          const moved = worse && shocked && exposure.indexer === 'cdi' ? await read(worse.cdi.scenario_di_pct) : study;
          structure = structurePlans({ facility_id: id, operation: operation.name, asOf, study, part, project: (hypothesis) => project(channels, hypothesis),
            stress: worse && moved.ok ? { study: moved, part: await operationFlows(id, channels, shocked ? shock : '0'), project: projectWorse } : null });
          if (!structure.ok) return notApplied(structure.reason);
        }
        // Perda de uma instituição: as operações dela saem do plano depois do mês escolhido e o principal que falta é cobrado de uma vez.
        let loss = null, lostFirst = null;
        if (input.line_loss) {
          const { month: lossMonth, institutions } = input.line_loss;
          if (lossDate(lossMonth) <= asOf || !base.months.some((row) => row.month === lossMonth)) return refuse('line_loss_month_invalid');
          const lost = institutions.map((name) => [...new Set(active.map((f) => f.provider_id))].filter((id) => id && institutionKey(providers.get(id)) === institutionKey(name)));
          if (lost.some((ids) => !ids.length)) return refuse('institution_unavailable');
          if (lost.some((ids) => ids.length > 1)) return refuse('institution_ambiguous');
          const balances = new Map((await snapshot()).exposures.map((row) => [row.facility_id, row.balance?.outstanding ?? null]));
          const declaredById = new Map(channels.profile.items.map((item) => [item.facility_id, item]));
          const losses = await Promise.all(lost.map(async ([id]) => {
            const own = active.filter((f) => f.provider_id === id);
            const operations = await Promise.all(own.map(async (f) => {
              const row = { facility_id: f.id, operation: f.name || 'Operação sem nome' };
              const item = declaredById.get(f.id);
              if (f.currency !== 'BRL' || item?.currency && item.currency !== 'BRL') return { ...row, skipped: 'other_currency' };
              const engine = await operationFlows(f.id, channels);
              if (engine) return { ...row, ...engine, ...(worse ? { stressed_flows: (await operationFlows(f.id, channels, shocked ? shock : '0')).flows } : {}) };
              return item?.status === 'available' ? { ...row, channel: 'declared', flows: item.cashflows.map((flow) => ({ due_on: flow.due_on, principal: BigInt(flow.principal_cents), interest: 0n })) } : { ...row, skipped: 'not_covered' };
            }));
            // Linha de garantia não é dinheiro disponível; só as rotativas têm limite que se perde sem ter sido usado.
            const lines = own.filter((f) => f.currency === 'BRL' && REVOLVING_KINDS.includes(f.kind) && f.kind !== 'guarantee_line').map((f) => ({ approved_limit: f.approved_limit, outstanding: balances.get(f.id) }));
            return { institution: providers.get(id), provider_id: id, operations, unused_limit: unusedLimit(lines) };
          }));
          lostFirst = { month: lossMonth, ...losses[0] };
          loss = lineLossPlans({ month: lossMonth, losses, project: (study) => project(channels, study), projectStressed: projectWorse });
        }
        // Com as duas hipóteses, cada proposta é vista também no lugar da instituição perdida; a validação já garantiu uma instituição só.
        const funding = fundingWith?.(lostFirst) ?? null;
        const studied = funding?.proposals.filter((row) => row.status === 'calculated') ?? [];
        const without = loss?.institutions.filter((row) => row.status === 'calculated') ?? [];
        const replaced = studied.filter((row) => row.with_loss?.status === 'calculated').map((row) => ({ label: `Sem ${lostFirst.institution}, com ${row.label}`, ...row.with_loss }));
        const shapes = structure?.alternatives ?? [];
        const both = stressed?.position.status === 'computed_from_declared_premises';
        const computed = base.position.status === 'computed_from_declared_premises';
        const known = (text) => (text === null ? 'Não informado' : brl(text));
        const shockLabel = stressText({ cdi_shock_pp: shock, inflow_drop_pct: drop });
        const month = (value) => (value === null ? 'Nenhum no período' : monthText(value));
        const summaryOf = (position, label, own = true) => ({ scenario: label, margin: own && position.inflow_margin ? marginText(position.inflow_margin, position.minimum_cash).main : '—', lowest: brl(position.lowest.balance), when: monthText(position.lowest.month), closing: brl(position.closing), negative: month(position.first_negative_month), ...(position.minimum_cash === null ? {} : { below: month(position.first_month_below_minimum) }) });
        // Cada linha com saldo. O plano de hoje pode não ter um e o da proposta ter: quitada a operação, os juros que faltavam deixam de existir.
        const withShock = (rows, name) => rows.flatMap((row) => [{ label: name(row), position: row.position, months: row.months, own: true }, ...(row.stressed ? [{ label: `${name(row)}, ${shockLabel}`, position: row.stressed.position, months: null, own: false }] : [])]);
        const seen = [{ label: 'Taxas atuais', position: base.position, months: base.months, own: true }, ...(both ? [{ label: shockLabel, position: stressed.position, months: stressed.months, own: false }] : []),
          ...withShock(studied, (row) => `Com ${row.label}`), ...withShock(without, (row) => `Sem ${row.institution}`), ...withShock(replaced, (row) => row.label), ...withShock(shapes, (row) => `Com ${row.label}`)].filter((row) => row.position.status === 'computed_from_declared_premises');
        const gaps = [
          ...(computed ? [] : base.position.reasons), ...(shockGap ? [shockGap] : []),
          ...(loss ? ['perda de instituição: juros desde a última parcela, multa e encargos de vencimento antecipado não entram'] : []),
          ...(loss?.institutions ?? []).flatMap((row) => row.skipped.filter((item) => item.reason !== 'nothing_left').map((item) => `${row.institution}: ${item.operation} ${item.reason_text}`)),
          ...studied.filter((row) => row.with_loss?.status === 'not_calculated').map((row) => `${row.label} no lugar de ${lostFirst.institution}: ${row.with_loss.reason_text}`),
          ...(worse ? studied.filter((row) => !row.stressed).map((row) => `${row.label}: sem conta com ${shockLabel}`) : []),
          ...studied.flatMap((row) => [...(row.fees === null ? [`${row.label}: tarifas não informadas, fora do saldo`] : []), ...(row.checks ?? []).map((check) => `${row.label}: ${check.text}`)]),
          ...(funding?.settles?.interest_note ? [`Quitação de ${funding.settles.operation}: ${funding.settles.interest_note}`] : []),
          ...(funding?.settles?.reading?.covers === false ? [`Quitação de ${funding.settles.operation}: ${funding.settles.reading.text}`] : []),
          ...(base.coverage.without_interest.length && !base.coverage.interest_declared_by_person ? [`juros não calculados${base.coverage.without_interest.length > 5 ? ` em ${base.coverage.without_interest.length} operações` : ''}: ${base.coverage.without_interest.join(', ')}`] : []),
          ...eachOutside(base.coverage.not_covered_detail, (row) => `${row.operation}: ${row.reason_text ?? 'sem cronograma nem cálculo de serviço'}`), ...eachOutside(base.coverage.not_started, notStartedText), ...eachOutside(base.coverage.other_currency, (row) => `${row.operation}: compromisso em ${row.currency} fora do saldo em reais`), ...(base.coverage.due_by_cutoff ? [`${base.coverage.due_by_cutoff} parcela(s) com data até o corte ficaram fora do calendário`] : []), 'tarifas não são projetadas'
        ];
        const blocks = [
          ...(seen.length ? [{ type: 'table', title: 'Saldo de caixa sob as suas premissas', basis: 'simulated', tool: TOOL, columns: [{ key: 'scenario', label: 'Cenário' }, { key: 'lowest', label: 'Menor saldo', align: 'end' }, { key: 'when', label: 'Mês do menor saldo' }, { key: 'closing', label: 'Saldo no fim', align: 'end' }, { key: 'negative', label: 'Primeiro mês abaixo de zero' },
              ...(seen[0].position.minimum_cash === null ? [] : [{ key: 'below', label: 'Primeiro mês abaixo do caixa mínimo' }]), { key: 'margin', label: 'Folga das entradas', align: 'end' }], rows: seen.map((row) => summaryOf(row.position, row.label, row.own)) },
            { type: 'chart', title: 'Saldo de caixa por mês', kind: 'line', unit: 'BRL', basis: 'simulated', tool: TOOL, series: seen.filter((row) => row.months).map((row) => ({ label: row.label, points: row.months.map((m) => ({ x: m.month, y: Number(m.balance) })) })), note: 'Caixa e entradas são valores seus; o serviço da dívida vem dos registros. Não é previsão de caixa.' }] : []),
          ...dues.filter((row) => row.operations.length).map((row) => ({ type: 'table', title: `O que vence em ${monthText(row.month)}: ${tightMonthLabel(row)}`, basis: 'simulated', tool: TOOL, columns: [{ key: 'operation', label: 'Operação' }, { key: 'principal', label: 'Principal', align: 'end' }, { key: 'interest', label: 'Juros', align: 'end' }, { key: 'total', label: 'Total conhecido', align: 'end' }],
            rows: [...row.operations.map((item) => ({ operation: item.operation, principal: brl(item.principal), interest: item.interest === null ? row.other_interest ? 'Na linha dos juros informados' : 'Não calculados' : brl(item.interest), total: brl(item.total) })),
              ...(row.other_interest ? [{ operation: 'Juros informados por você, das operações sem cálculo', principal: '—', interest: brl(row.other_interest), total: brl(row.other_interest) }] : [])] })),
          ...(funding ? [{ type: 'table', title: `Propostas em estudo, crédito em ${funding.received_on.split('-').reverse().join('/')}`, basis: 'simulated', tool: TOOL, columns: [{ key: 'provider', label: 'Instituição' }, { key: 'terms', label: 'Condições declaradas' }, { key: 'gross', label: 'Crédito', align: 'end' }, { key: 'fees', label: 'Tarifas', align: 'end' }, { key: 'paid', label: 'Parcelas no período', align: 'end' }, { key: 'after', label: 'Parcelas depois do período', align: 'end' }],
            rows: funding.proposals.map((row) => (row.status === 'calculated' ? { provider: row.label, terms: row.terms_text, gross: brl(row.gross), fees: row.fees === null ? 'Não informadas' : brl(row.fees), paid: brl(row.payments_in_period), after: brl(row.payments_after_period) } : { provider: row.label, terms: row.reason_text, gross: '—', fees: '—', paid: '—', after: '—' })) }] : []),
          ...(structure ? [{ type: 'table', title: `${structure.operation}: outra forma de pagar`, basis: 'simulated', tool: TOOL, columns: [{ key: 'label', label: 'Estrutura' }, { key: 'changes', label: 'O que muda' }, { key: 'upfront', label: 'Pago agora', align: 'end' }, { key: 'paid', label: 'Parcelas no período', align: 'end' }, { key: 'after', label: 'Parcelas depois do período', align: 'end' }],
            rows: [{ label: 'Hoje', changes: 'Como está registrada', upfront: brl('0.00'), paid: brl(structure.current.payments_in_period), after: brl(structure.current.payments_after_period) },
              ...shapes.map((row) => ({ label: row.label, changes: changeTexts(row).join('; '), upfront: brl(row.upfront), paid: brl(row.payments_in_period), after: brl(row.payments_after_period) }))] },
            { type: 'callout', tone: 'info', text: STRUCTURE_NOTE, tool: TOOL }] : []),
          ...(loss ? [{ type: 'table', title: `Se a instituição cobrar tudo no fim de ${monthText(loss.month)}`, basis: 'simulated', tool: TOOL, columns: [{ key: 'institution', label: 'Instituição' }, { key: 'called', label: 'Principal cobrado de uma vez', align: 'end' }, { key: 'operations', label: 'Operações' }],
            rows: loss.institutions.map((row) => (row.status === 'calculated' ? { institution: row.institution, called: brl(row.called), operations: row.operations.map((item) => `${item.operation}: ${brl(item.amount)}`).join('; ') } : { institution: row.institution, called: '—', operations: row.reason_text })) },
            { type: 'callout', tone: 'info', text: `Hipótese: cada instituição, em separado, cobra o principal que falta das operações em reais e não há crédito novo no lugar${replaced.length ? ', a não ser nas linhas com proposta' : ''}. Juros desde a última parcela, multa e encargos ficam fora. Não diz que ela pode ou vai cobrar: isso depende do contrato.`, tool: TOOL }] : []),
          ...(events.length ? [{ type: 'table', title: 'Recebimentos e gastos informados', basis: 'declared', tool: TOOL, columns: [{ key: 'month', label: 'Mês' }, { key: 'label', label: 'Descrição' }, { key: 'inflow', label: 'Entra', align: 'end' }, { key: 'outflow', label: 'Sai', align: 'end' }],
            rows: premises.events.map((e) => ({ month: e.month, label: e.label, inflow: e.inflow === null ? '—' : brl(e.inflow), outflow: e.outflow === null ? '—' : brl(e.outflow) })) }] : []),
          ...(base.months.length ? [{ type: 'table', title: 'Calendário da dívida em reais', basis: 'simulated', tool: TOOL, columns: [{ key: 'month', label: 'Mês' }, { key: 'principal', label: 'Principal', align: 'end' }, { key: 'interest', label: 'Juros', align: 'end' }, { key: 'total', label: 'Total conhecido', align: 'end' }, ...(stressed ? [{ key: 'stressed', label: `Total com ${shockLabel}`, align: 'end' }] : []), ...(events.length ? [{ key: 'event_in', label: 'Recebimentos pontuais', align: 'end' }, { key: 'event_out', label: 'Gastos pontuais', align: 'end' }] : []), { key: 'status', label: 'Cobertura' }, ...(computed ? [{ key: 'balance', label: 'Saldo de caixa', align: 'end' }] : [])],
            rows: base.months.map((m, index) => ({ month: m.month, ...(events.length ? { event_in: brl(m.event_in), event_out: brl(m.event_out) } : {}), principal: m.complete === null ? 'Sem vencimento' : known(m.principal), interest: m.complete === null ? 'Sem vencimento' : known(m.interest), total: m.complete === null ? 'Sem vencimento' : known(m.known_total), ...(stressed ? { stressed: m.complete === null ? 'Sem vencimento' : known(stressed.months[index].known_total) } : {}), status: m.complete === null ? 'Sem vencimento' : m.complete ? 'Principal e juros' : 'Faltam juros', ...(computed ? { balance: brl(m.balance) } : {}) })) }] : []),
          { type: 'callout', tone: computed ? 'info' : 'warning', text: computed
            ? `Saldo sob premissas suas: caixa, entrada mensal igual a partir do mês seguinte${events.length ? ', recebimentos e gastos de meses específicos' : ''} e confirmação de que não há outra saída.${channels.fixed.status === 'calculated' ? ` ${fixedInterestText(channels.fixed)}` : ''}${base.coverage.interest_declared_by_person ? ' Os juros das operações sem cálculo são o valor mensal que você declarou.' : ''}${base.coverage.due_by_cutoff ? ' Há parcela com data até o corte: confira se ela já saiu do caixa declarado.' : ''}${base.position.inflow_margin ? ' Folga das entradas é quanto a entrada mensal pode cair, igual em todos os meses, antes de o caixa ficar abaixo do mínimo, ou de zero sem mínimo informado; o resto do plano não muda.' : ''} Um saldo negativo não prova necessidade de captação e limite contratado não é caixa.${base.coverage.other_currency.length ? ' Compromissos em outra moeda ficaram fora do saldo.' : ''}`
            : `${seen.length ? 'O saldo acima vale só para os cenários da tabela: sem eles, ainda não há saldo de caixa.' : 'Ainda não há saldo de caixa.'} Falta: ${base.position.reasons.join('; ')}.`, tool: TOOL }
        ];
        return { data: { ...base, tight_months: dues, scenario: stressed ? { cdi_shock_pp: shocked ? shock : null, inflow_drop_pct: drop, position: stressed.position, months: stressed.months } : null, ...(funding ? { funding } : {}), ...(loss ? { line_loss: loss } : {}), ...(structure ? { structure: (({ ok: _ok, ...rest }) => rest)(structure) } : {}), channels: { cdi: channels.cdi.status, ipca: channels.ipca.status } }, blocks,
          coverage: computed ? (base.coverage.other_currency.length || shockGap ? 'partial' : 'declared_premises') : seen.length ? 'partial' : 'calendar_only', coverage_gaps: [...new Set([...gaps, ...outside])],
          sources: [src(`liquidity-position:${entityId}:${asOf}`, 'Calendário de liquidez (serviço dos motores e premissas declaradas)', 'simulated', href.portfolio, { methodology: [LIQUIDITY_POSITION_METHODOLOGY, ...(channels.fixed.status === 'calculated' ? [FIXED_INTEREST_METHODOLOGY] : []), ...(base.position.inflow_margin ? [INFLOW_MARGIN_METHODOLOGY] : []), ...(loss ? [LINE_LOSS_METHODOLOGY] : []), ...(replaced.length ? [LOSS_WITH_PROPOSAL_METHODOLOGY] : []), ...(structure ? [STRUCTURE_CASH_METHODOLOGY] : [])].join('; ') }),
            ...(channels.cdi.status === 'calculated' ? [src('series:sgs-12', 'CDI diário, BCB SGS 12', 'observed', 'https://dadosabertos.bcb.gov.br/dataset/12-taxa-de-juros---cdi')] : []),
            ...(channels.ipca.status === 'calculated' || funding?.annual_ipca ? [src('series:sgs-433', IPCA_SERIES.name, 'observed', IPCA_SERIES.page)] : [])] };
      }
    },
    compare_covenant_ebitda: {
      description: 'Sensibilidade de um covenant financeiro registrado (índice, operador e limite) a choques de EBITDA ESCRITOS PELA PESSOA nesta conversa: razão base e sob cada choque, folga, cruzamento do limite e EBITDA de equilíbrio. EBITDA, denominador (juros, serviço da dívida ou dívida líquida) e choques precisam ter sido informados pela pessoa; nunca são estimados. Não confirma conformidade nem prevê EBITDA.',
      schema: closedSchema({
        covenant_title: { type: 'string', minLength: 3, maxLength: 200 },
        form: { type: 'string', enum: ['ebitda_over_denominator', 'denominator_over_ebitda'] },
        ebitda_brl: refiNumber(1e13), denominator_brl: refiNumber(1e13),
        shocks_pct: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'number', minimum: -100, maximum: 100 } },
        denominator_months: { type: 'integer', enum: [3, 6, 12], description: 'Meses que o denominador declarado cobre, se for despesa ou serviço de um período.' },
        scenarios: { type: 'array', minItems: 1, maxItems: 3, description: 'Nome do cenário em que cada choque de EBITDA vale, quando ele faz parte de um cenário com outros fatores.', items: { type: 'object', properties: { label: { type: 'string' }, ebitda_pct: { type: 'number' } }, required: ['label', 'ebitda_pct'], additionalProperties: false } }
      }, ['covenant_title', 'form', 'ebitda_brl', 'denominator_brl', 'shocks_pct'], (v) => typeof v.covenant_title === 'string' && v.covenant_title.trim().length >= 3 && v.covenant_title.length <= 200
        && ['ebitda_over_denominator', 'denominator_over_ebitda'].includes(v.form) && [v.ebitda_brl, v.denominator_brl].every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1e13)
        && Array.isArray(v.shocks_pct) && v.shocks_pct.length >= 1 && v.shocks_pct.length <= 6 && v.shocks_pct.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= -100 && x <= 100)
        && (!Object.hasOwn(v, 'denominator_months') || [3, 6, 12].includes(v.denominator_months))
        && (!Object.hasOwn(v, 'scenarios') || Array.isArray(v.scenarios) && v.scenarios.length >= 1 && v.scenarios.length <= 3 && v.scenarios.every((sc) => sc && Object.keys(sc).length === 2 && typeof sc.label === 'string' && /^[\p{L}\p{N} .,+%$/-]{1,40}$/u.test(sc.label) && (sc.ebitda_pct === 0 || v.shocks_pct.includes(sc.ebitda_pct))))
        && Object.keys(v).every((k) => ['covenant_title', 'form', 'ebitda_brl', 'denominator_brl', 'shocks_pct', 'denominator_months', 'scenarios'].includes(k))),
      async execute(input) {
        const written = numbersDeclaredBy(userTexts);
        const has = (x) => written.some((w) => Math.abs(w - x) <= Math.max(1e-9, Math.abs(x) * 1e-9));
        // Zero é "sem mudança no EBITDA", não hipótese. O período vale escrito em número ou em palavras.
        const period = input.denominator_months;
        const invented = [input.ebitda_brl, input.denominator_brl, ...input.shocks_pct.filter((x) => x !== 0).map((x) => (has(x) || has(-x) ? x : NaN)),
          ...(period && !periodSaid(userTexts, period) ? [NaN] : [])].filter((x) => Number.isNaN(x) || !has(x) && !has(-x));
        if (invented.length) return { error: 'assumption_not_declared', data: { message: 'Há valores que a pessoa não informou nesta conversa. Pergunte por EBITDA, denominador, período e choques em vez de assumir.', missing_count: invented.length }, coverage: 'needs_user_input',
          coverage_gaps: ['EBITDA, denominador do índice, período e choques precisam ser informados pela pessoa.'], sources: [] };
        // Só as da entidade e do grupo: a conta usa a dívida dela. A cláusula de uma unidade é simulada na unidade, e a da empresa, na empresa.
        const obligations = await rest(token, `fin_obligations?select=id,title,kind,status,legal_entity_id&organization_id=eq.${organizationId}${entityOrGroup(entityId)}&kind=eq.financial_covenant&status=eq.active&order=id.asc&limit=30`);
        const list = obligations || [];
        const terms = list.length ? await rest(token, `fin_covenants?select=obligation_id,metric,operator,threshold::text,unit,currency&organization_id=eq.${organizationId}&obligation_id=in.(${list.map((o) => o.id).join(',')})&limit=30`) : [];
        const termOf = new Map((terms || []).map((t) => [t.obligation_id, t]));
        const wanted = input.covenant_title.trim().toLowerCase();
        const match = list.filter((o) => String(o.title ?? '').trim().toLowerCase() === wanted);
        const home = match.length ? null : await homeOfClause(wanted).catch(() => null);
        if (match.length !== 1 || !termOf.get(match[0].id)) return { error: 'covenant_not_found', data: { registered_titles: list.map((o) => o.title).slice(0, 30) }, coverage: 'none', coverage_gaps: [match.length > 1 ? 'Título de covenant ambíguo.' : home?.above ? `Este covenant é da empresa ${home.name}. A conta dele usa a dívida da empresa toda, não só a desta unidade: faça o cenário com a empresa selecionada.` : home ? `Este covenant está registrado na unidade ${home.name}. A conta dele usa a dívida da unidade: faça o cenário com ela selecionada.` : 'Covenant com esse título não está registrado e ativo para a entidade.'], sources: [] };
        const t = termOf.get(match[0].id);
        const two = (x) => x.toFixed(2);
        const result = covenantEbitdaSensitivity({ covenant: { operator: t.operator, threshold: t.threshold, unit: t.unit, title: match[0].title }, form: input.form,
          ebitda_amount: two(input.ebitda_brl), ebitda_source: 'Valor informado pela pessoa nesta conversa', denominator_amount: two(input.denominator_brl), denominator_source: 'Valor informado pela pessoa nesta conversa',
          shocks_pct: input.shocks_pct.map((x) => String(Number(x.toFixed(2)))) });
        if (!result.ok) return { error: 'engine_rejected', data: { reason: result.reason }, coverage: 'none', sources: [] };
        const STATUS = { within_threshold: 'Dentro do limite', beyond_threshold: 'Além do limite', ebitda_not_positive: 'EBITDA não positivo', denominator_not_positive: 'Denominador não positivo', not_comparable: 'Não comparável', shock_out_of_range: 'Choque fora da faixa' };
        const op = { lt: '<', le: '≤', eq: '=', ge: '≥', gt: '>' }[t.operator];
        const blocks = [
          { type: 'table', title: `${match[0].title} — limite ${op} ${t.threshold}`, basis: 'simulated', tool: 'compare_covenant_ebitda', columns: [{ key: 'scenario', label: 'Cenário' }, { key: 'ebitda', label: 'EBITDA', align: 'end' }, { key: 'ratio', label: 'Índice', align: 'end' }, { key: 'status', label: 'Situação' }],
            rows: [{ scenario: 'Valores informados', ebitda: result.base.ebitda ? money(result.base.ebitda) : '—', ratio: result.base.ratio ?? '—', status: STATUS[result.base.status] ?? result.base.status },
              ...result.scenarios.filter((s) => Number(s.shock_pct) !== 0).map((s) => ({ scenario: `EBITDA ${s.shock_pct.replace('.', ',')}%`, ebitda: s.ebitda ? money(s.ebitda) : '—', ratio: s.ratio ?? '—', status: STATUS[s.status] ?? s.status }))] },
          ...(result.break_even ? [{ type: 'metrics', title: 'EBITDA de equilíbrio', basis: 'simulated', tool: 'compare_covenant_ebitda', items: [{ label: 'EBITDA em que o índice iguala o limite', value: money(result.break_even.ebitda_at_threshold) }, { label: 'Variação sobre o EBITDA informado', value: `${result.break_even.change_from_declared_pct.replace('.', ',')}%` }] }] : []),
          { type: 'callout', tone: 'warning', text: 'Simulação sob valores informados pela pessoa. Não confirma conformidade, não prevê EBITDA e não modela receita; o denominador é mantido constante no choque.', tool: 'compare_covenant_ebitda' }
        ];
        // Dívida das unidades (filiais) é da empresa, e esta conta é de uma empresa só: quantas ficaram fora, por fator que muda o índice.
        const units = match[0].legal_entity_id === null || !(await unitsOf()).length ? null : await unitOperations();
        return { data: { ...result, covenant: { ...result.covenant, metric: t.metric ?? null, group_level: match[0].legal_entity_id === null, ...(units?.cdi || units?.fx ? { units } : {}) } }, blocks, coverage: 'declared_premises', coverage_gaps: ['EBITDA e denominador são valores informados pela pessoa; sem fonte contábil registrada'], sources: [src(`covenant-ebitda:${match[0].id}`, `${match[0].title} (sensibilidade a EBITDA)`, 'simulated', `${href.covenants}?obligation_id=${match[0].id}`, { methodology: result.methodology })] };
      }
    },
    get_fx_exposures: {
      description: 'Operações em dólar (USD) da entidade: saldo registrado, cronograma de principal declarado e a taxa de câmbio oficial (dólar venda do Banco Central, SGS 1) conhecida no corte. Mostra o que dá e o que não dá para traduzir em reais; saldo ausente não é zero; outras moedas estrangeiras, juros em moeda estrangeira e hedge não são modelados. Para cenários use compare_fx_scenarios.',
      schema: emptySchema,
      async execute() {
        const fx = await fxContext();
        if (fx.error) return fx.error;
        const result = translateFx({ asOf, horizonMonths: 12, baseline: fx.baseline, exposures: fx.exposures, scenarios: [] });
        if (!result.ok) return { error: result.reason, data: {}, sources: [] };
        const blocks = [
          { type: 'metrics', title: 'Câmbio observado no corte', basis: 'observed', tool: 'get_fx_exposures', items: [{ label: `Dólar venda (${result.baseline.date})`, value: `R$ ${Number(result.baseline.rate_brl_per_usd).toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 6 })}`, hint: fx.stale ? 'Desatualizada em relação ao corte' : 'Publicada pelo Banco Central' }] },
          ...(result.operations.length ? [{ type: 'table', title: 'Operações em dólar', basis: 'declared', tool: 'get_fx_exposures', columns: [{ key: 'operation', label: 'Operação' }, { key: 'institution', label: 'Instituição' }, { key: 'balance', label: 'Saldo (US$)', align: 'end' }, { key: 'schedule', label: 'Cronograma' }],
            rows: result.operations.map((o) => ({ operation: o.operation, institution: o.institution ?? 'Não informada', balance: o.outstanding_usd === null ? 'Não informado' : `US$ ${o.outstanding_usd}`, schedule: o.schedule_status === 'available' ? 'Declarado' : o.schedule_status === 'no_principal_in_horizon' ? 'Sem principal em 12 meses' : 'Indisponível' })) }] : []),
          { type: 'callout', tone: 'info', text: `${result.gaps.length ? `${result.gaps.join('; ')}. ` : ''}Juros em moeda estrangeira, hedge e derivativos não são modelados; sem previsão cambial.`, tool: 'get_fx_exposures' }
        ];
        const slim = { ...result, operations: result.operations.map(({ facility_id, ...o }) => o) };
        return { data: slim, blocks, coverage: result.operations.length ? (fx.stale || result.gaps.length ? 'partial' : 'calculated') : 'none_registered', coverage_gaps: [...fxGaps(result.gaps, fxOutside(result, fx.facilities)), ...(fx.stale ? ['taxa de câmbio desatualizada em relação ao corte'] : [])], sources: fx.sources };
      }
    },
    compare_fx_scenarios: {
      description: 'Compara cenários de câmbio (dólar venda em R$ por US$) com o cenário base (taxa oficial do Banco Central no corte) sobre as operações em USD: tradução do saldo devedor em reais e do principal declarado a vencer em 12 meses em reais (caixa sob taxa constante) — naturezas SEPARADAS que nunca se somam. Cada cenário tem um rótulo e UM de: rate (nível absoluto, ex.: "6.00") ou shock_pct (variação percentual sobre a taxa observada, ex.: "10" ou "-10"). Os valores devem ter sido escritos pela pessoa nesta conversa. Não prevê câmbio, não modela juros em dólar nem hedge, só USD.',
      schema: closedSchema({ scenarios: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'object', properties: { label: { type: 'string' }, rate: { type: 'string' }, shock_pct: { type: 'string' } }, required: ['label'], additionalProperties: false } } }, ['scenarios'],
        (v) => Array.isArray(v.scenarios) && v.scenarios.length >= 1 && v.scenarios.length <= 4 && v.scenarios.every((sc) => sc && Object.keys(sc).every((k) => ['label', 'rate', 'shock_pct'].includes(k)) && typeof sc.label === 'string' && /^[\p{L}\p{N} .,+%$/-]{1,40}$/u.test(sc.label)
          && ['rate', 'shock_pct'].filter((k) => Object.hasOwn(sc, k)).length === 1
          && (!Object.hasOwn(sc, 'rate') || (typeof sc.rate === 'string' && /^\d{1,2}(?:[.,]\d{1,6})?$/.test(sc.rate)))
          && (!Object.hasOwn(sc, 'shock_pct') || (typeof sc.shock_pct === 'string' && /^-?\d{1,3}(?:[.,]\d{1,2})?$/.test(sc.shock_pct))))),
      async execute({ scenarios }) {
        const norm = (x) => String(x).replace(',', '.');
        const written = numbersDeclaredBy(userTexts);
        const values = scenarios.flatMap((sc) => [sc.rate, sc.shock_pct].filter((x) => x !== undefined)).map((x) => Number(norm(x)));
        const invented = values.filter((x) => x !== 0 && !written.some((w) => Math.abs(w - x) <= 1e-9));
        if (invented.length) return { error: 'assumption_not_declared', data: { message: 'Há hipóteses de câmbio que a pessoa não informou nesta conversa. Pergunte por elas em vez de assumir.', missing_count: invented.length }, coverage: 'needs_user_input', coverage_gaps: ['A taxa ou a variação de cada cenário cambial precisa ser informada pela pessoa.'], sources: [] };
        // Taxa escrita pela pessoa converte sozinha; só a variação percentual e a comparação com a base precisam da taxa oficial.
        const fx = await fxContext({ withoutBaseline: scenarios.every((sc) => sc.rate !== undefined) });
        if (fx.error) return fx.error;
        const result = translateFx({ asOf, horizonMonths: 12, baseline: fx.baseline, exposures: fx.exposures, scenarios: scenarios.map((sc) => ({ label: sc.label, ...(sc.rate !== undefined ? { rate: norm(sc.rate) } : { shock_pct: norm(sc.shock_pct) }) })) });
        if (!result.ok) return { error: result.reason, data: { label: result.label ?? null }, coverage: 'invalid_scenario', sources: [] };
        const otherGaps = result.gaps.filter((gap) => gap !== FX_NO_BASELINE_GAP);
        const brlOf = (t) => (t === null ? 'Não calculável' : brl(t));
        const dOf = (t) => (t === null ? (result.baseline ? 'Não calculável' : 'Sem base') : brl(t));
        const blocks = [
          { type: 'table', title: 'Tradução cambial por cenário (US$ → R$)', basis: 'simulated', tool: 'compare_fx_scenarios', columns: [{ key: 'scenario', label: 'Cenário' }, { key: 'rate', label: 'Dólar (R$)', align: 'end' }, { key: 'balance', label: 'Saldo em R$', align: 'end' }, { key: 'balance_delta', label: 'Variação do saldo', align: 'end' }, { key: 'cash', label: 'Principal 12m em R$', align: 'end' }, { key: 'cash_delta', label: 'Variação do principal', align: 'end' }],
            rows: result.scenarios.map((r) => ({ scenario: r.label, rate: r.rate_brl_per_usd?.replace('.', ',') ?? 'Não lida', balance: brlOf(r.balance_translation?.brl ?? null), balance_delta: dOf(r.balance_translation?.delta_vs_base_brl ?? null), cash: brlOf(r.principal_cash_translation?.brl ?? null), cash_delta: dOf(r.principal_cash_translation?.delta_vs_base_brl ?? null) })) },
          { type: 'callout', tone: 'warning', text: `${result.baseline ? '' : 'A taxa oficial do dólar não foi lida para esta data de corte. Os valores usam só a taxa que você informou e não há variação contra a base. '}Saldo em reais é conversão contábil e o principal a vencer é efeito de caixa sob taxa constante: são naturezas distintas e não se somam. ${otherGaps.length ? `${otherGaps.join('; ')}. ` : ''}Juros em dólar, hedge e derivativos não são modelados; cenário não é previsão.`, tool: 'compare_fx_scenarios' }
        ];
        const slim = { ...result, operations: result.operations.map(({ facility_id, ...o }) => o) }, outside = fxOutside(result, fx.facilities);
        return { data: slim, blocks, outside, coverage: result.operations.length ? (fx.stale || result.gaps.length ? 'partial' : 'calculated') : 'none_registered', coverage_gaps: [...fxGaps(result.gaps, outside), ...(fx.stale ? ['taxa de câmbio desatualizada em relação ao corte'] : [])], sources: [...fx.sources, src(`fx-scenarios:${entityId}:${asOf}`, 'Cenários de câmbio (hipóteses da pessoa)', 'simulated', href.portfolio, { methodology: FX_METHODOLOGY })] };
      }
    },
    get_capital_structure: {
      description: 'Estrutura de capital da entidade: composição da dívida por tipo de taxa (prefixado, pós-fixado, atrelado à inflação, atrelado a câmbio) e moeda, com participação sobre o saldo registrado, e concentração temporal do PRINCIPAL declarado (faixas de prazo, maior mês, concentração por mês). Não inclui juros, garantias nem covenants (veja get_covenants), não soma moedas e operação sem saldo fica fora da participação, nunca como zero.',
      schema: emptySchema,
      async execute() {
        const [{ facilities }, snap] = await Promise.all([book(), snapshot()]);
        const active = facilities.filter((f) => f.status === 'active');
        if (!active.length) return { data: { status: 'no_active_facilities' }, blocks: [{ type: 'callout', tone: 'info', text: 'Nenhuma facility ativa registrada; sem dívida registrada não há estrutura de capital.', tool: 'get_capital_structure' }], coverage: 'none_registered', sources: [src(`capital-structure:${entityId}:${asOf}`, 'Estrutura de capital', 'declared', href.portfolio)] };
        const balanceOf = new Map(snap.exposures.map((e) => [e.facility_id, e.balance?.outstanding ?? null]));
        const later = new Set(snap.exposures.filter((e) => e.begins_on).map((e) => e.facility_id));
        const structure = rateStructure({ facilities: active.filter((f) => !later.has(f.id)).map((f) => ({ id: f.id, name: f.name || 'Operação sem nome', currency: f.currency, indexer: f.indexer, outstanding: balanceOf.get(f.id) ?? null })) });
        const historical = asOf < todayUtc();
        let temporal = [], temporalStatus = 'historical_cutoff_not_provable';
        if (!historical) {
          const profile = await declaredProfile(active);
          const known = new Map(structure.by_currency.map((c) => [c.currency, Math.round(Number(c.outstanding) * 100)]));
          temporal = temporalConcentration({ asOf, items: profile.items, knownOutstanding: known });
          temporalStatus = temporal.length ? 'declared_schedule' : 'no_consistent_schedule';
        }
        const fmtM = (currency, v) => (currency === 'BRL' ? money(v) : `${currency} ${v}`);
        const blocks = [
          ...structure.by_currency.map((c) => ({ type: 'table', title: `Composição por tipo de taxa (${c.currency})`, basis: 'declared', tool: 'get_capital_structure', columns: [{ key: 'label', label: 'Tipo de taxa' }, { key: 'outstanding', label: 'Saldo registrado', align: 'end' }, { key: 'share', label: 'Participação', align: 'end' }],
            rows: c.classes.map((k) => ({ label: k.label, outstanding: fmtM(c.currency, k.outstanding), share: pct(k.share_bps) })) })),
          ...temporal.map((t) => ({ type: 'table', title: `Concentração temporal do principal declarado (${t.currency})`, basis: 'declared', tool: 'get_capital_structure', columns: [{ key: 'label', label: 'Prazo' }, { key: 'principal', label: 'Principal', align: 'end' }, { key: 'share', label: 'Participação', align: 'end' }],
            rows: t.buckets.map((b) => ({ label: b.label, principal: fmtM(t.currency, b.principal), share: pct(b.share_bps) })) })),
          { type: 'callout', tone: 'warning', text: `Participações sobre o saldo registrado${structure.unknown_balance.length ? `; ${structure.unknown_balance.length} operação(ões) sem saldo conhecido ficaram fora (${structure.unknown_balance.slice(0, 3).join(', ')})` : ''}. ${temporalStatus === 'historical_cutoff_not_provable' ? 'A concentração temporal não é calculada para corte passado (a versão do cronograma não é provável). ' : temporalStatus === 'no_consistent_schedule' ? 'Nenhuma operação tem cronograma de principal consistente com o saldo. ' : `A concentração temporal mede só principal declarado de operações com cronograma consistente (cobertura ${temporal.map((t) => `${t.currency} ${pct(t.schedule_coverage_bps) ?? 'n/d'}`).join(', ')}); não inclui juros nem correção. `}Garantias e covenants: use get_covenants.`, tool: 'get_capital_structure' }
        ];
        const data = { as_of: asOf, methodology: 'capital-structure-declared-v1', rate_structure: structure.by_currency.map((c) => ({ ...c, classes: c.classes.map((k) => ({ ...k, share: pct(k.share_bps) })) })), unknown_balance: structure.unknown_balance, temporal: { status: temporalStatus, by_currency: temporal.map((t) => ({ ...t, peak_share: t.peak_month ? pct(t.peak_month.share_bps) : null })) }, limitations: ['participacao_sobre_saldo_registrado', 'temporal_so_principal_declarado', 'sem_juros_nem_correcao', 'moedas_nao_somadas'] };
        void RATE_CLASS_LABEL;
        return { data, blocks, coverage: structure.unknown_balance.length || temporalStatus !== 'declared_schedule' ? 'partial' : 'complete_for_registered', coverage_gaps: [...(structure.unknown_balance.length ? [`${structure.unknown_balance.length} operação(ões) sem saldo conhecido`] : []), ...(temporalStatus !== 'declared_schedule' ? [temporalStatus === 'historical_cutoff_not_provable' ? 'concentração temporal indisponível para corte passado' : 'sem cronograma de principal consistente'] : [])],
          sources: [src(`capital-structure:${entityId}:${asOf}`, 'Estrutura de capital: saldos e cronograma declarados', 'declared', href.portfolio, { methodology: 'capital-structure-declared-v1' })] };
      }
    },
    get_projected_debt_service: {
      description: 'Serviço PROJETADO da dívida por mês, separando principal, juros e correção monetária, compondo os motores existentes: CDI (CDI observado mantido), IPCA (acumulado observado de 12 meses mantido, hipótese) e o cronograma de principal declarado das demais operações (ex.: prefixadas, só principal: juros indisponíveis). Não é pagamento realizado, não inclui tarifas e a correção capitalizada não é desembolso no mês: ao ser amortizada já está no principal pago e não se soma ao serviço. Cobertura só é completa quando todas as operações têm motor; senão é parcial e lista o que ficou de fora.',
      schema: closedSchema({ horizon_months: { type: 'integer', minimum: 1, maximum: 36 } }, [], (v) => !Object.hasOwn(v, 'horizon_months') || Number.isInteger(v.horizon_months) && v.horizon_months >= 1 && v.horizon_months <= 36),
      async execute(input) {
        if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'O cronograma e a leitura dos motores usam a versão vigente hoje; para um corte passado não é possível provar o que valia. Consulte com a data de hoje.', tool: 'get_projected_debt_service' }], coverage: 'historical_cutoff_not_provable', sources: [src(`projected-service:${entityId}:${asOf}`, 'Serviço projetado da dívida', 'simulated', href.portfolio)] };
        const horizon = input.horizon_months ?? 12;
        const { facilities } = await book();
        const active = facilities.filter((f) => f.status === 'active');
        if (!active.length) return { data: { status: 'no_active_facilities' }, blocks: [{ type: 'callout', tone: 'info', text: 'Nenhuma facility ativa registrada; sem dívida registrada não há serviço projetado.', tool: 'get_projected_debt_service' }], coverage: 'none_registered', sources: [src(`projected-service:${entityId}:${asOf}`, 'Serviço projetado da dívida', 'simulated', href.portfolio)] };
        const { cdi, ipca, profile } = await serviceChannels(active);
        const composed = composeProjectedDebtService({ asOf, horizonMonths: horizon, active: active.map((f) => ({ id: f.id, name: f.name || 'Operação sem nome', currency: f.currency })), cdi, ipca, declared: profile.items });
        if (!composed.ok) return { error: composed.reason, data: {}, coverage: 'conflict', coverage_gaps: [composed.reason === 'channel_overlap'
          ? 'Uma operação aparece em mais de um motor; nada foi somado.'
          : 'O recorte ou os valores dos cronogramas não permitem a composição do serviço.'], sources: [] };
        const gaps = [
          ...(composed.coverage.declared_principal_only ? [`${composed.coverage.declared_principal_only} operação(ões) só com principal declarado (juros indisponíveis): ${composed.components.interest.without_interest.join(', ')}`] : []),
          ...eachOutside(composed.coverage.not_covered, (n) => `${n.operation}: ${n.reason_text ?? (n.reason === 'no_schedule_or_engine' ? 'sem cronograma de parcelas nem premissas de cálculo' : 'saldo e cronograma não conferem')}`),
          ...composed.coverage.non_brl_excluded.map((n) => `${n.operation}: moeda ${n.currency} fora da soma em reais`),
          'Tarifas não são projetadas'
        ];
        // Nenhuma operação com cronograma nem motor: um total de zero diria que não há dívida a pagar.
        if (!composed.coverage.engine_operations && !composed.coverage.declared_principal_only) return { data: { status: 'no_schedule_or_engine', as_of: asOf, not_covered: composed.coverage.not_covered, non_brl_excluded: composed.coverage.non_brl_excluded },
          blocks: [{ type: 'callout', tone: 'warning', text: 'Nenhuma operação em reais tem parcelas registradas nem premissas de cálculo. Sem isso não há serviço a projetar, e a ausência não significa que não haja o que pagar.', tool: 'get_projected_debt_service' }],
          coverage: 'none_calculable', coverage_gaps: gaps.slice(0, -1), sources: [src(`projected-service:${entityId}:${asOf}`, 'Serviço projetado da dívida', 'simulated', href.portfolio)] };
        const serviceFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
        const serviceBrl = amount => serviceFormat.format(amount);
        const chart = composed.months.length > 1 ? [{ type: 'chart', title: 'Serviço projetado conhecido por mês (BRL)', kind: 'bar', unit: 'BRL', basis: 'simulated', tool: 'get_projected_debt_service',
          series: [{ label: 'Principal', points: composed.months.map((m) => ({ x: m.month, y: Number(m.principal) })) }, { label: 'Juros', points: composed.months.map((m) => ({ x: m.month, y: Number(m.interest) })) }], note: 'Projeção por motor; não são pagamentos realizados. A correção capitalizada não é desembolso próprio: ao ser amortizada, já está no principal pago.' }] : [];
        const blocks = [
          { type: 'metrics', title: `Serviço projetado conhecido (${horizon} meses)`, basis: 'simulated', tool: 'get_projected_debt_service', items: [
            { label: 'Principal a pagar', value: serviceBrl(composed.totals.principal), hint: 'inclui a correção capitalizada quando amortizada' }, { label: 'Juros', value: serviceBrl(composed.totals.interest), hint: composed.coverage.complete ? 'todos os motores' : 'somente operações com motor' },
            { label: 'Principal + juros', value: serviceBrl(composed.totals.service_known) }, { label: 'Correção capitalizada no período (informativa)', value: serviceBrl(composed.totals.correction), hint: 'já está dentro do principal; não somar' },
            ...(composed.peak ? [{ label: 'Maior mês', value: `${composed.peak.month}: ${serviceBrl(composed.peak.service_known)}` }] : []) ] },
          ...(composed.months.length ? [{ type: 'table', title: 'Serviço projetado por mês', basis: 'simulated', tool: 'get_projected_debt_service', columns: [{ key: 'month', label: 'Mês' }, { key: 'principal', label: 'Principal a pagar', align: 'end' }, { key: 'interest', label: 'Juros', align: 'end' }, { key: 'correction', label: 'Correção capitalizada (informativa)', align: 'end' }, { key: 'service', label: 'Principal + juros', align: 'end' }],
            rows: composed.months.slice(0, 36).map((m) => ({ month: m.month, principal: serviceBrl(m.principal), interest: serviceBrl(m.interest), correction: serviceBrl(m.correction), service: serviceBrl(m.service_known) })) }] : []),
          ...[['Serviço projetado por trimestre', 'Trimestre', composed.quarters, (p) => p.period.replace('-T', ' · T')], ['Serviço projetado por ano-calendário', 'Ano', composed.years, (p) => p.period]]
            .filter(([, , list]) => list.length > 1 || (list.length === 1 && composed.months.length > 1)).map(([title, label, list, name]) => ({ type: 'table', title, basis: 'simulated', tool: 'get_projected_debt_service',
              columns: [{ key: 'period', label }, { key: 'principal', label: 'Principal a pagar', align: 'end' }, { key: 'interest', label: 'Juros', align: 'end' }, { key: 'service', label: 'Principal + juros', align: 'end' }, { key: 'window', label: 'Período' }],
              rows: list.map((p) => ({ period: name(p), principal: serviceBrl(p.principal), interest: serviceBrl(p.interest), service: serviceBrl(p.service_known), window: p.window === 'complete' ? 'Completo' : p.window === 'starts_before_cutoff' ? 'Parcial: começa antes do corte' : 'Parcial: o horizonte corta o período' })) })),
          ...chart,
          { type: 'callout', tone: composed.coverage.complete ? 'info' : 'warning', text: `${composed.coverage.complete ? 'Todas as operações ativas têm motor de juros.' : 'Cobertura parcial: o total reúne somente o que tem motor ou cronograma e não é a dívida inteira.'} Valores projetados sob hipótese de motor (CDI observado mantido${ipca.hypothesis ? `; ${ipca.hypothesis}` : ''}); não são pagamentos realizados. Tarifas não estão incluídas. Pendências: ${gaps.slice(0, 4).join(' | ')}.`, tool: 'get_projected_debt_service' }
        ];
        return { data: { ...composed, channels: { cdi: cdi.status, ipca: ipca.status }, ipca_baseline: ipca.baseline ?? null }, blocks, coverage: composed.coverage.complete ? 'engines_complete_fees_not_projected' : 'partial', coverage_gaps: gaps,
          sources: [src(`projected-service:${entityId}:${asOf}`, 'Serviço projetado da dívida (composição dos motores)', 'simulated', href.portfolio, { methodology: composed.methodology }),
            ...(cdi.status === 'calculated' ? [src('series:sgs-12', 'CDI diário, BCB SGS 12', 'observed', 'https://dadosabertos.bcb.gov.br/dataset/12-taxa-de-juros---cdi')] : []),
            ...(ipca.status === 'calculated' ? [src('series:sgs-433', IPCA_SERIES.name, 'observed', IPCA_SERIES.page)] : [])] };
      }
    },
    get_debt_service_profile: {
      description: 'Perfil de serviço da dívida: principal a vencer por mês e nos próximos 6 e 12 meses, a partir do cronograma de principal declarado e do último saldo registrado. Não inclui juros nem correção (use as ferramentas de CDI e IPCA para custo projetado). Operações sem saldo ou cronograma consistente ficam listadas como indisponíveis, nunca como zero.',
      schema: closedSchema({ horizon_months: { type: 'integer', minimum: 1, maximum: 36 } }, [], (v) => !Object.hasOwn(v, 'horizon_months') || Number.isInteger(v.horizon_months) && v.horizon_months >= 1 && v.horizon_months <= 36),
      async execute(input) {
        // O cronograma guardado é a versão vigente hoje; não há prova de qual era a versão em um corte passado.
        if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'O cronograma declarado é a versão vigente hoje; para um corte passado não é possível provar qual versão valia. Consulte com a data de hoje.', tool: 'get_debt_service_profile' }], coverage: 'historical_cutoff_not_provable', sources: [src(`debt-service:${entityId}:${asOf}`, 'Cronograma de principal declarado', 'declared', href.portfolio)] };
        const horizon = input.horizon_months ?? 12;
        const { facilities, names } = await book();
        const active = facilities.filter((f) => f.status === 'active');
        if (!active.length) return { data: { status: 'no_active_facilities' }, blocks: [{ type: 'callout', tone: 'info', text: 'Nenhuma facility ativa registrada para esta entidade. Sem dívida registrada não há perfil de serviço.', tool: 'get_debt_service_profile' }], coverage: 'none_registered', sources: [src(`debt-service:${entityId}:${asOf}`, 'Cronograma de principal declarado', 'declared', href.portfolio)] };
        const profile = await declaredProfile(active);
        const nameOf = new Map(active.map((f) => [f.id, f.name || 'Operação sem nome']));
        const monthsEnd = addMonthsClamped(asOf, horizon);
        const cents = (v) => Math.round(Number(v) * 100);
        const byCurrency = new Map();
        for (const item of profile.items.filter((i) => i.status === 'available')) {
          const entry = byCurrency.get(item.currency) ?? { currency: item.currency, months: new Map(), days: new Map(), operations: 0, outstanding: 0 };
          entry.operations += 1; entry.outstanding += cents(item.outstanding);
          for (const cf of item.cashflows) if (cf.due_on <= monthsEnd) { entry.days.set(cf.due_on, (entry.days.get(cf.due_on) ?? 0) + cents(cf.principal)); entry.months.set(cf.due_on.slice(0, 7), (entry.months.get(cf.due_on.slice(0, 7)) ?? 0) + cents(cf.principal)); }
          byCurrency.set(item.currency, entry);
        }
        const within = (entry, months) => { const limit = addMonthsClamped(asOf, months); let sum = 0; for (const [day, v] of entry.days) if (day <= limit) sum += v; return sum; };
        const fmt = (currency, centsValue) => (currency === 'BRL' ? money((centsValue / 100).toFixed(2)) : `${currency} ${(centsValue / 100).toFixed(2)}`);
        const currencies = [...byCurrency.values()].map((e) => ({ currency: e.currency, operations: e.operations, outstanding: (e.outstanding / 100).toFixed(2), principal_next_6_months: (within(e, 6) / 100).toFixed(2), principal_next_12_months: horizon >= 12 ? (within(e, 12) / 100).toFixed(2) : null, principal_horizon: (within(e, horizon) / 100).toFixed(2),
          months: [...e.months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, c]) => ({ month, principal: (c / 100).toFixed(2), display: fmt(e.currency, c) })), outstanding_display: fmt(e.currency, e.outstanding), next_6_display: fmt(e.currency, within(e, 6)), horizon_display: fmt(e.currency, within(e, horizon)) }));
        const unavailable = profile.items.filter((i) => i.status !== 'available').slice(0, 30).map((i) => ({ operation: nameOf.get(i.facility_id), reasons: i.reasons, facility_id: i.facility_id }));
        const available = profile.items.filter((i) => i.status === 'available').length;
        const complete = !unavailable.length && available > 0;
        const blocks = [
          ...currencies.map((c) => ({ type: 'metrics', title: `Principal a vencer (${c.currency})`, basis: 'declared', tool: 'get_debt_service_profile', items: [
            { label: 'Próximos 6 meses', value: c.next_6_display }, { label: `Próximos ${horizon} meses`, value: c.horizon_display }, { label: 'Saldo registrado das operações cobertas', value: c.outstanding_display } ] })),
          ...currencies.filter((c) => c.months.length).map((c) => ({ type: 'chart', title: `Principal declarado por mês (${c.currency})`, kind: 'bar', unit: c.currency, basis: 'declared', tool: 'get_debt_service_profile', series: [{ label: 'Principal a vencer', points: c.months.map((m) => ({ x: m.month, y: Number(m.principal) })) }], note: 'Somente principal do cronograma declarado; juros e correção não estão incluídos.' })),
          ...(unavailable.length ? [{ type: 'table', title: 'Operações sem cronograma consistente', basis: 'declared', tool: 'get_debt_service_profile', columns: [{ key: 'operation', label: 'Operação' }, { key: 'gaps', label: 'O que falta' }], rows: unavailable.map((u) => ({ operation: u.operation, gaps: u.reasons.map((r) => DEBT_SERVICE_REASON[r] ?? r).join('; ') })) }] : []),
          { type: 'callout', tone: complete ? 'info' : 'warning', text: complete ? `Todas as ${available} operações ativas têm cronograma de principal consistente com o saldo registrado. Juros e correção não estão incluídos; o cronograma declarado pode não ser exaustivo.` : `Cobertura parcial: ${available} de ${profile.items.length} operações ativas têm cronograma consistente. O total abaixo cobre somente essas; as demais não foram consideradas como zero. Juros e correção não estão incluídos.`, tool: 'get_debt_service_profile' }
        ];
        void names;
        return { data: { as_of: asOf, methodology: profile.methodology, horizon_months: horizon, currencies, unavailable: unavailable.map(({ facility_id, ...r }) => r), coverage: { active: profile.items.length, available, unavailable: profile.items.length - available, complete }, limitations: profile.limitations },
          blocks, coverage: complete ? 'complete_for_entity' : 'partial_declared_schedule', coverage_gaps: unavailable.length ? [`${unavailable.length} operação(ões) sem cronograma consistente ficaram fora do total`] : [],
          sources: [src(`debt-service:${entityId}:${asOf}`, 'Cronograma de principal declarado', 'declared', href.portfolio, { methodology: profile.methodology }), ...profile.items.slice(0, 12).map((i) => src(`facility:${i.facility_id}`, nameOf.get(i.facility_id), 'declared', href.portfolio))] };
      }
    },
    get_ipca_exposures: {
      description: 'Exposição da entidade à inflação (IPCA): quais operações são corrigidas por IPCA, qual a cobertura contratual de cada uma (convenção, defasagem, regra para inflação negativa, saldo) e o último IPCA mensal observado. Não calcula impacto; indica o que impede o cálculo.',
      schema: emptySchema,
      async execute() {
        const snap = await snapshot();
        const exposure = projectIpcaExposures(snap);
        if (!exposure.exposures.length) return { data: { coverage: exposure.coverage }, blocks: [{ type: 'callout', tone: 'info', text: 'Nenhuma operação corrigida por IPCA registrada para esta entidade. Sem exposição registrada não há total consolidado.', tool: 'get_ipca_exposures' }], coverage: 'none_registered', sources: [src(`ipca-exposure:${entityId}:${asOf}`, 'Exposições corrigidas por IPCA', 'declared', href.portfolio)] };
        const obs = await ipcaObservations();
        const trailing = trailing12mPct(obs.observations);
        const last = obs.observations.at(-1) ?? null;
        const rows = exposure.exposures.map((e) => ({ operation: e.name || 'Operação sem nome', status: e.classification === 'calculable_ipca' ? 'Calculável' : e.classification === 'evidence_conflict' ? 'Conflito de evidência' : 'Cobertura insuficiente', balance: money(e.balance?.outstanding), gaps: ipcaTerms([...e.conflicts, ...e.missing_terms]) || '—' }));
        const blocks = [
          { type: 'table', title: 'Operações corrigidas por IPCA', basis: 'declared', tool: 'get_ipca_exposures', columns: [{ key: 'operation', label: 'Operação' }, { key: 'status', label: 'Cobertura' }, { key: 'balance', label: 'Saldo conhecido', align: 'end' }, { key: 'gaps', label: 'O que falta ou diverge' }], rows },
          { type: 'metrics', title: 'IPCA observado', basis: isObserved(obs.status) ? 'observed' : 'declared', tool: 'get_ipca_exposures', items: [
            { label: 'Último IPCA mensal publicado', value: last ? `${fmtPct(last.value)} (competência ${last.competence})` : 'Indisponível', hint: obs.status === 'consulted' ? 'Banco Central (SGS 433), consulta no momento da análise' : obs.status === 'replayed' ? `Capturas persistidas até o corte (SGS 433), coletadas entre ${obs.replay.first_known_at.slice(0, 10)} e ${obs.replay.last_known_at.slice(0, 10)}; não prova a data de divulgação pelo BCB nem cobre períodos anteriores à primeira coleta` : obs.status === 'historical_cutoff_not_provable' ? 'Corte histórico sem captura persistida: o que estava publicado na data não é comprovável' : 'Fonte indisponível agora' },
            { label: 'IPCA acumulado em 12 meses', value: trailing ? `${fmtPct(trailing.value)} (${trailing.from} a ${trailing.through})` : 'Indisponível', hint: 'Composição dos 12 últimos meses observados; não é expectativa' }] },
          { type: 'callout', tone: exposure.coverage.status === 'complete' ? 'info' : 'warning', text: exposure.coverage.status === 'complete' ? `Todas as ${exposure.coverage.total} operações corrigidas por IPCA têm cobertura contratual para cálculo (convenção ${IPCA_CONVENTION}).` : `Cobertura parcial: ${exposure.coverage.calculable} de ${exposure.coverage.total} operações corrigidas por IPCA são calculáveis. ${exposure.coverage.note}`, tool: 'get_ipca_exposures' }
        ];
        return { data: { coverage: exposure.coverage, counts: exposure.counts, observation_status: obs.status, trailing_12m: trailing }, blocks,
          coverage: exposure.coverage.status === 'complete' ? 'complete' : 'partial',
          coverage_gaps: rows.filter((r) => r.status !== 'Calculável').map((r) => `${r.operation}: ${r.gaps}`),
          sources: [src(`ipca-exposure:${entityId}:${asOf}`, 'Exposições corrigidas por IPCA', 'declared', href.portfolio), ...(isObserved(obs.status) ? [src('series:sgs-433', IPCA_SERIES.name, 'observed', IPCA_SERIES.page, { status: obs.status, ...(obs.replay ? obs.replay : {}) })] : [])] };
      }
    },
    compare_ipca_scenarios: {
      description: 'Compara de 2 a 4 cenários de IPCA (o PRIMEIRO é o cenário base) sobre o serviço projetado das operações corrigidas por IPCA, separando atualização monetária, juros reais e principal. Cada cenário tem UM de: ipca_annual_pct (IPCA anual equivalente declarado), ipca_monthly_pct (IPCA mensal constante declarado) ou baseline "trailing_12m" (acumulado observado dos últimos 12 meses mantido). Valores numéricos precisam ter sido escritos pela pessoa; não assuma. Meses já observados não mudam entre cenários.',
      schema: closedSchema({ scenarios: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'object', properties: { label: { type: 'string' }, ipca_annual_pct: { type: 'string' }, ipca_monthly_pct: { type: 'string' }, baseline: { type: 'string', enum: ['trailing_12m'] } }, required: ['label'], additionalProperties: false } } }, ['scenarios'],
        (v) => Array.isArray(v.scenarios) && v.scenarios.length >= 2 && v.scenarios.length <= 4 && v.scenarios.every((sc) => sc && Object.keys(sc).every((k) => ['label', 'ipca_annual_pct', 'ipca_monthly_pct', 'baseline'].includes(k)) && typeof sc.label === 'string' && /^[\p{L}\p{N} .,+%/-]{1,40}$/u.test(sc.label)
          && ['ipca_annual_pct', 'ipca_monthly_pct', 'baseline'].filter((k) => Object.hasOwn(sc, k)).length === 1
          && (!Object.hasOwn(sc, 'ipca_annual_pct') || (typeof sc.ipca_annual_pct === 'string' && IPCA_ANNUAL.test(sc.ipca_annual_pct) && Math.abs(Number(sc.ipca_annual_pct.replace(',', '.'))) <= 60))
          && (!Object.hasOwn(sc, 'ipca_monthly_pct') || (typeof sc.ipca_monthly_pct === 'string' && IPCA_ANNUAL.test(sc.ipca_monthly_pct) && Math.abs(Number(sc.ipca_monthly_pct.replace(',', '.'))) <= 10)))),
      async execute({ scenarios }) {
        const written = numbersDeclaredBy(userTexts);
        const values = scenarios.flatMap((sc) => [sc.ipca_annual_pct, sc.ipca_monthly_pct].filter((x) => x !== undefined)).map((x) => Number(String(x).replace(',', '.')));
        const invented = values.filter((x) => x !== 0 && !written.some((w) => Math.abs(w - x) <= 1e-9));
        if (invented.length) return { error: 'assumption_not_declared', data: { message: 'Há hipóteses de IPCA que a pessoa não informou nesta conversa. Pergunte por elas em vez de assumir.', missing_count: invented.length }, coverage: 'needs_user_input', coverage_gaps: ['A hipótese de IPCA de cada cenário precisa ser informada pela pessoa.'], sources: [] };
        const snap = await snapshot();
        const exposure = projectIpcaExposures(snap);
        if (!exposure.exposures.length) return { error: 'no_ipca_exposure', data: { coverage: exposure.coverage }, coverage: 'none_registered', coverage_gaps: ipcaLater(snap.exposures).length ? ipcaLater(snap.exposures).map((row) => row.gap) : ['Nenhuma operação corrigida por IPCA registrada.'], sources: [] };
        const obs = await ipcaObservations();
        const trailing = trailing12mPct(obs.observations);
        const resolved = [];
        for (const [index, sc] of scenarios.entries()) {
          if (sc.baseline === 'trailing_12m') {
            if (!trailing) return { error: 'trailing_12m_unavailable', data: { observation_status: obs.status }, coverage: 'unavailable', coverage_gaps: ['Sem 12 meses consecutivos de IPCA observado para o acumulado de referência.'], sources: [] };
            resolved.push({ id: `s${index}`, label: sc.label, assumption: { kind: 'annual_pct', value: trailing.value }, origin: `acumulado observado ${trailing.from} a ${trailing.through}` });
          } else if (sc.ipca_annual_pct !== undefined) resolved.push({ id: `s${index}`, label: sc.label, assumption: { kind: 'annual_pct', value: sc.ipca_annual_pct.replace(',', '.') }, origin: 'declarado pela pessoa' });
          else resolved.push({ id: `s${index}`, label: sc.label, assumption: { kind: 'monthly_pct', value: sc.ipca_monthly_pct.replace(',', '.') }, origin: 'declarado pela pessoa' });
        }
        const cutoff = asOf < todayUtc() ? `${asOf}T23:59:59.999Z` : now().toISOString();
        const impact = projectIpcaImpact({ snapshot: snap, observations: obs.observations, cutoff, scenarios: resolved.map(({ id, label, assumption }) => ({ id, label, assumption })) });
        const calculated = impact.results.filter((r) => r.status === 'calculated');
        const gapOf = (r) => `${r.name || 'Operação'}: ${r.status === 'refused' ? (r.reason === 'observation_missing' ? `faltam observações de IPCA nas competências ${r.competences?.join(', ')}` : `cálculo recusado (${r.reason})`) : ipcaTerms([...(r.conflicts || []), ...(r.missing_terms || [])])}`;
        const outside = [...ipcaOutside(impact.results, exposure.exposures, gapOf), ...ipcaLater(snap.exposures)], gaps = outside.map((row) => row.gap);
        if (!calculated.length) return { error: 'no_calculable_ipca_operation', data: { coverage: exposure.coverage, gaps }, outside, coverage: 'none_calculable', coverage_gaps: gaps, sources: [src(`ipca-exposure:${entityId}:${asOf}`, 'Exposições corrigidas por IPCA', 'declared', href.portfolio)] };
        const unread = unreadIpcaMonths(obs, calculated);
        const sum = (idx, key) => calculated.reduce((acc, r) => acc + r.comparison.scenarios[idx].run.totals[key], 0n);
        const totals = resolved.map((sc, idx) => ({ label: sc.label, correction: sum(idx, 'correction_cents'), interest: sum(idx, 'interest_cents'), principal: sum(idx, 'principal_cents'), service: sum(idx, 'service_cents') }));
        const fmt = (c) => brl(ipcaMoney(c));
        const projectedAny = calculated.some((r) => !r.comparison.fully_observed);
        const rows = totals.map((t, idx) => ({ scenario: t.label, assumption: `${resolved[idx].assumption.kind === 'annual_pct' ? `${fmtPct(resolved[idx].assumption.value)} a.a.` : `${fmtPct(resolved[idx].assumption.value)} a.m.`} (${resolved[idx].origin})`,
          correction: fmt(t.correction), interest: fmt(t.interest), principal: fmt(t.principal), service: fmt(t.service), delta: idx === 0 ? 'Base' : fmt(t.service - totals[0].service) }));
        const lastIdx = resolved.length - 1;
        const perOp = calculated.map((r) => ({ name: r.name || 'Operação sem nome', delta: r.comparison.scenarios[lastIdx].delta_vs_base.service_cents, base: r.comparison.scenarios[0].run.totals.service_cents }))
          .sort((a, b) => (b.delta > a.delta ? 1 : b.delta < a.delta ? -1 : 0)).slice(0, 8);
        const periodMap = new Map();
        for (const r of calculated) for (const d of r.comparison.scenarios[lastIdx].period_deltas) periodMap.set(d.period_end, (periodMap.get(d.period_end) ?? 0n) + d.service_cents);
        const chartPoints = [...periodMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([x, y]) => ({ x, y: Number(y) / 100 }));
        const blocks = [
          { type: 'table', title: 'Comparação de cenários de IPCA', basis: 'simulated', tool: 'compare_ipca_scenarios', columns: [
            { key: 'scenario', label: 'Cenário' }, { key: 'assumption', label: 'Hipótese de IPCA' }, { key: 'correction', label: 'Atualização monetária', align: 'end' }, { key: 'interest', label: 'Juros reais', align: 'end' },
            { key: 'principal', label: 'Principal pago', align: 'end' }, { key: 'service', label: 'Serviço total', align: 'end' }, { key: 'delta', label: 'Variação do serviço vs. base', align: 'end' }], rows },
          { type: 'table', title: `Operações mais sensíveis (${resolved[lastIdx].label} vs. base)`, basis: 'simulated', tool: 'compare_ipca_scenarios', columns: [{ key: 'operation', label: 'Operação' }, { key: 'delta', label: 'Variação do serviço', align: 'end' }, { key: 'base', label: 'Serviço no cenário base', align: 'end' }],
            rows: perOp.map((o) => ({ operation: o.name, delta: fmt(o.delta), base: fmt(o.base) })) },
          ...(chartPoints.length > 1 && projectedAny ? [{ type: 'chart', title: `Variação do serviço por vencimento (${resolved[lastIdx].label} vs. base)`, kind: 'bar', unit: 'BRL', basis: 'simulated', tool: 'compare_ipca_scenarios', series: [{ label: 'Variação', points: chartPoints }], note: 'Estimativa sob hipóteses declaradas; meses já observados não variam.' }] : []),
          { type: 'callout', tone: gaps.length || unread ? 'warning' : 'info', text: `${unread ?? (projectedAny ? 'O efeito vem só dos meses ainda sem IPCA observado; os demais usam o índice publicado.' : 'Todos os meses necessários já têm IPCA observado: as hipóteses não alteram o resultado.')} Convenção ${IPCA_CONVENTION}: atualização do saldo pelo IPCA mensal defasado, juros reais compostos sobre o saldo atualizado. Simulação sob hipóteses, não é projeção nem recomendação. Cobertura: ${calculated.length} de ${exposure.exposures.length} operações${gaps.length ? `; fora do cálculo: ${gaps.slice(0, 3).join(' | ')}` : ''}.`, tool: 'compare_ipca_scenarios' }
        ];
        return { data: { methodology: IPCA_METHODOLOGY, convention: IPCA_CONVENTION, scenarios: rows, trailing_12m: scenarios.some(sc => sc.baseline === 'trailing_12m') ? trailing : null, coverage: { calculated: calculated.length, total: exposure.exposures.length }, projected_competences: calculated[0].comparison.projected_competences, observation_status: obs.status, boundary: 'Simulação sob hipóteses declaradas; não é projeção de inflação.' }, blocks, outside,
          coverage: gaps.length || unread ? 'partial' : 'calculated', coverage_gaps: unread ? [...gaps, unread] : gaps,
          sources: [src(`compare-ipca:${entityId}:${asOf}:${resolved.map((r) => `${r.assumption.kind}${r.assumption.value}`).join(',')}`, 'Comparação de cenários de IPCA', 'simulated', href.portfolio),
            src(`ipca-exposure:${entityId}:${asOf}`, 'Termos contratuais e saldos das operações corrigidas por IPCA', 'declared', href.portfolio),
            ...(isObserved(obs.status) ? [src('series:sgs-433', IPCA_SERIES.name, 'observed', IPCA_SERIES.page, { status: obs.status, ...(obs.replay ?? {}) })] : [])] };
      }
    },
    compare_multifactor_scenarios: {
      description: 'Cenários combinados de juros (CDI) e inflação (IPCA) lado a lado. O PRIMEIRO cenário é a base. Todos os cenários definem os mesmos fatores: CDI (cdi_pct nível anual, ou shock_pp choque em p.p.) e/ou IPCA (ipca_annual_pct ou ipca_monthly_pct). Valores numéricos precisam ter sido escritos pela pessoa. Cada canal usa seu motor e é mostrado separado; só se somam variações de serviço de operações DISTINTAS, em BRL, na janela de meses comum aos dois canais, com a cobertura explícita. Operações prefixadas não variam com CDI nem IPCA.',
      schema: closedSchema({ scenarios: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'object', properties: { label: { type: 'string' }, cdi_pct: levelProperty, shock_pp: shockProperty, ipca_annual_pct: { type: 'string' }, ipca_monthly_pct: { type: 'string' } }, required: ['label'], additionalProperties: false } } }, ['scenarios'],
        (v) => {
          const keys = ['cdi_pct', 'shock_pp', 'ipca_annual_pct', 'ipca_monthly_pct'];
          if (!Array.isArray(v.scenarios) || v.scenarios.length < 2 || v.scenarios.length > 4) return false;
          const shape = (sc) => `${Object.hasOwn(sc, 'cdi_pct') || Object.hasOwn(sc, 'shock_pp') ? 'c' : ''}${Object.hasOwn(sc, 'ipca_annual_pct') || Object.hasOwn(sc, 'ipca_monthly_pct') ? 'i' : ''}`;
          return v.scenarios.every((sc) => sc && Object.keys(sc).every((k) => ['label', ...keys].includes(k)) && typeof sc.label === 'string' && /^[\p{L}\p{N} .,+%/-]{1,40}$/u.test(sc.label)
            && !(Object.hasOwn(sc, 'cdi_pct') && Object.hasOwn(sc, 'shock_pp')) && !(Object.hasOwn(sc, 'ipca_annual_pct') && Object.hasOwn(sc, 'ipca_monthly_pct'))
            && shape(sc) !== '' && shape(sc) === shape(v.scenarios[0])
            && (!Object.hasOwn(sc, 'cdi_pct') || validLevel(sc.cdi_pct)) && (!Object.hasOwn(sc, 'shock_pp') || validShock(sc.shock_pp))
            && (!Object.hasOwn(sc, 'ipca_annual_pct') || (typeof sc.ipca_annual_pct === 'string' && IPCA_ANNUAL.test(sc.ipca_annual_pct) && Math.abs(Number(sc.ipca_annual_pct.replace(',', '.'))) <= 60))
            && (!Object.hasOwn(sc, 'ipca_monthly_pct') || (typeof sc.ipca_monthly_pct === 'string' && IPCA_ANNUAL.test(sc.ipca_monthly_pct) && Math.abs(Number(sc.ipca_monthly_pct.replace(',', '.'))) <= 10)));
        }),
      async execute({ scenarios }) {
        const written = numbersDeclaredBy(userTexts);
        const raw = scenarios.flatMap((sc) => [sc.cdi_pct, sc.shock_pp, sc.ipca_annual_pct, sc.ipca_monthly_pct].filter((x) => x !== undefined)).map((x) => Number(String(x).replace(',', '.')));
        if (raw.filter((x) => x !== 0 && !written.some((w) => Math.abs(w - x) <= 1e-9)).length) {
          return { error: 'assumption_not_declared', data: { message: 'Há hipóteses que a pessoa não informou nesta conversa. Pergunte por elas em vez de assumir.' }, coverage: 'needs_user_input', coverage_gaps: ['Cada hipótese de CDI e de IPCA precisa ser informada pela pessoa.'], sources: [] };
        }
        const withCdi = scenarios.some((sc) => Object.hasOwn(sc, 'cdi_pct') || Object.hasOwn(sc, 'shock_pp'));
        const withIpca = scenarios.some((sc) => Object.hasOwn(sc, 'ipca_annual_pct') || Object.hasOwn(sc, 'ipca_monthly_pct'));
        const snap = await snapshot();
        const names = await facilityNames();
        const gaps = [], outside = [];
        const fmt = (cents) => brl(ipcaMoney(BigInt(cents)));
        const labels = scenarios.map((sc) => sc.label);
        // Canal CDI: cada cenário vira um choque sobre o CDI observado; serviço mensal absoluto por vencimento.
        let di = null;
        if (withCdi) {
          const { project, sourceStatus } = await prepareEconomicImpact(token, {
            org: organizationId, entity: entityId, asOf, body: impactBody(declared, '0'), fetchSgs, loadedSnapshot: snap
          });
          const still = project('0'), observed = still.baseline?.annual_di_pct ?? null;
          outside.push(...cdiOutside(still.exposures, (row) => row.name || names.get(row.facility_id) || 'Operação sem nome'));
          const needsLevel = scenarios.some((sc) => Object.hasOwn(sc, 'cdi_pct'));
          if (needsLevel && observed === null) gaps.push('CDI: observação indisponível para converter o nível em choque.');
          else {
            const runs = [];
            for (const sc of scenarios) {
              const shock = normalizeShock(Object.hasOwn(sc, 'cdi_pct') ? shockForLevel(observed, sc.cdi_pct) : sc.shock_pp);
              if (Math.abs(Number(shock)) > 50) throw new HttpError(400, 'Choque fora do limite.', 'invalid_shock');
              const reading = project(shock);
              runs.push({ label: sc.label, shock, reading, shaped: shapeImpact(reading, { shock, sourceStatus, names }) });
            }
            const refused = runs.find(run => run.shaped.calculation.status !== 'calculated');
            const exposureIds = run => JSON.stringify(run.reading.exposures.eligible.map(exposure => exposure.facility_id).sort());
            if (refused) gaps.push(`CDI: ${refused.shaped.calculation.text || 'cálculo indisponível com os dados atuais.'}`);
            else if (runs.some(run => exposureIds(run) !== exposureIds(runs[0]))) gaps.push('CDI: a cobertura de operações varia entre cenários, sem comparação do total.');
            else di = { runs };
          }
        }
        // Canal IPCA: mesmas hipóteses, motor próprio.
        let ipca = null, ipcaUnread = null;
        if (withIpca) {
          const exposure = projectIpcaExposures(snap);
          const later = ipcaLater(snap.exposures);
          gaps.push(...later.map((row) => row.gap));
          outside.push(...later);
          if (!exposure.exposures.length) { if (!later.length) gaps.push('IPCA: nenhuma operação corrigida por IPCA registrada.'); }
          else {
            const obs = await ipcaObservations();
            const cutoff = asOf < todayUtc() ? `${asOf}T23:59:59.999Z` : now().toISOString();
            const impact = projectIpcaImpact({ snapshot: snap, observations: obs.observations, cutoff, scenarios: scenarios.map((sc, i) => ({ id: `s${i}`, label: sc.label, assumption: { kind: Object.hasOwn(sc, 'ipca_annual_pct') ? 'annual_pct' : 'monthly_pct', value: String(sc.ipca_annual_pct ?? sc.ipca_monthly_pct).replace(',', '.') } })) });
            const calculated = impact.results.filter((r) => r.status === 'calculated');
            const left = ipcaOutside(impact.results, exposure.exposures, (r) => `IPCA — ${r.name || 'operação'}: ${r.status === 'refused' ? `cálculo recusado (${r.reason})` : ipcaTerms([...(r.conflicts || []), ...(r.missing_terms || [])])}`);
            gaps.push(...left.map((row) => row.gap));
            outside.push(...left);
            if (calculated.length) ipca = { calculated, total: exposure.exposures.length, obs };
            ipcaUnread = unreadIpcaMonths(obs, calculated);
          }
        }
        if (!di && !ipca) return { error: 'no_calculable_channel', data: { gaps }, outside, coverage: 'none_calculable', coverage_gaps: gaps, sources: [] };
        // Com o CDI calculado só em parte das operações, as outras viram lacuna; o quadro gravado continua o mesmo.
        const silent = di ? outside.filter((row) => row.channel === 'CDI').map((row) => row.gap) : [];

        // Valores por canal e cenário (centavos de serviço contratual nominal, BRL).
        const diService = (idx) => (di ? di.runs[idx].reading.totals : null);
        const ipcaService = (idx) => (ipca ? ipca.calculated.reduce((a, r) => a + r.comparison.scenarios[idx].run.totals.service_cents, 0n) : null);
        // Serviço mensal por canal e cenário: a mesma leitura alimenta a soma e o efeito por horizonte.
        const channelMonths = {
          cdi: di ? di.runs.map((run) => serviceByMonth(run.reading.maturities.map((m) => ({ month: m.period_end, cents: economicImpactCents(m.alternative_installment) })))) : null,
          ipca: ipca ? labels.map((_, idx) => serviceByMonth(ipca.calculated.flatMap((r) => r.comparison.scenarios[idx].run.periods.map((p) => ({ month: p.period_end, cents: p.service_cents }))))) : null
        };
        const cdiDelta = (idx) => economicImpactCents(diService(idx).alternative_installments) - economicImpactCents(diService(0).alternative_installments);
        const ipcaDelta = (idx) => ipcaService(idx) - ipcaService(0);
        const rows = labels.map((label, idx) => ({
          scenario: label,
          cdi: di ? `${ratePercent(di.runs[idx].reading.alternative?.annual_di_pct)}` : 'Não aplicável',
          cdi_delta: di ? (idx === 0 ? 'Base' : fmt(cdiDelta(idx))) : 'Indisponível',
          ipca: ipca ? `${fmtPct(String(scenarios[idx].ipca_annual_pct ?? scenarios[idx].ipca_monthly_pct).replace(',', '.'))} ${Object.hasOwn(scenarios[idx], 'ipca_annual_pct') ? 'a.a.' : 'a.m.'}` : 'Não aplicável',
          ipca_delta: ipca ? (idx === 0 ? 'Base' : fmt(ipcaDelta(idx))) : 'Indisponível'
        }));
        // Agregação: só operações distintas, BRL, serviço nominal, janela de meses comum aos dois canais.
        let aggregate = null;
        if (di && ipca) {
          const diIds = new Set((di.runs[0].reading.exposures?.eligible ?? []).map((e) => e.facility_id));
          const overlap = ipca.calculated.some((r) => diIds.has(r.facility_id));
          if (overlap) gaps.push('Agregação recusada: uma operação aparece nos dois canais (dupla contagem).');
          else {
            aggregate = commonWindow(channelMonths);
            if (!aggregate) gaps.push('Agregação: os canais não têm meses de vencimento em comum.');
          }
        }
        // Sensibilidade por tipo de contrato: o que varia com cada fator e o que é fixo por contrato.
        const byIndexer = new Map();
        for (const e of snap.exposures.filter((x) => x.classification !== 'out_of_scope' && !x.begins_on)) {
          const indexer = e.indexer ?? 'indisponível';
          const currency = e.currency ?? 'N/I';
          const key = JSON.stringify([indexer, currency]);
          const cur = byIndexer.get(key) ?? { indexer, currency, n: 0, cents: 0n, unknown: 0 };
          cur.n += 1;
          const c = e.balance?.outstanding != null ? economicImpactCents(e.balance.outstanding) : null;
          if (c === null) cur.unknown += 1; else cur.cents += c;
          byIndexer.set(key, cur);
        }
        const INDEXER_TEXT = { cdi: ['Pós-fixado (CDI)', di ? 'Calculado neste cenário' : 'Sensível ao CDI'], ipca: ['Indexado à inflação (IPCA)', ipca ? 'Calculado neste cenário' : 'Sensível ao IPCA'], pre: ['Prefixado', 'Não varia com CDI nem IPCA no serviço contratado'] };
        const kinds = [...byIndexer.values()].sort((a, b) => a.indexer.localeCompare(b.indexer) || a.currency.localeCompare(b.currency))
          .map(({ indexer, currency, n, cents, unknown }) => {
            const balance = currency === 'BRL' ? fmt(cents) : `${currency} ${ipcaMoney(cents)}`;
            return { kind: INDEXER_TEXT[indexer]?.[0] ?? `Outro indexador (${indexer})`, ops: String(n),
              balance: unknown ? `${balance} (+${unknown} sem saldo)` : balance,
              effect: INDEXER_TEXT[indexer]?.[1] ?? 'Sem modelo de sensibilidade' };
          });
        // Efeito acumulado por horizonte: da soma, quando ela existe; senão, de cada canal separado.
        const horizonLines = aggregate
          ? [{ channel: 'Soma dos dois canais', rows: effectByHorizon({ asOf, scenarios: aggregate.byScenario.map((row) => row.monthly) }) }]
          : [['Contratos em CDI', channelMonths.cdi], ['Contratos em IPCA', channelMonths.ipca]].filter(([, months]) => months).map(([channel, months]) => ({ channel, rows: channelByHorizon({ asOf, scenarios: months }) }));
        const horizonBlock = horizonLines.some((line) => line.rows.length) ? [{ type: 'table', title: 'Efeito acumulado por horizonte', basis: 'simulated', tool: 'compare_multifactor_scenarios', columns: [
          { key: 'horizon', label: 'Horizonte' }, { key: 'through', label: 'Vencimentos até' }, ...(horizonLines.length > 1 ? [{ key: 'channel', label: 'Canal' }] : []),
          ...labels.slice(1).map((label, idx) => ({ key: `s${idx + 1}`, label, align: 'end' }))],
          rows: horizonLines.flatMap((line) => line.rows.map((row) => ({ horizon: row.horizon_months === null ? 'Período inteiro conhecido' : `${row.horizon_months} meses`, through: monthText(row.through), channel: line.channel,
            ...Object.fromEntries(row.deltas.slice(1).map((delta, idx) => [`s${idx + 1}`, fmt(delta)])) }))) }] : [];
        const blocks = [
          { type: 'table', title: 'Cenários combinados: efeito por canal', basis: 'simulated', tool: 'compare_multifactor_scenarios', columns: [
            { key: 'scenario', label: 'Cenário' }, { key: 'cdi', label: 'CDI', align: 'end' }, { key: 'cdi_delta', label: 'Variação do serviço — contratos em CDI', align: 'end' },
            { key: 'ipca', label: 'IPCA', align: 'end' }, { key: 'ipca_delta', label: 'Variação do serviço — contratos em IPCA', align: 'end' }], rows },
          ...(aggregate ? [{ type: 'table', title: `Soma dos dois canais na janela comum (${monthText(aggregate.months[0])} a ${monthText(aggregate.months.at(-1))})`, basis: 'simulated', tool: 'compare_multifactor_scenarios', columns: [
            { key: 'scenario', label: 'Cenário' }, { key: 'cdi', label: 'Contratos em CDI', align: 'end' }, { key: 'ipca', label: 'Contratos em IPCA', align: 'end' }, { key: 'total', label: 'Soma das variações', align: 'end' }],
            rows: labels.map((label, idx) => ({ scenario: label, cdi: idx === 0 ? 'Base' : fmt(aggregate.byScenario[idx].cdi), ipca: idx === 0 ? 'Base' : fmt(aggregate.byScenario[idx].ipca), total: idx === 0 ? 'Base' : fmt(aggregate.byScenario[idx].cdi + aggregate.byScenario[idx].ipca) })) }] : []),
          ...horizonBlock,
          { type: 'table', title: 'Sensibilidade por tipo de contrato', basis: 'declared', tool: 'compare_multifactor_scenarios', columns: [{ key: 'kind', label: 'Tipo' }, { key: 'ops', label: 'Operações', align: 'end' }, { key: 'balance', label: 'Saldo conhecido', align: 'end' }, { key: 'effect', label: 'Efeito dos fatores' }], rows: kinds },
          { type: 'callout', tone: gaps.length || ipcaUnread ? 'warning' : 'info', text: `${ipcaUnread ? `${ipcaUnread} ` : ''}${aggregate ? 'A soma considera apenas operações distintas em BRL, serviço nominal, nos meses de vencimento comuns aos dois canais; não é o impacto total da carteira.' : 'Canais apresentados separados: sem fundamento para somar (falta um canal, horizonte comum ou operações distintas).'} CDI: ${di ? `${di.runs[0].shaped.coverage.eligible_exposures} operações calculadas` : 'sem cálculo'}; IPCA: ${ipca ? `${ipca.calculated.length} de ${ipca.total} operações calculadas` : 'sem cálculo'}.${gaps.length ? ` Fora do cálculo: ${gaps.slice(0, 3).join(' | ')}` : ''} Simulação sob hipóteses declaradas; não é projeção nem recomendação.`, tool: 'compare_multifactor_scenarios' }
        ];
        const aggregation = aggregate ? {
          methodology: MULTIFACTOR_METHODOLOGY, as_of: asOf, currency: 'BRL',
          months: aggregate.months, scenarios: aggregate.byScenario.map(({ cdi, ipca }, index) => ({
            label: labels[index], cdi_delta: ipcaMoney(cdi), ipca_delta: ipcaMoney(ipca), total_delta: ipcaMoney(cdi + ipca)
          }))
        } : null;
        return { data: { scenarios: rows, aggregated: Boolean(aggregate), aggregation,
          channels: { cdi: Boolean(di), ipca: Boolean(ipca) }, channel_values: labels.map((label, idx) => ({
            label, cdi_service: di ? String(diService(idx).alternative_installments) : null, ipca_service: ipca ? ipcaMoney(ipcaService(idx)) : null,
            cdi_delta: di ? ipcaMoney(cdiDelta(idx)) : null, ipca_delta: ipca ? ipcaMoney(ipcaDelta(idx)) : null
          })), ...(di ? { cdi_interest: interestWindows({ asOf, readings: di.runs.map((run) => run.reading) }) } : {}), boundary: IMPACT_BOUNDARY }, blocks, outside,
          coverage: gaps.length || silent.length || ipcaUnread || !(di || !withCdi) || !(ipca || !withIpca) ? 'partial' : 'calculated', coverage_gaps: [...gaps, ...silent, ...(ipcaUnread ? [ipcaUnread] : [])],
          sources: [src(`multifactor:${entityId}:${asOf}:${labels.join(',')}`, 'Comparação multifatorial de cenários', 'simulated', href.impact, aggregation ? { methodology: aggregation.methodology } : {}),
            ...(di ? impactSources(di.runs[0].reading, di.runs[0].shaped, entityId, names).slice(1) : []),
            ...(ipca ? [src(`ipca-exposure:${entityId}:${asOf}`, 'Termos contratuais e saldos das operações corrigidas por IPCA', 'declared', href.portfolio), ...(isObserved(ipca.obs.status) ? [src('series:sgs-433', IPCA_SERIES.name, 'observed', IPCA_SERIES.page, { status: ipca.obs.status })] : [])] : [])] };
      }
    },
    plan_investigation: {
      description: 'Plano de investigação determinístico para perguntas amplas: devolve as etapas (competência, ferramenta, motivo) e se há cobertura para cada uma com os dados e as premissas declaradas. Chame primeiro nas perguntas compostas; não executa cálculo.',
      schema: closedSchema({ goal: { type: 'string', enum: ['full_review', 'risk', 'scenario', 'concentration', 'refinancing', 'covenants', 'event', 'mission', 'inflation', 'costs', 'debt_service', 'liquidity', 'composite'] } }, ['goal'], (v) => ['full_review', 'risk', 'scenario', 'concentration', 'refinancing', 'covenants', 'event', 'mission', 'inflation', 'costs', 'debt_service', 'liquidity', 'composite'].includes(v.goal)),
      async execute({ goal }) {
        // Nulo é leitura que falhou: vira "não lido agora", nunca "não há".
        const any = (path) => rest(token, path).then((rows) => (rows || []).length > 0, () => null);
        const scoped = `organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}`;
        const clauses = (scope) => any(`fin_obligations?select=id&organization_id=eq.${organizationId}${scope}&limit=1`);
        const [snap, { facilities }, ownCovenants, homeCovenants, events, fees, payments, guarantees] = await Promise.all([
          snapshot(), book(),
          clauses(`${entityOrGroup(entityId)}&kind=eq.financial_covenant&status=eq.active`),
          // Sem saber quais são as unidades ou a empresa acima, não achar cláusula na entidade não prova que não há.
          relativesOf().then(({ units, parent }) => { const homes = clauseHomes({ units, parent }); return homes.length ? clauses(CLAUSES_OF(homes)).then((found) => found && { above: parent?.name ?? null }) : false; }, () => null),
          any(`fin_events?select=id&${scoped}&event_type=eq.di_material&limit=1`),
          any(`fin_fee_observations?select=id&${scoped}&limit=1`),
          facilityIds(token, { org: organizationId, entity: entityId }).then((facilities) => pagedRows(token, `fin_facility_payments?select=id&organization_id=eq.${organizationId}&limit=1`, 1, { facilities })).then(({ rows }) => rows && rows.length > 0, () => null),
          // A garantia é da empresa da dívida que ela cobre: o registro pode ter ficado onde a operação estava antes.
          rest(token, `fin_guarantees?select=id,legal_entity_id${GUARANTEE_DEBT}&organization_id=eq.${organizationId}&status=eq.active&limit=2000`).then((rows) => (rows || []).some((row) => guaranteeOwner(row) === entityId), () => null)
        ]);
        const noneOf = (found, none, unread) => (found === null ? `${unread} agora.` : none);
        const covenants = ownCovenants || homeCovenants ? true : ownCovenants === null || homeCovenants === null ? null : false;
        const noCovenant = noneOf(covenants, 'Nenhum covenant registrado para a entidade.', 'Covenants não lidos');
        // A cláusula de uma unidade é lida na empresa, e a da empresa, na unidade; a conta usa a dívida de quem a tem.
        const noOwnCovenant = ownCovenants === null ? 'Covenants não lidos agora.' : homeCovenants?.above ? `Os covenants registrados são da empresa ${homeCovenants.above}: faça o cenário com ela selecionada.` : homeCovenants ? 'Os covenants registrados são das unidades desta empresa: faça o cenário com a unidade selecionada.' : noCovenant;
        const noPayment = noneOf(payments, 'Nenhum pagamento realizado lançado para a entidade.', 'Pagamentos não lidos');
        // Proposta recebida: a etapa só existe quando há uma, e leitura que falha é dita em vez de sumir do plano.
        const offers = ['refinancing', 'concentration', 'covenants'].includes(goal) ? await cashProposals(token, { org: organizationId, entity: entityId, from: asOf }).then((r) => r.proposals.length, () => null) : 0;
        const ipcaCover = projectIpcaExposures(snap);
        const hasDebt = facilities.some((f) => f.status === 'active');
        const diRows = snap.summary.di_rows ?? 0;
        const premisesOk = Object.keys(declared.premises).length > 0 || (snap.summary.counts?.eligible ?? 0) > 0;
        const step = (competence, tool_, why, ready, note = null, extra = {}) => ({ competence, tool: tool_, why, ready: Boolean(ready), note: ready ? null : note, depends_on: extra.depends_on ?? [], needs_input: extra.needs_input ?? [] });
        const context = [
          step('Financial Analysis', 'get_company_context', 'Perfil e composição da entidade', true),
          step('Financial Analysis', 'get_facilities', 'Operações, instituições, limites e vencimentos', hasDebt, 'Sem facilities ativas cadastradas.'),
          step('Financial Analysis', 'get_debt_concentration', 'Concentração por instituição, indexador e vencimento', hasDebt, 'Sem facilities ativas cadastradas.')
        ];
        // A série já vai no plano: escolher qual ler não é hipótese da pessoa.
        const observed = (series_id, why) => ({ ...step('Scenario & Stress Testing', 'get_market_observation', why, true), args: { series_id } });
        const scenario = [
          observed(432, 'Meta Selic em vigor no corte (Selic não é CDI)'),
          step('Scenario & Stress Testing', 'compare_cdi_scenarios', 'Cenários de CDI lado a lado (choque em p.p. ou nível absoluto)', diRows > 0 && premisesOk, diRows === 0 ? 'Sem exposição ao CDI registrada.' : 'Faltam premissas de cronograma declaradas pela pessoa para as exposições em CDI.')
        ];
        const ipcaStep = step('Scenario & Stress Testing', 'compare_ipca_scenarios', 'Cenários de IPCA sobre operações corrigidas por inflação (hipóteses escritas por você)', ipcaCover.counts.calculable_ipca > 0, ipcaCover.exposures.length === 0 ? 'Sem exposição ao IPCA registrada.' : 'Operações IPCA sem cobertura contratual suficiente.');
        const ipcaRead = step('Financial Analysis', 'get_ipca_exposures', 'Operações corrigidas por IPCA, cobertura contratual e IPCA observado', ipcaCover.exposures.length > 0, 'Sem exposição ao IPCA registrada.');
        const structureStep = step('Capital Structure', 'get_capital_structure', 'Tipo de taxa, moeda e concentração temporal do principal', hasDebt, 'Sem facilities ativas cadastradas.');
        const serviceStep = step('Financial Analysis', 'get_projected_debt_service', 'Serviço projetado por mês: principal, juros e correção (operações com motor)', hasDebt, 'Sem facilities ativas cadastradas.');
        const profileStep = step('Financial Analysis', 'get_debt_service_profile', 'Principal declarado a vencer (cobre também operações sem motor)', hasDebt, 'Sem facilities ativas cadastradas.');
        const costStep = step('Cost Intelligence', 'get_financial_costs', 'Tarifas e encargos observados; juros e correção pagos entram quando houver pagamento lançado', fees, noneOf(fees, 'Nenhuma tarifa lançada para a entidade.', 'Tarifas não lidas'));
        const paymentsStep = step('Cost Intelligence', 'get_realized_payments', 'Pagamentos realizados por componente e conciliação do principal com o cronograma', payments, noPayment);
        const covenantStep = step('Economic Risk', 'get_covenants', 'Covenants registrados e margem sob premissas', covenants, noCovenant);
        // Garantia só vira etapa quando há uma registrada: trocar a dívida mexe com ela. Leitura que falha é dita em vez de sumir do plano.
        const guaranteeStep = guarantees === false ? [] : [step('Economic Risk', 'get_debt_guarantees', 'Garantias registradas, a dívida que cobrem e até quando valem', guarantees && asOf >= todayUtc(), guarantees === null ? 'Garantias não lidas agora.' : 'Garantias só podem ser lidas na data de hoje.')];
        // Só entra no plano quando alguma operação da empresa termina logo ou já passou do vencimento e segue ativa.
        const endingStep = facilities.some((f) => f.status === 'active' && f.maturity_on && f.maturity_on <= endingUntil(asOf)) ? [step('Capital Structure', 'get_operation_endings', 'Operações que terminam em 90 dias, quanto vence no fim e em que pé está a substituição', asOf >= todayUtc(), 'O fim das operações só pode ser lido na data de hoje.')] : [];
        const eventStep = step('Economic Risk', 'list_material_events', 'Eventos materiais já detectados pelo monitor', events, noneOf(events, 'Nenhum evento material registrado.', 'Eventos não lidos'));
        const refi = step('Capital Structure', 'compare_refinancing_alternative', 'Manter versus substituir, com condições informadas por você', true, null, { needs_input: ['condições da operação atual e da alternativa'] });
        const mission = step('Economic Operations', 'prepare_mission_proposal', 'Preparar missão para revisão humana', declared.threshold_amount !== null && premisesOk, declared.threshold_amount === null ? 'Falta o limiar de materialidade declarado pela pessoa.' : 'Faltam premissas de cronograma.');
        const hasUsd = facilities.some((f) => f.status === 'active' && f.currency === 'USD');
        const covenantEbitdaStep = step('Economic Risk', 'compare_covenant_ebitda', 'Sensibilidade do covenant a choque de EBITDA e EBITDA de equilíbrio', ownCovenants, noOwnCovenant, { depends_on: ['get_covenants'], needs_input: ['EBITDA', 'denominador do índice (juros, serviço da dívida ou dívida líquida)', 'choques de EBITDA'] });
        const fxStep = step('Scenario & Stress Testing', 'compare_fx_scenarios', 'Tradução do saldo e do principal futuro em USD sob taxa ou choque cambial declarado', hasUsd, 'Sem operação em USD ativa registrada.', { needs_input: ['taxa ou choque cambial'] });
        const fxRead = step('Financial Analysis', 'get_fx_exposures', 'Operações em dólar, saldo, cronograma e cotação oficial no corte', hasUsd, 'Sem operação em USD ativa registrada.');
        // Canal só é negado quando tudo o que o provaria foi lido: covenant não lido, de outra empresa, ou IPCA sem termos é outra resposta.
        const noChannel = [ipcaCover.exposures.length ? 'Operações IPCA sem cobertura contratual suficiente.' : null, covenants === false ? null : noOwnCovenant].filter(Boolean).join(' ') || 'Nenhum canal com exposição registrada.';
        const compositeStep = step('Scenario & Stress Testing', 'compare_composite_scenarios', 'Canais de CDI, IPCA, câmbio e EBITDA lado a lado, sem total entre canais', diRows > 0 || ipcaCover.counts.calculable_ipca > 0 || hasUsd || ownCovenants, noChannel, { depends_on: ['get_capital_structure'], needs_input: ['hipóteses de cada canal escritas por você'] });
        const liquidityStep = step('Liquidity Intelligence', 'get_liquidity_commitments', 'Compromissos registrados por mês, concentração e lacunas de caixa', hasDebt, 'Sem facilities ativas cadastradas.', { depends_on: ['get_projected_debt_service'], needs_input: ['caixa, entradas e obrigações operacionais, se quiser a posição de caixa'] });
        const offerStep = offers === 0 ? [] : [step('Capital Structure', 'compare_proposal_debt_effect', 'Dívida com cada instituição se cada proposta recebida for aceita e, se você informar, o limite de dívida do covenant', offers !== null, 'Propostas recebidas não lidas agora.', { needs_input: ['EBITDA e dívida do índice, se quiser o limite do covenant'] })];
        // Cobertura de juros só vira etapa quando há proposta e cláusula desse tipo; leitura que falha é dita em vez de sumir do plano.
        const minimums = offers !== 0 && (ownCovenants !== false || homeCovenants?.above) && ['refinancing', 'covenants'].includes(goal) ? await coverageClauses(token, { organizationId, entityId }).then((rows) => rows.length, () => null) : 0;
        if (minimums !== 0) offerStep.push(step('Capital Structure', 'compare_proposal_interest_coverage', 'Cobertura de juros com os juros de cada proposta recebida, contra o mínimo do covenant', offers !== null && minimums !== null, offers === null ? 'Propostas recebidas não lidas agora.' : 'Covenants não lidos agora.', { needs_input: ['EBITDA, despesa financeira e período da cláusula'] }));
        const plans = {
          full_review: [...context, structureStep, serviceStep, ...endingStep, costStep, paymentsStep, covenantStep, ...guaranteeStep, ...scenario, ipcaRead, ipcaStep, eventStep, step('Economic Operations', 'list_economic_missions', 'Decisões pendentes e missões em curso', true)],
          risk: [...context.slice(0, 1), context[2], ...endingStep, covenantStep, ...guaranteeStep, eventStep, ...scenario, ipcaRead],
          inflation: [ipcaRead, observed(433, 'Último IPCA mensal publicado até o corte'), ipcaStep],
          // Dólar só entra quando há operação em dólar: sem ela seriam duas lacunas a mais, sem o que investigar.
          scenario: [...scenario, step('Financial Analysis', 'get_di_exposures', 'Exposições afetadas', diRows > 0, 'Sem exposição ao CDI registrada.'), ...(hasUsd ? [fxRead, fxStep] : [])],
          concentration: [context[1], context[2], structureStep, profileStep, ...offerStep],
          costs: [costStep, paymentsStep, step('Cost Intelligence', 'get_payment_divergences', 'Divergências entre principal pago e cronograma declarado', payments, noPayment), step('Cost Intelligence', 'get_financial_performance', 'Custo realmente pago: janela atual × anterior, por componente e operação', payments, noPayment), serviceStep, context[1]],
          debt_service: [profileStep, serviceStep, paymentsStep, step('Liquidity Intelligence', 'get_liquidity_commitments', 'Compromissos futuros declarados, concentração e lacunas de caixa', true), structureStep, ...scenario.slice(1)],
          refinancing: [context[1], ...endingStep, ...guaranteeStep, ...offerStep, refi, ...scenario.slice(0, 1)],
          covenants: [covenantStep, ...offerStep, ...scenario],
          event: [eventStep, ...scenario.slice(1), step('Economic Operations', 'list_economic_missions', 'Missões relacionadas', true)],
          mission: [...scenario.slice(1), mission],
          liquidity: [profileStep, ...endingStep, serviceStep, paymentsStep, liquidityStep, covenantStep],
          composite: [structureStep, ...scenario, ipcaRead, ipcaStep, fxStep, covenantStep, covenantEbitdaStep, compositeStep]
        };
        // Dependências: uma etapa pronta só vale se as etapas de que depende, quando presentes no plano, também têm cobertura.
        const raw = plans[goal];
        const covered = new Map(raw.map((st) => [st.tool, st.ready]));
        const steps = raw.map((st, index) => {
          const blocker = st.depends_on.find((dep) => covered.get(dep) === false);
          const status = !st.ready ? 'no_coverage' : blocker ? 'blocked_by_dependency' : st.needs_input.length ? 'needs_input' : 'available';
          return { n: index + 1, ...st, status, blocked_by: blocker ?? null };
        });
        const gaps = steps.filter((st) => st.status === 'no_coverage' || st.status === 'blocked_by_dependency').map((st) => `${st.tool}: ${st.status === 'blocked_by_dependency' ? `depende de ${st.blocked_by}, sem cobertura` : st.note}`);
        return { data: { goal, steps, executable_steps: steps.filter((st) => st.status === 'available' || st.status === 'needs_input').length, note: 'Plano calculado pelo servidor a partir da cobertura real; execute as etapas prontas e registre as lacunas.' },
          blocks: [{ type: 'table', title: 'Plano de investigação', basis: 'computed', tool: 'plan_investigation', columns: [{ key: 'n', label: 'Etapa' }, { key: 'competence', label: 'Competência' }, { key: 'why', label: 'O que verifica' }, { key: 'status', label: 'Cobertura' }],
            rows: steps.map((st) => ({ n: String(st.n), competence: st.competence, why: st.why, status: st.status === 'available' ? 'Disponível' : st.status === 'needs_input' ? `Aguarda você: ${st.needs_input.join('; ')}` : st.status === 'blocked_by_dependency' ? `Bloqueada: depende da etapa ${raw.findIndex((x) => x.tool === st.blocked_by) + 1} (${raw.find((x) => x.tool === st.blocked_by)?.competence}), sem cobertura` : (st.note || 'Indisponível') })) }],
          coverage: gaps.length ? 'partial' : 'complete', coverage_gaps: gaps, sources: [src(`plan:${entityId}:${goal}`, 'Plano de investigação', 'computed', href.portfolio)] };
      }
    },
    compare_refinancing_alternative: {
      description: 'Compara MANTER uma operação pré-fixada em BRL versus SUBSTITUÍ-LA por uma alternativa, com todas as condições INFORMADAS PELA PESSOA nesta conversa (saldo, taxa mensal, prazo restante, sistema, custos). Nunca preencha valores que a pessoa não escreveu: pergunte. Não há ofertas de mercado e a ferramenta não recomenda instituição nem instrumento. Comparação nominal; o motor informa as premissas.',
      schema: closedSchema({
        current: { type: 'object', properties: { balance_brl: refiNumber(1e11), monthly_rate_pct: refiNumber(30), remaining_months: { type: 'integer', minimum: 2, maximum: 600 }, system: { type: 'string', enum: SYSTEM_ENUM } }, required: ['balance_brl', 'monthly_rate_pct', 'remaining_months', 'system'], additionalProperties: false },
        alternative: { type: 'object', properties: { monthly_rate_pct: refiNumber(30), term_months: { type: 'integer', minimum: 1, maximum: 600 }, system: { type: 'string', enum: SYSTEM_ENUM }, upfront_costs_brl: refiNumber(1e11) }, required: ['monthly_rate_pct', 'term_months', 'system'], additionalProperties: false },
        settlement_fee_brl: refiNumber(1e11), discount_rate_monthly_pct: refiNumber(30)
      }, ['current', 'alternative'], (v) => {
        const keys = (o, allowed) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => allowed.includes(k));
        const num = (x, max) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max;
        const c = v.current, a = v.alternative;
        return keys(c, ['balance_brl', 'monthly_rate_pct', 'remaining_months', 'system']) && keys(a, ['monthly_rate_pct', 'term_months', 'system', 'upfront_costs_brl'])
          && num(c.balance_brl, 1e11) && c.balance_brl > 0 && num(c.monthly_rate_pct, 30) && Number.isInteger(c.remaining_months) && c.remaining_months >= 2 && c.remaining_months <= 600 && SYSTEM_ENUM.includes(c.system)
          && num(a.monthly_rate_pct, 30) && Number.isInteger(a.term_months) && a.term_months >= 1 && a.term_months <= 600 && SYSTEM_ENUM.includes(a.system) && (a.upfront_costs_brl === undefined || num(a.upfront_costs_brl, 1e11))
          && (v.settlement_fee_brl === undefined || num(v.settlement_fee_brl, 1e11)) && (v.discount_rate_monthly_pct === undefined || num(v.discount_rate_monthly_pct, 30))
          && Object.keys(v).every((k) => ['current', 'alternative', 'settlement_fee_brl', 'discount_rate_monthly_pct'].includes(k));
      }),
      async execute(input) {
        // Toda hipótese numérica precisa ter sido escrita pela pessoa: o modelo não pode inventar saldo, taxa ou custo.
        const written = numbersDeclaredBy(userTexts);
        const provided = [input.current.balance_brl, input.current.monthly_rate_pct, input.current.remaining_months, input.alternative.monthly_rate_pct, input.alternative.term_months, input.alternative.upfront_costs_brl, input.settlement_fee_brl, input.discount_rate_monthly_pct].filter((x) => x !== undefined && x !== 0);
        const invented = provided.filter((x) => !written.some((w) => Math.abs(w - x) <= Math.max(1e-9, Math.abs(x) * 1e-9)));
        if (invented.length) return { error: 'assumption_not_declared', data: { message: 'Há valores que a pessoa não informou nesta conversa. Pergunte por eles em vez de assumir.', missing_count: invented.length }, coverage: 'needs_user_input',
          coverage_gaps: ['Condições da operação atual e da alternativa precisam ser informadas pela pessoa (saldo, taxa mensal, prazo, sistema, custos).'], sources: [] };
        const result = compareStructuredRefinancing(
          { principal: input.current.balance_brl, monthlyRatePct: input.current.monthly_rate_pct, termMonths: input.current.remaining_months, system: input.current.system },
          { afterPeriod: 0, settlementFee: input.settlement_fee_brl ?? 0,
            replacement: { monthlyRatePct: input.alternative.monthly_rate_pct, termMonths: input.alternative.term_months, system: input.alternative.system, costs: input.alternative.upfront_costs_brl ? [{ id: 'upfront', amount: input.alternative.upfront_costs_brl, payment: 'upfront' }] : [] },
            ...(input.discount_rate_monthly_pct !== undefined ? { discountRatePct: input.discount_rate_monthly_pct } : {}) });
        if (!result.ok) return { error: 'engine_rejected', data: { reason: result.reason }, coverage: 'none', sources: [] };
        const diff = Number(result.nominal_difference);
        const settle = input.settlement_fee_brl ?? 0;
        const breakEven = refinancingBreakEven(
          { principal: input.current.balance_brl, monthlyRatePct: input.current.monthly_rate_pct, termMonths: input.current.remaining_months, system: input.current.system },
          { afterPeriod: 0, settlementFee: settle, replacement: { monthlyRatePct: input.alternative.monthly_rate_pct, termMonths: input.alternative.term_months, system: input.alternative.system, costs: input.alternative.upfront_costs_brl ? [{ id: 'upfront', amount: input.alternative.upfront_costs_brl, payment: 'upfront' }] : undefined } });
        const items = [
          { label: 'Pagamentos mantendo a operação', value: money(result.keeping_payments) },
          { label: 'Pagamentos substituindo (inclui custos à vista)', value: money(result.replacement_payments_and_upfront) },
          { label: diff >= 0 ? 'Diferença nominal: substituir paga menos' : 'Diferença nominal: substituir paga mais', value: money(String(Math.abs(diff).toFixed(2))) },
          { label: 'Valor de liquidação estimado', value: money(result.estimated_payoff) },
          ...(result.present_value ? [{ label: 'Diferença em valor presente', value: money(result.present_value.difference) }] : []),
          ...(breakEven.ok && breakEven.status === 'found' ? [{ label: 'Taxa mensal de equilíbrio da alternativa (nominal)', value: `${breakEven.break_even_monthly_pct.replace('.', ',')}% a.m.`, hint: 'Taxa em que os pagamentos nominais igualam os de manter; não decide a troca.' }] : [])
        ];
        return { data: { keeping_payments: money(result.keeping_payments), replacement_payments_and_upfront: money(result.replacement_payments_and_upfront), nominal_difference: money(String(Math.abs(diff).toFixed(2))), substituting_pays_less: diff >= 0, estimated_payoff: money(result.estimated_payoff), assumptions: result.assumptions, break_even: breakEven.ok ? { status: breakEven.status, monthly_rate_pct: breakEven.break_even_monthly_pct, comparison: breakEven.comparison, note: breakEven.note } : { status: 'unavailable', reason: breakEven.reason } },
          blocks: [{ type: 'metrics', title: 'Manter versus substituir (condições informadas por você)', basis: 'simulated', tool: 'compare_refinancing_alternative', items },
            { type: 'callout', tone: 'info', text: 'Comparação nominal das condições que você informou. Não é oferta, não considera acesso a crédito e não recomenda instituição ou instrumento.', tool: 'compare_refinancing_alternative' }],
          coverage: 'calculated', sources: [src(`refi:${entityId}:${asOf}`, 'Comparação de refinanciamento com condições informadas', 'simulated', href.impact)] };
      }
    },
    compare_debt_alternatives: {
      description: 'Compara a estrutura atual de UMA operação em reais registrada, em CDI, IPCA ou prefixada (facility_id) com até 3 alternativas informadas pela pessoa: amortizar agora (prepayment_brl), mudar prazo (term_months), sistema (price, sac, bullet) ou taxa (spread_pct_year e/ou di_percentage em operação em CDI, real_rate_pct_year em operação em IPCA, ou fixed_rate_pct_year em qualquer uma; trocar de índice não é calculado). Em operação prefixada, fixed_rate_basis é obrigatório: é a contagem de dias que a pessoa disse que o contrato usa. O saldo e o cronograma vêm do registro; o custo de cada mudança (cost_brl) é obrigatório, inclusive 0. Nunca preencha valores que a pessoa não escreveu: pergunte. Com covenant (título registrado, EBITDA e a dívida, ou a despesa de juros com o período, todos ESCRITOS PELA PESSOA), mostra também o índice com cada estrutura e a folga: use para "se eu amortizar, volto ao limite?". Não há ofertas de mercado, a ferramenta não ordena alternativas, não recomenda instituição e não conclui conformidade.',
      schema: closedSchema({
        covenant: { type: 'object', additionalProperties: false, required: ['covenant_title', 'ebitda_brl'], properties: { covenant_title: { type: 'string', minLength: 3, maxLength: 200 }, ebitda_brl: { type: 'number', minimum: 0, maximum: 1e13 },
          debt_brl: { type: 'number', minimum: 0, maximum: 1e13, description: 'Dívida da cláusula, para limite de dívida sobre EBITDA.' }, interest_expense_brl: { type: 'number', minimum: 0, maximum: 1e13, description: 'Despesa financeira do mesmo período do EBITDA, para cobertura de juros.' },
          period_months: { type: 'integer', enum: [3, 6, 12], description: 'Só com interest_expense_brl.' }, ebitda_drop_pct: { type: 'number', minimum: 0, maximum: 100, description: 'Queda do EBITDA em %, somente se a pessoa escreveu.' } } },
        facility_id: { type: 'string', format: 'uuid' }, cdi_pct: levelProperty, ipca_pct: { type: 'string' }, fixed_rate_basis: { type: 'string', enum: Object.keys(FIXED_BASES) }, discount_rate_pct_year: { type: 'string' },
        alternatives: alternativesSchema()
      }, ['facility_id', 'alternatives'], (v) => {
        const optional = (key, test) => !Object.hasOwn(v, key) || test(v[key]), rate = (x) => typeof x === 'string' && rateValue(x) !== null;
        return Object.keys(v).every((k) => ['facility_id', 'cdi_pct', 'ipca_pct', 'fixed_rate_basis', 'discount_rate_pct_year', 'alternatives', 'covenant'].includes(k)) && typeof v.facility_id === 'string' && UUID.test(v.facility_id)
          && optional('cdi_pct', validLevel) && optional('ipca_pct', rate) && optional('fixed_rate_basis', (x) => fixedBasis(x) !== null) && optional('discount_rate_pct_year', rate) && optional('covenant', validCovenantStudy) && validAlternatives(v.alternatives);
      }),
      async execute({ facility_id: facilityId, cdi_pct: cdiPct, ipca_pct: ipcaPct, fixed_rate_basis: basis, discount_rate_pct_year: discountPct, alternatives, covenant }) {
        const written = numbersDeclaredBy(userTexts);
        const provided = [...[cdiPct, ipcaPct, discountPct].filter((x) => x !== undefined && Number(x) !== 0).map(Number), ...alternativeNumbers(alternatives), ...(covenant ? covenantNumbers(covenant) : [])];
        const invented = provided.filter((x) => !written.some((w) => Math.abs(w - x) <= Math.max(1e-9, Math.abs(x) * 1e-9)));
        const unsaid = basis !== undefined && !basisStated(basis, userTexts.map((text) => String(text).toLowerCase()));
        if (covenant?.period_months && !periodSaid(userTexts, covenant.period_months)) invented.push(covenant.period_months);
        if (invented.length || unsaid) return { error: 'assumption_not_declared', data: { message: 'Há valores que a pessoa não informou nesta conversa. Pergunte por eles em vez de assumir.', missing_count: invented.length + (unsaid ? 1 : 0) }, coverage: 'needs_user_input',
          coverage_gaps: [unsaid ? 'A contagem de dias do contrato precisa ser informada pela pessoa.' : 'Amortização, prazo, taxa e custo de cada alternativa, e os valores do covenant, precisam ser informados pela pessoa.'], sources: [] };
        const refuse = (reason, label = null) => { const text = alternativesReasonText(reason, label); return { error: reason, data: { message: text }, coverage: 'none_calculable', coverage_gaps: [text], sources: [] }; };
        const snap = await snapshot();
        const exposure = snap.exposures.find((row) => row.facility_id === facilityId.toLowerCase() && row.status === 'active');
        if (!exposure) return refuse('operation_not_found');
        let clause = null;
        if (covenant) {
          if (asOf < todayUtc()) return refuse('covenant_historical');
          const clauses = (await covenantClauses(token, { organizationId, entityId })).filter((row) => structureClause(row.facts, row.title)), found = clausesNamed(clauses, covenant.covenant_title);
          if (found.length !== 1) return { error: 'covenant_not_found', data: { message: found.length ? 'Há mais de um covenant com esse título.' : `Não há limite de dívida nem cobertura de juros ativo com esse título.${registeredTitles(clauses)}`, registered: clauses.map((row) => row.label) }, coverage: 'none', coverage_gaps: ['Covenant não encontrado.'], sources: [] };
          [clause] = found;
        }
        const { indexer } = exposure, discount = { ...(discountPct === undefined ? {} : { discountPct }), ...(covenant?.period_months ? { interestMonths: covenant.period_months } : {}) };
        if (cdiPct !== undefined && indexer !== 'cdi' || ipcaPct !== undefined && indexer !== 'ipca') return refuse('index_mismatch');
        if (basis !== undefined && indexer !== 'pre') return refuse('basis_not_applicable');
        let index, rates = {}, scheduleBasis = { pre: 'registered', cdi: declared.premises?.[exposure.facility_id] ? 'declared' : 'contract' }[indexer] ?? 'contract';
        if (indexer === 'ipca') {
          // Sem IPCA declarado, os meses sem índice publicado usam o acumulado de 12 meses observado; sem os dois não há conta.
          const obs = await ipcaObservations(), trailing = ipcaPct === undefined ? trailing12mPct(obs.observations) : null, annualIpcaPct = ipcaPct === undefined ? trailing?.value ?? null : rateValue(ipcaPct);
          if (annualIpcaPct === null) return refuse('ipca_unavailable');
          rates = { annualIpcaPct };
          index = { ipca: { annual_pct: annualIpcaPct, basis: trailing ? 'observed' : 'declared', from: trailing?.from ?? null, through: trailing?.through ?? null, published_through: null, index_read: obs.observations.length > 0 } };
        } else if (indexer !== 'pre') {
          // Sem CDI declarado, vale o observado na mesma janela das outras leituras; sem os dois não há conta.
          let annualDiPct = cdiPct === undefined ? null : rateValue(cdiPct), observed = null;
          if (annualDiPct === null) {
            const { project } = await prepareEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, '0'), fetchSgs, loadedSnapshot: snap });
            observed = project('0').baseline ?? null;
            annualDiPct = observed?.annual_di_pct ?? null;
            if (annualDiPct === null) return refuse('baseline_unavailable');
          }
          rates = { annualDiPct };
          index = { cdi: { annual_pct: annualDiPct, basis: observed ? 'observed' : 'declared', window_to: observed?.window_to ?? null } };
        }
        const result = await structuresOf({ exposure, snap, basis, alternatives, ...rates, ...discount });
        if (result.detail === 'observation_missing') return refuse('ipca_month_missing');
        if (index?.ipca) index.ipca.published_through = result.published_through ?? null;
        if (!result.ok) return refuse(result.reason, result.label);
        const names = await facilityNames();
        const operation = { facility_id: exposure.facility_id, name: exposure.name || names.get(exposure.facility_id) || 'Operação sem nome' };
        const { ok: _ok, published_through: _published, schedules: _schedules, ...values } = result;
        // Covenant sem conta não derruba a comparação: o motivo aparece no lugar dele.
        const limit = clause && { ...structureCovenant({ facts: clause.facts, title: clause.title, values: covenant, study: result }), title: clause.label };
        const data = { operation, ...index, schedule_basis: scheduleBasis, ...values, ...(limit ? { covenant: limit.ok ? limit : { ...limit, text: structureCovenantReasonText(limit.reason) } } : {}) };
        return { data, blocks: [...alternativesBlocks(data, 'compare_debt_alternatives'), ...(!limit ? [] : limit.ok ? covenantBlocks(limit, 'compare_debt_alternatives') : [{ type: 'callout', tone: 'warning', text: `${clause.label}: ${data.covenant.text}`, tool: 'compare_debt_alternatives' }])],
          coverage: limit && !limit.ok ? 'partial' : 'calculated', coverage_gaps: limit && !limit.ok ? [`${clause.label}: ${data.covenant.text}`] : [],
          sources: [src(`alternatives:${exposure.facility_id}:${asOf}`, 'Alternativas de estrutura com condições informadas', 'simulated', href.impact, { methodology: result.methodology }),
            src(`facility:${exposure.facility_id}`, operation.name, 'declared', href.portfolio), ...(clause ? [src(`covenant:${clause.id}`, clause.label, 'declared', href.covenants)] : [])] };
      }
    },
    list_material_events: {
      description: 'Eventos econômicos materiais já detectados pelo monitor do CDI para a entidade (mais recentes primeiro), com data, limiar e impacto estimado registrados no evento.',
      schema: emptySchema,
      async execute() {
        // Sem look-ahead: só eventos cuja data de referência (coleta da publicação, em São Paulo) não passa do corte.
        // Com o corte de hoje nada é excluído; numa investigação ancorada na data de um evento, os posteriores ficam de fora.
        const rows = await rest(token, `fin_events?select=id,happened_at,event_type,metadata&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&event_type=eq.di_material&order=happened_at.desc,id.desc&limit=50`);
        const known = (rows || []).filter((row) => { const ref = eventReferenceDate(row); return ref !== null && ref <= asOf; });
        const events = known.slice(0, 10).map((row) => ({ happened_at: row.happened_at, summary: row.metadata ?? {}, event_id: row.id }));
        const blocks = events.length ? [{ type: 'table', title: 'Eventos materiais do CDI', basis: 'computed', tool: 'list_material_events', columns: [{ key: 'when', label: 'Quando' }, { key: 'what', label: 'Evento' }], rows: events.map((e) => ({ when: e.happened_at, what: 'Variação material do CDI detectada pelo monitor' })) }] : [];
        return { data: { events: events.map(({ event_id, ...e }) => e), note: events.length ? null : 'Nenhum evento material registrado para esta entidade.' }, blocks,
          coverage: events.length ? 'events_found' : 'none_registered', sources: events.map((e) => src(`event:${e.event_id}`, 'Evento material do CDI', 'computed', '/finance/economic-impact.html')) };
      }
    },
    list_economic_missions: {
      description: 'Missões econômicas da entidade (recentes, o padrão); view=decisions traz a fila de decisões pendentes de toda a organização; view=follow_up diz, na entidade, o que parou e precisa de ação, o que já pode ser reavaliado (registros novos ou marco vencido), a revisão em aberto e o próximo marco de cada missão: use para "quais missões aguardam novas evidências" e "qual decisão precisa ser revista". Com mission_id (índice da lista devolvida não é aceito, use o identificador retornado) devolve histórico, aprovação, tarefa criada e evidência de verificação.',
      schema: closedSchema({ view: { type: 'string', enum: ['entity', 'decisions', 'follow_up'] }, mission_id: { type: 'string' } }, [], (v) => (!Object.hasOwn(v, 'view') || ['entity', 'decisions', 'follow_up'].includes(v.view)) && (!Object.hasOwn(v, 'mission_id') || typeof v.mission_id === 'string' && UUID.test(v.mission_id))),
      async execute({ view = 'entity', mission_id }) {
        const brief = (m) => ({ mission_id: m.id, state: m.state, objective: m.objective, as_of: m.as_of, version: m.version, origin: m.origin_kind === 'policy' ? 'proposta automática por evento material' : 'pedido de uma pessoa',
          materiality: m.materiality ?? null, proposed_at: m.proposed_at, decided_at: m.decided_at, decision_note: m.decision_note, closed_reason: m.closed_reason, task_id: m.task_id });
        if (mission_id) {
          const mission = await loadMission(token, organizationId, mission_id.toLowerCase());
          if (mission.legal_entity_id?.toLowerCase() !== entityId) return { error: 'mission_outside_selected_entity', data: {}, sources: [] };
          const events = await missionEvents(token, organizationId, mission.id);
          const data = { mission: { ...brief(mission), plan: mission.plan, evidence: mission.evidence }, events: (events || []).map((e) => ({ event_type: e.event_type, happened_at: e.happened_at, metadata: e.metadata })) };
          return { data, blocks: [{ type: 'table', title: 'Histórico da missão', basis: 'computed', tool: 'list_economic_missions', columns: [{ key: 'when', label: 'Quando' }, { key: 'event', label: 'Evento' }], rows: data.events.map((e) => ({ when: e.happened_at, event: eventLabel(e.event_type) })) }],
            sources: [src(`mission:${mission.id}`, mission.objective || 'Missão econômica', 'simulated', href.mission(mission.id, entityId))] };
        }
        if (view === 'follow_up') {
          if (asOf < todayUtc()) return { data: { view, status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'A situação das missões é a de hoje; para um corte passado não é possível provar o que estava pendente. Use a data de hoje.', tool: 'list_economic_missions' }], coverage: 'unavailable', coverage_gaps: ['situação das missões em corte passado não comprovável'], sources: [] };
          const follow = missionFollowUp(await readOperationsQueue(token, organizationId, entityId));
          return { data: { view, ...follow.data }, coverage: follow.gaps.length ? 'partial' : follow.data.missions.length ? 'missions_found' : 'none_registered', coverage_gaps: follow.gaps,
            blocks: follow.rows.length ? [{ type: 'table', title: 'Acompanhamento das missões', basis: 'computed', tool: 'list_economic_missions', columns: [{ key: 'objective', label: 'Missão' }, { key: 'situation', label: 'Situação' }, { key: 'when', label: 'Desde ou em' }, { key: 'text', label: 'O que fazer' }], rows: follow.rows.map(({ mission_id, ...row }) => ({ ...row, href: href.mission(mission_id, entityId) })) }] : [],
            sources: follow.rows.map((row) => src(`mission:${row.mission_id}`, row.objective, 'computed', href.mission(row.mission_id, entityId))) };
        }
        const rows = view === 'decisions'
          ? sortDecisionQueue(await rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${organizationId}&state=eq.proposed&order=created_at.asc&limit=100`) || []).slice(0, 15)
          : (await rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&order=created_at.desc&limit=15`)) || [];
        const stateLabel = { proposed: 'Aguardando decisão', approved: 'Aprovada', rejected: 'Rejeitada', executing: 'Em execução', verifying: 'Em verificação', completed: 'Concluída', cancelled: 'Cancelada', expired: 'Expirada', failed: 'Falhou', blocked: 'Bloqueada' };
        return { data: { view, missions: rows.map(brief), note: rows.length ? null : 'Nenhuma missão neste recorte.' },
          blocks: rows.length ? [{ type: 'table', title: view === 'decisions' ? 'Decisões pendentes' : 'Missões da entidade', basis: 'declared', tool: 'list_economic_missions', columns: [{ key: 'objective', label: 'Objetivo' }, { key: 'state', label: 'Situação' }, { key: 'when', label: 'Proposta em' }],
            rows: rows.map((m) => ({ objective: m.objective, state: stateLabel[m.state] ?? m.state, when: m.proposed_at ?? m.created_at, href: href.mission(m.id, m.legal_entity_id) })) }] : [],
          coverage: rows.length ? 'missions_found' : 'none_registered', sources: rows.map((m) => src(`mission:${m.id}`, m.objective || 'Missão econômica', 'simulated', href.mission(m.id, m.legal_entity_id))) };
      }
    },
    prepare_mission_proposal: {
      description: 'PREPARA, sem gravar, uma proposta de missão supervisionada (revisão da dívida) para o choque de CDI informado. Exige limiar de materialidade declarado pela pessoa. A pessoa revisa e confirma na interface; o servidor recalcula tudo na confirmação. Nunca aprova nem executa.',
      schema: shockSchema,
      async execute({ shock_pp }) {
        if (declared.threshold_amount === null || declared.threshold_source === null) return { error: 'materiality_threshold_required', data: { needs: 'A pessoa precisa informar o limiar de materialidade (valor em reais) e sua fonte.' }, sources: [] };
        const { reading } = await readEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, shock_pp), fetchSgs });
        const planned = planEconomicMission({ reading, organizationId, entityId, thresholdAmount: declared.threshold_amount, thresholdSource: declared.threshold_source });
        if (!planned.ok) return { error: planned.reason, data: { reason: planned.reason, detail: planned.detail ?? null, note: 'Nenhuma missão seria criada com estes dados.' }, sources: [] };
        const body = { ...impactBody(declared, shock_pp), threshold_amount: declared.threshold_amount, threshold_source: declared.threshold_source };
        delete body.covenant_premises;
        return {
          data: { preview: { objective: planned.plan.objective, problem: planned.plan.problem?.statement, confidence: planned.plan.confidence ?? null, approval_required: true, effect_after_approval: 'criação de tarefa interna de revisão; nenhuma ação externa, financeira ou contratual' }, materiality: planned.materiality },
          prepared_action: { type: 'propose_economic_mission', method: 'POST', confirmation_required: true,
            endpoint: `/api/finance/economic-missions/propose?organization_id=${organizationId}&legal_entity_id=${entityId}&as_of=${asOf}`, body,
            summary: planned.plan.objective, notice: 'Prévia calculada agora. Ao confirmar, o servidor recalcula a leitura e só então cria a proposta, que ainda exige aprovação de outra pessoa.' },
          sources: [src(`mission-preview:${entityId}:${asOf}:${normalizeShock(shock_pp)}`, 'Prévia de missão supervisionada', 'simulated', href.impact)]
        };
      }
    },
    // Ferramentas de registro do Copilot, sem escrita: contratos, termos, vencimentos e CRM.
    read_financial: copilot.read_financial, contract_terms: copilot.contract_terms, contracts_expiring: copilot.contracts_expiring
  };
  // As fontes do Copilot são registros cadastrados pela empresa.
  // O modelo não escolhe entidade: legal_entity_id sai do esquema e o servidor fixa a entidade em análise
  // nos tipos de leitura que a aceitam. Registros que não pertencem a uma entidade seguem limitados à organização (RLS).
  for (const name of ['read_financial', 'contracts_expiring']) {
    const original = tools[name];
    const schema = original.schema;
    const { legal_entity_id: _drop, ...properties } = schema.jsonSchema.properties;
    tools[name] = {
      ...original,
      schema: closedSchema(properties, schema.jsonSchema.required ?? [], (v) => schema.validate(v).success),
      async execute(input, options) {
        const scoped = await original.execute({ ...input, legal_entity_id: entityId }, options);
        return scoped?.error === 'unsupported_filter' ? original.execute(input, options) : scoped;
      }
    };
  }
  for (const name of ['read_financial', 'contract_terms', 'contracts_expiring']) {
    const original = tools[name].execute;
    tools[name] = { ...tools[name], async execute(input, options) {
      const result = await original(input, options);
      return { ...result, data: { rows: result.rows, rows_truncated: result.has_more ?? false, error_code: result.error ?? undefined }, ...(result.error ? { error: result.error } : {}),
        sources: (result.sources || []).map((s) => src(s.source_id, s.label || 'Registro financeiro', 'declared', typeof s.href === 'string' && s.href.startsWith('/finance/') ? s.href : null)) };
    } };
  }
  // Investigação composta: executa os motores já existentes (cada um com a sua guarda de hipóteses declaradas)
  // e organiza os resultados por natureza, sem total entre canais.
  const compositeParts = ['rates', 'fx', 'covenant_ebitda'];
  const COVENANT_ALL_STATUS = { within: 'Dentro do limite', beyond: 'Além do limite', partial: 'Conta parcial', not_comparable: 'Não comparável' };
  tools.compare_composite_scenarios = {
    description: 'Comparação composta de cenários em um quadro por natureza: juros/inflação (rates = mesmos parâmetros de compare_multifactor_scenarios), câmbio (fx = mesmos de compare_fx_scenarios) e covenant × EBITDA (covenant_ebitda = mesmos de compare_covenant_ebitda). Informe só os blocos que a pessoa pediu; todas as hipóteses precisam ter sido escritas por ela. Para ver o índice do covenant com todos os fatores (dólar num covenant de dívida, CDI num de juros), use os mesmos nomes de cenário, na mesma ordem, em rates (depois da base), fx e covenant_ebitda.scenarios (ebitda_pct 0 quando o EBITDA não muda), e denominator_months num covenant de juros. Não existe total entre canais: serviço da dívida, saldo traduzido, principal futuro e covenant são naturezas distintas. Fatores não modelados são declarados.',
    schema: closedSchema({
      rates: tools.compare_multifactor_scenarios.schema.jsonSchema, fx: tools.compare_fx_scenarios.schema.jsonSchema, covenant_ebitda: tools.compare_covenant_ebitda.schema.jsonSchema
    }, [], (v) => v && typeof v === 'object' && Object.keys(v).every((k) => compositeParts.includes(k)) && Object.keys(v).length >= 1
      && (!('rates' in v) || tools.compare_multifactor_scenarios.schema.validate(v.rates).success)
      && (!('fx' in v) || tools.compare_fx_scenarios.schema.validate(v.fx).success)
      && (!('covenant_ebitda' in v) || tools.compare_covenant_ebitda.schema.validate(v.covenant_ebitda).success)),
    async execute(input, options) {
      const items = [], gaps = [], channels = {}, sources = [];
      const run = async (key, name) => {
        if (!(key in input)) return null;
        const result = await tools[name].execute(input[key], options);
        channels[key] = { tool: name, status: result.error ? result.error : (result.coverage ?? 'calculated') };
        if (result.error) { gaps.push(`${name}: ${result.error === 'assumption_not_declared' ? 'há hipóteses que a pessoa não informou nesta conversa' : result.error}`); return null; }
        gaps.push(...(result.coverage_gaps ?? []).map((g) => `${name}: ${g}`));
        sources.push(...(result.sources ?? []));
        return result;
      };
      const base = { as_of: asOf };
      const rates = await run('rates', 'compare_multifactor_scenarios');
      if (rates) for (const [idx, row] of (rates.data.channel_values ?? []).entries()) {
        const role = idx === 0 ? 'base' : 'scenario';
        const cov = rates.coverage ?? 'calculated';
        if (row.cdi_service !== null) items.push({ ...base, nature: 'debt_service', channel: 'cdi', scenario: row.label, role, metric: 'Serviço contratual nominal — contratos em CDI', currency: 'BRL', unit: 'BRL', value: row.cdi_service, horizon: 'vencimentos DI elegíveis', source: 'compare_multifactor_scenarios (impacto DI)', coverage: cov });
        if (row.ipca_service !== null) items.push({ ...base, nature: 'debt_service', channel: 'ipca', scenario: row.label, role, metric: 'Serviço contratual nominal — contratos em IPCA', currency: 'BRL', unit: 'BRL', value: row.ipca_service, horizon: 'vencimentos IPCA calculados', source: 'compare_multifactor_scenarios (motor IPCA)', coverage: cov });
      }
      const fx = await run('fx', 'compare_fx_scenarios');
      if (fx) for (const [idx, sc] of (fx.data.scenarios ?? []).entries()) {
        const role = idx === 0 ? 'base' : 'scenario';
        const cov = fx.coverage ?? 'calculated';
        items.push({ ...base, nature: 'translated_balance', channel: 'fx', scenario: sc.label, role, metric: 'Saldo em USD traduzido em reais (conversão contábil)', currency: 'BRL', unit: 'BRL', value: sc.balance_translation?.brl ?? null, horizon: 'saldo no corte', source: 'fx-translation-v1', coverage: cov });
        items.push({ ...base, nature: 'future_principal', channel: 'fx', scenario: sc.label, role, metric: 'Principal em USD a vencer em 12 meses em reais (taxa constante)', currency: 'BRL', unit: 'BRL', value: sc.principal_cash_translation?.brl ?? null, horizon: '12 meses', source: 'fx-translation-v1', coverage: cov });
      }
      const cv = await run('covenant_ebitda', 'compare_covenant_ebitda');
      if (cv) {
        const d = cv.data;
        const label = d.covenant?.title ?? 'Covenant';
        items.push({ ...base, nature: 'covenant', channel: 'ebitda', scenario: 'Valores informados', role: 'base', metric: `${label}: índice`, currency: null, unit: 'razão', value: d.base.ratio, horizon: 'período do índice declarado', source: 'covenant-ebitda-sensitivity-v1', coverage: 'premissas declaradas' });
        for (const sc of (d.scenarios ?? []).filter((row) => Number(row.shock_pct) !== 0)) items.push({ ...base, nature: 'covenant', channel: 'ebitda', scenario: `EBITDA ${sc.shock_pct}%`, role: 'scenario', metric: `${label}: índice`, currency: null, unit: 'razão', value: sc.ratio, horizon: 'período do índice declarado', source: 'covenant-ebitda-sensitivity-v1', coverage: 'premissas declaradas' });
      }
      const part = (key, result) => (result ? { args: input[key], data: result.data } : null);
      const all = covenantAcross({ ebitda: part('covenant_ebitda', cv), fx: part('fx', fx), rates: part('rates', rates) });
      if (all?.reason) gaps.push(`compare_covenant_ebitda: ${COMBINED_NOTE_COPY[all.reason]}`);
      if (all?.row?.partial || all?.row?.group) gaps.push(`compare_covenant_ebitda: ${covenantAllNature(all.row)}.${all.row.group ? ' O cenário combinado da página Cenários soma as outras empresas.' : all.row.units ? ' O cenário combinado da página Cenários soma as unidades.' : ''}`);
      if (!items.length) return { error: 'no_calculable_channel', data: { channels, gaps }, coverage: 'none_calculable', coverage_gaps: gaps, sources: [] };
      const unmodeled = ['receita e EBITDA além do choque declarado', 'hedge e derivativos', 'juros em dólar', 'tarifas futuras', 'efeitos de segunda ordem entre juros, inflação e câmbio'];
      const board = buildScenarioBoard({ asOf, items, unmodeled });
      if (!board.ok) return { error: board.reason, data: { channels }, coverage: 'none_calculable', sources: [] };
      const fmt = (r) => (r.value === null ? 'Não calculável' : (r.currency === 'BRL' ? brl(r.value) : r.value));
      const CHANNEL = { cdi: 'CDI', ipca: 'IPCA', fx: 'Câmbio', ebitda: 'EBITDA' };
      const CMP = { same_horizon_and_unit: 'mesmo horizonte e unidade', horizons_differ: 'horizontes diferentes', units_differ: 'unidades diferentes', single_channel: 'um só canal' };
      const blocks = [
        ...board.groups.map((g) => ({ type: 'table', title: `${g.label} — ${g.channels.length > 1 ? 'canais' : 'canal'}: ${g.channels.map((c) => CHANNEL[c]).join(', ')} (${CMP[g.cross_channel_comparison]})`, basis: 'simulated', tool: 'compare_composite_scenarios',
          columns: [{ key: 'scenario', label: 'Cenário' }, { key: 'channel', label: 'Canal' }, { key: 'metric', label: 'Medida' }, { key: 'value', label: 'Valor', align: 'end' }, { key: 'horizon', label: 'Horizonte' }],
          rows: g.rows.map((r) => ({ scenario: r.scenario, channel: CHANNEL[r.channel], metric: r.metric, value: fmt(r), horizon: r.horizon })) })),
        ...(all?.row ? [{ type: 'table', title: `${combinedTitle(all.row.id, all.row.title)}: limite ${{ lt: '<', le: '≤', eq: '=', ge: '≥', gt: '>' }[all.row.operator]} ${all.row.threshold}`, basis: 'simulated', tool: 'compare_composite_scenarios',
          columns: [{ key: 'scenario', label: 'Cenário' }, { key: 'denominator', label: all.row.denominator_kind === 'debt' ? 'Dívida' : 'Despesa', align: 'end' }, { key: 'ratio', label: 'Índice', align: 'end' }, { key: 'status', label: 'Situação' }],
          rows: all.row.cells.map((cell, i) => ({ scenario: i ? all.labels[i - 1] : 'Valores informados', denominator: brl(cell.denominator), ratio: cell.value ?? 'Não calculável', status: COVENANT_ALL_STATUS[cell.status] })) },
        { type: 'callout', tone: 'info', text: `${covenantAllNature(all.row)}. Não confirma conformidade.`, tool: 'compare_composite_scenarios' }] : []),
        { type: 'callout', tone: 'warning', text: `Não há total entre canais: ${Object.values(SCENARIO_NATURES).filter((n) => board.groups.some((g) => g.label === n)).join(', ')} são naturezas distintas. Cenário não é previsão. Não modelado: ${board.unmodeled.join('; ')}.${board.rejected.length ? ` ${board.rejected.length} resultado(s) sem metadados completos ficaram de fora.` : ''}`, tool: 'compare_composite_scenarios' }
      ];
      return { data: { board, channels, ...(all?.row ? { covenant_all_factors: { ...all.row, scenarios: ['Valores informados', ...all.labels] } } : {}) }, blocks, coverage: Object.values(channels).every((c) => !['partial', 'none_calculable', 'needs_user_input'].includes(c.status) && !String(c.status).includes('_')) && !gaps.length ? 'calculated' : 'partial', coverage_gaps: gaps, sources };
    }
  };
  for (const name of [...DEBT_READS, ...PAYMENT_READS]) {
    const { execute } = tools[name];
    tools[name].execute = async (...input) => {
      // Pergunta sobre uma operação só: o que está fora dela não vem ao caso.
      if (input[0]?.facility_id || input[0]?.operation) return execute(...input);
      const [result, outside] = await Promise.all([execute(...input), DEBT_READS.includes(name) ? aroundDebt() : outsideEntity()]);
      return { ...result, coverage_gaps: [...(result.coverage_gaps ?? []), ...outside] };
    };
  }
  return tools;
}

const jsonKeys = ['organization_id', 'legal_entity_id', 'as_of', 'messages', 'declared'];

async function scopeFromRequest(token, source) {
  const params = new URLSearchParams({ organization_id: String(source.organization_id ?? ''), legal_entity_id: String(source.legal_entity_id ?? '') });
  const { org, entity } = await scopeAccess(token, params);
  const asOfParams = new URLSearchParams(source.as_of ? { as_of: String(source.as_of) } : {});
  const asOf = scopeFrom(asOfParams);
  const rows = await rest(token, `fin_legal_entities?select=legal_name,short_name&organization_id=eq.${org}&id=eq.${entity}&limit=1`);
  const label = rows?.[0]?.short_name || rows?.[0]?.legal_name || 'Entidade selecionada';
  return { org, entity, asOf, label };
}

// Referência de missão para o resumo: só relações gravadas (entidade da missão e origem persistida). O título da
// investigação vem de origin.investigation, que o servidor gravou ao conferir a etapa; nada é ligado por coincidência.
function missionRef(m) {
  const origin = missionOrigin(m);
  return { mission_id: m.id, legal_entity_id: m.legal_entity_id, objective: m.objective, origin_label: origin.label,
    investigation_title: origin.investigation ? (m.origin?.investigation?.title ?? null) : null };
}

// Resultado de missão concluída para o resumo: tarefa, registros de revisão, resultado observado e atribuição, lidos sob
// o JWT do usuário. Falha de leitura vira null ("não consultado"), nunca zero.
export async function resultOf(token, org, m) {
  try {
    // A tarefa é lida junto com o resultado (readOutcome aceita a promessa): duas idas ao PostgREST por missão.
    const taskRead = m.task_id ? rest(token, `fin_tasks?select=id,status&organization_id=eq.${org}&id=eq.${m.task_id}&limit=1`).then((rows) => rows?.[0] ?? null) : Promise.resolve(null);
    const [task, outcome] = await Promise.all([taskRead, readOutcome(token, org, m, taskRead)]);
    // `review` é o sinal de reavaliação do cálculo do resultado (nunca recalculado aqui): estado e texto, ou null se não consultado.
    return { task_status: task?.status ?? null, review_notes: Number.isInteger(outcome?.declared?.count) ? outcome.declared.count : null,
      observed_status: outcome?.observed?.status ?? null, attribution_status: outcome?.attribution?.status ?? null,
      review_status: outcome?.review?.status ?? null, review_text: outcome?.review?.text ?? null };
  } catch { return { task_status: null, review_notes: null, observed_status: null, attribution_status: null, review_status: null, review_text: null }; }
}

// O que o motor fez com cada evento material do CDI (ARA-55): registro de processamento + missão ligada, lidos sob o JWT
// do usuário (RLS). Falha de leitura vira "não consultado" por evento; a ausência de registro é "ainda não processado".
// Nunca se infere "sem proposta" de leitura que falhou, e a missão só é ligada por relação gravada (mission_id).
export async function eventDispositions(token, org, entity, events, read = rest) {
  const ids = events.map((e) => e.id).filter((id) => UUID.test(String(id)));
  if (!ids.length) return new Map();
  let intake;
  try {
    intake = await read(token, `fin_economic_mission_intake?select=event_id,outcome,mission_id,attempts,processed_at,next_attempt_at&organization_id=eq.${org}&legal_entity_id=eq.${entity}&event_id=in.(${ids.join(',')})`);
    if (!Array.isArray(intake)) throw new Error('invalid_intake_response');
  } catch { return new Map(events.map((e) => [e.id, { ...eventDisposition(null, { available: false }), mission: null }])); }
  const byEvent = new Map(intake.map((row) => [row.event_id, row]));
  const missionIds = [...new Set(intake.map((row) => row.mission_id).filter((id) => UUID.test(String(id))))];
  let missions = new Map();
  let missionsRead = true;
  if (missionIds.length) {
    try {
      const rows = await read(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${org}&id=in.(${missionIds.join(',')})`);
      if (!Array.isArray(rows)) throw new Error('invalid_mission_response');
      missions = new Map(rows.map((m) => [m.id, m]));
    } catch { missionsRead = false; }
  }
  return new Map(events.map((e) => {
    const row = byEvent.get(e.id) ?? null;
    const disposition = eventDisposition(row);
    const m = disposition.mission_id ? missions.get(disposition.mission_id) : null;
    // Missão ligada mas ilegível (RLS ou falha): a ligação existe, o estado fica "não consultado"; nunca é inventado.
    const mission = m ? { ...missionRef(m), state: m.state, state_label: missionStateLabel(m.state) }
      : disposition.mission_id ? { mission_id: disposition.mission_id, legal_entity_id: entity, objective: null, state: null, state_label: missionsRead ? 'Missão fora do seu acesso' : 'Estado não consultado' } : null;
    return [e.id, { ...disposition, mission }];
  }));
}

// Data de referência de um evento do monitor: dia da coleta da publicação do CDI em America/Sao_Paulo (mesma regra
// do banco ao abrir investigação do evento); sem coleta válida, o dia do registro. Data inválida: null.
const SP_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
export function eventReferenceDate(row) {
  for (const value of [row?.metadata?.collected_at, row?.happened_at]) {
    const t = typeof value === 'string' ? Date.parse(value) : NaN;
    if (Number.isFinite(t)) return SP_DAY.format(new Date(t));
  }
  return null;
}

// Investigação ligada a cada evento material: só pelo vínculo persistido (origin_event_id), lido sob o JWT (RLS) e
// filtrado pela organização e entidade do briefing. Falha de leitura vira "não consultada" por evento.
export async function eventInvestigations(token, org, entity, events, read = rest) {
  const ids = events.map((e) => e.id).filter((id) => UUID.test(String(id)));
  if (!ids.length) return new Map();
  let rows;
  try {
    rows = await read(token, `fin_economic_investigations?select=id,legal_entity_id,state,title,created_at,origin_event_id&organization_id=eq.${org}&legal_entity_id=eq.${entity}&origin_event_id=in.(${ids.join(',')})&order=created_at.desc&limit=200`);
    if (!Array.isArray(rows)) throw new Error('invalid_investigation_response');
  } catch { return new Map(events.map((e) => [e.id, eventInvestigation(null, { available: false })])); }
  return new Map(events.map((e) => [e.id, eventInvestigation(rows.filter((r) => r.origin_event_id === e.id && r.legal_entity_id === entity))]));
}

/** Briefing proativo: determinístico, a partir de eventos e missões persistidos. Não usa modelo. */
export async function buildBriefing(token, { org, entity, asOf, label }) {
  const [events, queue, recent, policy] = await Promise.all([
    rest(token, `fin_events?select=id,happened_at,metadata&organization_id=eq.${org}&legal_entity_id=eq.${entity}&event_type=eq.di_material&order=happened_at.desc,id.desc&limit=5`),
    rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${org}&state=eq.proposed&order=created_at.asc&limit=100`),
    rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${org}&legal_entity_id=eq.${entity}&order=created_at.desc&limit=10`),
    rest(token, `fin_events?select=id,happened_at,metadata&organization_id=eq.${org}&legal_entity_id=eq.${entity}&event_type=eq.di_monitor_policy&order=happened_at.desc,id.desc&limit=1`)
  ]);
  if (![events, queue, recent, policy].every(Array.isArray)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const [dispositions, investigations] = await Promise.all([eventDispositions(token, org, entity, events), eventInvestigations(token, org, entity, events)]);
  const decisions = sortDecisionQueue(queue);
  const inFlight = recent.filter((m) => ['approved', 'executing', 'verifying'].includes(m.state));
  const completed = recent.filter((m) => m.state === 'completed').slice(0, 3);
  const monitorOn = policy[0]?.metadata?.enabled === true;
  const calendarGap = monitorOn && policy[0].metadata.calendar ? monitorCalendarGap({ calendar: policy[0].metadata.calendar, today: todayUtc() }) : null;
  // Fatos derivados das mesmas ferramentas determinísticas do agente (sem modelo). Só aparece o que há nos registros:
  // nada de alerta para preencher a tela, e falha de leitura omite o fato em vez de inventar.
  const facts = [];
  try {
    const tools = economicAgentTools({ token, organizationId: org, entityId: entity, entityLabel: label, asOf, declared: declaredContext() });
    const [wall, costs, perf, divergences, liquidity] = await Promise.allSettled([tools.get_debt_service_profile.execute({ horizon_months: 3 }), tools.get_financial_costs.execute({ months: 3 }), tools.get_financial_performance.execute({ months: 3 }), tools.get_payment_divergences.execute({ months: 6 }), tools.get_liquidity_commitments.execute({ horizon_months: 12 })]);
    const wallData = wall.status === 'fulfilled' ? wall.value?.data : null;
    for (const c of wallData?.currencies ?? []) if (Number(c.principal_horizon) > 0) facts.push({ id: `maturity:${c.currency}`, kind: 'maturity', title: `Principal a vencer em 3 meses (${c.currency})`, value: c.horizon_display, basis: 'declared',
      detail: `${wallData.coverage.complete ? 'Todas as operações ativas têm cronograma consistente.' : `Cobertura parcial: ${wallData.coverage.available} de ${wallData.coverage.active} operações.`} Só principal, sem juros.`, investigate: 'Analisar o serviço projetado da dívida e a concentração dos próximos vencimentos' });
    const costData = costs.status === 'fulfilled' ? costs.value?.data : null;
    for (const c of costData?.by_currency ?? []) if (Number(c.total) > 0) facts.push({ id: `fees:${c.currency}`, kind: 'observed_cost', title: `Tarifas e encargos lançados em 3 meses (${c.currency})`, value: `${c.currency === 'BRL' ? brl(c.total) : `${c.currency} ${c.total}`}`, basis: 'observed',
      detail: `${c.currency === 'BRL' ? brl(c.unverified_total) : c.unverified_total} ainda não verificado. Juros e correção pagos só existem onde há pagamento realizado lançado.`, investigate: 'Quais são os maiores custos financeiros e quanto está verificado?' });
    // Custo realmente pago (pagamentos lançados): só o que foi informado, com a ressalva de completude.
    const perfData = perf.status === 'fulfilled' ? perf.value?.data : null;
    for (const c of perfData?.by_currency ?? []) if (c.cost_informed_total !== null && Number(c.cost_informed_total) > 0) facts.push({ id: `paid_cost:${c.currency}`, kind: 'paid_cost', title: `Custo financeiro pago e lançado em 3 meses (${c.currency})`, value: c.currency === 'BRL' ? brl(c.cost_informed_total) : `${c.currency} ${c.cost_informed_total}`, basis: 'observed',
      detail: `${c.cost_complete ? 'Juros, correção, tarifas e encargos lançados.' : 'Soma só dos componentes lançados; os demais não foram informados e não são zero.'} Principal amortizado fica fora do custo.`, investigate: 'O custo financeiro pago subiu em relação aos 3 meses anteriores? Em quais operações?' });
    // Divergências entre principal pago e cronograma: só diferença confirmada ou dado insuficiente; nada é acusação.
    const divData = divergences.status === 'fulfilled' ? divergences.value?.data : null;
    if (divData?.counts && (divData.counts.confirmed_difference > 0 || divData.counts.insufficient_data > 0)) facts.push({ id: 'payment_divergence', kind: 'payment_divergence', title: 'Principal pago × cronograma declarado (6 meses)', value: `${divData.counts.confirmed_difference} ${divData.counts.confirmed_difference === 1 ? 'diferença confirmada' : 'diferenças confirmadas'}; ${divData.counts.insufficient_data} com dado insuficiente`, basis: 'observed',
      // Quanto do que falta é só parcela sem lançamento: a fila da Central leva ao registro em vez de pedir investigação.
      counts: { confirmed: divData.counts.confirmed_difference, insufficient: divData.counts.insufficient_data, missing: (divData.items ?? []).filter((item) => item.status === 'no_payment_record').length },
      detail: 'Diferença não é, por si, cobrança indevida e ausência de registro não prova inadimplência: pode ser atraso, alteração contratual ou cronograma desatualizado.', investigate: 'Quais meses têm diferença entre o principal pago e o cronograma, e que evidência falta?' });
    // Concentração de compromissos de principal declarados (sem caixa registrado, não há leitura de cobertura).
    const liqData = liquidity.status === 'fulfilled' ? liquidity.value?.data : null;
    for (const c of liqData?.by_currency ?? []) if (c.peak_months?.length && c.peak_months[0].share_bps !== null && c.months_with_commitments > 1) facts.push({ id: `commitment_peak:${c.currency}`, kind: 'commitment_concentration', title: `Mês de maior compromisso de principal em 12 meses (${c.currency})`, value: `${monthText(c.peak_months[0].month)} — ${c.currency === 'BRL' ? brl(c.peak_months[0].known_total) : `${c.currency} ${c.peak_months[0].known_total}`}`, basis: 'declared',
      detail: `${(c.peak_months[0].share_bps / 100).toFixed(1).replace('.', ',')}% do principal declarado no horizonte. Caixa e entradas não estão registrados: isto não indica cobertura nem falta de caixa.`, investigate: 'Como estão concentrados os compromissos futuros e que dados faltam para avaliar a cobertura?' });
  } catch { /* fatos opcionais: o briefing continua sem eles */ }
  return {
    ok: true, api_version: 'economic-briefing-v1', entity: label, as_of: asOf, model_used: false,
    monitor: { enabled: monitorOn, calendar_gap: calendarGap?.state ?? null, note: monitorOn ? monitorCalendarText(calendarGap) : 'O monitor do CDI está pausado para esta entidade: nenhum evento novo será detectado.' },
    material_events: events.map((e) => ({ id: e.id, happened_at: e.happened_at, metadata: e.metadata, disposition: dispositions.get(e.id) ?? null, investigation: investigations.get(e.id) ?? null })),
    pending_decisions: decisions.slice(0, 5).map((m) => ({ ...missionRef(m), entity_scope: m.legal_entity_id === entity ? 'entity' : 'other_entity', priority: m.priority?.tier ?? null, proposed_at: m.proposed_at ?? m.created_at, origin: m.origin_kind })),
    pending_decisions_total: decisions.length,
    pending_decisions_entity: decisions.filter((m) => m.legal_entity_id === entity).length,
    in_flight: inFlight.slice(0, 5).map((m) => ({ ...missionRef(m), state: m.state, state_label: missionStateLabel(m.state) })),
    recent_results: await Promise.all(completed.map(async (m) => ({ ...missionRef(m), closed_at: m.closed_at, task_id: m.task_id, ...(await resultOf(token, org, m)) }))),
    facts,
    suggestions: [
      ...(facts.length ? ['Qual será o serviço da dívida nos próximos 12 meses?'] : []),
      ...(decisions.length ? ['Revisar as decisões pendentes'] : []),
      ...(!monitorOn ? ['Ativar o monitor do CDI para esta entidade'] : []),
      'Qual é a nossa exposição ao CDI?', 'O que acontece se o CDI subir 1 ponto percentual?'
    ].slice(0, 5),
    boundary: 'Resumo determinístico dos eventos e missões já registrados. Não é recomendação nem previsão.'
  };
}

export async function handleFinanceEconomicAgent(req, res, { resource, sub, token, session, headers, env = process.env, enforceRateLimit = null, fetchSgs = fetch, provider: injectedProvider = null, onProgress: injectedProgress = null }) {
  if (resource !== 'economic-agent') return false;
  if (sub === 'status' && req.method === 'GET') {
    const params = query(req);
    const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
    const availability = agentAvailability(env);
    json(res, 200, { ok: true, organization_id: organization.id, available: availability.available, synthetic_only: availability.synthetic_only,
      reason: availability.available ? null : 'model_not_configured', limits: { question: AGENT_LIMITS.question, tool_calls: AGENT_LIMITS.toolCalls, timeout_ms: AGENT_LIMITS.timeoutMs },
      notice: availability.available ? (availability.synthetic_only ? 'Modelo habilitado apenas para dados sintéticos da Demo.' : 'Modelo habilitado.') : 'Nenhum modelo de IA está habilitado neste ambiente. As análises determinísticas e o briefing continuam disponíveis.' }, headers);
    return true;
  }
  if (sub === 'briefing' && req.method === 'GET') {
    const params = query(req);
    const scope = await scopeFromRequest(token, { organization_id: params.get('organization_id'), legal_entity_id: params.get('legal_entity_id'), as_of: params.get('as_of') });
    json(res, 200, await buildBriefing(token, scope), headers);
    return true;
  }
  if (sub !== 'ask' || req.method !== 'POST') throw new HttpError(405, 'Operação do agente econômico indisponível.', 'method_not_allowed');
  const body = await readBody(req);
  if (Object.keys(body).some((key) => !jsonKeys.includes(key))) throw new HttpError(400, 'Confira os campos da pergunta.', 'invalid_agent_request');
  const scope = await scopeFromRequest(token, body);
  const declared = declaredContext(body.declared);
  try {
    const provider = injectedProvider ?? agentProvider(env);
    if (enforceRateLimit) {
      await enforceRateLimit(req, 'finance-economic-agent-user', 12, 600000, session.user.id);
      await enforceRateLimit(req, 'finance-economic-agent-organization', 30, 600000, scope.org);
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once?.('aborted', abort); res.once?.('close', () => { if (!res.writableEnded) abort(); });
    // Progresso real por NDJSON: um evento por ferramenta concluída; os valores só saem no evento final, depois da validação.
    const streaming = String(req.headers?.accept ?? '').includes('application/x-ndjson') && typeof res.write === 'function';
    const emit = (event) => { if (streaming && !res.writableEnded) res.write(`${JSON.stringify(event)}\n`); };
    if (streaming) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      applyApiSecurityHeaders(res);
      Object.entries(headers ?? {}).forEach(([key, value]) => res.setHeader(key, value));
      res.flushHeaders?.();
    }
    let result;
    try {
    result = await runEconomicAgent({
      messages: body.messages, provider, signal: controller.signal,
      onProgress: (event) => { injectedProgress?.(event); const { type: phase, ...rest } = event; emit({ type: 'progress', phase, ...rest }); },
      context: { entityLabel: scope.label, asOf: scope.asOf, premisesDeclared: Object.keys(declared.premises).length > 0, thresholdDeclared: declared.threshold_amount !== null },
      tools: economicAgentTools({ token, organizationId: scope.org, entityId: scope.entity, entityLabel: scope.label, asOf: scope.asOf, declared, fetchSgs, userTexts: (Array.isArray(body.messages) ? body.messages : []).filter((m) => m?.role === 'user' && typeof m.content === 'string').map((m) => m.content) }),
      metrics: (m) => console.info(JSON.stringify({ event: 'economic_agent', ...m }))
    });
    } catch (failure) {
      if (!streaming) throw failure;
      const code = failure instanceof AgentFailure ? failure.code : 'agent_provider_unavailable';
      emit({ type: 'error', code, message: code === 'agent_cancelled' ? 'Análise cancelada.' : 'Agente indisponível para esta solicitação. Nenhuma ação foi executada.' });
      res.end();
      return true;
    }
    const payload = { ok: true, as_of: scope.asOf, entity: scope.label, ...result };
    if (streaming) { emit({ type: 'result', ...payload }); res.end(); return true; }
    json(res, 200, payload, headers);
    return true;
  } catch (error) {
    if (!(error instanceof AgentFailure)) throw error;
    const status = error.code === 'invalid_agent_question' ? 400 : error.code === 'agent_cancelled' ? 499 : 503;
    throw new HttpError(status, error.code === 'agent_not_configured' ? 'Nenhum modelo de IA está habilitado neste ambiente. Nenhuma análise foi inventada.' : 'Agente indisponível para esta solicitação. Nenhuma ação foi executada.', error.code);
  }
}
