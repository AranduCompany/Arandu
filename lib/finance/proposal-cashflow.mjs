// Parcelas de uma proposta de crédito em datas (ARA-51): quanto entraria e quando cada pagamento sairia, para o plano de caixa.
//
// Pura e determinística. Não tem motor próprio: prefixado usa amortization.mjs; CDI usa indexed-credit.mjs e IPCA usa
// ipca-indexed-credit.mjs, os mesmos da carteira, com a taxa anual do índice informada pelo chamador e mantida constante. O que a instituição não declarou não é presumido: falta de valor,
// taxa, prazo ou sistema recusa a conta e diz qual dado falta. Tarifa não declarada fica `null`, nunca zero.
//
// Carência: juros pagos todo mês e principal parado, a única modalidade que os motores calculam. O contrato pode dispor de outro
// modo, por isso a hipótese sai em `assumptions`. Nada aqui ordena, pontua ou recomenda proposta.
//
// IPCA: a proposta não diz a defasagem do índice nem a regra para inflação negativa. Com um IPCA anual constante em todo o prazo a
// defasagem não muda a conta; IPCA acumulado negativo é recusado, porque aí a regra que falta decidiria o resultado. O principal das
// parcelas já vem corrigido, e `correction` diz quanto dele é correção.
import { SCHEDULE_SYSTEMS, buildAmortizationSchedule } from './amortization.mjs';
import { nationalBankHolidaysBetween } from './brazil-bank-holidays.mjs';
import { simulateIndexedCredit } from './indexed-credit.mjs';
import { ipcaMoney, simulateIpcaCredit } from './ipca-indexed-credit.mjs';
import { proposalRate } from './proposal-rate.mjs';

export const PROPOSAL_CASHFLOW_METHODOLOGY = 'proposal-cashflow-v1';
const TERM_MAX = 120;
const cents = (value) => BigInt(value.toFixed(2).replace('.', ''));
const fail = (reason, missing = []) => ({ ok: false, reason, missing });
const number = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
const within = (value, min, max, integer = false) => value !== null && Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value));
const monthsAfter = (day, count) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + count, d)).toISOString().slice(0, 10); };
const decimal = (value) => String(Number(Number(value).toFixed(4)));

/** "CDI + 3,2%" é 100% do CDI mais o spread; "110% do CDI" é o percentual sem spread. `null` quando a proposta não define nenhum dos dois. */
function cdiRate(terms) {
  const percentage = number(terms.index_percentage), spread = number(terms.index_spread);
  if ((percentage === null && spread === null) || (percentage !== null && !within(percentage, 0.0001, 1000)) || (spread !== null && !within(spread, 0, 100))) return null;
  return { percentage: decimal(percentage ?? 100), annualSpreadPct: decimal(spread ?? 0) };
}

/** Rótulos do que a instituição precisa ter declarado, na ordem em que a pessoa confere. */
export const PROPOSAL_CASHFLOW_FIELDS = Object.freeze({ offered_amount: 'valor ofertado', term_months: 'prazo', index: 'indexador', interest_rate_month: 'taxa mensal', index_spread: 'spread sobre o CDI', real_rate: 'juros acima do IPCA', amortization: 'sistema de amortização', grace_months: 'carência' });

