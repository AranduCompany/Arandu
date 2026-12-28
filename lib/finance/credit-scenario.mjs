// Cenário comum de crédito: compara propostas de crédito sob o MESMO valor e
// prazo informados pela empresa, usando a taxa mensal e as tarifas que cada
// instituição declarou. É cálculo factual, com as mesmas recusas do motor
// (`estimateCreditTotalCost`): indexado, SAC/bullet, carência e moeda não-BRL
// devolvem o motivo no lugar do número.
//
// Não recomenda instituição, não ordena e não destaca "melhor" proposta. A
// diferença entre a maior e a menor estimativa é informada como fato, com
// premissas explícitas.

import { estimateCreditTotalCost, indexedRateReason, proposalFields } from './products.mjs';
import { buildAmortizationSchedule } from './amortization.mjs';
import { normalizedCell, proposalCurrency } from './comparison-context.mjs';
import { moneyInput } from './money-input.mjs';

export const COMMON_SCENARIO_NOTICE = 'Cálculo factual sob o mesmo valor e prazo para todas as propostas, com a taxa mensal e as tarifas que cada instituição declarou. O Arandu não recomenda instituições nem ordena as propostas.';
export const COMMON_SCENARIO_ASSUMPTIONS = Object.freeze([
  'valor e prazo do cenário comum, iguais para todas as propostas',
  'taxa mensal declarada por cada instituição, mantida no cenário',
  'tarifas declaradas por cada instituição',
  'taxa pré-fixada',
  'amortização PRICE',
  'sem carência',
  'sem tributos adicionais'
]);
export const MAX_COMMON_SCENARIOS = 5;
export const MAX_COMMON_PROPOSALS = 50;

const MIN_AMOUNT = 0.01;
const MAX_AMOUNT = 1e12;
const MAX_TERM_MONTHS = 600;
// Campos que a fórmula exige. Ausência é reportada como ausência, nunca como zero.
const REQUIRED_TERMS = Object.freeze(['interest_rate_month', 'index', 'amortization', 'grace_months', 'fees_amount']);

/** Valida um cenário digitado. Devolve o valor normalizado ou o motivo. */
export function validateCommonScenario(input = {}) {
  const raw = typeof input.amount === 'string' ? moneyInput(input.amount) : input.amount;
  const term = typeof input.term === 'string' ? Number(input.term) : input.term;
  const label = String(input.label ?? '').trim().slice(0, 80) || 'Cenário';
  // O mínimo vale DEPOIS do arredondamento para centavos: 0,001 viraria 0 e
  // seria aceito como se fosse um valor válido.
  const amount = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw * 100) / 100 : NaN;
  if (!Number.isFinite(amount) || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
    return { ok: false, reason: `Informe um valor entre R$ 0,01 e R$ ${MAX_AMOUNT.toLocaleString('pt-BR')} no cenário "${label}".` };
  }
  if (!Number.isInteger(term) || term < 1 || term > MAX_TERM_MONTHS) {
    return { ok: false, reason: `Informe um prazo inteiro de 1 a ${MAX_TERM_MONTHS} meses no cenário "${label}".` };
  }
  if (input.graceMonths === undefined || input.graceMonths === '' || input.graceMonths === '0' || input.graceMonths === 0) return { ok: true, value: { label, amount, term } };
  const graceMonths = typeof input.graceMonths === 'string' ? Number(input.graceMonths) : input.graceMonths;
  if (!Number.isInteger(graceMonths) || graceMonths < 1 || graceMonths >= term) return { ok: false, reason: `Informe carência inteira menor que o prazo total no cenário "${label}".` };
  return { ok: true, value: { label, amount, term, graceMonths } };
}

const cents = (value) => Math.round(value * 100) / 100;

/**
 * @param {string} product  só 'credit' tem cenário comum.
 * @param {Array<{id:string, provider_name?:string, currency?:string, terms:object}>} proposals
 * @param {Array<{label?:string, amount:number|string, term:number|string}>} scenarios
 * @returns {{product:string, notice:string, assumptions:string[], scenarios:Array}}
 * @throws {Error} com mensagem em português quando a entrada não é válida.
 */
