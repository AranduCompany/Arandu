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

/**
 * @param {{facility: object, outstanding?: number|null, asOf?: string|null}} input
 * @returns {{product:'credit', title:string, description:string, demand:Record<string, string|number>, internal:{facility_id:string, name:string, maturity_on:string|null, amount_source:string|null}}}
 */
export function refinancingPrefill({ facility, outstanding = null, asOf = null }) {
  if (!facility?.id) throw new Error('facility obrigatória');
  const kind = REFINANCING_KIND_LABELS[facility.kind] || REFINANCING_KIND_LABELS.other;
  const known = outstanding !== null && outstanding !== undefined && Number.isFinite(Number(outstanding)) && Number(outstanding) > 0;
  const brl = facility.currency === 'BRL';
  const demand = { purpose: 'refinanciamento' };
  if (known && brl) demand.amount = Math.round(Number(outstanding));
  const maturity = facility.maturity_on ? String(facility.maturity_on).slice(0, 10) : null;
  const lines = [`Refinanciamento de ${kind} existente${maturity ? ` com vencimento final em ${maturity.split('-').reverse().join('/')}` : ''}.`];
  if (known && brl) lines.push(`Valor de referência: saldo devedor registrado pela empresa${asOf ? ` em ${String(asOf).slice(0, 10).split('-').reverse().join('/')}` : ''}. Revise antes de enviar.`);
  else if (known) lines.push(`Saldo registrado em ${facility.currency}; informe o valor desejado em reais.`);
  return {
    product: 'credit',
    title: `Refinanciamento — ${kind}`.slice(0, 200),
    description: lines.join(' ').slice(0, 4000),
    demand,
    internal: { facility_id: facility.id, name: facility.name || '', maturity_on: maturity, amount_source: known && brl ? 'outstanding_snapshot' : null }
  };
}
