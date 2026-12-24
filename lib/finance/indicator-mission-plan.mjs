// Missão econômica nascida de um acontecimento (ARA-43): dólar, IPCA ou CDI mudou, a cadeia até a dívida foi calculada e a
// diferença alcança o limite declarado pela empresa.
//
// Pura e determinística. Usa o mesmo contrato de plano e a mesma única ação da missão de juros (economic-mission-plan.mjs): criar uma
// tarefa interna de revisão, depois da aprovação de outra pessoa. A entrada é a cadeia recalculada no servidor
// (`economic-transmission-v1`), nunca um valor vindo da tela.
//   * A materialidade é medida nas parcelas. Sem parcela no horizonte, no saldo convertido, e o plano diz qual das duas. Nunca na soma.
//   * Vínculo indireto (Meta Selic) não tem valor e não vira missão.
//   * Operação fora do cálculo é contada e declarada, não vira zero.
import { createHash } from 'node:crypto';
import { canonical, MISSION_ACTION, MISSION_KIND, MISSION_PLAN_METHODOLOGY } from './economic-mission-plan.mjs';
import { eventHeadline, HYPOTHESIS } from './economic-event-copy.mjs';
import { TRANSMISSION_METHODOLOGY } from './impact-transmission.mjs';
import { gapText } from './impact-transmission-copy.mjs';

const DEBT = Object.freeze({ fx: 'dívida em dólar', ipca: 'dívida indexada ao IPCA', cdi: 'dívida indexada ao CDI' });
const HEDGE = Object.freeze({ fx: 'pode reduzir a sensibilidade ao dólar', ipca: 'pode reduzir a sensibilidade ao IPCA', cdi: 'pode reduzir a sensibilidade ao CDI' });
const MONEY = /^-?\d{1,16}\.\d{2}$/;
const cents = (text) => {
  if (typeof text !== 'string' || !MONEY.test(text)) return null;
  const negative = text.startsWith('-'), [whole, fraction] = text.replace('-', '').split('.');
  const value = BigInt(whole) * 100n + BigInt(fraction);
  return negative ? -value : value;
};
const abs = (value) => (value < 0n ? -value : value);
const money = (value) => `${value < 0n ? '-' : ''}${abs(value) / 100n}.${String(abs(value) % 100n).padStart(2, '0')}`;
const brl = (value) => `${value < 0n ? '-' : ''}R$ ${String(abs(value) / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(abs(value) % 100n).padStart(2, '0')}`;
const plain = (text) => text.replace(/\u00a0/g, ' ');
const dayBr = (iso) => iso.split('-').reverse().join('/');

/** O que, se mudar, muda a decisão: a leitura do indicador, as operações com contrato e saldo, e a diferença calculada. Sem instantes de coleta. */
export function transmissionFingerprint(t, { organizationId, entityId, asOf }) {
  const point = (p) => (p ? { value: p.value, date: p.date ?? null, from: p.from ?? null, through: p.through ?? null } : null);
  return createHash('sha256').update(canonical({
    methodology: t.methodology, organization_id: organizationId, legal_entity_id: entityId, as_of: asOf,
    event: { id: t.event.id, before: point(t.event.before), after: point(t.event.after), trailing: t.event.trailing ? { before: point(t.event.trailing.before), after: point(t.event.trailing.after) } : null },
    flow: { total: t.flow.total, stock: t.flow.stock, horizon_months: t.flow.horizon_months ?? null, months: t.flow.months, hypothesis: t.flow.hypothesis ?? null, not_counted: t.flow.not_counted ?? null },
    operations: t.operations.map((o) => ({ facility_id: o.facility_id, link: o.link, contract_id: o.contract_id, contract_basis: o.contract_basis, contract_version: o.contract_version, currency: o.currency,
      outstanding: o.outstanding, balance_as_of: o.balance_as_of, flow: o.flow, stock: o.stock, reason: o.reason })).sort((a, b) => a.facility_id.localeCompare(b.facility_id))
  })).digest('hex');
}

/**
 * @param {{ transmission:object, organizationId:string, entityId:string, asOf:string, thresholdAmount:string, thresholdSource:string }} input
 * @returns {{ok:false, reason:string, detail?:object} | {ok:true, plan:object, fingerprint:string, materiality:object}}
 */
