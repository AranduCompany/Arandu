// Serviço projetado da dívida por mês, por componente. Só compõe resultados já calculados pelos motores
// (CDI, IPCA) e o cronograma de principal declarado; não calcula juros por conta própria.
//
// Regras (invariantes testadas):
//   * Cada operação entra por UM canal. Operação coberta por motor não repete o principal declarado.
//   * Operação só com cronograma declarado (ex.: prefixada) contribui com principal; juros ficam indisponíveis.
//   * Operação sem motor e sem cronograma consistente é listada como não coberta; nunca vira zero.
//   * Correção monetária (IPCA) acresce o saldo e NÃO é desembolso no mês em que é capitalizada. Ela só sai do
//     caixa quando o saldo corrigido é amortizado: o `principal_cents` do motor IPCA já é o principal pago
//     SOBRE o saldo atualizado (inclui a correção capitalizada). Por isso o serviço = principal pago + juros e a
//     correção do mês é apenas informativa (nunca somada ao serviço, para não contar duas vezes).
//     Conciliação: Σ principal pago = saldo inicial + Σ correção, quando o prazo inteiro está no horizonte.
//   * Tarifas não são projetadas (somente observadas, em outra ferramenta): componente `not_projected`.
//   * Valores projetados são hipóteses de motor, não pagamentos realizados. Apenas BRL é somado.
export const PROJECTED_SERVICE_METHODOLOGY = 'projected-debt-service-composition-v1';

const monthKey = (day) => String(day).slice(0, 7);
// Soma meses com o dia limitado ao fim do mês (31/12 + 6 meses = 30/06, não 01/07).
export const addMonthsClamped = (day, months) => { const d = new Date(`${day}T00:00:00Z`); const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)); return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d.getUTCDate(), target.getUTCDate()))).toISOString().slice(0, 10); };
const endOfHorizon = addMonthsClamped;
const toCents = (v) => Math.round(Number(v) * 100);
const fmt = (c) => (c / 100).toFixed(2);

/**
 * @param {{asOf:string, horizonMonths:number,
 *  active:{id:string,name:string,currency:string}[],
 *  cdi:{status:string, periods:{period_end:string,installment_cents:number,interest_cents:number}[], facility_ids:string[]},
 *  ipca:{status:string, periods:{period_end:string,principal_cents:number,interest_cents:number,correction_cents:number}[], facility_ids:string[], hypothesis?:string},
 *  declared:{facility_id:string,currency:string,status:string,cashflows:{due_on:string,principal:number}[]}[]}} input
 */
