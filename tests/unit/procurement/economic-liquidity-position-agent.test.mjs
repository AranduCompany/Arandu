import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { liquidityPlan, missingTasks } from '../../../lib/finance/liquidity-plan.mjs';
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

// Prefixada com taxa e cronograma no cadastro (ARA-51): falta só a contagem de dias, que é da pessoa.
const withFixed = ({ rate = '18.5', due = [[2, '300000.00'], [5, '200000.00']] } = {}) => {
  h.reset();
  state.facilities.forEach((f) => { f.schedule_version = 1; if (f.id === h.FAC_PRE) f.rate_pct_year = rate; });
  for (const [months, principal_amount] of due) state.repayments.push({ facility_id: h.FAC_PRE, schedule_version: 1, due_on: next(months), principal_amount });
};
const total = (rows, key) => rows.reduce((sum, m) => sum + (m[key] === null ? 0 : Number(m[key])), 0);

test('prefixada: a tela sabe o que falta; com a contagem declarada os juros saem da taxa e do saldo do cadastro', async () => {
  withFixed();
  const asking = await run(INPUT);
  assert.deepEqual(asking.data.coverage.fixed_rate, { basis: null, operations: [{ operation: 'Financiamento prefixado', rate_pct_year: '18.5' }] });
  assert.deepEqual([asking.coverage, asking.data.coverage.without_interest], ['calendar_only', ['Financiamento prefixado']]);
  const done = await run({ ...INPUT, fixed_rate_basis: 'calendar_365' });
  assert.equal(done.data.position.status, 'computed_from_declared_premises');
  assert.deepEqual(done.data.coverage.without_interest, []);
  // Conta à parte: 500 mil até a primeira parcela e 200 mil até a segunda, juros compostos em dias corridos.
  const days = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000, grow = (value, n) => value * (1.185 ** (n / 365) - 1);
  const expected = grow(500000, days(TODAY, next(2))) + grow(200000, days(next(2), next(5)));
  onlyCdi();
  const others = await run(INPUT);
  assert.ok(Math.abs(total(done.data.months, 'interest') - total(others.data.months, 'interest') - expected) < 0.02);
  assert.ok(Math.abs(total(done.data.months, 'principal') - total(others.data.months, 'principal') - 500000) < 0.005);
  assert.match(done.blocks.at(-1).text, /Financiamento prefixado \(18,5% ao ano\) pela taxa do cadastro, efetiva ao ano, em dias corridos, base 365: correm da data de corte/);
  assert.match(done.sources[0].methodology, /fixed-rate-interest-v1/);
  assert.doesNotMatch(others.sources[0].methodology, /fixed-rate/);
  assert.equal(state.writes, 0);
});

test('prefixada: a contagem precisa ter sido dita, e só as opções da lista valem', async () => {
  withFixed();
  const input = { ...INPUT, fixed_rate_basis: 'business_252' };
  const said = 'Tenho 1500000 em caixa e entram 400000 por mês. Saldo consolidado dos bancos. Orçamento aprovado de 2027. Tesouraria conferiu a lista.';
  assert.equal((await run(input, [said])).error, 'assumption_not_declared');
  assert.equal((await run(input, [`${said} O contrato conta 252 dias úteis.`])).error, undefined);
  assert.equal((await run(input, [`${said} O contrato conta 360 dias.`])).error, 'assumption_not_declared');
  const { validate } = catalog([]).project_liquidity_position.schema;
  for (const bad of ['252', 'toString', '', null, 252]) assert.equal(validate({ ...INPUT, fixed_rate_basis: bad }).success, false, String(bad));
});

test('prefixada sem taxa ou com cronograma que não cobre o saldo continua pedindo o valor da pessoa', async () => {
  // O motivo é dito, porque cada um se resolve em um lugar: taxa no cadastro, parcelas no cronograma.
  for (const [options, reason, task] of [[{ rate: null }, 'rate_missing', 'registrar a taxa de Financiamento prefixado, ou informar os juros por mês'],
    [{ due: [[2, '300000.00']] }, 'schedule_short', 'completar o cronograma de Financiamento prefixado até fechar com o saldo, ou informar os juros por mês']]) {
    withFixed(options);
    const result = await run({ ...INPUT, fixed_rate_basis: 'calendar_360' });
    assert.equal(result.data.coverage.fixed_rate, undefined, JSON.stringify(options));
    assert.deepEqual([result.coverage, result.data.coverage.without_interest], ['calendar_only', ['Financiamento prefixado']]);
    assert.deepEqual(result.data.coverage.interest_gaps.map((row) => row.reason), [reason]);
    assert.deepEqual(result.data.position.reasons.flatMap((text) => missingTasks(text, liquidityPlan(result.data).coverage)), [task]);
  }
});