export function planIndicatorMission({ transmission: t, organizationId, entityId, asOf, thresholdAmount, thresholdSource } = {}) {
  if (!organizationId || !entityId || !/^\d{4}-\d{2}-\d{2}$/.test(asOf ?? '') || t?.methodology !== TRANSMISSION_METHODOLOGY) return { ok: false, reason: 'reading_unavailable_or_out_of_scope' };
  const threshold = cents(thresholdAmount), sourceText = typeof thresholdSource === 'string' ? thresholdSource.trim() : '';
  if (threshold === null || threshold <= 0n || sourceText.length < 3 || thresholdSource.length > 300) return { ok: false, reason: 'materiality_invalid' };
  const { event, flow } = t, indicator = event?.kind;
  if (!DEBT[indicator] || event.state !== 'changed' || flow.status !== 'calculated') return { ok: false, reason: 'insufficient_data', detail: { calculation_status: flow?.status ?? null, calculation_reason: flow?.reason ?? null } };
  const installments = cents(flow.total), balance = cents(flow.stock);
  const basis = installments !== null && installments !== 0n ? 'installments' : balance !== null ? 'balance' : 'installments';
  const impact = basis === 'installments' ? installments : balance;
  if (impact === null) return { ok: false, reason: 'insufficient_data', detail: { calculation_status: 'calculated', calculation_reason: 'totals_unavailable' } };
  const magnitude = abs(impact);
  if (magnitude < threshold) return { ok: false, reason: 'below_materiality', detail: { estimated_delta: money(impact), measured_in: basis, threshold_amount: money(threshold) } };

  const direct = t.operations.filter((o) => o.link === 'direct');
  const counted = direct.filter((o) => o.flow !== null || o.stock !== null).length, incomplete = direct.length - counted;
  const unproven = direct.filter((o) => o.contract_basis !== 'contract').length;
  const undetermined = (t.undetermined?.length ?? 0) + (t.unsupported?.length ?? 0);
  // Confiança por regra, não por modelo: tudo calculado, todo vínculo no contrato e nenhuma operação em dúvida.
  const confidence = !incomplete && !unproven && !undetermined ? 'moderate' : 'low';
  const where = basis === 'installments' ? `nas parcelas${flow.horizon_months ? ` dos próximos ${flow.horizon_months} meses` : ' até o vencimento'}` : 'no saldo convertido a reais';
  const headline = plain(eventHeadline(event)), debt = DEBT[indicator];
  const plan = {
    methodology: MISSION_PLAN_METHODOLOGY,
    kind: MISSION_KIND,
    objective: `Revisar a ${debt} diante de ${impact > 0n ? 'aumento' : 'redução'} material estimad${impact > 0n ? 'o' : 'a'} ${basis === 'installments' ? 'das parcelas' : 'do saldo em reais'}.`,
    problem: { statement: `${headline}. A diferença estimada é de ${brl(impact)} ${where}.`, direction: impact > 0n ? 'increase' : 'decrease' },
    facts: {
      as_of: asOf, indicator, event_id: event.id, headline,
      before: event.before ? { value: event.before.value, date: event.before.date } : null, after: { value: event.after.value, date: event.after.date },
      ...(event.trailing ? { trailing: { before: event.trailing.before, after: event.trailing.after } } : {}),
      source: `Banco Central do Brasil, série ${event.source.series}, capturas conhecidas até o corte`,
      operations: direct.slice(0, 40).map((o) => ({ facility_id: o.facility_id, name: o.name, contract_version: o.contract_version, currency: o.currency, outstanding: o.outstanding, installments_delta: o.flow, balance_delta: o.stock })),
      exposures: { eligible: counted, incomplete, excluded: undetermined }
    },
    assumptions: [HYPOTHESIS[flow.hypothesis] ?? 'Hipótese não declarada pelo motor.', 'O saldo e o cronograma são os registrados na data de corte.'],
    estimates: { delta_installments: flow.total ?? null, delta_balance: flow.stock ?? null, delta_interest: null, horizon_months: flow.horizon_months ?? null, months: (flow.months ?? []).slice(0, 120),
      measured_in: basis, labels: { realized: null, premise_dependent_estimate: true, never_add_stock_and_flow: true } },
    inference: `A diferença estimada ${where}, em valor absoluto (${brl(magnitude)}), alcança o limite de materialidade de ${brl(threshold)} declarado (${sourceText}).`,
    materiality: { threshold_amount: money(threshold), threshold_source: sourceText, estimated_magnitude: money(magnitude), measured_in: basis, material: true },
    confidence,
    missing_information: [...new Set([...(t.gaps ?? []).map((gap) => plain(gapText(gap).text)), 'Impacto de caixa não calculado.'])].slice(0, 12),
    alternatives: [
      { key: 'no_action', description: 'Não agir agora e manter o acompanhamento.', benefits: ['sem custo operacional imediato'], costs: ['exposição estimada permanece sem revisão'], risks: ['efeito na dívida segue sem dono'], executable: false },
      { key: 'internal_review_task', description: `Criar tarefa interna de revisão da ${debt} na entidade, com vínculo a esta missão.`, benefits: ['revisão com responsável e trilha', 'nenhuma movimentação financeira'],
        costs: ['tempo da equipe de tesouraria'], risks: ['a revisão em si continua humana e pode concluir por não agir'], executable: true },
      { key: 'refinancing_analysis', description: 'Preparar análise de refinanciamento ou proteção (fora desta entrega; decisão humana).', benefits: [HEDGE[indicator]], costs: ['custos de transação não estimados'],
        risks: ['sem metodologia de economia; não há proposta de instituição'], executable: false }
    ],
    proposal: { alternative: 'internal_review_task', rationale: 'Única ação reversível e interna: dá dono e prazo à revisão sem decidir nada financeiro.', decision: 'pending_human_approval' },
    action: { type: MISSION_ACTION, task_title: `Revisar ${debt}: diferença estimada de ${brl(impact)} (corte ${dayBr(asOf)})`.slice(0, 200), limits: { max_effects: 1, external_effects: false, financial_movement: false } },
    invalidated_if: ['a leitura recalculada no servidor muda (saldos, contratos, cotação ou índice publicado)', 'a aprovação expira ou é revogada', 'o plano aprovado difere do plano em execução'],
    required_permissions: { propose: ['admin', 'finance_manager', 'analyst'], approve: ['admin', 'finance_manager'], execute: ['admin', 'finance_manager'], segregation: 'aprovador diferente de quem propôs' }
  };
  return { ok: true, plan, fingerprint: transmissionFingerprint(t, { organizationId, entityId, asOf }), materiality: plan.materiality };
}
