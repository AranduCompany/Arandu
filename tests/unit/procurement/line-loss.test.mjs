import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { serviceObligations } from '../../../lib/finance/liquidity-position.mjs';
import { lineLossPlans, lossDate, unusedLimit, validLineLoss } from '../../../lib/finance/line-loss.mjs';
import { liquidityPlan, lossFrom, lossReading, planArgs } from '../../../lib/finance/liquidity-plan.mjs';
import { compareSaved, formFrom, suggestedTitle } from '../../../lib/finance/saved-scenarios.mjs';
import { scenarioRefusalText } from '../../../lib/finance/economic-scenario-kinds.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const ALFA = 'Banco Sintético Alfa', BETA = 'Banco Sintético Beta';
const monthAt = (n) => { const d = new Date(`${TODAY}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 7); };
const TERMS = { ...h.PREMISES, startDate: `${TODAY.slice(0, 7)}-01` };
const DECLARED = { premises: { [h.FAC_CDI]: TERMS, [h.FAC_CDI2]: TERMS } };
const INPUT = { horizon_months: 12, cash_brl: 1500000, cash_source: 'Saldo consolidado dos bancos', inflow_monthly_brl: 400000, inflow_source: 'Orçamento aprovado de 2027', outflow_source: 'Tesouraria conferiu a lista' };
const run = (input, { texts = [JSON.stringify(input)], declared = DECLARED } = {}) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext(declared), userTexts: texts }).project_liquidity_position.execute(input);
const cents = (value) => { const v = BigInt(String(value).replace(/[-.]/g, '')); return String(value).startsWith('-') ? -v : v; };
const loss = (n, ...institutions) => ({ line_loss: { month: monthAt(n), institutions } });
function setup() { h.reset(); state.facilities = state.facilities.filter((f) => f.id !== h.FAC_PRE); }

test('perder uma instituição: as parcelas dela saem depois do mês e o principal que falta é cobrado nele, centavo a centavo', async () => {
  setup();
  const base = (await run(INPUT)).data, month = monthAt(3), on = lossDate(month);
  const result = await run({ ...INPUT, ...loss(3, ALFA) });
  assert.equal(result.error, undefined);
  assert.deepEqual(result.data.months, base.months, 'o plano com a dívida mantida não muda');
  const [row] = result.data.line_loss.institutions;
  // A mesma operação, sozinha na carteira, diz o que ela pagaria.
  const all = state.facilities;
  state.facilities = all.filter((f) => f.id === h.FAC_CDI);
  const alone = (await run(INPUT, { declared: { premises: { [h.FAC_CDI]: TERMS } } })).data;
  state.facilities = all;
  const paid = alone.months.filter((m) => m.month <= month).reduce((sum, m) => sum + (m.principal === null ? 0n : cents(m.principal)), 0n);
  assert.equal(result.data.line_loss.on, on);
  assert.equal(cents(row.called) + paid, 250000000n, 'pago até a data mais o cobrado é o saldo registrado');
  assert.deepEqual(row.operations.map((o) => o.amount), [row.called]);
  let change = 0n;
  row.months.forEach((m, i) => {
    if (m.month > month) change += alone.months[i].known_total === null ? 0n : cents(alone.months[i].known_total);
    if (m.month === month) change -= cents(row.called);
    assert.equal(cents(m.balance) - cents(base.months[i].balance), change, m.month);
  });
  assert.equal(state.writes, 0);
});

test('duas instituições são dois estudos sobre a mesma base, na ordem escolhida e sem soma', async () => {
  setup();
  const both = (await run({ ...INPUT, ...loss(2, BETA, ALFA) })).data.line_loss.institutions;
  assert.deepEqual(both.map((row) => row.institution), [BETA, ALFA]);
  const only = (await run({ ...INPUT, ...loss(2, ALFA) })).data.line_loss.institutions[0];
  assert.deepEqual(both[1].months, only.months);
  // Duas operações na mesma instituição saem juntas e o canal agregado continua fechando.
  state.facilities = state.facilities.map((f) => ({ ...f, provider_id: h.PROVIDER_A }));
  const joined = await run({ ...INPUT, ...loss(2, ALFA) });
  const [row] = joined.data.line_loss.institutions;
  assert.equal(row.operations.length, 2);
  assert.equal(cents(row.called), both.reduce((sum, item) => sum + cents(item.called), 0n));
  assert.ok(row.months.filter((m) => m.month > monthAt(2)).every((m) => m.known_total === null), 'sem dívida depois da cobrança');
});

test('com choque no CDI, a perda também é vista com a taxa declarada', async () => {
  setup();
  const { data } = await run({ ...INPUT, cdi_shock_pp: '2', ...loss(3, ALFA) });
  const [row] = data.line_loss.institutions;
  assert.ok(cents(row.stressed.position.closing) < cents(row.position.closing));
  // Perdida a instituição, sobra a diferença de taxa só na outra: menor que a da carteira inteira.
  const whole = cents(data.position.closing) - cents(data.scenario.position.closing), rest = cents(row.position.closing) - cents(row.stressed.position.closing);
  assert.ok(rest > 0n && rest < whole);
});

test('operação só com cronograma é cobrada pelo principal declarado; sem cálculo ou em dólar é nomeada, nunca somada', () => {
  const channels = { asOf: '2026-12-14', horizonMonths: 4, cdi: { facility_ids: [], periods: [] }, ipca: { facility_ids: [], periods: [] }, active: [{ id: 'p', name: 'Prefixada', currency: 'BRL' }],
    declared: [{ facility_id: 'p', currency: 'BRL', status: 'available', cashflows: [{ due_on: '2027-01-15', principal_cents: 70000 }, { due_on: '2027-02-15', principal_cents: 10000 }, { due_on: '2028-02-15', principal_cents: 20000 }] }], otherInterestMonthly: '5.00' };
  const seen = [];
  const project = (study) => { const service = serviceObligations({ ...channels, hypothesis: study.hypothesis }); seen.push(service); return { ok: true, known_total: null, months: [], position: {} }; };
  const flows = channels.declared[0].cashflows.map((f) => ({ due_on: f.due_on, principal: BigInt(f.principal_cents), interest: 0n }));
  const plan = lineLossPlans({ month: '2027-01', project, losses: [{ institution: 'Banco', provider_id: 'x', unused_limit: null, operations: [
    { facility_id: 'p', operation: 'Prefixada', channel: 'declared', flows }, { facility_id: 'u', operation: 'Dólar', skipped: 'other_currency' }, { facility_id: 'n', operation: 'Sem dado', skipped: 'not_covered' },
    { facility_id: 'e', operation: 'Curta', channel: 'cdi', flows: [{ due_on: '2027-01-10', principal: 100n, interest: 1n }] }] }] });
  const [row] = plan.institutions;
  assert.equal(row.called, '300.00', 'a parcela que vence depois do período também é cobrada');
  assert.deepEqual(row.skipped.map((item) => item.reason), ['other_currency', 'not_covered', 'nothing_left']);
  const paid = seen[0].obligations.filter((o) => Number(o.principal) > 0).map((o) => [o.due_on, o.principal]);
  assert.deepEqual(paid, [['2027-01-15', '700.00'], ['2027-01-31', '300.00']]);
  assert.equal(seen[0].obligations.filter((o) => o.interest === '5.00').length, 4, 'os outros juros declarados continuam como a pessoa escreveu');
  const none = lineLossPlans({ month: '2027-01', project, losses: [{ institution: 'Banco', provider_id: 'x', unused_limit: null, operations: [{ facility_id: 'u', operation: 'Dólar', skipped: 'other_currency' }] }] }).institutions[0];
  assert.equal(none.status, 'not_calculated');
  assert.equal(none.called, undefined, 'ausência não vira zero');
});

test('parcela que não confere com o canal agregado impede a conta', () => {
  const service = (settled) => serviceObligations({ asOf: '2026-12-14', horizonMonths: 4, active: [], ipca: { facility_ids: [], periods: [] }, cdi: { facility_ids: ['a', 'b'], periods: [{ period_end: '2027-02-28', installment_cents: 300n, interest_cents: 100n }] }, hypothesis: { payments: [], settled } });
  const part = (principal, interest, due_on = '2027-02-28') => ({ channel: 'cdi', on: '2027-01-31', flows: [{ due_on, principal, interest }] });
  assert.equal(service([part(100n, 60n), part(100n, 40n)]).reconciled, true);
  assert.equal(service([part(100n, 60n), part(100n, 41n)]).reconciled, false);
  assert.equal(service([part(100n, 60n, '2027-03-31')]).reconciled, false);
});

test('recusas: nome e mês precisam ser da pessoa, existir nesta empresa e caber no período', async () => {
  setup();
  const input = { ...INPUT, ...loss(3, ALFA) };
  assert.equal((await run(input, { texts: [JSON.stringify(INPUT)] })).error, 'assumption_not_declared');
  for (const [patch, code] of [[loss(3, 'Banco Desconhecido'), 'institution_unavailable'], [loss(12, ALFA), 'line_loss_month_invalid'], [loss(-1, ALFA), 'line_loss_month_invalid']]) {
    const result = await run({ ...INPUT, ...patch });
    assert.equal(result.error, code);
    assert.notEqual(scenarioRefusalText(code), scenarioRefusalText('inexistente'));
  }
  state.providers = state.providers.map((p) => ({ ...p, name: ALFA }));
  assert.equal((await run(input)).error, 'institution_ambiguous');
  assert.equal(validLineLoss({ month: '2027-03', institutions: [ALFA, ` ${ALFA.toUpperCase()} `] }), false, 'a mesma instituição duas vezes');
  assert.equal(validLineLoss({ month: '2027-13', institutions: [ALFA] }), false);
  const { schema } = economicAgentTools({ token: 't', organizationId: ORG, entityId: ENT, entityLabel: 'E', asOf: TODAY, declared: declaredContext({}), userTexts: [] }).project_liquidity_position;
  const valid = async (value) => { const checked = await schema.validate(value); return checked.success; };
  assert.equal(await valid(input), true);
  const funding = { proposal_ids: [h.FAC_CDI], received_on: `${monthAt(2)}-15` };
  assert.equal(await valid({ ...input, funding }), true, 'uma instituição e as propostas no lugar dela');
  assert.equal(await valid({ ...INPUT, ...loss(3, ALFA, BETA), funding }), false, 'com propostas, uma instituição por vez');
});

test('limite não usado: só o conhecido, e ausência não vira zero', () => {
  assert.equal(unusedLimit([]), null);
  assert.deepEqual(unusedLimit([{ approved_limit: '1000.00', outstanding: '400.50' }, { approved_limit: '500.00', outstanding: null }, { approved_limit: '100.00', outstanding: '150.00' }]), { amount: '599.50', lines: 3, unknown: 1 });
  assert.deepEqual(unusedLimit([{ approved_limit: null, outstanding: '1.00' }]), { amount: null, lines: 1, unknown: 1 });
});

test('blocos do agente: o que é cobrado, a hipótese e nenhuma recomendação', async () => {
  setup();
  state.facilities.push({ ...state.facilities[0], id: '00000000-0000-4000-8000-0000000000f9', name: 'Loan em dólar', currency: 'USD', indexer: 'sofr', contract_id: null });
  const result = await run({ ...INPUT, ...loss(3, ALFA) });
  const table = result.blocks.find((b) => /^Se a instituição cobrar tudo/.test(b.title));
  assert.equal(table.rows[0].institution, ALFA);
  assert.ok(result.coverage_gaps.some((gap) => /Loan em dólar em outra moeda/.test(gap)));
  assert.ok(result.coverage_gaps.some((gap) => /multa e encargos de vencimento antecipado não entram/.test(gap)));
  assert.ok(result.blocks.find((b) => b.title === 'Saldo de caixa sob as suas premissas').rows.some((r) => r.scenario === `Sem ${ALFA}`));
  assert.ok(!JSON.stringify(result.blocks).match(/melhor|recomend|\d{4}-\d{2}-\d{2}/i));
  // Sem caixa declarado: sabe-se o que seria cobrado, e não o saldo.
  const calendar = await run({ horizon_months: 12, ...loss(3, ALFA) });
  assert.equal(calendar.data.position.status, 'not_computable');
  assert.ok(Number(calendar.data.line_loss.institutions[0].called) > 0);
});

test('tela: frase por instituição, ida e volta do guardado e quadro lado a lado', async () => {
  setup();
  const { args } = planArgs({ horizon_months: '12', cash_brl: '1.500.000', cash_source: INPUT.cash_source, inflow_monthly_brl: '400.000', inflow_source: INPUT.inflow_source, outflow_source: INPUT.outflow_source, minimum_cash_brl: '100.000' }, [], null, { institutions: [ALFA, BETA], month: monthAt(2) });
  assert.deepEqual(args.line_loss, { month: monthAt(2), institutions: [ALFA, BETA] });
  assert.match(planArgs({ horizon_months: '12' }, [], { ids: ['x'], received_on: '2027-02-10' }, { institutions: [ALFA, BETA], month: '2027-02' }).errors[0], /uma instituição por vez/);
  const { data } = await run(args), plan = liquidityPlan(data);
  assert.equal(plan.months[0].without.length, 2);
  const [alfa, beta] = lossReading(plan);
  assert.match(alfa, /^Sem Banco Sintético Alfa, o saldo fica abaixo de zero em \w{3}\/\d{4}\. No pior mês, \w{3}\/\d{4}, faltam R\$/);
  assert.match(beta, /^Sem Banco Sintético Beta, /);
  assert.deepEqual(lossReading({ ...plan, base: null }), []);
  const step = { seq: 1, tool: 'project_liquidity_position', status: 'ok', args, executed_at: '2026-12-25T12:00:00Z', result: { data } };
  // Ponto e ponto e vírgula fazem parte do nome.
  const odd = { ...step, args: { ...args, line_loss: { month: monthAt(2), institutions: ['Banco S.A.; Filial 1.5'] } } };
  assert.deepEqual(lossFrom(formFrom([odd]).values), { month: monthAt(2), institutions: ['Banco S.A.; Filial 1.5'] });
  assert.deepEqual(planArgs(formFrom([step]).values, [], null, lossFrom(formFrom([step]).values)).args, args);
  assert.match(suggestedTitle('liquidity', [step]), /^12 meses, perda de Banco Sintético Alfa ou Banco Sintético Beta em /);
  const board = compareSaved([1, 2].map((n) => ({ investigation: { id: String(n), title: `P${n}`, as_of: TODAY, state: 'open' }, steps: [step] })));
  const lowest = board.rows.find((row) => row.id === 'liquidity_lowest');
  assert.equal(lowest.base_status, 'same');
  assert.deepEqual(lowest.cells[0].map((c) => c.value), [data.position.lowest.balance, ...data.line_loss.institutions.map((row) => row.position.lowest.balance)]);
});
