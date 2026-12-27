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
//
// Com uma proposta em estudo, a mesma perda é refeita com o crédito dela no lugar (`lossWithProposal`): entram o crédito, as
// tarifas e as parcelas da proposta. Uma dívida não é paga duas vezes nem emprestada por quem a cobrou.
export const LINE_LOSS_METHODOLOGY = 'line-loss-v1';
export const LOSS_WITH_PROPOSAL_METHODOLOGY = 'line-loss-with-proposal-v1';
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
  not_covered: 'sem cronograma que feche com o saldo nem cálculo: não se sabe quanto seria cobrado',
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

/** O que a instituição cobra em `on`, o que fica fora e as hipóteses que isso põe no motor. */
function callOn(operations, on) {
  const read = operations.map((row) => {
    if (row.skipped || !row.flows) return { ...row, skipped: row.skipped ?? 'not_covered' };
    const left = remainingPrincipal(row.flows, on);
    return left > 0n ? { ...row, left } : { ...row, skipped: 'nothing_left' };
  });
  const called = read.filter((row) => !row.skipped), engine = called.filter((row) => row.channel !== 'declared');
  const hypothesis = (pick = (row) => row.flows) => {
    const due = engine.reduce((sum, row) => sum + remainingPrincipal(pick(row), on), 0n);
    return { payments: due ? [{ due_on: on, principal: due, interest: 0n }] : [], settled: engine.map((row) => ({ channel: row.channel, on, flows: pick(row) })),
      called: called.filter((row) => row.channel === 'declared').map((row) => ({ facility_id: row.facility_id, on })) };
  };
  return { called, hypothesis, total: called.reduce((sum, row) => sum + row.left, 0n),
    skipped: read.filter((row) => row.skipped).map((row) => ({ facility_id: row.facility_id, operation: row.operation, reason: row.skipped, reason_text: lineLossSkipText(row.skipped) })) };
}
const planOf = (plan) => ({ known_total: plan.known_total, position: plan.position, months: plan.months.map((m) => ({ month: m.month, known_total: m.known_total, balance: m.balance })) });

/**
 * Um plano por instituição.
 * @param {{ month:string, losses:{institution:string, provider_id:string, unused_limit:object|null, operations:{facility_id:string, operation:string, channel:'cdi'|'ipca'|'declared'|null, skipped?:string, flows?:object[], stressed_flows?:object[]}[]}[],
 *   project:Function, projectStressed?:Function|null }} input `project` é o motor de liquidez com os canais e as premissas do plano atual; `projectStressed`, o mesmo com o choque de CDI declarado
 */
export function lineLossPlans({ month, losses, project, projectStressed = null }) {
  const on = lossDate(month);
  const institutions = losses.map(({ institution, provider_id, operations, unused_limit }) => {
    const { called, skipped, hypothesis, total } = callOn(operations, on);
    const base = { institution, provider_id, skipped, ...(unused_limit ? { unused_limit } : {}) };
    if (!called.length) return { ...base, status: 'not_calculated', reason_text: 'Nenhuma operação em reais com principal conhecido a vencer depois dessa data.' };
    const plan = project({ events: [], hypothesis: hypothesis() });
    if (!plan.ok) return { ...base, status: 'not_calculated', reason_text: 'As parcelas desta instituição não conferem com o calendário da dívida.' };
    const stressed = projectStressed?.({ events: [], hypothesis: hypothesis((row) => row.stressed_flows ?? row.flows) });
    return { ...base, status: 'calculated', called: money(total),
      operations: called.map((row) => ({ facility_id: row.facility_id, operation: row.operation, amount: money(row.left) })).sort((a, b) => Number(cents(b.amount) - cents(a.amount)) || a.operation.localeCompare(b.operation, 'pt-BR')),
      ...planOf(plan),
      ...(stressed?.ok ? { stressed: { position: stressed.position } } : {}) };
  });
  return { methodology: LINE_LOSS_METHODOLOGY, month, on, institutions };
}

const dateText = (day) => day.split('-').reverse().join('/');
/**
 * A mesma perda com o crédito de uma proposta no lugar.
 * @param {{ loss:{month:string,institution:string,provider_id:string,operations:object[]}, provider:{id:string|null,name:string}, receivedOn:string,
 *   study:{events:object[],payments:object[],settles:{facility_id:string,operation:string,channel:string,flows:object[]}|null}, project:Function,
 *   stress?:{payments:object[],settles:object|null,project:Function}|null }} input `study` são o crédito, as tarifas e as parcelas da proposta; `stress`, as mesmas parcelas sob o estresse declarado
 * @returns {{status:'calculated',called:string,known_total:string,position:object,months:object[],stressed?:{position:object}} | {status:'not_calculated',reason_text:string} | null} null quando não há o que cobrar
 */
export function lossWithProposal({ loss, provider, receivedOn, study, project, stress = null }) {
  const on = lossDate(loss.month), whole = callOn(loss.operations, on);
  if (!whole.called.length) return null;
  const no = (reason_text) => ({ status: 'not_calculated', reason_text });
  if (provider.id ? provider.id === loss.provider_id : institutionKey(provider.name) === institutionKey(loss.institution)) return no(`A proposta é de ${loss.institution}, a instituição que deixaria de manter a dívida.`);
  const { settles } = study, own = Boolean(settles) && whole.called.some((row) => row.facility_id === settles.facility_id);
  // A dívida é paga uma vez: ou o crédito quita a operação antes da cobrança, ou ela já foi cobrada inteira.
  if (own && receivedOn > on) return no(`${settles.operation} já teria sido cobrada em ${dateText(on)}, antes de o crédito entrar. Traga o crédito para até essa data ou não quite esta operação.`);
  const call = own ? callOn(loss.operations.filter((row) => row.facility_id !== settles.facility_id), on) : whole;
  const run = (engine, own_, offer, pick) => {
    const { payments, settled, called } = call.hypothesis(pick);
    return engine({ events: study.events, hypothesis: { payments: [...offer, ...payments], settled: [...(own_ ? [{ channel: own_.channel, facility_id: own_.facility_id, on: receivedOn, flows: own_.flows }] : []), ...settled], called } });
  };
  const plan = run(project, settles, study.payments);
  if (!plan.ok) return no('As parcelas desta instituição e as da proposta não conferem com o calendário da dívida.');
  const worse = stress ? run(stress.project, stress.settles, stress.payments, (row) => row.stressed_flows ?? row.flows) : null;
  return { status: 'calculated', called: money(call.total), ...planOf(plan), ...(worse?.ok ? { stressed: { position: worse.position } } : {}) };
}
