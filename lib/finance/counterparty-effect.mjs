// Efeito de uma contratação na dívida por instituição (ARA-51). Função pura, em centavos, sobre o quadro de contrapartes.
//
// Soma o valor de cada proposta ao saldo registrado com aquela instituição e refaz as participações da mesma moeda. A pessoa pode
// dizer que a contratação quita uma operação atual: só então o saldo dela sai. A conta não inclui juros, não supõe quitação e não
// escolhe proposta: a ordem devolvida é a recebida.
const cents = (value) => { const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? '')); return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null; };
const money = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
const bps = (part, total) => (total > 0n ? Number((part * 10000n + total / 2n) / total) : null);

/**
 * @param {{board:{by_currency:object[],operations:object[]}, currency?:string, proposals:{id:string,provider_id:?string,provider_name:string,amount:unknown,currency:string|null}[], payoffId?:string|null}} input
 */
export function counterpartyEffect({ board, currency = 'BRL', proposals, payoffId = null }) {
  const view = board.by_currency.find((v) => v.currency === currency) ?? null;
  const payoff = payoffId ? board.operations.find((o) => o.facility_id === payoffId && o.currency === currency && cents(o.outstanding) !== null) ?? null : null;
  const base = (view?.institutions ?? []).map((row) => ({ id: row.provider_id, name: row.name, before: cents(row.outstanding) }));
  const total = base.reduce((sum, row) => sum + (row.before ?? 0n), 0n);
  const paid = payoff ? cents(payoff.outstanding) : 0n;
  const rows = proposals.map((proposal) => {
    // Valor em outra moeda, ou sem moeda informada, não soma com esta dívida.
    const mismatch = proposal.currency !== currency;
    const amount = mismatch ? null : cents(proposal.amount);
    const known = base.find((row) => proposal.provider_id && row.id === proposal.provider_id) ?? null;
    const shape = { proposal_id: proposal.id, provider_id: proposal.provider_id ?? null, name: proposal.provider_name, amount: amount === null ? null : money(amount),
      before: known?.before === null || !known ? null : money(known.before), before_bps: known && known.before !== null ? bps(known.before, total) : null, without_balance: known?.before === null, ...(mismatch ? { reason: proposal.currency ? 'other_currency' : 'currency_missing' } : {}) };
    if (amount === null || amount === 0n) return { ...shape, after: null, after_bps: null, largest: null };
    const next = base.filter((row) => row !== known && row.before !== null).map((row) => ({ name: row.name, value: row.before - (payoff && payoff.provider_id === row.id ? paid : 0n) }));
    const own = { name: proposal.provider_name, value: (known?.before ?? 0n) - (payoff && known && payoff.provider_id === known.id ? paid : 0n) + amount };
    const after = total - paid + amount;
    const largest = [own, ...next].reduce((a, b) => (b.value > a.value ? b : a));
    return { ...shape, after: money(own.value), after_bps: bps(own.value, after), total_after: money(after), largest: { name: largest.name, share_bps: bps(largest.value, after) } };
  });
  return { currency, total_before: view ? money(total) : null, without_balance: view?.without_balance ?? 0, payoff: payoff && { operation: payoff.operation, outstanding: payoff.outstanding }, rows };
}
