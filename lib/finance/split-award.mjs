// Contratação fracionada (split award): distribuição factual de uma demanda
// financeira entre propostas escolhidas pela empresa.
//
// Modelo: alocação parcial por proposta, dentro da mesma RFQ. Cada linha
// continua sendo UMA proposta, decidida por UMA decisão, como no modelo atual;
// não há lote formal neste incremento. Ver docs/FINANCIAL_SPLIT_AWARD.md.
//
// Regras deste módulo:
// - Nada é distribuído automaticamente: a empresa escolhe propostas e valores.
// - Alocação nunca supera a demanda nem a disponibilidade declarada (offered_amount).
// - Valores são em centavos; fração abaixo de um centavo é recusada, não arredondada.
// - Não há taxa média nem CET de alocação. Só o custo total estimado, somado
//   linha a linha, e apenas quando todas as linhas são calculáveis.

import { moneyInput } from './money-input.mjs';
import { estimateCreditTotalCost, indexedRateReason, proposalFields } from './products.mjs';
import { presentable } from './amortization.mjs';
import { normalizedCell, proposalCurrency } from './comparison-context.mjs';

export const SPLIT_AWARD_NOTICE = 'Alocação conforme escolhida pela empresa. O Arandu não distribui valores automaticamente e não recomenda instituições.';
export const SPLIT_AWARD_TOTAL_NOTICE = 'Custo total estimado: soma dos custos de cada linha, cada uma com a taxa e o prazo declarados pela instituição. Não é CET nem custo equivalente da contratação.';
export const MAX_AWARD_LINES = 10;
const MIN_LINE = 0.01;
const MAX_AMOUNT = 1e12;
const ELIGIBLE_STATUSES = Object.freeze(['submitted', 'revised']);
const REQUIRED_TERMS = Object.freeze(['interest_rate_month', 'index', 'amortization', 'grace_months', 'fees_amount']);

const cents = (value) => Math.round(value * 100) / 100;

/** Converte um valor digitado em centavos exatos. null se inválido ou com mais de 2 casas. */
export function toCents(input) {
  // Texto segue o formato brasileiro (1.234,56 e 400.000); "1234.56", como o servidor grava, também vale.
  const raw = typeof input === 'string' ? moneyInput(input) : input;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const scaled = raw * 100;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-6) return null; // mais de 2 casas decimais: recusar, não arredondar
  const value = rounded / 100;
  return value < MIN_LINE || value > MAX_AMOUNT ? null : value;
}

/**
 * @param {{amount:number|string, currency?:string}} demand
 * @param {Array<{proposal_id:string, amount:number|string, min_amount?:number|string}>} lines
 * @param {Array<{id:string, provider_key?:string, provider_name?:string, status?:string, origin?:string, currency?:string, terms?:object}>} proposals
 */
export function splitAward(demand, lines, proposals) {
  const issues = [];
  const demandAmount = toCents(demand?.amount);
  const demandCurrency = demand?.currency || 'BRL';
  if (demandAmount === null) issues.push({ code: 'demand_invalid', message: 'A demanda precisa de um valor de R$ 0,01 a R$ 1 trilhão, com até 2 casas decimais.' });
  const list = Array.isArray(lines) ? lines : [];
  if (!list.length) issues.push({ code: 'no_lines', message: 'Informe ao menos uma instituição e o valor alocado.' });
  if (list.length > MAX_AWARD_LINES) issues.push({ code: 'too_many_lines', message: `Limite de ${MAX_AWARD_LINES} instituições por contratação.` });

  const byId = new Map((Array.isArray(proposals) ? proposals : []).map((p) => [String(p.id), p]));
  const seen = new Set();
  const computed = [];
  for (const [index, line] of list.entries()) {
    const id = String(line?.proposal_id ?? '');
    const proposal = byId.get(id);
    const amount = toCents(line?.amount);
    const base = { proposal_id: id, index };
    if (!proposal) { issues.push({ ...base, code: 'proposal_not_found', message: 'Proposta não encontrada nesta solicitação.' }); computed.push({ ...base, amount: null }); continue; }
    if (seen.has(id)) issues.push({ ...base, code: 'duplicate_proposal', message: 'A mesma proposta aparece mais de uma vez.' });
    seen.add(id);
    if (amount === null) issues.push({ ...base, code: 'amount_invalid', message: 'Valor da linha inválido: mínimo R$ 0,01, até 2 casas decimais.' });
    if (!ELIGIBLE_STATUSES.includes(proposal.status)) issues.push({ ...base, code: 'proposal_not_eligible', message: 'Só propostas enviadas ou revisadas podem ser alocadas.' });
    const currency = proposalCurrency(proposal);
    if (currency === null) issues.push({ ...base, code: 'currency_unknown', message: 'A instituição não declarou a moeda desta proposta.' });
    else if (currency !== demandCurrency) issues.push({ ...base, code: 'currency_mismatch', message: `Moeda ${currency} diferente da demanda (${demandCurrency}); nenhuma conversão é feita.` });

    const offered = toCents(proposal.terms?.offered_amount);
    if (amount !== null) {
      if (offered === null) issues.push({ ...base, code: 'availability_unknown', message: 'Disponibilidade não declarada pela instituição: não é possível confirmar o valor alocado.' });
      else if (amount > offered) issues.push({ ...base, code: 'exceeds_availability', message: 'Valor alocado acima do valor ofertado pela instituição.' });
      const min = toCents(line?.min_amount) ?? toCents(proposal.terms?.min_award_amount);
      if (min !== null && amount < min) issues.push({ ...base, code: 'below_minimum', message: 'Valor alocado abaixo do mínimo da instituição.' });
      const max = toCents(proposal.terms?.max_award_amount);
      if (max !== null && amount > max) issues.push({ ...base, code: 'above_maximum', message: 'Valor alocado acima do máximo declarado pela instituição.' });
    }
    computed.push({ ...base, proposal, amount, currency, offered });
  }

  const valid = computed.filter((row) => row.amount !== null && row.proposal);
  const allocated = cents(valid.reduce((sum, row) => sum + row.amount, 0));
  if (demandAmount !== null && allocated > demandAmount) {
    issues.push({ code: 'exceeds_demand', message: 'O total alocado ultrapassa a demanda. Reduza uma das linhas.' });
  }
  const unallocated = demandAmount === null ? null : cents(demandAmount - allocated);

  const providerKey = (row) => row.proposal.provider_key || row.proposal.provider_id || String(row.proposal.provider_name || row.proposal.id);
  const byProvider = new Map();
  for (const row of valid) {
    const key = providerKey(row);
    const entry = byProvider.get(key) || { provider_key: key, provider_name: row.proposal.provider_name || 'Instituição', amount: 0 };
    entry.amount = cents(entry.amount + row.amount);
    byProvider.set(key, entry);
  }
  const concentration = [...byProvider.values()]
    .map((entry) => ({ ...entry, share_of_demand: demandAmount ? Math.round((entry.amount / demandAmount) * 10000) / 10000 : null,
      share_of_allocated: allocated ? Math.round((entry.amount / allocated) * 10000) / 10000 : null }))
    .sort((a, b) => b.amount - a.amount);

  const lineOut = valid.map((row) => ({
    proposal_id: row.proposal_id, provider_name: row.proposal.provider_name || 'Instituição',
    amount: row.amount, share_of_demand: demandAmount ? Math.round((row.amount / demandAmount) * 10000) / 10000 : null
  }));

  return {
    notice: SPLIT_AWARD_NOTICE,
    demand: { amount: demandAmount, currency: demandCurrency },
    allocated_amount: allocated,
    unallocated_amount: unallocated,
    complete: issues.length === 0 && unallocated === 0,
    split: byProvider.size > 1,
    issues,
    lines: lineOut,
    concentration,
    consolidated: consolidatedCost(valid, issues),
    // Decisão: nenhuma linha é "vencedora" nem recomendada pelo Arandu.
    recommendation: null
  };
}

