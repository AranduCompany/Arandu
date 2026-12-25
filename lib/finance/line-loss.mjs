// Perda de uma instituição no plano de caixa (ARA-51): e se ela não mantiver a dívida? Puro.
//
// Hipótese única e explícita: no fim do mês escolhido, a instituição cobra de uma vez o principal que ainda falta em todas as
// operações em reais que a empresa tem com ela, e não há crédito novo no lugar. As parcelas até essa data continuam; as seguintes
// saem do plano. Cada instituição é um estudo próprio, sobre a mesma base: as perdas não se somam.
//
//   * o principal que falta é a soma das parcelas do próprio motor (ou do cronograma declarado) depois da data;
//   * correção futura do IPCA ainda não é dívida e não é cobrada;
//   * juros desde a última parcela, multa e encargos de vencimento antecipado não são estimados: ficam ditos como fora da conta;
//   * limite contratado e não usado some junto, mas nunca foi caixa: é informação à parte.
export const LINE_LOSS_METHODOLOGY = 'line-loss-v1';
export const LINE_LOSS_MAX = 3;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const NAME_MAX = 200;

/** Mesmo nome com espaços ou maiúsculas diferentes é a mesma instituição. */
export const institutionKey = (name) => String(name ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Mês e até três instituições, pelo nome registrado. */
export const validLineLoss = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => ['month', 'institutions'].includes(key))
  && MONTH.test(value.month ?? '') && Array.isArray(value.institutions) && value.institutions.length >= 1 && value.institutions.length <= LINE_LOSS_MAX
  && value.institutions.every((name) => typeof name === 'string' && name.trim().length >= 2 && name.length <= NAME_MAX && !/[<>]/.test(name))
  && new Set(value.institutions.map(institutionKey)).size === value.institutions.length;

/** Último dia do mês escolhido: a parcela daquele mês ainda é paga. */
export const lossDate = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

const money = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
const cents = (text) => { const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(text ?? '')); return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null; };
/** Principal que ainda falta depois da data, em centavos. */
export const remainingPrincipal = (flows, on) => flows.filter((flow) => flow.due_on > on).reduce((sum, flow) => sum + flow.principal - (flow.correction ?? 0n), 0n);

const SKIPPED = Object.freeze({
  other_currency: 'em outra moeda, fora do saldo em reais',
  not_covered: 'sem cronograma nem cálculo: não se sabe quanto seria cobrado',
  nothing_left: 'nessa data já não há principal a vencer'
});
export const lineLossSkipText = (reason) => SKIPPED[reason] ?? 'fora da conta';

/** Limite contratado e ainda não usado nas linhas rotativas. Sem limite ou sem saldo registrado, a linha é contada à parte. */
export function unusedLimit(lines) {
  if (!lines.length) return null;
  let amount = 0n, unknown = 0;
  for (const line of lines) {
    const approved = cents(line.approved_limit), used = cents(line.outstanding);
    if (approved === null || used === null) unknown += 1;
    else if (approved > used) amount += approved - used;
  }
  return { amount: unknown === lines.length ? null : money(amount), lines: lines.length, unknown };
}

/**
 * Um plano por instituição.
 * @param {{ month:string, losses:{institution:string, provider_id:string, unused_limit:object|null, operations:{facility_id:string, operation:string, channel:'cdi'|'ipca'|'declared'|null, skipped?:string, flows?:object[], stressed_flows?:object[]}[]}[],
 *   project:Function, projectStressed?:Function|null }} input `project` é o motor de liquidez com os canais e as premissas do plano atual; `projectStressed`, o mesmo com o choque de CDI declarado
 */
export function lineLossPlans({ month, losses, project, projectStressed = null }) {
  const on = lossDate(month);
  const institutions = losses.map(({ institution, provider_id, operations, unused_limit }) => {
    const read = operations.map((row) => {
      if (row.skipped || !row.flows) return { ...row, skipped: row.skipped ?? 'not_covered' };
      const left = remainingPrincipal(row.flows, on);
      return left > 0n ? { ...row, left } : { ...row, skipped: 'nothing_left' };
    });
    const called = read.filter((row) => !row.skipped), skipped = read.filter((row) => row.skipped).map((row) => ({ facility_id: row.facility_id, operation: row.operation, reason: row.skipped, reason_text: lineLossSkipText(row.skipped) }));
    const base = { institution, provider_id, skipped, ...(unused_limit ? { unused_limit } : {}) };
    if (!called.length) return { ...base, status: 'not_calculated', reason_text: 'Nenhuma operação em reais com principal conhecido a vencer depois dessa data.' };
    const engine = called.filter((row) => row.channel !== 'declared');
    const hypothesis = (pick) => {
      const due = engine.reduce((sum, row) => sum + remainingPrincipal(pick(row), on), 0n);
      return { payments: due ? [{ due_on: on, principal: due, interest: 0n }] : [], settled: engine.map((row) => ({ channel: row.channel, on, flows: pick(row) })),
        called: called.filter((row) => row.channel === 'declared').map((row) => ({ facility_id: row.facility_id, on })) };
    };
    const plan = project({ events: [], hypothesis: hypothesis((row) => row.flows) });
    if (!plan.ok) return { ...base, status: 'not_calculated', reason_text: 'As parcelas desta instituição não conferem com o calendário da dívida.' };
    const stressed = projectStressed?.({ events: [], hypothesis: hypothesis((row) => row.stressed_flows ?? row.flows) });
    return { ...base, status: 'calculated', called: money(called.reduce((sum, row) => sum + row.left, 0n)),
      operations: called.map((row) => ({ facility_id: row.facility_id, operation: row.operation, amount: money(row.left) })).sort((a, b) => Number(cents(b.amount) - cents(a.amount)) || a.operation.localeCompare(b.operation, 'pt-BR')),
      known_total: plan.known_total, position: plan.position, months: plan.months.map((m) => ({ month: m.month, known_total: m.known_total, balance: m.balance })),
      ...(stressed?.ok ? { stressed: { position: stressed.position } } : {}) };
  });
  return { methodology: LINE_LOSS_METHODOLOGY, month, on, institutions };
}
