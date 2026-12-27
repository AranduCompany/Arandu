// Calendário de liquidez (ARA-51): compromissos da dívida por mês e, só com premissas declaradas, o saldo de caixa mês a mês.
// Puro. Traduz o serviço já calculado pelos motores (CDI, IPCA) e o cronograma declarado em obrigações do motor canônico
// (liquidity-commitments.mjs), que decide se há saldo. Não calcula juros, não estima entradas e não converte moeda.
//
//   * juros e principal de operação com motor são `projected`; principal de cronograma é `declared`;
//   * correção do IPCA não entra como desembolso: ao ser amortizada ela já está no principal pago;
//   * operação só com cronograma não tem juros conhecidos. O mês fica incompleto até a pessoa declarar o valor mensal ou, nas prefixadas,
//     como contar os juros da taxa do cadastro (`fixed`, de fixed-rate-interest.mjs);
//   * operação sem motor nem cronograma impede o saldo: ninguém sabe quanto ela consome;
//   * outras moedas ficam fora do saldo em reais e são nomeadas;
//   * a entrada mensal vale a partir do mês seguinte ao corte: o caixa declarado já contém o que entrou até a data;
//   * evento de um mês (recebimento ou gasto pontual) soma-se à entrada mensal ou reduz o saldo daquele mês; não é compromisso da dívida;
//   * parcela com data até o corte fica fora e é contada, para a pessoa conferir se já saiu do caixa;
//   * dívida em estudo (`hypothesis`) soma parcelas já calculadas por outro motor e, se encerra operações com juros calculados, retira o que elas pagariam depois da data;
//   * operação só com cronograma que é quitada (`settled` com channel 'declared'): as parcelas depois da data saem do plano. Os juros até lá
//     vêm no valor que o banco cobra, que é de quem chama; os juros mensais declarados param no mês anterior se eram só dela, e continuam
//     inteiros quando valem também para outras, porque ninguém disse quanto é de cada uma;
//   * contratada que ainda não começou fica fora dos dois lados: nem o crédito nem as parcelas entram, e o resultado a lista à parte;
//   * operação só com cronograma que é cobrada antes (`called`) paga na data o principal que ainda falta, e as parcelas seguintes saem.
import { scheduleGapText } from './debt-structure.mjs';
import { startsLater } from './operation-start.mjs';
import { inflowMargin } from './liquidity-stress.mjs';
import { liquidityCommitments } from './liquidity-commitments.mjs';

export const LIQUIDITY_POSITION_METHODOLOGY = 'liquidity-position-v1';
export const LIQUIDITY_EVENTS_MAX = 12;
const EVENT_KEYS = ['month', 'label', 'inflow_brl', 'outflow_brl'];
/** Recebimento ou gasto de um mês, como a pessoa informou: mês, descrição e um valor maior que zero em um só sentido. */
export const validLiquidityEvents = (events) => Array.isArray(events) && events.length >= 1 && events.length <= LIQUIDITY_EVENTS_MAX && events.every((event) => {
  if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).some((key) => !EVENT_KEYS.includes(key))) return false;
  const amounts = [event.inflow_brl, event.outflow_brl].filter((value) => value !== undefined);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(event.month ?? '') && typeof event.label === 'string' && event.label.trim().length >= 3 && event.label.length <= 120 && !/[<>]/.test(event.label)
    && amounts.length === 1 && typeof amounts[0] === 'number' && Number.isFinite(amounts[0]) && amounts[0] >= 0.01 && amounts[0] <= 1e13;
});
const money = (cents) => `${cents < 0n ? '-' : ''}${(cents < 0n ? -cents : cents) / 100n}.${String((cents < 0n ? -cents : cents) % 100n).padStart(2, '0')}`;
const cents = (text) => { const negative = text.startsWith('-'); const [w, f] = text.replace('-', '').split('.'); const v = BigInt(w) * 100n + BigInt(f); return negative ? -v : v; };
const monthEnd = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const monthsFrom = (asOf, count) => Array.from({ length: count }, (_, i) => { const d = new Date(Date.UTC(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)) - 1 + i, 1)); return d.toISOString().slice(0, 7); });
/** Os meses do plano quando nenhuma dívida vence neles: sem valor, e não zero. É onde entra a proposta de quem ainda não deve nada. */
export const quietMonths = (asOf, count) => monthsFrom(asOf, count).map((month) => ({ month, principal: null, interest: null, known_total: null, complete: null, balance: null }));