test('prefixada: o choque no CDI não mexe nela, e a perda da instituição usa os juros calculados', async () => {
  withFixed();
  const input = { ...INPUT, fixed_rate_basis: 'calendar_360' };
  const shocked = await run({ ...input, cdi_shock_pp: '2' });
  const moved = total(shocked.data.scenario.months, 'interest') - total(shocked.data.months, 'interest');
  onlyCdi();
  const alone = await run({ ...INPUT, cdi_shock_pp: '2' });
  assert.ok(Math.abs(moved - (total(alone.data.scenario.months, 'interest') - total(alone.data.months, 'interest'))) < 0.005);
  withFixed();
  const month = next(3).slice(0, 7);
  const lost = await run({ ...input, line_loss: { month, institutions: ['Banco Sintético Alfa'] } });
  const row = lost.data.line_loss.institutions[0];
  assert.equal(row.status, 'calculated');
  // Depois do mês da perda sobram 200 mil de principal da prefixada, cobrados de uma vez.
  assert.equal(row.operations.find((o) => o.operation === 'Financiamento prefixado').amount, '200000.00');
  assert.ok(row.months.filter((m) => m.month > month).every((m, i, list) => m.known_total === null || Number(m.known_total) <= Number(lost.data.months.find((x) => x.month === m.month).known_total)));
});

test('prefixada quitada por uma proposta: pede a contagem antes; depois tira do plano só o que venceria', async () => {
  const RFQ = '00000000-0000-4000-8000-000000000a01', OFFER = '00000000-0000-4000-8000-000000000b01';
  const setup = () => {
    withFixed();
    state.rfqs = [{ id: RFQ, title: 'Troca do prefixado', status: 'comparing' }];
    state.proposals = [{ id: OFFER, rfq_id: RFQ, provider_id: h.PROVIDER_B, status: 'submitted', current_version: 1 }];
    state.proposalVersions = [{ proposal_id: OFFER, version: 1, terms: { offered_amount: 200000, interest_rate_month: 1.2, index: 'pre', term_months: 12, grace_months: 0, amortization: 'price', fees_amount: 0 } }];
  };
  const receivedOn = next(3), input = { ...INPUT, funding: { proposal_ids: [OFFER], received_on: receivedOn, settles: { facility_id: h.FAC_PRE, amount_brl: 205000 } } };
  setup();
  assert.equal((await run(input)).error, 'settlement_basis_missing');
  setup();
  const done = await run({ ...input, fixed_rate_basis: 'thirty_360' });
  assert.equal(done.error, undefined);
  const [offer] = done.data.funding.proposals;
  assert.equal(offer.status, 'calculated');
  // No mês da parcela que deixou de existir, a diferença é a prestação da proposta menos principal e juros da prefixada.
  const month = next(5).slice(0, 7), at = (rows) => Number(rows.find((m) => m.month === month).known_total);
  const payment = 200000 * 0.012 / (1 - 1.012 ** -12), interest = 200000 * (1.185 ** (90 / 360) - 1);
  assert.ok(Math.abs(at(offer.months) - at(done.data.months) - (payment - 200000 - interest)) < 0.03, `${at(offer.months) - at(done.data.months)}`);
  // Antes da quitação a operação continua no plano.
  const before = next(2).slice(0, 7);
  assert.equal(offer.months.find((m) => m.month === before).known_total, done.data.months.find((m) => m.month === before).known_total);
});

test('juros que faltam em CDI ou IPCA: índice não lido e contrato incompleto são tarefas diferentes', async () => {
  const setup = () => {
    onlyCdi();
    state.facilities.forEach((f) => { f.schedule_version = 1; });
    for (const facility of [h.FAC_CDI, h.FAC_CDI2]) { const balance = state.balances.filter((b) => b.facility_id === facility).at(-1); state.repayments.push({ facility_id: facility, schedule_version: 1, due_on: next(4), principal_amount: balance.outstanding_amount }); }
  };
  const tasks = (data) => data.position.reasons.flatMap((reason) => missingTasks(reason, liquidityPlan(data).coverage));
  setup();
  assert.deepEqual((await run(INPUT)).data.coverage.interest_gaps, [], 'com o motor calculado não há lacuna');
  // Sem as premissas do cronograma, o motor de CDI não calcula nenhuma das duas.
  const incomplete = (await economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext(), userTexts: [JSON.stringify(INPUT)] }).project_liquidity_position.execute(INPUT)).data;
  assert.deepEqual(incomplete.coverage.interest_gaps.map((row) => [row.indicator, row.reason]), [['CDI', 'incomplete'], ['CDI', 'incomplete']]);
  assert.deepEqual(tasks(incomplete), [`completar o contrato de ${incomplete.coverage.without_interest.join(', ')}, ou informar os juros por mês`]);
  setup();
  state.bcb = 'unavailable';
  const unread = (await run(INPUT)).data;
  assert.deepEqual(unread.coverage.interest_gaps.map((row) => row.reason), ['not_read', 'not_read']);
  assert.deepEqual(tasks(unread), [`os juros por mês de ${unread.coverage.without_interest.join(', ')}: sem leitura completa do CDI do Banco Central nesta data de corte`]);
  setup();
  state.bcb = 'unavailable';
  assert.equal((await run({ ...INPUT, other_interest_monthly_brl: 8000 })).data.position.status, 'computed_from_declared_premises', 'o valor da pessoa continua resolvendo');
});

