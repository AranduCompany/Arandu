import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { composeProjectedDebtService, addMonthsClamped } from '../../../lib/finance/projected-debt-service.mjs';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;

const base = { asOf: '2026-12-14', horizonMonths: 12, active: [{ id: 'a', name: 'Op CDI', currency: 'BRL' }, { id: 'b', name: 'Op IPCA', currency: 'BRL' }, { id: 'c', name: 'Op prefixada', currency: 'BRL' }] };
const cdi = { status: 'calculated', facility_ids: ['a'], periods: [{ period_end: '2027-01-31', installment_cents: 120000, interest_cents: 20000 }, { period_end: '2027-02-28', installment_cents: 110000, interest_cents: 10000 }] };
const ipca = { status: 'calculated', facility_ids: ['b'], hypothesis: 'h', periods: [{ period_end: '2027-01-31', principal_cents: 50000, interest_cents: 5000, correction_cents: 3000 }] };
const declared = [{ facility_id: 'c', currency: 'BRL', status: 'available', cashflows: [{ due_on: '2027-01-15', principal: 700 }, { due_on: '2029-01-15', principal: 9999 }] }];

test('composição por componente com referência manual; correção fora do serviço', () => {
  const r = composeProjectedDebtService({ ...base, cdi, ipca, declared });
  const jan = r.months.find((m) => m.month === '2027-01');
  // principal: CDI (1200-200=1000) + IPCA 500 + declarado 700; juros: 200 + 50; correção 30 (não paga)
  assert.equal(jan.principal, '2200.00');
  assert.equal(jan.interest, '250.00');
  assert.equal(jan.correction, '30.00');
  assert.equal(jan.service_known, '2450.00');
  assert.equal(jan.principal_without_interest, '700.00');
  const feb = r.months.find((m) => m.month === '2027-02');
  assert.equal(feb.principal, '1000.00');
  assert.equal(feb.interest, '100.00');
  assert.equal(r.months.length, 2, 'parcela de 2029 fica fora do horizonte');
  assert.equal(r.totals.service_known, '3550.00');
  assert.equal(r.totals.correction, '30.00');
  assert.equal(r.peak.month, '2027-01');
});

test('operação só com principal declarado torna a cobertura de juros parcial; nunca completa', () => {
  const r = composeProjectedDebtService({ ...base, cdi, ipca, declared });
  assert.equal(r.coverage.complete, false);
  assert.deepEqual(r.components.interest.without_interest, ['Op prefixada']);
  assert.equal(r.components.fees.status, 'not_projected');
  const only = composeProjectedDebtService({ ...base, active: base.active.slice(0, 2), cdi, ipca, declared: [] });
  assert.equal(only.coverage.complete, true);
  assert.equal(only.components.fees.status, 'not_projected', 'tarifas nunca projetadas, mesmo com cobertura de motores');
});

test('operação sem motor nem cronograma consistente não vira zero; moeda estrangeira não soma', () => {
  const r = composeProjectedDebtService({ ...base, cdi, ipca, declared: [{ facility_id: 'c', currency: 'USD', status: 'available', cashflows: [{ due_on: '2027-01-15', principal: 5000 }] }] });
  assert.equal(r.months.find((m) => m.month === '2027-01').principal, '1500.00');
  assert.deepEqual(r.coverage.non_brl_excluded, [{ operation: 'Op prefixada', currency: 'USD' }]);
  const none = composeProjectedDebtService({ ...base, cdi, ipca, declared: [] });
  assert.equal(none.coverage.not_covered[0].operation, 'Op prefixada');
  assert.equal(none.coverage.complete, false);
});

test('mesma operação em dois motores é recusada, não somada em dobro', () => {
  const r = composeProjectedDebtService({ ...base, cdi, ipca: { ...ipca, facility_ids: ['a'] }, declared });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'channel_overlap');
});

test('sem motores e sem cronograma: nada a apresentar, não é cobertura completa', () => {
  const r = composeProjectedDebtService({ ...base, cdi: { status: 'unavailable', periods: [], facility_ids: [] }, ipca: { status: 'unavailable', periods: [], facility_ids: [] }, declared: [] });
  assert.equal(r.months.length, 0);
  assert.equal(r.coverage.complete, false);
});