/** Recusa que depende só dos termos: serve para dizer, antes do cálculo, por que uma proposta não entra no plano. */
export function proposalCashflowProblem(terms = {}, currency = 'BRL') {
  if (currency !== 'BRL') return { reason: 'currency_unsupported', missing: [] };
  const index = terms.index || null;
  if (index && !['pre', 'cdi', 'ipca'].includes(index)) return { reason: 'index_unsupported', missing: [] };
  if (terms.amortization && !SCHEDULE_SYSTEMS.includes(terms.amortization)) return { reason: 'system_unsupported', missing: [] };
  const missing = [
    within(number(terms.offered_amount), 0.01, 1e12) ? null : 'offered_amount', within(number(terms.term_months), 1, 600, true) ? null : 'term_months', index ? null : 'index',
    index === 'pre' && !within(number(terms.interest_rate_month), 0, 1000) ? 'interest_rate_month' : null, index === 'cdi' && !cdiRate(terms) ? 'index_spread' : null,
    index === 'ipca' && !within(number(terms.index_spread), 0, 100) ? 'real_rate' : null,
    terms.amortization ? null : 'amortization', within(number(terms.grace_months), 0, 120, true) ? null : 'grace_months'
  ].filter(Boolean);
  if (missing.length) return { reason: 'terms_missing', missing };
  if (Number(terms.term_months) > TERM_MAX) return { reason: 'term_unsupported', missing: [] };
  if (Number(terms.grace_months) >= Number(terms.term_months)) return { reason: 'grace_invalid', missing: [] };
  if (terms.amortization === 'bullet' && Number(terms.grace_months) > 0) return { reason: 'grace_with_bullet', missing: [] };
  return null;
}

/**
 * O que a instituição ainda pode informar para a empresa calcular as parcelas, com o campo do formulário de cada dado.
 * Vazio quando nada falta ou quando a recusa não se resolve preenchendo (outro indexador, cronograma próprio).
 * @returns {{field:string, label:string}[]}
 */
export function proposalCashflowMissing(terms = {}) {
  const problem = proposalCashflowProblem(terms);
  return problem?.reason === 'terms_missing' ? problem.missing.map((key) => ({ field: key === 'real_rate' ? 'index_spread' : key, label: key === 'index_spread' ? 'percentual do CDI ou spread' : PROPOSAL_CASHFLOW_FIELDS[key] })) : [];
}
/** Pedido à própria instituição, antes do envio. Carência zero é resposta; em branco, não. */
export function proposalCompletionText(missing) {
  return `Sem ${list(missing.map((item) => item.label))}, a empresa não consegue calcular as parcelas desta proposta.${missing.some((item) => item.field === 'grace_months') ? ' Se não há carência, informe 0.' : ''}`;
}
/**
 * Pergunta pronta às instituições da solicitação, a partir do que falta nas propostas do portal; `null` quando nada falta.
 * Todas as convidadas leem a conversa, por isso o texto não diz qual proposta está incompleta nem quantas são.
 */
export function proposalDataRequest(proposals = []) {
  const labels = new Map(proposals.flatMap((row) => proposalCashflowMissing(row.terms ?? {})).map((item) => [item.field, item.label]));
  if (!labels.size) return null;
  return `Para calcularmos as parcelas, confira se a sua proposta informa: ${list([...labels.values()])}.${labels.has('grace_months') ? ' Se não há carência, informe 0.' : ''} Se faltar algum dado, envie uma nova versão da proposta.`;
}

/**
 * @param {{terms:object, currency?:string, receivedOn:string, annualDiPct?:string|null, annualIpcaPct?:string|null}} input `receivedOn`: dia do crédito na conta, de 1 a 28
 * @returns {{ok:true, methodology:string, received_on:string, gross:string, fees:string|null, correction?:string, payments:{due_on:string,principal:bigint,interest:bigint}[], assumptions:string[]}
 *   | {ok:false, reason:string, missing:string[]}} valores das parcelas em centavos
 */