test('proposta em IPCA entra no plano com o acumulado observado de 12 meses, e a série é citada; sem o IPCA só ela fica sem conta', async () => {
  const RFQ = '00000000-0000-4000-8000-000000000a01', REAL = '00000000-0000-4000-8000-000000000b01', FIXED = '00000000-0000-4000-8000-000000000b02';
  const setup = (real = {}) => {
    onlyCdi();
    state.rfqs = [{ id: RFQ, title: 'Alongar o giro', status: 'comparing' }];
    state.proposals = [{ id: REAL, rfq_id: RFQ, provider_id: h.PROVIDER_B, status: 'submitted', current_version: 1 }, { id: FIXED, rfq_id: RFQ, provider_id: h.PROVIDER_A, status: 'submitted', current_version: 1 }];
    state.proposalVersions = [{ proposal_id: REAL, version: 1, terms: { offered_amount: 600000, index: 'ipca', index_spread: 6.5, term_months: 24, grace_months: 0, amortization: 'sac', fees_amount: 0, ...real } },
      { proposal_id: FIXED, version: 1, terms: { offered_amount: 600000, index: 'pre', interest_rate_month: 1.2, term_months: 24, grace_months: 0, amortization: 'sac', fees_amount: 0 } }];
  };
  const input = { ...INPUT, funding: { proposal_ids: [REAL, FIXED], received_on: next(1) } };
  setup();
  const done = await run(input);
  assert.equal(done.error, undefined);
  const { funding } = done.data, [real, fixed] = funding.proposals;
  assert.deepEqual([real.status, fixed.status], ['calculated', 'calculated']);
  // Primeira parcela: 1/24 do principal corrigido por um mês e juros reais sobre ele.
  const first = next(2).slice(0, 7), at = (rows) => Number(rows.find((m) => m.month === first).known_total);
  const ipca = 1 + Number(funding.annual_ipca.value) / 100, updated = 600000 * ipca ** (1 / 12);
  assert.ok(Math.abs(at(real.months) - at(done.data.months) - updated * (1 / 24 + 1.065 ** (1 / 12) - 1)) < 0.03);
  assert.match(funding.rates_text, /^IPCA de \d+,\d+% em 12 meses, até \d{2}\/\d{4}$/);
  assert.ok(done.sources.some((row) => row.source_id === 'series:sgs-433'));
  assert.ok(real.assumptions.includes('IPCA acumulado em 12 meses mantido até o fim do contrato'));
  assert.equal(liquidityPlan(done.data).funding.rates_text, funding.rates_text);
  // O choque declarado é de CDI: a proposta em IPCA não se move com ele.
  const shocked = (await run({ ...input, cdi_shock_pp: '2' })).data.funding.proposals[0];
  assert.deepEqual(shocked.months, real.months);
  assert.ok(Number(shocked.stressed.position.closing) < Number(shocked.position.closing), 'a dívida atual em CDI sente o choque');
  setup();
  state.bcb = 'ipca_unavailable';
  const unread = await run(input);
  assert.deepEqual(unread.data.funding.proposals.map((row) => row.status), ['not_calculated', 'calculated']);
  assert.match(unread.data.funding.proposals[0].reason_text, /IPCA acumulado em 12 meses não está disponível/);
  assert.ok(!unread.sources.some((row) => row.source_id === 'series:sgs-433') && unread.data.funding.annual_ipca === undefined && unread.data.funding.rates_text === undefined);
});

test('mês do menor saldo e mês mais pesado abertos por operação, com o mesmo total do plano e uma leitura só do CDI', async () => {
  onlyCdi();
  const result = await run({ ...INPUT, cdi_shock_pp: '1' });
  assert.equal(state.sent.filter((entry) => /sgs\.12\b/.test(entry.url)).length, 1, 'o choque e a abertura por operação reaproveitam a mesma leitura');
  const { tight_months: tight, months, position } = result.data;
  assert.ok(tight.length >= 1 && tight.some((row) => row.lowest_balance && row.month === position.lowest.month));
  const cents = (value) => BigInt(value.replace('.', ''));
  for (const row of tight) {
    const plan = months.find((m) => m.month === row.month);
    assert.equal(row.total, plan.known_total ?? '0.00');
    assert.equal(row.operations.reduce((sum, item) => sum + cents(item.principal) + cents(item.interest), 0n), cents(row.total), 'as duas operações em CDI somam o mês');
  }
  const heavy = tight.find((row) => row.heaviest);
  assert.deepEqual(heavy.operations.map((row) => row.operation).sort(), ['Capital de giro Alfa', 'Capital de giro Beta']);
  assert.ok(result.blocks.some((block) => block.type === 'table' && /^O que vence em .+: .*mês mais pesado(, igual a .+)?$/.test(block.title)));
  assert.deepEqual(liquidityPlan(result.data).tight_months, tight);
  // Sem premissas de caixa não há menor saldo, mas o mês mais pesado continua respondido.
  onlyCdi();
  const calendar = await run({ horizon_months: 12 }, []);
  assert.deepEqual(calendar.data.tight_months.map((row) => [row.lowest_balance, row.heaviest]), [[false, true]]);
});