async function ask(provider, extra = {}) {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: [{ role: 'user', content: 'Qual o serviço da dívida nos próximos 12 meses?' }], ...extra });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}

test('agente: serviço projetado com cobertura parcial rotulada, somente leitura', async () => {
  h.reset();
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('get_projected_debt_service', {}), (o) => { result = h.lastToolResult(o); return h.answer('Serviço lido.'); }]), { declared: { premises: { [h.FAC_CDI]: h.PREMISES, [h.FAC_CDI2]: h.PREMISES } } });
  assert.equal(result.data.currency, 'BRL');
  assert.equal(result.data.components.fees.status, 'not_projected');
  assert.equal(result.data.coverage.complete, false, 'prefixada sem cronograma não está coberta');
  assert.ok(result.data.coverage.not_covered.some((n) => n.operation === 'Financiamento prefixado'));
  assert.ok(result.coverage_gaps.some((g) => /Tarifas/.test(g)));
  assert.match(r.blocks.find((b) => b.type === 'callout').text, /não são pagamentos realizados/);
  assert.equal(state.writes, 0);
});

test('agente: argumentos abusivos e corte histórico', async () => {
  h.reset();
  for (const bad of [{ horizon_months: 99 }, { cdi_pct: 10 }, { ipca_annual_pct: '4' }]) {
    const r = await ask(h.scriptedProvider([h.toolCall('get_projected_debt_service', bad), h.answer('Sem cálculo.')]));
    assert.ok(!r.trace.some((t) => t.status === 'ok'), JSON.stringify(bad));
  }
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_projected_debt_service', {}), (o) => { result = h.lastToolResult(o); return h.answer('x'); }]), { as_of: '2026-01-31' });
  assert.equal(result.data.status, 'historical_cutoff_not_provable');
});

// ── Correção monetária: referência independente para bullet, SAC e Price ──
import { simulateIpcaCredit } from '../../../lib/finance/ipca-indexed-credit.mjs';
const flatMonthly = 0.4; // % a.m. constante, hipótese declarada
function floatReference({ balance, n, system, spreadYear }) {
  const g = Math.pow(1 + spreadYear / 100, 1 / 12);
  let open = balance; const rows = [];
  for (let i = 0; i < n; i++) {
    const updated = open * (1 + flatMonthly / 100), k = n - i, int = updated * (g - 1);
    let principal;
    if (k === 1) principal = updated; else if (system === 'bullet') principal = 0; else if (system === 'sac') principal = updated / k;
    else principal = (updated * (g - 1) * Math.pow(g, k)) / (Math.pow(g, k) - 1) - int;
    rows.push({ correction: updated - open, interest: int, principal }); open = updated - principal;
  }
  return rows;
}
for (const system of ['bullet', 'sac', 'price']) {
  test(`correção capitalizada no serviço IPCA (${system}): sem omissão e sem dupla contagem`, () => {
    const n = 6, balance = 100000, spread = 6;
    const run = simulateIpcaCredit({ balance: '100000.00', firstPaymentCompetence: '2027-01', termMonths: n, system, spreadPctYear: '6', lagMonths: 0, negativeAllowed: true, observations: [], assumption: { kind: 'monthly_pct', value: String(flatMonthly) } });
    assert.ok(run.ok, run.reason);
    const periods = run.periods.map((p) => ({ period_end: `${p.period_end}-15`, principal_cents: Number(p.principal_cents), interest_cents: Number(p.interest_cents), correction_cents: Number(p.correction_cents) }));
    const r = composeProjectedDebtService({ asOf: '2026-12-31', horizonMonths: 12, active: [{ id: 'x', name: 'Op IPCA', currency: 'BRL' }], cdi: { status: 'none', periods: [], facility_ids: [] }, ipca: { status: 'calculated', periods, facility_ids: ['x'] }, declared: [] });
    assert.equal(r.coverage.complete, true);
    const ref = floatReference({ balance, n, system, spreadYear: spread });
    const sum = (k) => ref.reduce((s, x) => s + x[k], 0);
    // serviço mensal = juros + principal pago (já sobre o saldo corrigido), conferido período a período contra a referência
    r.months.forEach((m, i) => {
      assert.ok(Math.abs(Number(m.principal) - ref[i].principal) < 0.05, `${system} principal ${m.month}: ${m.principal} vs ${ref[i].principal}`);
      assert.ok(Math.abs(Number(m.interest) - ref[i].interest) < 0.05, `${system} juros ${m.month}`);
      assert.equal(m.service_known, (Number(m.principal) + Number(m.interest)).toFixed(2), 'serviço = principal + juros, sem somar a correção');
    });
    // sem omissão: o principal pago no prazo inteiro = saldo inicial + correção capitalizada (conciliação do motor)
    assert.ok(Math.abs(Number(r.totals.principal) - (balance + sum('correction'))) < 0.1, `${system}: principal pago ${r.totals.principal} vs ${balance + sum('correction')}`);
    assert.ok(Math.abs(Number(r.totals.correction) - sum('correction')) < 0.1);
    // sem dupla contagem: o serviço total não inclui a correção por fora
    assert.ok(Math.abs(Number(r.totals.service_known) - (sum('principal') + sum('interest'))) < 0.1);
    assert.notEqual(r.totals.service_known, fmtSum(Number(r.totals.principal) + Number(r.totals.interest) + Number(r.totals.correction)));
    if (system === 'bullet') assert.equal(r.months.slice(0, -1).every((m) => Number(m.principal) === 0), true, 'bullet: sem amortização antes do vencimento');
  });
}
const fmtSum = (v) => v.toFixed(2);