export function commonCreditScenarios(product, proposals, scenarios) {
  if (product !== 'credit') throw new Error('O cenário comum está disponível apenas para propostas de crédito.');
  const list = Array.isArray(proposals) ? proposals : [];
  if (list.length > MAX_COMMON_PROPOSALS) throw new Error(`Há propostas demais para o cenário comum (limite de ${MAX_COMMON_PROPOSALS}).`);
  if (!Array.isArray(scenarios) || scenarios.length < 1 || scenarios.length > MAX_COMMON_SCENARIOS) {
    throw new Error(`Informe de 1 a ${MAX_COMMON_SCENARIOS} cenários.`);
  }
  const fields = new Map(proposalFields('credit').map((field) => [field.key, field]));
  // proposalCurrency lê origin e currency do objeto recebido: a chamada deve
  // receber a proposta inteira, nunca uma reconstrução que descarte origin.
  const columns = list.map((proposal) => ({
    id: String(proposal.id),
    provider_name: proposal.provider_name || proposal.terms?.institution || 'Instituição',
    currency: proposalCurrency(proposal)
  }));

  const results = scenarios.map((raw) => {
    const checked = validateCommonScenario(raw);
    if (!checked.ok) throw new Error(checked.reason);
    const { label, amount, term, graceMonths } = checked.value;
    const rows = list.map((proposal, index) => {
      const terms = proposal.terms || {};
      const base = { proposal_id: columns[index].id, provider_name: columns[index].provider_name };
      // Moeda ausente em proposta registrada externamente não é BRL por suposição.
      if (columns[index].currency === null) {
        return { ...base, estimate: false, reason: 'Estimativa não calculável: a instituição não declarou a moeda desta proposta; nenhuma moeda foi assumida.' };
      }
      if (columns[index].currency !== 'BRL') {
        return { ...base, estimate: false, reason: 'Estimativa não calculável: a metodologia atual utiliza BRL; nenhuma conversão foi aplicada.' };
      }
      const indexed = indexedRateReason(terms);
      if (indexed) return { ...base, estimate: false, reason: indexed };
      const missing = REQUIRED_TERMS.filter((key) => normalizedCell(fields.get(key), terms[key]).state !== 'present');
      if (missing.length) {
        const names = missing.map((key) => fields.get(key)?.label || key).join(', ');
        return { ...base, estimate: false, reason: `Estimativa não calculável: falta informar ${names}. Ausência não é zero.` };
      }
      // Carência é uma hipótese comum escolhida explicitamente, não condição da oferta.
      // Validamos primeiro a carência declarada para nunca transformar ausência ou valor inválido em zero.
      const declaredGrace = Number(terms.grace_months);
      if (graceMonths && (!Number.isInteger(declaredGrace) || declaredGrace < 0 || declaredGrace > 120)) return { ...base, estimate: false, reason: 'Estimativa não calculável: carência declarada inválida.' };
      const result = estimateCreditTotalCost({ ...terms, ...(graceMonths ? { grace_months: 0 } : {}), offered_amount: amount, term_months: term });
      if (!result.estimate) return { ...base, estimate: false, reason: result.reason };
      if (graceMonths) {
        const grace = { type: 'principal_interest_paid', months: graceMonths };
        const schedule = buildAmortizationSchedule({ system: result.system, principal: amount, monthlyRatePct: Number(terms.interest_rate_month), termMonths: term, feesAmount: Number(terms.fees_amount), grace });
        if (!schedule.ok) return { ...base, estimate: false, reason: schedule.reason };
        return { ...base, estimate: true, interest_rate_month: Number(terms.interest_rate_month), system: result.system,
          installment: schedule.first_installment, last_installment: schedule.last_installment,
          total_interest: schedule.totals.interest, total_cost: schedule.totals.total_cost, formula: schedule.formula,
          declared_cet_year: result.declared_cet_year, inputs: { ...result.inputs, grace }, declared_grace_months: declaredGrace };
      }
      return {
        ...base,
        estimate: true,
        interest_rate_month: Number(terms.interest_rate_month),
        system: result.system,
        installment: result.installment,
        last_installment: result.last_installment,
        total_interest: result.total_interest,
        total_cost: result.total_cost,
        formula: result.formula,
        declared_cet_year: result.declared_cet_year,
        // Entradas usadas no cálculo: a interface monta o cronograma a partir delas.
        inputs: result.inputs
      };
    });
    const totals = rows.filter((row) => row.estimate).map((row) => row.total_cost);
    // Diferença entre a maior e a menor estimativa calculáveis: fato, sem rótulo de vencedora.
    const spread = totals.length >= 2
      ? { min: Math.min(...totals), max: Math.max(...totals), difference: cents(Math.max(...totals) - Math.min(...totals)) }
      : null;
    return { label, offered_amount: amount, term_months: term, ...(graceMonths ? { grace_months: graceMonths } : {}), rows, spread, estimable_count: totals.length };
  });

  return { product: 'credit', notice: COMMON_SCENARIO_NOTICE, assumptions: COMMON_SCENARIO_ASSUMPTIONS.filter(item => item !== 'sem carência' && item !== 'amortização PRICE').concat('carência conforme cenário informado; juros pagos quando houver carência', 'amortização declarada por cada instituição'), columns, scenarios: results };
}

/**
 * Propostas que entram no cenário comum: as do portal e as externas que podem
 * ser decididas, com o objeto inteiro (origin e currency preservados). Sem
 * duplicar por id. Recebe a RFQ já carregada pela interface.
 */
export function scenarioProposalsFor(rfq) {
  const portal = Array.isArray(rfq?.proposals) ? rfq.proposals : [];
  const external = Array.isArray(rfq?.external_decision_alternatives) ? rfq.external_decision_alternatives : [];
  const seen = new Set();
  const out = [];
  for (const proposal of [...portal, ...external]) {
    const key = String(proposal?.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(proposal);
  }
  return out;
}
