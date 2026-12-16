// Planejamento de missão econômica supervisionada (ARA-43).
//
// Puro e determinístico. Não autoriza, não grava, não executa e não conclui nada.
// Entrada: leitura integrada de impacto recalculada no servidor (economic-impact-read-v1)
// e o limite de materialidade declarado pela empresa. Saída: um plano fechado, cuja única
// ação executável é criar uma tarefa interna de revisão da dívida — e só depois de
// aprovação humana da versão exata do plano (docs/supabase-financial-economic-missions.sql).
//
// Separação explícita: fatos observados, premissas, estimativas, inferências e decisão.
// Ação "não agir" está sempre entre as alternativas. Nenhuma alternativa é ranqueada como
// "melhor": a proposta é a preparação de revisão humana, nunca uma decisão financeira.
import { createHash } from 'node:crypto';

export const MISSION_PLAN_METHODOLOGY = 'economic-mission-plan-v1';
export const MISSION_KIND = 'debt_service_review';
export const MISSION_ACTION = 'create_internal_review_task';

const MONEY = /^-?\d{1,16}\.\d{2}$/;

function cents(value) {
  if (typeof value !== 'string' || !MONEY.test(value)) return null;
  const negative = value.startsWith('-');
  const [whole, fraction] = (negative ? value.slice(1) : value).split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction);
  return negative ? -result : result;
}
const abs = (value) => (value < 0n ? -value : value);
// Texto para pessoas (pt-BR); valores estruturados continuam em texto decimal de duas casas.
const brl = (value) => {
  const digits = String(abs(value) / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${value < 0n ? '-' : ''}R$ ${digits},${String(abs(value) % 100n).padStart(2, '0')}`;
};
const dayBr = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : 'data não informada');
const ppBr = (text) => (typeof text === 'string' ? text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '').replace('.', ',') : 'n/d');
const money = (value) => `${value < 0n ? '-' : ''}${abs(value) / 100n}.${String(abs(value) % 100n).padStart(2, '0')}`;

export function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return '{' + Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  throw Error('Leitura não serializável');
}
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Impressão digital material da leitura: o que, se mudar, muda a decisão.
 * Exclui só o que varia entre duas consultas idênticas (instante de coleta da série,
 * que a réplica expõe como observed_at); valores, janela e fator continuam dentro.
 */
export function readingFingerprint(reading) {
  const baseline = reading?.baseline
    ? Object.fromEntries(Object.entries(reading.baseline).filter(([key]) => !['collected_at', 'observed_at', 'source'].includes(key)))
    : null;
  return sha256(canonical({
    methodology: reading?.methodology ?? null,
    impact_methodology: reading?.impact_methodology ?? null,
    twin_methodology: reading?.twin_methodology ?? null,
    as_of: reading?.as_of ?? null,
    cutoff: reading?.cutoff ?? null,
    scope: reading?.scope ?? null,
    calculation: reading?.calculation ?? null,
    baseline,
    alternative: reading?.alternative ?? null,
    totals: reading?.totals ?? null,
    coverage: reading?.coverage ?? null,
    exposures: reading?.exposures ?? null
  }));
}

/**
 * @returns {{ok:false, reason:string, detail?:object} | {ok:true, plan:object, fingerprint:string, materiality:object}}
 */
export function planEconomicMission({ reading, organizationId, entityId, thresholdAmount, thresholdSource } = {}) {
  if (!organizationId || !entityId || reading?.scope?.organization_id !== organizationId || reading?.scope?.legal_entity_id !== entityId ||
      reading?.methodology !== 'economic-impact-read-v1') return { ok: false, reason: 'reading_unavailable_or_out_of_scope' };
  const threshold = cents(thresholdAmount);
  if (threshold === null || threshold <= 0n || typeof thresholdSource !== 'string' || thresholdSource.trim().length < 3 || thresholdSource.length > 300) {
    return { ok: false, reason: 'materiality_invalid' };
  }
  // Dado insuficiente não vira missão nem vira zero.
  if (reading?.calculation?.status !== 'calculated') {
    return { ok: false, reason: 'insufficient_data', detail: { calculation_status: reading?.calculation?.status ?? null, calculation_reason: reading?.calculation?.reason ?? null } };
  }
  const impact = cents(reading.totals?.delta_installments);
  if (impact === null) return { ok: false, reason: 'insufficient_data', detail: { calculation_status: 'calculated', calculation_reason: 'totals_unavailable' } };
  const magnitude = abs(impact);
  if (magnitude < threshold) {
    return { ok: false, reason: 'below_materiality', detail: { estimated_delta_installments: money(impact), threshold_amount: money(threshold) } };
  }

  const coverage = reading.coverage ?? {};
  const counts = reading.exposures?.counts ?? {};
  const coverageBps = Number.isInteger(coverage.ratio_bps) ? coverage.ratio_bps : null;
  const incomplete = Number(counts.incomplete ?? 0);
  const excluded = Number(counts.excluded ?? 0);
  // Confiança declarada por regra, não por modelo: cobertura do saldo e exposições pendentes.
  const confidence = coverageBps !== null && coverageBps >= 9000 && incomplete === 0 ? 'moderate' : 'low';
  const missingInformation = [
    ...(incomplete ? [`${incomplete} exposição(ões) incompleta(s) fora do cálculo`] : []),
    ...(coverageBps === null ? ['cobertura do saldo não informada'] : coverageBps < 10000 ? [`saldo elegível cobre ${(coverageBps / 100).toFixed(2)}% do saldo em CDI`] : []),
    'impacto de caixa não calculado',
    'covenant não avaliado nesta missão'
  ];
  const direction = impact > 0n ? 'increase' : 'decrease';

  const plan = {
    methodology: MISSION_PLAN_METHODOLOGY,
    kind: MISSION_KIND,
    objective: direction === 'increase'
      ? 'Revisar a dívida indexada ao CDI diante de aumento material estimado do serviço da dívida.'
      : 'Revisar a dívida indexada ao CDI diante de redução material estimada do serviço da dívida.',
    problem: {
      statement: `Choque declarado de ${ppBr(reading.alternative?.shock_pp)} p.p. no CDI altera em ${brl(impact)} as parcelas estimadas no horizonte.`,
      direction
    },
    facts: {
      as_of: reading.as_of,
      cutoff: reading.cutoff,
      baseline_annual_di_pct: reading.baseline?.annual_di_pct ?? null,
      baseline_window: reading.baseline ? { from: reading.baseline.window_from, to: reading.baseline.window_to, business_days: reading.baseline.window_business_days, lag_business_days: reading.baseline.reference_lag_business_days ?? 0 } : null,
      source: 'BCB SGS 12 (CDI), capturas conhecidas até o corte',
      eligible_outstanding_brl: coverage.eligible_outstanding_brl ?? null,
      di_registered_outstanding_brl: coverage.di_registered_outstanding_brl ?? null,
      exposures: { eligible: Number(counts.eligible ?? 0), incomplete, excluded }
    },
    assumptions: [
      'CDI constante no horizonte (taxa de referência observada)',
      `choque paralelo declarado de ${ppBr(reading.alternative?.shock_pp)} p.p.`,
      'cronograma, carência e calendário declarados por exposição',
      'saldo registrado usado como principal'
    ],
    estimates: {
      delta_installments: money(impact),
      delta_interest: reading.totals?.delta_interest ?? null,
      horizon_months: reading.totals?.horizon_months ?? null,
      labels: { realized: null, premise_dependent_estimate: true }
    },
    inference: `A diferença estimada, em valor absoluto (${brl(magnitude)}), alcança o limite de materialidade de ${brl(threshold)} declarado (${thresholdSource.trim()}).`,
    materiality: { threshold_amount: money(threshold), threshold_source: thresholdSource.trim(), estimated_magnitude: money(magnitude), material: true },
    confidence,
    missing_information: missingInformation,
    alternatives: [
      {
        key: 'no_action',
        description: 'Não agir agora e manter o monitoramento.',
        benefits: ['sem custo operacional imediato'],
        costs: ['exposição estimada permanece sem revisão'],
        risks: ['efeito no serviço da dívida segue sem dono'],
        executable: false
      },
      {
        key: 'internal_review_task',
        description: 'Criar tarefa interna de revisão da dívida DI na entidade, com vínculo a esta missão.',
        benefits: ['revisão com responsável e trilha', 'nenhuma movimentação financeira'],
        costs: ['tempo da equipe de tesouraria'],
        risks: ['a revisão em si continua humana e pode concluir por não agir'],
        executable: true
      },
      {
        key: 'refinancing_analysis',
        description: 'Preparar análise de refinanciamento ou hedge (fora desta entrega; decisão humana).',
        benefits: ['pode reduzir a sensibilidade ao CDI'],
        costs: ['custos de transação não estimados'],
        risks: ['sem metodologia de economia; não há proposta de instituição'],
        executable: false
      }
    ],
    proposal: {
      alternative: 'internal_review_task',
      rationale: 'Única ação reversível e interna: dá dono e prazo à revisão sem decidir nada financeiro.',
      decision: 'pending_human_approval'
    },
    action: {
      type: MISSION_ACTION,
      task_title: `Revisar dívida DI: impacto estimado de ${brl(impact)} (corte ${dayBr(reading.as_of)})`.slice(0, 200),
      limits: { max_effects: 1, external_effects: false, financial_movement: false }
    },
    invalidated_if: [
      'a leitura recalculada no servidor muda (saldos, contratos, CDI observado, cobertura)',
      'a aprovação expira ou é revogada',
      'o plano aprovado difere do plano em execução'
    ],
    required_permissions: { propose: ['admin', 'finance_manager', 'analyst'], approve: ['admin', 'finance_manager'], execute: ['admin', 'finance_manager'], segregation: 'aprovador diferente de quem propôs' }
  };
  return {
    ok: true,
    plan,
    fingerprint: readingFingerprint(reading),
    materiality: plan.materiality
  };
}