test('horizonte menor que o prazo: correção ainda não amortizada fica fora do serviço, sem conciliação falsa', () => {
  const run = simulateIpcaCredit({ balance: '100000.00', firstPaymentCompetence: '2027-01', termMonths: 12, system: 'bullet', spreadPctYear: '6', lagMonths: 0, negativeAllowed: true, observations: [], assumption: { kind: 'monthly_pct', value: '0.4' } });
  const periods = run.periods.map((p) => ({ period_end: `${p.period_end}-15`, principal_cents: Number(p.principal_cents), interest_cents: Number(p.interest_cents), correction_cents: Number(p.correction_cents) }));
  const r = composeProjectedDebtService({ asOf: '2026-12-31', horizonMonths: 6, active: [{ id: 'x', name: 'Op IPCA', currency: 'BRL' }], cdi: { status: 'none', periods: [], facility_ids: [] }, ipca: { status: 'calculated', periods, facility_ids: ['x'] }, declared: [] });
  assert.equal(r.totals.principal, '0.00', 'bullet só amortiza no fim; nada no horizonte de 6 meses');
  assert.ok(Number(r.totals.correction) > 0, 'a correção capitalizada aparece só como informação');
  assert.equal(r.coverage.beyond_horizon_periods, 6);
});

test('parcela vencida antes do corte não é serviço futuro e impede cobertura completa', () => {
  const r = composeProjectedDebtService({ asOf: '2027-02-15', horizonMonths: 12, active: [{ id: 'x', name: 'Op IPCA', currency: 'BRL' }], cdi: { status: 'none', periods: [], facility_ids: [] },
    ipca: { status: 'calculated', facility_ids: ['x'], periods: [{ period_end: '2027-01-31', principal_cents: 100, interest_cents: 10, correction_cents: 1 }, { period_end: '2027-03-31', principal_cents: 200, interest_cents: 20, correction_cents: 2 }] }, declared: [] });
  assert.equal(r.coverage.elapsed_periods_excluded, 1);
  assert.equal(r.coverage.complete, false);
  assert.equal(r.months.length, 1);
});