export function proposalCashflow({ terms, currency = 'BRL', receivedOn, annualDiPct = null, annualIpcaPct = null } = {}) {
  const problem = proposalCashflowProblem(terms ?? {}, currency);
  if (problem) return { ok: false, ...problem };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn ?? '') || new Date(`${receivedOn}T00:00:00Z`).toISOString().slice(0, 10) !== receivedOn || Number(receivedOn.slice(8)) > 28) return fail('received_on_invalid');
  const principal = Math.round(Number(terms.offered_amount) * 100) / 100, term = Number(terms.term_months), grace = Number(terms.grace_months), system = terms.amortization;
  const fees = number(terms.fees_amount);
  if (fees !== null && !within(fees, 0, 1e12)) return fail('terms_missing', ['fees_amount']);
  let correction = 0n;
  const payments = [], push = (due_on, row) => payments.push({ due_on, principal: cents(row.amortization), interest: cents(row.interest_paid) });

  if (terms.index === 'pre') {
    const schedule = buildAmortizationSchedule({ system, principal, monthlyRatePct: Number(terms.interest_rate_month), termMonths: term, feesAmount: 0, ...(grace ? { grace: { type: 'principal_interest_paid', months: grace } } : {}) });
    if (!schedule.ok) return fail('engine_rejected');
    for (const row of schedule.rows) push(monthsAfter(receivedOn, row.period), row);
  } else if (terms.index === 'ipca') {
    if (annualIpcaPct === null) return fail('ipca_unavailable');
    if (Number(annualIpcaPct) < 0) return fail('ipca_negative');
    // Índice constante e não negativo: defasagem e regra de inflação negativa, que a proposta não declara, não mudam nenhuma parcela.
    const run = (balance, after, termMonths, system_) => simulateIpcaCredit({ balance: ipcaMoney(balance), firstPaymentCompetence: monthsAfter(receivedOn, after + 1).slice(0, 7), termMonths, system: system_,
      spreadPctYear: decimal(terms.index_spread), lagMonths: 0, negativeAllowed: false, assumption: { kind: 'annual_pct', value: annualIpcaPct } });
    if (system === 'bullet') {
      // Pagamento único: os juros de cada mês entram na dívida, como nos outros indexadores. A correção do principal sai do mesmo motor.
      const corrected = run(cents(principal), 0, term, 'bullet');
      if (!corrected.ok) return fail('engine_rejected');
      let debt = cents(principal);
      for (let k = 0; k < term; k += 1) {
        const month = run(debt, k, 1, 'bullet');
        if (!month.ok) return fail('engine_rejected');
        debt = month.totals.service_cents;
      }
      correction = corrected.totals.correction_cents;
      payments.push({ due_on: monthsAfter(receivedOn, term), principal: corrected.totals.principal_cents, interest: debt - corrected.totals.principal_cents });
    } else {
      const rows = [];
      if (grace) {
        // Na carência os juros reais são pagos e o principal, parado, continua sendo corrigido.
        const waiting = run(cents(principal), 0, grace + 1, 'bullet');
        if (!waiting.ok) return fail('engine_rejected');
        rows.push(...waiting.periods.slice(0, grace));
      }
      const rest = run(grace ? rows.at(-1).closing_cents : cents(principal), grace, term - grace, system);
      if (!rest.ok) return fail('engine_rejected');
      rows.push(...rest.periods);
      rows.forEach((row, index) => payments.push({ due_on: monthsAfter(receivedOn, index + 1), principal: row.principal_cents, interest: row.interest_cents }));
      correction = rows.reduce((sum, row) => sum + row.correction_cents, 0n);
    }
  } else {
    if (annualDiPct === null) return fail('cdi_unavailable');
    const run = (startDate, termMonths, system_) => simulateIndexedCredit({ startDate, termMonths, system: system_, principal, feesAmount: 0, mode: 'projection', annualDiPct: decimal(annualDiPct), ...cdiRate(terms),
      holidays: nationalBankHolidaysBetween(receivedOn, monthsAfter(receivedOn, term)), source: 'Proposta recebida; feriados bancários nacionais' });
    // Na carência cada mês é um crédito de um mês renovado pelo mesmo principal: só os juros saem do caixa.
    for (let k = 0; k < grace; k += 1) {
      const month = run(monthsAfter(receivedOn, k), 1, 'bullet');
      if (!month.ok) return fail('engine_rejected');
      push(month.periods[0].end, { amortization: 0, interest_paid: month.schedule.rows[0].interest_paid });
    }
    const rest = run(monthsAfter(receivedOn, grace), term - grace, system);
    if (!rest.ok) return fail('engine_rejected');
    rest.schedule.rows.forEach((row, index) => push(rest.periods[index].end, row));
  }
  // O principal pago, sem a correção, precisa fechar com o valor ofertado; sem isso o plano mostraria uma dívida diferente da proposta.
  if (payments.reduce((sum, row) => sum + row.principal, 0n) - correction !== cents(principal)) return fail('not_reconciled');
  return {
    ok: true, methodology: PROPOSAL_CASHFLOW_METHODOLOGY, received_on: receivedOn, gross: principal.toFixed(2), fees: fees === null ? null : fees.toFixed(2),
    ...(terms.index === 'ipca' ? { correction: ipcaMoney(correction) } : {}),
    payments: payments.filter((row) => row.principal || row.interest),
    assumptions: [terms.index === 'cdi' ? 'cdi_constante' : null, terms.index === 'cdi' ? 'feriados_bancarios_nacionais' : null, ...(terms.index === 'ipca' ? ['ipca_constante', 'ipca_corrige_todo_mes'] : []), grace ? 'carencia_com_juros_pagos' : null, system === 'bullet' && term > 1 ? 'juros_so_no_vencimento' : null, fees === null ? 'tarifas_nao_informadas' : null, 'sem_tributos'].filter(Boolean)
  };
}