/**
 * Obrigações em reais a partir dos canais do serviço projetado.
 * @param {{asOf:string, horizonMonths:number, active:{id:string,name:string,currency:string,starts_on?:string|null,contract_id?:string|null}[], cdi:object, ipca:object,
 *   declared:object[], otherInterestMonthly?:string|null, hypothesis?:object|null}} input otherInterestMonthly: juros e correção mensais que a pessoa declarou para as operações sem motor
 *   fixed: canal de fixed-rate-interest.mjs; sem a base declarada ele só nomeia as operações
 *   hypothesis: { payments: {due_on,principal,interest}[] em centavos, settled?: { channel:'cdi'|'ipca'|'fixed'|'declared', on, flows, facility_id? } ou lista deles, called?: {facility_id,on}[] }
 *   parcelas em estudo, as das operações encerradas em `on` e as operações só com cronograma cobradas de uma vez em `on`
 */
export function serviceObligations({ asOf, horizonMonths, active, cdi, ipca, fixed = null, declared = [], otherInterestMonthly = null, hypothesis = null }) {
  const engine = new Set([...(cdi?.facility_ids ?? []), ...(ipca?.facility_ids ?? []), ...(fixed?.facility_ids ?? [])]);
  const obligations = [], withoutInterest = [], notCovered = [], otherCurrency = [], notStarted = [];
  const push = (due_on, nature, principal, interest) => obligations.push({ due_on, currency: 'BRL', nature, principal: principal === null ? null : money(principal), interest: interest === null ? null : money(interest), monetary_correction: interest === null ? null : '0.00' });
  // Canal agregado por data: sai dele só a parte das operações encerradas, e só depois da data de cada uma. O que não confere impede a conta.
  const gone = new Map(), paidOff = new Map();
  for (const part of [hypothesis?.settled ?? []].flat()) if (part.channel === 'declared') paidOff.set(part.facility_id, part.on);
  else for (const flow of part.flows) {
    if (flow.due_on <= part.on) continue;
    const key = `${part.channel}|${flow.due_on}`, sum = gone.get(key) ?? { principal: 0n, interest: 0n };
    gone.set(key, { principal: sum.principal + flow.principal, interest: sum.interest + flow.interest });
  }
  const called = new Map((hypothesis?.called ?? []).map((item) => [item.facility_id, item.on]));
  let reconciled = true, running = 0;
  const projected = (id, on, principal, interest) => {
    const key = `${id}|${on}`, flow = gone.get(key);
    if (!flow) return push(on, 'projected', principal, interest);
    gone.delete(key);
    const p = principal - flow.principal, i = interest - flow.interest;
    if (p < 0n || i < 0n) reconciled = false;
    else if (p || i) push(on, 'projected', p, i);
  };
  for (const p of cdi?.periods ?? []) projected('cdi', p.period_end, p.installment_cents - p.interest_cents, p.interest_cents);
  for (const p of ipca?.periods ?? []) projected('ipca', p.period_end, p.principal_cents, p.interest_cents);
  for (const p of fixed?.periods ?? []) projected('fixed', p.period_end, p.principal_cents, p.interest_cents);
  for (const p of hypothesis?.payments ?? []) push(p.due_on, 'projected', p.principal, p.interest);
  const byId = new Map(declared.map((item) => [item.facility_id, item]));
  const overlap = (cdi?.facility_ids ?? []).filter((id) => (ipca?.facility_ids ?? []).includes(id)).length;
  for (const facility of active) {
    if (engine.has(facility.id)) continue;
    const item = byId.get(facility.id);
    const begins = startsLater(facility.starts_on, asOf, !item?.reasons?.includes('balance_missing_or_invalid'));
    if (begins) { notStarted.push({ facility_id: facility.id, operation: facility.name, starts_on: begins, contract_id: facility.contract_id ?? null }); continue; }
    const currency = facility.currency !== 'BRL' ? facility.currency : item?.currency ?? 'BRL';
    if (currency !== 'BRL') { otherCurrency.push({ operation: facility.name, currency }); continue; }
    if (item?.status !== 'available') { notCovered.push({ facility_id: facility.id, operation: facility.name, reason_text: scheduleGapText(item?.reasons) }); continue; }
    withoutInterest.push(facility.name);
    const calledOn = called.get(facility.id) ?? null, paidOn = paidOff.get(facility.id) ?? null, interest = otherInterestMonthly === null ? null : 0n;
    let left = 0n;
    if (!paidOn) running += 1;
    for (const flow of item.cashflows) {
      if (paidOn && flow.due_on > paidOn) continue;
      if (calledOn && flow.due_on > calledOn) left += BigInt(flow.principal_cents);
      else push(flow.due_on, 'declared', BigInt(flow.principal_cents), interest);
    }
    if (left) push(calledOn, 'declared', left, interest);
  }
  const dueByCutoff = obligations.filter((row) => row.due_on <= asOf).length;
  if (withoutInterest.length && otherInterestMonthly !== null) {
    const until = running ? null : [...paidOff.values()].sort().at(-1).slice(0, 7);
    for (const month of monthsFrom(asOf, horizonMonths)) if (until === null || month < until) push(monthEnd(month), 'declared', 0n, cents(otherInterestMonthly));
  }
  return { obligations, without_interest: withoutInterest, not_covered: notCovered.map((row) => row.operation), not_covered_detail: notCovered, not_started: notStarted, other_currency: otherCurrency, due_by_cutoff: dueByCutoff, overlap, reconciled: reconciled && !gone.size };
}