test('soma de meses não transborda para o mês seguinte', () => {
  assert.equal(addMonthsClamped('2026-12-31', 6), '2027-06-30');
  assert.equal(addMonthsClamped('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonthsClamped('2026-12-14', 12), '2027-12-14');
});

test('trimestres e anos: soma conservada, fronteiras de período e janela parcial (referência manual)', () => {
  // Parcelas: dez/2026 (principal 800,00; juros 200,00); jan/2027 (900,00; 100,00); fev/2028 bissexto (500,00; 50,00); mar/2027 (700,00; 0).
  const r = composeProjectedDebtService({ asOf: '2026-11-15', horizonMonths: 24, active: [{ id: 'a', name: 'A', currency: 'BRL' }],
    cdi: { status: 'calculated', facility_ids: ['a'], periods: [
      { period_end: '2026-12-31', installment_cents: 100000, interest_cents: 20000 },
      { period_end: '2027-01-31', installment_cents: 100000, interest_cents: 10000 },
      { period_end: '2027-03-31', installment_cents: 70000, interest_cents: 0 },
      { period_end: '2028-02-29', installment_cents: 55000, interest_cents: 5000 }] }, ipca: null, declared: [] });
  assert.equal(r.ok, true);
  const q = Object.fromEntries(r.quarters.map((x) => [x.period, x]));
  assert.equal(q['2026-T4'].service_known, '1000.00');
  assert.equal(q['2026-T4'].window, 'starts_before_cutoff');
  assert.equal(q['2027-T1'].service_known, '1700.00', 'jan 1000,00 + mar 700,00');
  assert.equal(q['2027-T1'].interest, '100.00');
  assert.equal(q['2027-T1'].window, 'complete');
  assert.equal(q['2028-T1'].service_known, '550.00');
  assert.equal(q['2028-T1'].window, 'complete');
  const y = Object.fromEntries(r.years.map((x) => [x.period, x]));
  assert.equal(y['2027'].service_known, '1700.00');
  assert.equal(y['2027'].window, 'complete');
  assert.equal(y['2026'].window, 'starts_before_cutoff');
  assert.equal(y['2028'].window, 'horizon_cuts_period');
  // Conservação: soma por trimestre = soma por ano = soma por mês = total.
  const sum = (list, key) => list.reduce((s, x) => s + Math.round(Number(x[key]) * 100), 0);
  assert.equal(sum(r.quarters, 'service_known'), sum(r.months, 'service_known'));
  assert.equal(sum(r.years, 'service_known'), sum(r.months, 'service_known'));
  assert.equal((sum(r.years, 'service_known') / 100).toFixed(2), r.totals.service_known);
});

test('agente: tabelas trimestral e anual com rótulo de período parcial, sem inventar mês sem serviço', async () => {
  h.reset();
  const tools = (await import('../../../lib/api/domains/finance-economic-agent.mjs')).economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Sintética', asOf: TODAY, declared: (await import('../../../lib/api/domains/finance-economic-agent.mjs')).declaredContext(), userTexts: [] });
  const result = await tools.get_projected_debt_service.execute({ horizon_months: 12 });
  const titles = (result.blocks || []).map((b) => b.title);
  if (result.data.months?.length > 1) assert.ok(titles.includes('Serviço projetado por trimestre'));
  else assert.ok(!titles.includes('Serviço projetado por trimestre'));
});

test('horizonte de um mês usa datas contratuais das duas operações IPCA', () => {
  const r = composeProjectedDebtService({
    asOf: '2027-01-17',
    horizonMonths: 1,
    active: [{ id: 'a', name: 'IPCA dia 17', currency: 'BRL' }, { id: 'b', name: 'IPCA dia 18', currency: 'BRL' }],
    ipca: { status: 'calculated', facility_ids: ['a', 'b'], periods: [
      { period_end: '2027-01-18', principal_cents: 15000n, interest_cents: 1000n, correction_cents: -250n },
      { period_end: '2027-02-17', principal_cents: 20000n, interest_cents: 2000n, correction_cents: 0n },
      { period_end: '2027-02-18', principal_cents: 90000n, interest_cents: 100n, correction_cents: 110n }
    ] }
  });
  assert.equal(r.methodology, 'projected-debt-service-composition-v2');
  assert.deepEqual(r.months.map(row => row.service_known), ['160.00', '220.00']);
  assert.equal(r.totals.service_known, '380.00');
  assert.equal(r.totals.correction, '-2.50');
  assert.equal(r.coverage.beyond_horizon_periods, 1);
});

test('preserva centavos em soma acima do limite inteiro seguro de Number', () => {
  const r = composeProjectedDebtService({
    ...base,
    cdi: { ...cdi, periods: [{ period_end: '2027-01-31', installment_cents: 9007199254740992n, interest_cents: 1n }] },
    ipca: { ...ipca, periods: [{ period_end: '2027-01-31', principal_cents: 10n, interest_cents: 7n, correction_cents: -1n }] },
    declared: [{ ...declared[0], cashflows: [{ due_on: '2027-01-31', principal_cents: 6 }] }]
  });
  assert.equal(r.totals.principal, '90071992547410.07');
  assert.equal(r.totals.interest, '0.08');
  assert.equal(r.totals.service_known, '90071992547410.15');
  assert.equal(r.totals.correction, '-0.01');
  assert.equal(r.quarters[0].service_known, r.totals.service_known);
  assert.equal(r.years[0].service_known, r.totals.service_known);
});

for (const [name, overrides, reason] of [
  ['moeda não BRL em canal calculado', { active: [{ ...base.active[0], currency: 'USD' }, ...base.active.slice(1)] }, 'invalid_channel_scope'],
  ['operação fora do escopo ativo', { cdi: { ...cdi, facility_ids: ['other'] } }, 'invalid_channel_scope'],
  ['operação repetida dentro do canal', { cdi: { ...cdi, facility_ids: ['a', 'a'] } }, 'invalid_channel_scope'],
  ['cronograma duplicado', { declared: [...declared, ...declared] }, 'duplicate_declared_facility'],
  ['data sem dia contratual', { ipca: { ...ipca, periods: [{ ...ipca.periods[0], period_end: '2027-01' }] } }, 'invalid_service_period'],
  ['dia inexistente', { ipca: { ...ipca, periods: [{ ...ipca.periods[0], period_end: '2027-02-29' }] } }, 'invalid_service_period'],
  ['centavos inseguros em Number', { ipca: { ...ipca, periods: [{ ...ipca.periods[0], principal_cents: 9007199254740992 }] } }, 'invalid_service_period']
]) {
  test(`serviço projetado recusa ${name}`, () => {
    assert.deepEqual(composeProjectedDebtService({ ...base, cdi, ipca, declared, ...overrides }), { ok: false, reason });
  });
}

test('agente preserva o vencimento IPCA do Twin na borda do horizonte', async () => {
  h.reset();
  const [year, month, todayDay] = TODAY.split('-').map(Number);
  const paymentDay = String(Math.min(todayDay + 1, 28)).padStart(2, '0');
  const date = offset => new Date(Date.UTC(year, month - 1 + offset, Number(paymentDay))).toISOString().slice(0, 10);
  const ipcaFacility = {
    ...state.facilities[0], indexer: 'ipca', spread_pct_year: '6', amortization: 'bullet',
    starts_on: date(-6), maturity_on: date(8), created_at: date(-7) + 'T00:00:00Z'
  };
  state.facilities = [ipcaFacility];
  state.versions = [{ ...state.versions[0], effective_from: date(-6), recorded_at: date(-7) + 'T00:00:00Z',
    terms: { indexer: 'ipca', currency: 'BRL', spread_pct_year: 6, amortization: 'bullet',
      ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'allowed',
      payment_schedule: 'Mensal; sem carência; pagamento: no fim do período' } }];
  state.balances = [{ ...state.balances[0], as_of: TODAY, recorded_at: TODAY + 'T00:00:00Z' }];
  let result;
  await ask(h.scriptedProvider([
    h.toolCall('get_projected_debt_service', { horizon_months: 1 }),
    input => { result = h.lastToolResult(input); return h.answer('Serviço lido.'); }
  ]));
  assert.equal(result.data.channels.ipca, 'calculated');
  assert.equal(result.data.coverage.elapsed_periods_excluded, 0);
  assert.equal(result.data.months.length, 1);
  assert.equal(result.data.months[0].month, date(todayDay < Number(paymentDay) ? 0 : 1).slice(0, 7));
  assert.ok(Number(result.data.months[0].interest) > 0);
});