const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : items[0]);
const REFUSALS = Object.freeze({
  currency_unsupported: 'Proposta em outra moeda: o plano é em reais e não converte câmbio.',
  index_unsupported: 'O plano calcula propostas prefixadas, em CDI ou em IPCA; esta usa outro indexador.',
  system_unsupported: 'O plano calcula parcelas Price, SAC ou pagamento único; esta proposta tem cronograma próprio.',
  term_unsupported: `O plano calcula prazos de até ${TERM_MAX} meses.`,
  grace_invalid: 'A carência declarada não cabe no prazo.',
  grace_with_bullet: 'Pagamento único com carência: a proposta não diz como os juros são pagos.',
  cdi_unavailable: 'O CDI de referência não está disponível na data de corte.',
  ipca_unavailable: 'O IPCA acumulado em 12 meses não está disponível na data de corte.',
  ipca_negative: 'O IPCA acumulado em 12 meses está negativo, e a proposta não diz se inflação negativa reduz a dívida.',
  received_on_invalid: 'Escolha uma data de recebimento entre os dias 1 e 28.'
});
/** Por que a proposta não entra no plano, em texto de tela. Código desconhecido não aparece. */
export function proposalCashflowText({ reason, missing = [] } = {}) {
  if (reason === 'terms_missing') return `Falta a instituição informar: ${list(missing.map((key) => PROPOSAL_CASHFLOW_FIELDS[key] ?? 'tarifas'))}.`;
  return REFUSALS[reason] ?? 'O cálculo não aceita os termos desta proposta.';
}
const ASSUMPTIONS = Object.freeze({
  cdi_constante: 'CDI de hoje mantido até o fim do contrato', feriados_bancarios_nacionais: 'dias úteis pelo calendário bancário nacional', carencia_com_juros_pagos: 'juros pagos todo mês durante a carência',
  ipca_constante: 'IPCA acumulado em 12 meses mantido até o fim do contrato', ipca_corrige_todo_mes: 'dívida em IPCA corrigida todo mês',
  juros_so_no_vencimento: 'no pagamento único, juros acumulados e pagos só no vencimento', tarifas_nao_informadas: 'tarifas não informadas pela instituição, fora da conta', sem_tributos: 'IOF e outros tributos fora da conta'
});
export const proposalAssumptionText = (code) => ASSUMPTIONS[code] ?? null;

const SYSTEM_TEXT = Object.freeze({ price: 'Price', sac: 'SAC', bullet: 'pagamento único', customizada: 'cronograma próprio' });
const given = (value) => value !== null && value !== undefined && value !== '';
/** Condições declaradas em uma linha; o que falta não aparece, e a recusa diz o que é. */
export function proposalTermsText(terms = {}) {
  const months = (count) => `${count} ${Number(count) === 1 ? 'mês' : 'meses'}`;
  return [proposalRate(terms), given(terms.term_months) ? months(terms.term_months) : null, Number(terms.grace_months) > 0 ? `${months(terms.grace_months)} de carência` : null, SYSTEM_TEXT[terms.amortization] ?? null].filter(Boolean).join(', ');
}
