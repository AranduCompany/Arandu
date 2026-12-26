// Propostas de crédito contra um covenant de cobertura de juros, EBITDA sobre despesa financeira (ARA-51). Pura, em centavos inteiros.
//
// A cláusula vem do registro. EBITDA e despesa financeira são os que a pessoa informa, os dois do mesmo período (3, 6 ou 12 meses),
// porque a definição contábil e a janela de apuração são as do contrato. O índice e a folga são os de covenant-room-v1.
//
//   * cada proposta soma à despesa os juros dos seus primeiros meses, na mesma quantidade de meses do período informado, calculados
//     pelas parcelas de proposal-cashflow-v1; no pagamento único entram os juros que correram, mesmo sem pagamento no período;
//   * CDI é premissa informada e constante. Sem ele, proposta em CDI fica sem conta, e as outras continuam;
//   * proposta em IPCA fica sem conta: se a correção da dívida entra na despesa financeira depende da definição do contrato;
//   * os juros da operação quitada só saem da despesa quando a pessoa os informa: não são estimados;
//   * o rendimento do dinheiro em caixa, tarifas e tributos ficam fora;
//   * a ordem devolvida é a recebida. Nada aqui conclui conformidade nem escolhe proposta.
import { cents, ebitdaBases, money, readingsOf, validEbitdaDrop } from './covenant-proposals.mjs';
import { ebitdaRatio, hasRoom } from './covenant-room.mjs';
import { proposalCashflow, proposalCashflowText } from './proposal-cashflow.mjs';

export const COVERAGE_PROPOSALS_METHODOLOGY = 'coverage-proposals-v1';
export const COVERAGE_PERIODS = Object.freeze({ 3: 'um trimestre', 6: 'um semestre', 12: '12 meses' });

/** Cobertura mínima de despesa financeira ou de juros? Serviço da dívida tem principal e não entra. */
export function coverageLimit(facts, title = null) {
  if (!hasRoom(facts, title) || !['ge', 'gt'].includes(facts.operator) || !(Number(facts.threshold) > 0)) return null;
  const ratio = ebitdaRatio({ metric: facts.metric, title });
  if (ratio.form !== 'ebitda_over_denominator' || !/despesas? financeiras?|juros/i.test(ratio.other) || /servi[cç]o|principal|amortiza/i.test(ratio.other)) return null;
  return { name: ratio.other };
}

/** CDI anual informado: acima de zero e até 100%, com até quatro casas. */
export const validCdi = (pct) => typeof pct === 'number' && pct > 0 && pct <= 100 && Math.abs(pct * 1e4 - Math.round(pct * 1e4)) < 1e-6;

/** Juros que correm nos primeiros `months` meses da proposta, em centavos, ou o motivo de não haver conta. */
export function proposalInterest({ terms, currency, months, startOn, cdiPct = null }) {
  if (currency === 'BRL' && terms?.index === 'ipca') return { ok: false, reason: 'index_unsupported', text: 'Proposta em IPCA: sem conta. O contrato do covenant é que diz se a correção da dívida entra na despesa financeira.' };
  const single = terms?.amortization === 'bullet', term = Number(terms?.term_months);
  // Pagamento único: um contrato igual com prazo do tamanho do período tem, no vencimento, os juros que correram até ali.
  const flow = proposalCashflow({ terms: single && term > months ? { ...terms, term_months: months } : terms, currency, receivedOn: startOn, annualDiPct: cdiPct === null ? null : String(cdiPct) });
  if (!flow.ok) return { ok: false, reason: flow.reason, text: flow.reason === 'cdi_unavailable' ? 'Proposta em CDI: informe o CDI para ter a conta.' : proposalCashflowText(flow).replace('O plano calcula', 'A conta aceita').replace('prefixadas, em CDI ou em IPCA', 'prefixadas ou em CDI').replace('o plano é', 'a conta é') };
  return { ok: true, interest: flow.payments.slice(0, single ? undefined : months).reduce((sum, row) => sum + row.interest, 0n) };
}

/**
 * @param {{facts:object, title?:string|null, ebitda:string, expense:string, months:3|6|12, startOn:string, cdiPct?:number|null, payoffInterest?:string|null,
 *   ebitdaDropPct?:number|null, proposals:{id:string,provider_name:string,terms:object,currency:string|null}[]}} input valores em reais, do mesmo período
 */
export function coverageWithProposals({ facts, title = null, ebitda, expense, months, startOn, cdiPct = null, payoffInterest = null, ebitdaDropPct = null, proposals = [] }) {
  const limit = coverageLimit(facts, title);
  if (!limit) return { ok: false, reason: 'covenant_not_supported' };
  const [E, D, P] = [cents(ebitda), cents(expense), payoffInterest === null ? 0n : cents(payoffInterest)];
  if (!E || D === null || P === null) return { ok: false, reason: 'values_not_declared' };
  if (!COVERAGE_PERIODS[months]) return { ok: false, reason: 'period_not_declared' };
  if (P > D) return { ok: false, reason: 'payoff_interest_above_expense' };
  if (cdiPct !== null && !validCdi(cdiPct)) return { ok: false, reason: 'cdi_not_valid' };
  if (ebitdaDropPct !== null && !validEbitdaDrop(ebitdaDropPct)) return { ok: false, reason: 'drop_not_valid' };
  const bases = ebitdaBases(E, ebitdaDropPct);
  if (!bases) return { ok: false, reason: 'values_not_declared' };
  const reading = (value) => readingsOf(bases, { facts, title }, value);
  const rows = proposals.map((proposal) => {
    const shape = { proposal_id: proposal.id, name: proposal.provider_name };
    // Moeda não informada não é real: sem ela não há conta.
    if (!proposal.currency) return { ...shape, amount: null, reason: 'currency_missing', text: 'Proposta sem moeda informada: sem conta.' };
    const own = proposalInterest({ terms: proposal.terms, currency: proposal.currency, months, startOn, cdiPct });
    if (!own.ok) return { ...shape, amount: null, reason: own.reason, text: own.text };
    const after = D + own.interest - P;
    return { ...shape, amount: money(own.interest), expense_after: money(after), cases: reading(after) };
  });
  return { ok: true, methodology: COVERAGE_PROPOSALS_METHODOLOGY, nature: 'simulated', kind: 'coverage', expense: limit, operator: facts.operator, threshold: String(facts.threshold), months, start_on: startOn,
    declared: { ebitda: money(E), expense: money(D), payoff_interest: payoffInterest === null ? null : money(P), cdi_pct: cdiPct }, bases: bases.map((base) => ({ ...base, ebitda: money(base.ebitda) })), today: reading(D), rows };
}
