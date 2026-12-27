// Propostas de crédito contra o limite de um covenant de dívida sobre EBITDA (ARA-51). Pura, em centavos inteiros.
//
// A cláusula (métrica, operador, limite) vem do registro. EBITDA e dívida atual são valores que a pessoa informa: esta conta não
// estima nem busca nenhum, porque a definição contábil é a do contrato. A tela pode mostrar a dívida registrada na carteira
// (registered-debt.mjs), que só entra aqui quando a pessoa escolhe usá-la. O índice e a folga são os de covenant-room-v1.
//
//   * dívida bruta: sobe com o valor da proposta e desce com a operação que ela quita;
//   * dívida líquida: dinheiro tomado e mantido em caixa não a altera, e quitar dívida com caixa também não. A conta mostra o extremo
//     em que todo o valor novo sai do caixa; o outro extremo é o índice de hoje;
//   * a queda do EBITDA é premissa escrita pela pessoa e vale para o índice de hoje e para o de cada proposta;
//   * a ordem devolvida é a recebida. Nada aqui conclui conformidade nem escolhe proposta.
import { covenantRoom, ebitdaRatio, hasRoom } from './covenant-room.mjs';

export const COVENANT_PROPOSALS_METHODOLOGY = 'covenant-proposals-v1';
/** Reais em centavos; texto fora do formato vira nulo, nunca zero. */
export const cents = (value) => { const m = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(String(value ?? '')); return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null; };
export const money = (value) => { const a = value < 0n ? -value : value; return `${value < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`; };

/** Limite máximo de dívida sobre EBITDA? Devolve o nome da dívida na cláusula e se ela é líquida de caixa. */
export function debtLimit(facts, title = null) {
  if (!hasRoom(facts, title) || !['le', 'lt'].includes(facts.operator) || !(Number(facts.threshold) > 0)) return null;
  const ratio = ebitdaRatio({ metric: facts.metric, title });
  if (ratio.form !== 'denominator_over_ebitda' || !/d[ií]vida/i.test(ratio.other)) return null;
  return { name: ratio.other, net: /l[ií]quid/i.test(ratio.other) };
}

/** Duas casas bastam para ler, menos quando o arredondamento faria um índice acima do limite parecer igual a ele. */
export function ratioText(ratio, threshold) {
  const short = Math.round(Number(ratio) * 100) / 100;
  return `${(short === Number(threshold) ? Number(ratio) : short).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}x`;
}

/** Queda declarada: acima de zero e abaixo de 100%, com até duas casas. */
export const validEbitdaDrop = (pct) => typeof pct === 'number' && pct > 0 && pct < 100 && Math.abs(pct * 100 - Math.round(pct * 100)) < 1e-6;

/** O EBITDA informado e, com queda declarada, o EBITDA menor. Nulo quando não sobra EBITDA positivo. */
export function ebitdaBases(E, dropPct) {
  const bases = [{ key: 'declared', ebitda: E }];
  if (dropPct !== null) bases.push({ key: 'stress', drop_pct: dropPct, ebitda: (E * BigInt(10000 - Math.round(dropPct * 100)) * 2n + 10000n) / 20000n });
  return bases.some((base) => base.ebitda <= 0n) ? null : bases;
}
/** O índice do outro lado da conta (dívida ou despesa) em cada base. Sem esse lado não há índice nem limite a passar. */
export const readingsOf = (bases, { facts, title }, value) => bases.map((base) => {
  if (value <= 0n) return { key: base.key, ratio: null, within: true, room: null };
  const room = covenantRoom({ facts, title, ebitda: money(base.ebitda), other: money(value) });
  return { key: base.key, ratio: room.ratio, within: room.within, room: room.other.change };
});

/**
 * @param {{facts:object, title?:string|null, ebitda:string, debt:string, payoff?:string|null, ebitdaDropPct?:number|null,
 *   proposals:{id:string,provider_name:string,amount:unknown,currency:string|null}[]}} input valores em reais; `payoff` é o saldo da operação que a contratação quita
 */
export function covenantWithProposals({ facts, title = null, ebitda, debt, payoff = null, ebitdaDropPct = null, proposals = [] }) {
  const limit = debtLimit(facts, title);
  if (!limit) return { ok: false, reason: 'covenant_not_supported' };
  const [E, D, P] = [cents(ebitda), cents(debt), payoff === null ? 0n : cents(payoff)];
  if (!E || D === null || P === null) return { ok: false, reason: 'values_not_declared' };
  if (ebitdaDropPct !== null && !validEbitdaDrop(ebitdaDropPct)) return { ok: false, reason: 'drop_not_valid' };
  const bases = ebitdaBases(E, ebitdaDropPct);
  if (!bases) return { ok: false, reason: 'values_not_declared' };
  const reading = (value) => readingsOf(bases, { facts, title }, value);
  const rows = proposals.map((proposal) => {
    // Moeda não informada não é real: sem ela não há conta.
    const amount = proposal.currency === 'BRL' ? cents(proposal.amount) : null;
    const shape = { proposal_id: proposal.id, name: proposal.provider_name };
    if (!amount) return { ...shape, amount: null, reason: proposal.currency === 'BRL' ? 'amount_missing' : proposal.currency ? 'other_currency' : 'currency_missing' };
    const added = limit.net && amount < P ? 0n : amount - P;
    const after = D + added;
    return { ...shape, amount: money(amount), added: money(added), debt_after: money(after), cases: reading(after) };
  });
  return { ok: true, methodology: COVENANT_PROPOSALS_METHODOLOGY, nature: 'simulated', kind: 'debt', debt: limit, operator: facts.operator, threshold: String(facts.threshold),
    declared: { ebitda: money(E), debt: money(D), payoff: P ? money(P) : null }, bases: bases.map((base) => ({ ...base, ebitda: money(base.ebitda) })), today: reading(D), rows };
}