export function composeProjectedDebtService({ asOf, horizonMonths, active = [], cdi, ipca, declared = [] }) {
  const limit = endOfHorizon(asOf, horizonMonths);
  const cdiIds = new Set(cdi?.facility_ids ?? []), ipcaIds = new Set(ipca?.facility_ids ?? []);
  const overlap = [...cdiIds].filter((id) => ipcaIds.has(id));
  // Uma operação em dois motores seria contada duas vezes: recusa em vez de somar.
  if (overlap.length) return { ok: false, reason: 'channel_overlap', overlap: overlap.length };
  const months = new Map();
  const events = []; // {date, principal, interest}: base exata para as janelas de 6 e 12 meses
  let elapsed = 0, beyond = 0;
  const row = (m) => { if (!months.has(m)) months.set(m, { month: m, principal: 0, interest: 0, correction: 0, principal_declared_only: 0 }); return months.get(m); };
  const place = (date, principal, interest, correction = 0, declaredOnly = 0) => {
    if (date < asOf) { elapsed += 1; return; }   // parcela já vencida no corte: não é serviço futuro, e fica sinalizada
    if (date > limit) { beyond += 1; return; }
    const r = row(monthKey(date)); r.principal += principal; r.interest += interest; r.correction += correction; r.principal_declared_only += declaredOnly;
    events.push({ date, principal, interest });
  };

  for (const p of cdi?.periods ?? []) place(p.period_end, p.installment_cents - p.interest_cents, p.interest_cents);
  for (const p of ipca?.periods ?? []) place(p.period_end, p.principal_cents, p.interest_cents, p.correction_cents);

  const byId = new Map(declared.map((d) => [d.facility_id, d]));
  const declaredOnly = [], notCovered = [], nonBrl = [];
  for (const f of active) {
    if (cdiIds.has(f.id) || ipcaIds.has(f.id)) continue;
    const d = byId.get(f.id);
    if (!d || d.status !== 'available') { notCovered.push({ operation: f.name, reason: d ? 'declared_schedule_inconsistent' : 'no_schedule_or_engine' }); continue; }
    if (d.currency !== 'BRL') { nonBrl.push({ operation: f.name, currency: d.currency }); continue; }
    declaredOnly.push(f.name);
    for (const cf of d.cashflows) place(cf.due_on, toCents(cf.principal), 0, 0, toCents(cf.principal));
  }

  const rows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
  const interestComplete = declaredOnly.length === 0 && notCovered.length === 0 && nonBrl.length === 0 && elapsed === 0;
  const total = (key) => rows.reduce((s, r) => s + r[key], 0);
  const within = (n) => { const lim = endOfHorizon(asOf, n); return events.filter((e) => e.date <= lim); };
  const sum = (list, key) => list.reduce((s, r) => s + r[key], 0);
  const horizonRows = rows.map((r) => ({ month: r.month, principal: fmt(r.principal), interest: fmt(r.interest), correction: fmt(r.correction), service_known: fmt(r.principal + r.interest),
    principal_without_interest: fmt(r.principal_declared_only) }));
  // Agregação por trimestre e ano-calendário: soma dos meses conhecidos; período só é completo se começa depois do corte e termina dentro do horizonte.
  const group = (size, keyOf, startOf, endOf) => {
    const g = new Map();
    for (const r of rows) {
      const key = keyOf(r.month);
      const e = g.get(key) ?? { period: key, principal: 0, interest: 0, correction: 0, declared_only: 0, months_with_service: 0 };
      e.principal += r.principal; e.interest += r.interest; e.correction += r.correction; e.declared_only += r.principal_declared_only; e.months_with_service += 1;
      g.set(key, e);
    }
    return [...g.values()].sort((a, b) => a.period.localeCompare(b.period)).map((e) => {
      const first = startOf(e.period), last = endOf(e.period);
      const complete = first >= asOf && last <= limit;
      return { period: e.period, principal: fmt(e.principal), interest: fmt(e.interest), correction: fmt(e.correction), service_known: fmt(e.principal + e.interest),
        principal_without_interest: fmt(e.declared_only), months_with_service: e.months_with_service,
        window: complete ? 'complete' : first < asOf ? 'starts_before_cutoff' : 'horizon_cuts_period' };
    });
  };
  const quarterOf = (m) => `${m.slice(0, 4)}-T${Math.floor((Number(m.slice(5, 7)) - 1) / 3) + 1}`;
  const quarterStart = (q) => `${q.slice(0, 4)}-${String((Number(q.slice(6)) - 1) * 3 + 1).padStart(2, '0')}-01`;
  const quarterEnd = (q) => new Date(Date.UTC(Number(q.slice(0, 4)), Number(q.slice(6)) * 3, 0)).toISOString().slice(0, 10);
  const quarters = group(3, quarterOf, quarterStart, quarterEnd);
  const years = group(12, (m) => m.slice(0, 4), (y) => `${y}-01-01`, (y) => `${y}-12-31`);
  let peak = null;
  for (const r of rows) if (!peak || r.principal + r.interest > peak.cents) peak = { month: r.month, cents: r.principal + r.interest };
  return {
    ok: true, methodology: PROJECTED_SERVICE_METHODOLOGY, currency: 'BRL', as_of: asOf, horizon_months: horizonMonths,
    months: horizonRows, quarters, years,
    totals: { principal: fmt(total('principal')), interest: fmt(total('interest')), correction: fmt(total('correction')), service_known: fmt(total('principal') + total('interest')),
      next_6_months_service_known: fmt(sum(within(6), 'principal') + sum(within(6), 'interest')), next_12_months_service_known: horizonMonths >= 12 ? fmt(sum(within(12), 'principal') + sum(within(12), 'interest')) : null },
    peak: peak ? { month: peak.month, service_known: fmt(peak.cents) } : null,
    components: {
      principal: { status: notCovered.length ? 'partial' : 'covered_for_registered_schedules', note: 'Principal pago; nas operações em IPCA inclui a correção capitalizada que é amortizada.' },
      interest: { status: interestComplete ? 'projected_by_engines' : 'partial', channels: { cdi: cdi?.status ?? 'unavailable', ipca: ipca?.status ?? 'unavailable' }, without_interest: declaredOnly },
      correction: { status: ipcaIds.size ? 'accrual_already_inside_principal_paid' : 'not_applicable', note: 'Correção capitalizada no saldo; só vira desembolso ao ser amortizada e, nesse caso, já está no principal pago. Não somar ao serviço.' },
      fees: { status: 'not_projected', note: 'Tarifas são lançadas, não projetadas; veja os custos observados.' }
    },
    hypothesis: ipca?.hypothesis ?? null,
    coverage: { complete: interestComplete && rows.length > 0, engine_operations: cdiIds.size + ipcaIds.size, declared_principal_only: declaredOnly.length, not_covered: notCovered, non_brl_excluded: nonBrl, channel_overlap: overlap.length, elapsed_periods_excluded: elapsed, beyond_horizon_periods: beyond },
    limitations: ['valores_projetados_nao_sao_pagamentos', 'correcao_monetaria_nao_e_pagamento', 'tarifas_nao_projetadas', 'apenas_brl_somado', 'cdi_e_ipca_sob_hipotese_de_motor']
  };
}
