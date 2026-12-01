// Cenário comum de crédito: compara propostas de crédito sob o MESMO valor e
// prazo informados pela empresa, usando a taxa mensal e as tarifas que cada
// instituição declarou. É cálculo factual, com as mesmas recusas do motor
// (`estimateCreditTotalCost`): indexado, SAC/bullet, carência e moeda não-BRL
// devolvem o motivo no lugar do número.
//
// Não recomenda instituição, não ordena e não destaca "melhor" proposta. A
// diferença entre a maior e a menor estimativa é informada como fato, com
// premissas explícitas.

import { estimateCreditTotalCost, proposalFields } from './products.mjs';
import { normalizedCell, proposalCurrency } from './comparison-context.mjs';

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

const MAX_AMOUNT = 1e12;
const MAX_TERM_MONTHS = 600;
// Campos que a fórmula exige. Ausência é reportada como ausência, nunca como zero.
const REQUIRED_TERMS = Object.freeze(['interest_rate_month', 'index', 'amortization', 'grace_months', 'fees_amount']);

/** Valida um cenário digitado. Devolve o valor normalizado ou o motivo. */
export function validateCommonScenario(input = {}) {
  const amount = typeof input.amount === 'string' ? Number(input.amount.replace(',', '.')) : input.amount;
  const term = typeof input.term === 'string' ? Number(input.term) : input.term;
  const label = String(input.label ?? '').trim().slice(0, 80) || 'Cenário';
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
    return { ok: false, reason: `Informe um valor entre 0,01 e ${MAX_AMOUNT.toLocaleString('pt-BR')} no cenário "${label}".` };
  }
  if (!Number.isInteger(term) || term < 1 || term > MAX_TERM_MONTHS) {
    return { ok: false, reason: `Informe um prazo inteiro de 1 a ${MAX_TERM_MONTHS} meses no cenário "${label}".` };
  }
  return { ok: true, value: { label, amount: Math.round(amount * 100) / 100, term } };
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
  const columns = list.map((proposal) => ({
    id: String(proposal.id),
    provider_name: proposal.provider_name || proposal.terms?.institution || 'Instituição',
    currency: proposalCurrency(proposal)
  }));

  const results = scenarios.map((raw) => {
    const checked = validateCommonScenario(raw);
    if (!checked.ok) throw new Error(checked.reason);
    const { label, amount, term } = checked.value;
    const rows = list.map((proposal, index) => {
      const terms = proposal.terms || {};
      const base = { proposal_id: columns[index].id, provider_name: columns[index].provider_name };
      if (columns[index].currency !== 'BRL') {
        return { ...base, estimate: false, reason: 'Estimativa não calculável: a metodologia atual utiliza BRL; nenhuma conversão foi aplicada.' };
      }
      const missing = REQUIRED_TERMS.filter((key) => normalizedCell(fields.get(key), terms[key]).state !== 'present');
      if (missing.length) {
        const names = missing.map((key) => fields.get(key)?.label || key).join(', ');
        return { ...base, estimate: false, reason: `Estimativa não calculável: falta informar ${names}. Ausência não é zero.` };
      }
      const result = estimateCreditTotalCost({ ...terms, offered_amount: amount, term_months: term });
      if (!result.estimate) return { ...base, estimate: false, reason: result.reason };
      return {
        ...base,
        estimate: true,
        interest_rate_month: Number(terms.interest_rate_month),
        installment: result.installment,
        total_cost: result.total_cost,
        formula: result.formula,
        declared_cet_year: result.declared_cet_year
      };
    });
    const totals = rows.filter((row) => row.estimate).map((row) => row.total_cost);
    // Diferença entre a maior e a menor estimativa calculáveis: fato, sem rótulo de vencedora.
    const spread = totals.length >= 2
      ? { min: Math.min(...totals), max: Math.max(...totals), difference: cents(Math.max(...totals) - Math.min(...totals)) }
      : null;
    return { label, offered_amount: amount, term_months: term, rows, spread, estimable_count: totals.length };
  });

  return { product: 'credit', notice: COMMON_SCENARIO_NOTICE, assumptions: [...COMMON_SCENARIO_ASSUMPTIONS], columns, scenarios: results };
}