function consolidatedCost(valid, issues) {
  // Só faz sentido com linhas de crédito calculáveis e sem outros problemas.
  if (!valid.length) return { estimable: false, total_cost: null, reason: 'Nenhuma linha válida para calcular.', weighted_rate: null };
  const fields = new Map(proposalFields('credit').map((field) => [field.key, field]));
  const perLine = valid.map((row) => {
    const terms = row.proposal.terms || {};
    if (row.currency !== 'BRL') return { proposal_id: row.proposal_id, estimate: false, reason: 'Moeda não-BRL: nenhuma conversão foi aplicada.' };
    // Primeiro motivo dito: preencher a taxa mensal não tornaria uma oferta indexada calculável.
    const indexed = indexedRateReason(terms);
    if (indexed) return { proposal_id: row.proposal_id, estimate: false, reason: indexed };
    const missing = REQUIRED_TERMS.filter((key) => normalizedCell(fields.get(key), terms[key]).state !== 'present');
    if (missing.length) return { proposal_id: row.proposal_id, estimate: false, reason: 'Condições incompletas: ausência não é zero.' };
    const result = estimateCreditTotalCost({ ...terms, offered_amount: row.amount, term_months: terms.term_months });
    if (!result.estimate) return { proposal_id: row.proposal_id, estimate: false, reason: result.reason };
    return { proposal_id: row.proposal_id, estimate: true, installment: result.installment, total_cost: result.total_cost };
  });
  const allEstimable = perLine.every((line) => line.estimate);
  const blocking = issues.length > 0;
  if (!allEstimable || blocking) {
    return { estimable: false, total_cost: null, per_line: perLine, weighted_rate: null,
      reason: blocking ? 'Resolva os problemas da alocação antes de consolidar o custo.' : 'Nem todas as linhas são calculáveis; o total não é apresentado parcialmente.',
      total_notice: SPLIT_AWARD_TOTAL_NOTICE };
  }
  // Soma em centavos inteiros (cada linha já é exata em centavos); recusa se o total não cabe em reais exatos.
  const totalCents = perLine.reduce((sum, line) => sum + Math.round(line.total_cost * 100), 0);
  const total = Number.isSafeInteger(totalCents) ? presentable(BigInt(totalCents)) : null;
  if (total === null) {
    return { estimable: false, total_cost: null, per_line: perLine, weighted_rate: null,
      reason: 'O total consolidado excede a precisão de centavos exatos em reais; nenhum total é apresentado.', total_notice: SPLIT_AWARD_TOTAL_NOTICE };
  }
  return { estimable: true, total_cost: total, per_line: perLine, weighted_rate: null,
    weighted_rate_reason: 'Taxa média não é apresentada: não equivale a CET nem a custo total da contratação.',
    total_notice: SPLIT_AWARD_TOTAL_NOTICE };
}
