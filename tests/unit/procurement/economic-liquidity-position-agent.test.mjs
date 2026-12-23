import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;

const TERMS = { ...h.PREMISES, startDate: `${TODAY.slice(0, 7)}-01` };
const DECLARED = { premises: { [h.FAC_CDI]: TERMS, [h.FAC_CDI2]: TERMS } };
const INPUT = { horizon_months: 12, cash_brl: 1500000, cash_source: 'Saldo consolidado dos bancos', inflow_monthly_brl: 400000, inflow_source: 'Orçamento aprovado de 2027', outflow_source: 'Tesouraria conferiu a lista' };
const catalog = (userTexts, asOf = TODAY) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf, declared: declaredContext(DECLARED), userTexts });
const run = (input, userTexts = [JSON.stringify(input)], asOf) => catalog(userTexts, asOf).project_liquidity_position.execute(input);
const next = (n) => { const d = new Date(`${TODAY}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 10)).toISOString().slice(0, 10); };
const onlyCdi = () => { h.reset(); state.facilities = state.facilities.filter((f) => f.id !== h.FAC_PRE); };

test('com as premissas da pessoa há saldo mensal, e o serviço é o mesmo da ferramenta de serviço projetado', async () => {
  onlyCdi();
  const result = await run(INPUT);
  assert.equal(result.error, undefined);
  assert.equal(result.data.position.status, 'computed_from_declared_premises');
  const service = await catalog([]).get_projected_debt_service.execute({ horizon_months: 12 });
  const months = new Map(result.data.months.map((m) => [m.month, m.known_total]));
  const inside = service.data.months.filter((m) => m.month > TODAY.slice(0, 7) && months.has(m.month));
  assert.ok(inside.length >= 6);
  for (const m of inside) assert.equal(months.get(m.month), m.service_known, m.month);
  assert.match(result.blocks.at(-1).text, /não prova necessidade de captação/);
  assert.equal(state.writes, 0);
});

test('choque no CDI mexe só no cenário; o saldo no fim cai o que o serviço subiu', async () => {
  onlyCdi();
  const result = await run({ ...INPUT, cdi_shock_pp: '2' });
  const cents = (value) => BigInt(value.replace('.', ''));
  const sum = (rows) => rows.reduce((total, m) => total + (m.known_total === null ? 0n : cents(m.known_total)), 0n);
  const delta = sum(result.data.scenario.months) - sum(result.data.months);
  assert.ok(delta > 0n);
  assert.equal(cents(result.data.position.closing) - cents(result.data.scenario.position.closing), delta);
  assert.deepEqual(result.data.months, (await run(INPUT)).data.months, 'a leitura das taxas atuais não muda com o choque');
});

test('operação só com cronograma pede os juros; com o valor da pessoa o saldo sai', async () => {
  h.reset();
  state.facilities.forEach((f) => { f.schedule_version = 1; });
  state.repayments.push({ facility_id: h.FAC_PRE, schedule_version: 1, due_on: next(3), principal_amount: '500000.00' });
  const missing = await run(INPUT);
  assert.equal(missing.coverage, 'calendar_only');
  assert.ok(missing.coverage_gaps.some((g) => /juros não calculados: Financiamento prefixado/.test(g)), JSON.stringify(missing.coverage_gaps));
  assert.ok(!missing.blocks.some((b) => b.type === 'chart'), 'sem saldo não há gráfico');
  const informed = await run({ ...INPUT, other_interest_monthly_brl: 8000 });
  assert.equal(informed.data.position.status, 'computed_from_declared_premises');
  assert.match(informed.blocks.at(-1).text, /valor mensal que você declarou/);
});

test('valor que a pessoa não escreveu, corte passado e argumento fora do contrato não calculam', async () => {
  onlyCdi();
  assert.equal((await run(INPUT, ['Quanto caixa sobra?'])).error, 'assumption_not_declared');
  const numbers = 'Tenho 1500000 em caixa e entram 400000 por mês. Saldo consolidado dos bancos. Orçamento aprovado de 2027.';
  assert.equal((await run(INPUT, [numbers])).error, 'assumption_not_declared', 'a confirmação das saídas não pode ser do modelo');
  assert.equal((await run(INPUT, [`${numbers} Tesouraria  conferiu a lista.`])).error, undefined);
  const zero = { cash_brl: 0, cash_source: 'Saldo consolidado dos bancos' };
  assert.equal((await run(zero, [numbers])).error, 'assumption_not_declared', 'caixa não informado não vira zero');
  assert.equal((await run(INPUT, undefined, '2026-01-31')).coverage, 'historical_cutoff_not_provable');
  const { validate } = catalog([]).project_liquidity_position.schema;
  assert.equal(validate(INPUT).success, true);
  assert.equal(validate({}).success, true, 'sem premissas devolve só o calendário');
  for (const bad of [{ ...INPUT, cash_source: undefined }, { cash_brl: 1 }, { cash_brl: -1, cash_source: 'Saldo dos bancos' }, { ...INPUT, horizon_months: 37 }, { ...INPUT, cash_source: 'curta' }, { ...INPUT, outflow_source: '<b>conferido</b>' }, { ...INPUT, cdi_shock_pp: 'x' }]) assert.equal(validate(bad).success, false, JSON.stringify(bad));
});

test('recebimento e gasto de um mês: valor, descrição e mês são da pessoa', async () => {
  onlyCdi();
  const month = next(3).slice(0, 7), events = [{ month, label: 'Bônus anual', outflow_brl: 250000 }];
  const base = await run(INPUT), result = await run({ ...INPUT, events });
  assert.equal(result.error, undefined);
  const cents = (value) => BigInt(value.replace('.', ''));
  assert.equal(cents(base.data.position.closing) - cents(result.data.position.closing), 25000000n);
  const listed = result.blocks.find((b) => b.title === 'Recebimentos e gastos informados');
  assert.equal(listed.basis, 'declared');
  assert.deepEqual(listed.rows.map((r) => [r.label, r.inflow]), [['Bônus anual', '—']]);
  assert.ok(!base.blocks.some((b) => b.title === 'Recebimentos e gastos informados'));

  const names = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const said = (tail) => [`${JSON.stringify(INPUT)} Bônus anual de 250000 ${tail}`];
  const [year, number] = month.split('-');
  for (const tail of [`em ${names[Number(number) - 1]}`, `em ${number}/${year}`, `em ${month}`]) assert.equal((await run({ ...INPUT, events }, said(tail))).error, undefined, tail);
  assert.equal((await run({ ...INPUT, events }, said(''))).error, 'assumption_not_declared', 'mês não escrito não é presumido');
  assert.equal((await run({ ...INPUT, events: [{ ...events[0], outflow_brl: 260000 }] }, said(`em ${month}`))).error, 'assumption_not_declared');
  assert.equal((await run({ ...INPUT, events: [{ ...events[0], label: 'Dividendo' }] }, said(`em ${month}`))).error, 'assumption_not_declared');
  // "maior" não é maio.
  const may = `${Number(TODAY.slice(5, 7)) < 5 ? TODAY.slice(0, 4) : Number(TODAY.slice(0, 4)) + 1}-05`;
  assert.equal((await run({ ...INPUT, events: [{ ...events[0], month: may }] }, said('no maior mês'))).error, 'assumption_not_declared');
  assert.equal((await run({ ...INPUT, events: [{ ...events[0], month: '2020-01' }] }, said('em janeiro'))).error, 'event_outside_horizon');
});
