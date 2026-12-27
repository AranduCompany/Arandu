// Refinancing intake: facility do portfólio → rascunho de solicitação de crédito.
//
// Puro e sem DOM. Usa apenas dados canônicos da facility (portfolio API) e
// nunca inventa condição: valor só quando há saldo conhecido em BRL (o campo
// da demanda é em reais); prazo, carência e taxa ficam para a pessoa decidir.
// Título e contexto são vistos pelos provedores convidados, então NÃO levam o
// nome do provedor atual nem o nome interno da facility.

export const REFINANCING_KIND_LABELS = Object.freeze({
  term_loan: 'empréstimo a prazo', revolving_credit: 'crédito rotativo', overdraft: 'cheque especial',
  guarantee_line: 'linha de garantias', trade_finance: 'comércio exterior', leasing: 'leasing', debenture: 'debênture',
  receivables_line: 'linha de recebíveis', other: 'operação de crédito'
});

/** Contrato de crédito vigente da operação: com ele a solicitação nasce ligada à origem e a operação acompanha as propostas. */
export function refinancingContract(facility, contracts = []) {
  return contracts.find((row) => row.id === facility?.contract_id && row.product === 'credit' && ['active', 'renewing'].includes(row.status)) ?? null;
}

const OPEN_STATES = ['open', 'collecting', 'comparing', 'decided'];
/** Renegociação já em curso do mesmo contrato. Rascunho que ninguém editou é só a cópia automática do contrato: pode ser preenchido. */
export const negotiationInCourse = (processes = []) => processes.map((row) => row.rfq).find((rfq) => rfq && (OPEN_STATES.includes(rfq.status) || rfq.status === 'draft' && Number(rfq.revision ?? 1) > 1)) ?? null;

/** Valor e prazo de uma alternativa simulada, vindos do link. Fora do formato da demanda, ficam de fora. */
export function desiredFromQuery(params) {
  const amount = Number(params.get('valor')), term = Number(params.get('prazo'));
  return { ...(params.get('valor') && Number.isFinite(amount) && amount > 0 && amount <= 1e12 ? { amount: Math.round(amount) } : {}), ...(params.get('prazo') && Number.isInteger(term) && term >= 1 && term <= 600 ? { term_months: term } : {}) };
}

/**
 * @param {{facility: object, outstanding?: number|null, asOf?: string|null, desired?: {amount?: number, term_months?: number}}} input
 * @returns {{product:'credit', title:string, description:string, demand:Record<string, string|number>, internal:{facility_id:string, name:string, maturity_on:string|null, amount_source:string|null}}}
 */
export function refinancingPrefill({ facility, outstanding = null, asOf = null, desired = {} }) {
  if (!facility?.id) throw new Error('facility obrigatória');
  const kind = REFINANCING_KIND_LABELS[facility.kind] || REFINANCING_KIND_LABELS.other;
  const known = outstanding !== null && outstanding !== undefined && Number.isFinite(Number(outstanding)) && Number(outstanding) > 0;
  const brl = facility.currency === 'BRL';
  const demand = { purpose: 'refinanciamento' };
  const own = brl && desired.amount > 0;
  if (own) demand.amount = desired.amount;
  else if (known && brl) demand.amount = Math.round(Number(outstanding));
  if (desired.term_months) demand.term_months = desired.term_months;
  const maturity = facility.maturity_on ? String(facility.maturity_on).slice(0, 10) : null;
  const lines = [`Refinanciamento de ${kind} existente${maturity ? ` com vencimento final em ${maturity.split('-').reverse().join('/')}` : ''}.`];
  // O texto é lido por quem oferta: não conta que o valor veio de uma simulação nem o que mais foi testado, e não traz
  // instrução para a empresa. O que a pessoa precisa revisar fica no aviso da tela.
  if (own) lines.push(`Valor${desired.term_months ? ' e prazo' : ''} de referência definido${desired.term_months ? 's' : ''} pela empresa.`);
  else if (known && brl) lines.push(`Valor de referência: saldo devedor registrado pela empresa${asOf ? ` em ${String(asOf).slice(0, 10).split('-').reverse().join('/')}` : ''}.`);
  else if (known) lines.push(`Operação contratada em ${facility.currency}.`);
  return {
    product: 'credit',
    title: `Refinanciamento — ${kind}`.slice(0, 200),
    description: lines.join(' ').slice(0, 4000),
    demand,
    internal: { facility_id: facility.id, name: facility.name || '', maturity_on: maturity, amount_source: own ? 'desired' : known && brl ? 'outstanding_snapshot' : null }
  };
}

const AUTOMATIC = /^Renovação: /;

/** Valores da operação para este rascunho, ou nulo quando não há uma operação só, com saldo em reais. */
export function draftFill(rfq, rows) {
  if (rfq.status !== 'draft' || rfq.product !== 'credit' || rows.length !== 1) return null;
  const [{ facility, outstanding, last }] = rows;
  const fill = refinancingPrefill({ facility, outstanding, asOf: last?.as_of ?? null });
  if (fill.demand.amount === undefined) return null;
  // O título automático leva o nome do contrato, que pode citar a instituição atual. O que a pessoa escreveu não muda.
  return { title: AUTOMATIC.test(rfq.title ?? '') && Number(rfq.revision ?? 1) === 1 ? fill.title : null, description: fill.description, demand: fill.demand };
}