/**
 * @param {object} input canais, horizonte e premissas da pessoa
 * @param {{amount:string,source:string}|null} [input.cash] caixa disponível na data de corte
 * @param {{amount:string,source:string}|null} [input.inflow] entrada operacional líquida, igual em todos os meses a partir do seguinte ao corte
 * @param {{source:string}|null} [input.outflows] a pessoa confirma que os compromissos listados são todos os do período
 * @param {string|null} [input.minimumCash]
 * @param {{month:string,inflow?:string|null,outflow?:string|null,label:string}[]} [input.events] recebimentos e gastos pontuais declarados pela pessoa
 * @param {object|null} [input.hypothesis] dívida em estudo; ver `serviceObligations`
 */
export function liquidityPosition({ asOf, horizonMonths = 12, active = [], cdi, ipca, fixed = null, declared = [], cash = null, inflow = null, outflows = null, minimumCash = null, otherInterestMonthly = null, events = [], hypothesis = null }) {
  const service = serviceObligations({ asOf, horizonMonths, active, cdi, ipca, fixed, declared, otherInterestMonthly, hypothesis });
  if (service.overlap) return { ok: false, reason: 'channel_overlap' };
  if (!service.reconciled) return { ok: false, reason: 'settlement_not_reconciled' };
  const months = monthsFrom(asOf, horizonMonths);
  // Evento fora do período não some: a conta é recusada para a pessoa corrigir o mês.
  if (events.some((event) => !months.includes(event.month))) return { ok: false, reason: 'event_outside_horizon' };
  const total = (month, key) => events.filter((event) => event.month === month && event[key]).reduce((sum, event) => sum + cents(event[key]), 0n);
  const run = liquidityCommitments({
    asOf, horizonMonths, obligations: service.obligations,
    declaredCash: cash ? { currency: 'BRL', amount: cash.amount, as_of: asOf, source: cash.source } : null,
    declaredInflows: inflow ? months.map((month, index) => ({ currency: 'BRL', month, amount: money((index ? cents(inflow.amount) : 0n) + total(month, 'inflow')), source: index ? inflow.source : 'O caixa declarado já contém as entradas até a data de corte.' })) : [],
    declaredOutflowCoverage: outflows ? months.map((month) => ({ currency: 'BRL', month, source: outflows.source })) : [],
    declaredOutflows: events.filter((event) => event.outflow).map((event) => ({ currency: 'BRL', month: event.month, amount: event.outflow }))
  });
  if (!run.ok) return run;
  const view = run.by_currency.find((row) => row.currency === 'BRL') ?? null;
  // O motor só enxerga o que virou obrigação. Operação sem cronograma nem motor consome caixa que ninguém mediu.
  const blocked = service.not_covered.length ? [`${service.not_covered.length} operação(ões) sem cronograma nem cálculo de serviço`] : [];
  // Sem compromisso nenhum o motor não abre a moeda: o que falta das premissas é dito do mesmo jeito.
  const undeclared = [cash ? null : 'caixa disponível não declarado com fonte', inflow ? null : `entradas não declaradas em ${months.length} mês(es) do horizonte`, outflows ? null : `cobertura de saídas não declarada em ${months.length} mês(es) do horizonte`].filter(Boolean);
  const position = view?.cash_position ?? { status: 'not_computable', reasons: ['nenhum compromisso em reais registrado no período', ...undeclared] };
  const computed = position.status !== 'not_computable' && !blocked.length;
  const path = computed ? position.path : null;
  const lowest = path?.reduce((min, row) => (cents(row.balance) < cents(min.balance) ? row : min), path[0]) ?? null;
  return {
    ok: true, methodology: LIQUIDITY_POSITION_METHODOLOGY, engine: run.methodology, currency: 'BRL', as_of: asOf, horizon_months: horizonMonths,
    months: (view?.by_month ?? []).map((row, index) => ({ month: row.month, principal: row.components.principal.total, interest: row.components.interest.total, known_total: row.known_total,
      complete: row.entries === 0 ? null : row.complete, balance: path?.[index]?.balance ?? null,
      ...(events.length ? { event_in: money(total(row.month, 'inflow')), event_out: money(total(row.month, 'outflow')) } : {}) })),
    ...(events.length ? { events } : {}),
    known_total: view?.known_total ?? null,
    position: computed
      ? { status: 'computed_from_declared_premises', opening_cash: cash.amount, monthly_inflow: inflow.amount, lowest, closing: path.at(-1).balance,
        first_negative_month: position.first_negative_month, minimum_cash: minimumCash,
        first_month_below_minimum: minimumCash === null ? null : path.find((row) => cents(row.balance) < cents(minimumCash))?.month ?? null,
        inflow_margin: inflowMargin({ path, monthlyInflow: inflow.amount, floor: minimumCash }) }
      : { status: 'not_computable', reasons: [...blocked, ...(position.reasons ?? [])] },
    coverage: { without_interest: service.without_interest, interest_declared_by_person: service.without_interest.length > 0 && otherInterestMonthly !== null, not_covered: service.not_covered, not_covered_detail: service.not_covered_detail, not_started: service.not_started, other_currency: service.other_currency, due_by_cutoff: service.due_by_cutoff,
      // Prefixadas que a taxa do cadastro resolve: com a base declarada, já calculadas; sem ela, esperando a escolha da pessoa.
      ...(fixed?.operations?.length ? { fixed_rate: { basis: fixed.basis, operations: fixed.operations.map(({ operation, rate_pct_year }) => ({ operation, rate_pct_year })) } } : {}) },
    limitations: ['saldo_sob_premissas_declaradas', 'entrada_mensal_a_partir_do_mes_seguinte', 'nao_e_previsao_de_caixa', 'saldo_negativo_nao_prova_captacao', 'sem_conversao_cambial', 'limite_contratado_nao_e_disponibilidade']
  };
}
