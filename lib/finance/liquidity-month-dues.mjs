// O que vence nos meses que pesam no plano de caixa, por operação (ARA-51). Pura, em centavos inteiros.
//
// Só decompõe: as parcelas chegam prontas dos mesmos motores do plano (ou do cronograma declarado), e a soma precisa ser igual ao total
// conhecido do mês. Se não for, o mês não é mostrado. Dois meses interessam:
//   * o do menor saldo, quando há saldo calculado;
//   * o que mais leva caixa com a dívida.
// Vencer nesse mês não prova que a operação causou o aperto: o saldo é o resultado de todos os meses até ali.
const cents = (text) => { const [whole, fraction = ''] = String(text).split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); };
const monthEnd = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const money = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;

/** Quantos outros meses levam exatamente o mesmo valor: com parcelas iguais, nenhum mês é "o" mais pesado. */
export const equalMonths = (months, month) => { const at = months.find((row) => row.month === month)?.known_total ?? null; return at === null ? 0 : months.filter((row) => row.known_total !== null && cents(row.known_total) === cents(at)).length - 1; };

/** @param {{months:{month:string,known_total:string|null}[], position:object}} plan */
export function tightMonths({ months, position }) {
  const heaviest = months.reduce((top, row) => (row.known_total !== null && cents(row.known_total) > (top ? cents(top.known_total) : 0n) ? row : top), null)?.month ?? null;
  const lowest = position?.lowest?.month ?? null;
  return [...new Set([lowest, heaviest])].filter(Boolean).map((month) => ({ month, lowest_balance: month === lowest, heaviest: month === heaviest, ...(month === heaviest ? { as_heavy: equalMonths(months, month) } : {}) }));
}

/**
 * @param {{asOf:string, months:object[], position:object, otherInterestMonthly?:string|null,
 *   operations:{facility_id:string, operation:string, flows:{due_on:string,principal:bigint,interest:bigint|null}[]}[]}} input
 *   `interest: null` é juro que ninguém calculou nem informou; com o valor mensal da pessoa, ele entra em `other_interest`
 * @returns {{month:string, lowest_balance:boolean, heaviest:boolean, as_heavy?:number, total:string, other_interest:string|null,
 *   operations:{facility_id:string, operation:string, principal:string, interest:string|null, total:string}[]}[]}
 */
export function monthDues({ asOf, months, position, operations, otherInterestMonthly = null }) {
  const monthly = otherInterestMonthly !== null && operations.some((row) => row.flows.some((flow) => flow.interest === null)) ? cents(otherInterestMonthly) : 0n;
  return tightMonths({ months, position }).flatMap((tight) => {
    // O valor mensal da pessoa vence no último dia do mês, como no plano: no mês do corte ele pode já ter passado.
    const declared = monthEnd(tight.month) > asOf ? monthly : 0n, known = months.find((row) => row.month === tight.month).known_total;
    const due = operations.flatMap(({ facility_id, operation, flows }) => {
      const own = flows.filter((flow) => flow.due_on > asOf && flow.due_on.startsWith(tight.month));
      if (!own.length) return [];
      const principal = own.reduce((sum, flow) => sum + flow.principal, 0n), unknown = own.some((flow) => flow.interest === null);
      const interest = own.reduce((sum, flow) => sum + (flow.interest ?? 0n), 0n);
      return principal + interest || unknown ? [{ facility_id, operation, principal, interest: unknown ? null : interest, total: principal + interest }] : [];
    });
    const total = due.reduce((sum, row) => sum + row.total, declared);
    if (total !== (known === null ? 0n : cents(known))) return [];
    due.sort((a, b) => (a.total === b.total ? a.operation.localeCompare(b.operation, 'pt-BR') : a.total > b.total ? -1 : 1));
    return [{ ...tight, total: money(total), other_interest: declared ? money(declared) : null,
      operations: due.map((row) => ({ facility_id: row.facility_id, operation: row.operation, principal: money(row.principal), interest: row.interest === null ? null : money(row.interest), total: money(row.total) })) }];
  });
}

/** As maiores primeiro, as demais em uma linha só, e a parte de cada uma no total do mês, em pontos percentuais inteiros. */
export function dueRows({ operations, other_interest: other, total }, shown = 5) {
  const whole = cents(total), share = (value) => (whole ? Number((cents(value) * 200n + whole) / (whole * 2n)) : null), rest = operations.slice(shown);
  return { operations: operations.slice(0, shown).map((row) => ({ ...row, share: share(row.total) })), other_share: other ? share(other) : null,
    others: rest.length ? { count: rest.length, total: money(rest.reduce((sum, row) => sum + cents(row.total), 0n)) } : null };
}

/** O que torna o mês importante, em texto de tela. */
export const tightMonthLabel = ({ lowest_balance: lowest, heaviest, as_heavy: same = 0 }) => [lowest ? 'menor saldo' : null, heaviest ? 'mês mais pesado' : null].filter(Boolean).join(' e ') + (heaviest && same ? equalMonthsText(same) : '');
/** ", igual a outros 9 meses" */
export const equalMonthsText = (same) => (same ? `, igual a ${same === 1 ? 'outro mês' : `outros ${same} meses`}` : '');
