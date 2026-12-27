import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { savedCashPlans } from '../../../lib/api/domains/finance-economic-scenarios.mjs';
import { scenarioRefusalText } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { liquidityPlan } from '../../../lib/finance/liquidity-plan.mjs';
import { proposalCashflow } from '../../../lib/finance/proposal-cashflow.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;

const RFQ = '00000000-0000-4000-8000-000000000a01', P_PRE = '00000000-0000-4000-8000-000000000b01', P_CDI = '00000000-0000-4000-8000-000000000b02', P_GAP = '00000000-0000-4000-8000-000000000b03';
const monthDay = (n, day = 15) => { const d = new Date(`${TODAY}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, day)).toISOString().slice(0, 10); };
const ON = monthDay(1);
const PRE = { offered_amount: 1000000, interest_rate_month: 1.5, index: 'pre', term_months: 24, grace_months: 0, amortization: 'price', fees_amount: 10000 };
const CDI = { offered_amount: 2000000, index: 'cdi', index_spread: 3, term_months: 12, grace_months: 2, amortization: 'sac' };
const TERMS = { ...h.PREMISES, startDate: `${TODAY.slice(0, 7)}-01` };
const DECLARED = { premises: { [h.FAC_CDI]: TERMS, [h.FAC_CDI2]: TERMS } };
const INPUT = { horizon_months: 12, cash_brl: 1500000, cash_source: 'Saldo consolidado dos bancos', inflow_monthly_brl: 400000, inflow_source: 'Orçamento aprovado de 2027', outflow_source: 'Tesouraria conferiu a lista' };
const run = (input) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext(DECLARED), userTexts: [JSON.stringify(input)] }).project_liquidity_position.execute(input);
const cents = (value) => BigInt(value.replace('.', ''));

function setup() {
  h.reset();
  state.facilities = state.facilities.filter((f) => f.id !== h.FAC_PRE);
  state.rfqs = [{ id: RFQ, title: 'Capital de giro 2027', status: 'comparing' }];
  state.proposals = [[P_PRE, h.PROVIDER_A], [P_CDI, h.PROVIDER_B], [P_GAP, h.PROVIDER_A]].map(([id, provider]) => ({ id, rfq_id: RFQ, provider_id: provider, status: 'submitted', current_version: 2 }));
  state.proposalVersions = [
    { proposal_id: P_PRE, version: 2, terms: PRE }, { proposal_id: P_PRE, version: 1, terms: { ...PRE, offered_amount: 1 } }, { proposal_id: P_CDI, version: 2, terms: CDI },
    { proposal_id: P_GAP, version: 2, terms: { offered_amount: 500000, term_months: 12 } }
  ];
}

test('o plano com a proposta é o plano atual mais o crédito líquido menos as parcelas dela, mês a mês', async () => {
  setup();
  const base = await run(INPUT), result = await run({ ...INPUT, funding: { proposal_ids: [P_PRE], received_on: ON } });
  assert.equal(result.error, undefined);
  assert.deepEqual(result.data.months, base.data.months, 'o plano sem proposta não muda');
  const [row] = result.data.funding.proposals;
  assert.equal(row.status, 'calculated');
  const flow = proposalCashflow({ terms: PRE, receivedOn: ON });
  let change = 0n;
  row.months.forEach((m, i) => {
    if (m.month === ON.slice(0, 7)) change += cents(flow.gross) - cents(flow.fees);
    change -= flow.payments.filter((p) => p.due_on.startsWith(m.month)).reduce((sum, p) => sum + p.principal + p.interest, 0n);
    assert.equal(cents(m.balance) - cents(base.data.months[i].balance), change, m.month);
  });
  const all = flow.payments.reduce((sum, p) => sum + p.principal + p.interest, 0n);
  assert.equal(cents(row.payments_in_period) + cents(row.payments_after_period), all, 'o que vence depois do período não some');
  assert.ok(cents(row.payments_after_period) > 0n);
  assert.equal(state.writes, 0);
});

test('quitar uma operação tira as parcelas dela depois da data e põe o valor informado no mês', async () => {
  setup();
  const amount = 2450000;
  const funding = { proposal_ids: [P_CDI], received_on: ON };
  const keep = (await run({ ...INPUT, funding })).data.funding.proposals[0];
  const settle = (await run({ ...INPUT, funding: { ...funding, settles: { facility_id: h.FAC_CDI, amount_brl: amount } } })).data.funding;
  assert.equal(settle.settles.amount, '2450000.00');
  const alone = structuredClone(state.facilities);
  state.facilities = alone.filter((f) => f.id === h.FAC_CDI);
  const only = await economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'E', asOf: TODAY, declared: declaredContext({ premises: { [h.FAC_CDI]: TERMS } }), userTexts: [JSON.stringify(INPUT)] }).project_liquidity_position.execute(INPUT);
  const gone = only.data.months.filter((m) => m.month > ON.slice(0, 7)).reduce((sum, m) => sum + (m.known_total === null ? 0n : cents(m.known_total)), 0n);
  assert.ok(gone > 0n);
  // As parcelas da operação vencem no dia 1: as do mês do crédito já saíram antes do dia 15.
  assert.equal(cents(settle.proposals[0].position.closing) - cents(keep.position.closing), gone - BigInt(amount) * 100n);
});

test('avisos: validade antes do crédito, contratação mais longa, quitação abaixo do principal que resta e crédito menor que ela', async () => {
  setup();
  const base = await run({ ...INPUT, funding: { proposal_ids: [P_PRE], received_on: ON } });
  assert.equal(base.data.funding.proposals[0].checks, undefined, 'sem conflito, nada é acrescentado');
  assert.ok(!base.coverage_gaps.some((gap) => /tarifas não informadas/.test(gap)));
  const before = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  state.proposalVersions = state.proposalVersions.map((v) => (v.proposal_id === P_PRE && v.version === 2 ? { ...v, terms: { ...PRE, valid_until: before(ON, 1), contracting_days: 400 } } : v));
  const settle = async (amount_brl) => run({ ...INPUT, funding: { proposal_ids: [P_PRE, P_CDI], received_on: ON, settles: { facility_id: h.FAC_CDI, amount_brl } } });
  const low = await settle(1000);
  const [pre, cdi] = low.data.funding.proposals, { reading } = low.data.funding.settles;
  assert.deepEqual(pre.checks.map((row) => row.code), ['expired_before_credit', 'credit_too_soon']);
  assert.equal(cdi.checks, undefined);
  assert.equal(reading.covers, false);
  // Parcialmente amortizada: o que resta é o saldo registrado menos o principal da parcela que ainda vence antes do crédito.
  const all = state.facilities;
  state.facilities = all.filter((f) => f.id === h.FAC_CDI);
  const alone = await economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'E', asOf: TODAY, declared: declaredContext({ premises: { [h.FAC_CDI]: TERMS } }), userTexts: [JSON.stringify(INPUT)] }).project_liquidity_position.execute(INPUT);
  state.facilities = all;
  const paid = alone.data.months.filter((m) => m.month > TODAY.slice(0, 7) && m.month <= ON.slice(0, 7)).reduce((sum, m) => sum + cents(m.principal), 0n);
  assert.ok(paid > 0n);
  assert.equal(cents(reading.principal), 250000000n - paid);
  assert.ok(low.coverage_gaps.some((gap) => /^Quitação de .*parte da dívida continua/.test(gap)));
  assert.ok(low.coverage_gaps.some((gap) => /: tarifas não informadas, fora do saldo$/.test(gap)), 'resultado parcial é nomeado');
  assert.ok(low.coverage_gaps.some((gap) => /vale até .*antes do crédito/.test(gap)));
  const exact = await settle(Number(reading.principal));
  assert.equal(exact.data.funding.settles.reading.covers, true);
  assert.deepEqual(exact.data.funding.proposals[0].checks.map((row) => row.code), ['expired_before_credit', 'credit_too_soon', 'credit_below_settlement']);
  // A conta não muda por causa do aviso: a pessoa pode ter negociado o prazo ou o desconto.
  assert.equal(cents(low.data.funding.proposals[1].position.closing) - cents(exact.data.funding.proposals[1].position.closing), cents(reading.principal) - 100000n);
});

test('proposta incompleta aparece com o que falta, sem número, ao lado das que calculam', async () => {
  setup();
  const result = await run({ ...INPUT, funding: { proposal_ids: [P_GAP, P_CDI], received_on: ON } });
  const [gap, cdi] = result.data.funding.proposals;
  assert.equal(gap.status, 'not_calculated');
  assert.match(gap.reason_text, /^Falta a instituição informar: indexador/);
  assert.equal(gap.months, undefined);
  assert.equal(cdi.fees, null, 'tarifa não informada não vira zero');
  assert.ok(cdi.assumptions.includes('tarifas não informadas pela instituição, fora da conta'));
  const table = result.blocks.find((b) => /^Propostas em estudo/.test(b.title));
  assert.deepEqual(table.rows.map((r) => r.fees), ['—', 'Não informadas']);
  assert.ok(!JSON.stringify(result.blocks).match(/melhor|recomend/i), 'não ordena nem recomenda');
});

test('mesma instituição com duas propostas: nomes diferentes no gráfico', async () => {
  setup();
  state.proposalVersions = state.proposalVersions.map((v) => (v.proposal_id === P_GAP ? { ...v, terms: PRE } : v));
  state.externalProposals = [];
  const rows = (await run({ ...INPUT, funding: { proposal_ids: [P_PRE, P_GAP], received_on: ON } })).data.funding.proposals;
  assert.ok(rows.every((row) => row.label.startsWith('Banco Sintético Alfa (')));
});

test('recusas: proposta fora do alcance, data fora do período e operação sem juros calculados', async () => {
  setup();
  const error = async (funding) => (await run({ ...INPUT, funding: { proposal_ids: [P_PRE], received_on: ON, ...funding } })).error;
  assert.equal(await error({ proposal_ids: ['00000000-0000-4000-8000-00000000ffff'] }), 'proposal_unavailable');
  assert.equal(await error({ received_on: TODAY }), 'funding_date_invalid');
  assert.equal(await error({ received_on: monthDay(1, 28).replace(/28$/, '28') }), undefined);
  assert.equal(await error({ received_on: monthDay(14) }), 'funding_date_invalid');
  assert.equal(await error({ settles: { facility_id: h.FAC_PRE, amount_brl: 1000 } }), 'settlement_not_calculated');
  // Quitar quando já não resta parcela somaria a quitação ao vencimento: a mesma dívida paga duas vezes.
  state.facilities = state.facilities.filter((f) => f.id === h.FAC_CDI);
  const settleOn = async (month) => { const input = { ...INPUT, funding: { proposal_ids: [P_PRE], received_on: monthDay(month), settles: { facility_id: h.FAC_CDI, amount_brl: 1000 } } };
    return (await economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'E', asOf: TODAY, declared: declaredContext({ premises: { [h.FAC_CDI]: { ...TERMS, termMonths: 4, graceMonths: 0 } } }), userTexts: [JSON.stringify(input)] }).project_liquidity_position.execute(input)).error; };
  assert.equal(await settleOn(2), undefined);
  assert.equal(await settleOn(6), 'settlement_after_last_installment');
  assert.match(scenarioRefusalText('settlement_after_last_installment'), /duas vezes/);
  const { validate } = economicAgentTools({ token: 'x', organizationId: ORG, entityId: ENT, entityLabel: 'E', asOf: TODAY, declared: declaredContext({}), userTexts: [] }).project_liquidity_position.schema;
  const ok = { ...INPUT, funding: { proposal_ids: [P_PRE], received_on: ON } };
  assert.equal(validate(ok).success, true);
  for (const bad of [{ proposal_ids: [] }, { proposal_ids: [P_PRE, P_PRE] }, { proposal_ids: ['x'] }, { received_on: '2027-02-30' }, { extra: 1 }, { settles: { facility_id: h.FAC_CDI } }, { settles: { facility_id: h.FAC_CDI, amount_brl: 0 } }])
    assert.equal(validate({ ...INPUT, funding: { ...ok.funding, ...bad } }).success, false, JSON.stringify(bad));
});

test('sem caixa declarado as parcelas da proposta entram no calendário e o saldo continua sem número', async () => {
  setup();
  const result = await run({ horizon_months: 12, funding: { proposal_ids: [P_PRE], received_on: ON } });
  const plan = liquidityPlan(result.data);
  assert.equal(plan.status, 'calendar');
  assert.equal(plan.funding.proposals[0].outcome, null);
  assert.ok(plan.months.some((m) => m.proposals[0].due !== null && m.proposals[0].balance === null));
});

// Planos guardados: o que a comparação mostra é a evidência gravada, conferida, e só a da solicitação pedida.
test('planos guardados: só os que estudaram propostas da solicitação, com hash conferido e sem os cancelados', async () => {
  setup();
  const { data } = await run({ ...INPUT, minimum_cash_brl: 100000, funding: { proposal_ids: [P_PRE, P_GAP], received_on: ON } });
  const plain = (await run(INPUT)).data;
  const PLAN = ['00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000e3'];
  const step = (id, seq, result, extra = {}) => ({ investigation_id: id, legal_entity_id: ENT, seq, tool: 'project_liquidity_position', args: INPUT, as_of: TODAY, status: 'ok', executed_at: `${TODAY}T1${seq}:00:00Z`, result_hash: 'h1', result: { data: result }, ...extra });
  // O segundo foi refeito sem propostas; o terceiro foi cancelado.
  const steps = [step(PLAN[0], 1, data), step(PLAN[1], 1, data), step(PLAN[1], 2, plain), step(PLAN[2], 1, data)];
  const investigations = PLAN.map((id, i) => ({ id, title: `Plano ${i + 1}`, state: i === 2 ? 'cancelled' : 'open', as_of: TODAY }));
  const inner = globalThis.fetch, seen = [];
  let hash = 'h1';
  globalThis.fetch = async (url, init) => {
    const text = String(url), params = new URL(text).searchParams;
    const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (text.includes('/rpc/fin_economic_investigation_hash')) return reply(hash);
    if (text.includes('fin_economic_investigation_steps')) {
      seen.push(params);
      const wanted = params.get('result->data->funding->proposals');
      const id = params.get('investigation_id')?.slice(3);
      return reply(steps.filter((row) => (id ? row.investigation_id === id : row.result.data.funding?.proposals.some((p) => p.rfq_id === JSON.parse(wanted.slice(3))[0].rfq_id))));
    }
    if (text.includes('fin_economic_investigations')) return reply(investigations.filter((row) => params.get('id').includes(row.id) && row.state !== 'cancelled'));
    if (text.includes('fin_legal_entities')) return reply([{ id: ENT, legal_name: 'Empresa Sintética S.A.', short_name: 'Sintética' }]);
    return inner(url, init);
  };
  try {
    const { plans, truncated } = await savedCashPlans('user-jwt', ORG, RFQ);
    assert.equal(truncated, false);
    assert.deepEqual(plans.map((row) => [row.title, row.entity_name, row.received_on]), [['Plano 1', 'Sintética', ON]]);
    assert.deepEqual(plans[0].proposals.map((row) => [row.proposal_id, row.version, row.outcome.closing]), [[P_PRE, 2, data.funding.proposals[0].position.closing]], 'a que não calculou fica fora');
    assert.equal(plans[0].base.closing, data.position.closing);
    assert.equal('loss' in plans[0], false);
    // Plano que também estudou a perda de uma instituição: a mesma proposta no lugar dela, como foi gravada.
    const month = monthDay(2).slice(0, 7);
    const both = (await run({ ...INPUT, line_loss: { month, institutions: ['Banco Sintético Beta'] }, funding: { proposal_ids: [P_PRE], received_on: ON } })).data;
    steps.splice(0, steps.length, step(PLAN[0], 1, both));
    const [{ loss }] = (await savedCashPlans('user-jwt', ORG, RFQ)).plans;
    assert.deepEqual([loss.institution, loss.called, loss.outcome.closing], ['Banco Sintético Beta', both.line_loss.institutions[0].called, both.line_loss.institutions[0].position.closing]);
    assert.deepEqual(loss.proposals.map((row) => [row.proposal_id, row.outcome.closing, row.fees_known]), [[P_PRE, both.funding.proposals[0].with_loss.position.closing, true]]);
    // Estresse, folga e registros: quem decide vê os mesmos números de Cenários e se os registros já são outros.
    const worse = (await run({ ...INPUT, inflow_drop_pct: 10, funding: { proposal_ids: [P_PRE], received_on: ON } })).data;
    steps.splice(0, steps.length, { ...step(PLAN[0], 1, worse), executed_at: `${monthDay(-1)}T10:00:00Z` });
    const [quiet] = (await savedCashPlans('user-jwt', ORG, RFQ)).plans;
    assert.deepEqual([quiet.stressed.label, quiet.stressed.closing, quiet.base.margin], ['entradas −10%', worse.scenario.position.closing, worse.position.inflow_margin]);
    assert.equal(quiet.proposals[0].stressed.closing, worse.funding.proposals[0].stressed.position.closing);
    assert.deepEqual([quiet.changes.operations, quiet.changes.unread], [[], []]);
    state.history = [{ facility_id: h.FAC_CDI, organization_id: ORG, changed_at: `${monthDay(-1, 20)}T10:00:00Z`, previous: { maturity_on: '2026-12-31' }, current: { maturity_on: '2027-06-30' } }];
    assert.match((await savedCashPlans('user-jwt', ORG, RFQ)).plans[0].changes.operations[0].lines[0], /Vencimento final de/);
    // Conferência que falha não esconde o plano nem vira "sem mudança".
    state.failTable = 'fin_facility_history';
    const [unread] = (await savedCashPlans('user-jwt', ORG, RFQ)).plans;
    assert.deepEqual([unread.changes, unread.base.closing], [null, worse.position.closing]);
    state.failTable = null;
    assert.ok(seen.every((params) => params.get('organization_id') === `eq.${ORG}`));
    assert.deepEqual((await savedCashPlans('user-jwt', ORG, '00000000-0000-4000-8000-000000000a99')).plans, []);
    hash = 'outro';
    await assert.rejects(savedCashPlans('user-jwt', ORG, RFQ), (e) => e.code === 'step_evidence_tampered');
    assert.equal(state.writes, 0);
  } finally { globalThis.fetch = inner; }
});

// Operação com cronograma registrado e sem juros calculados: índice não lido ou contrato sem as condições do cálculo.
const FAC_IPCA = '00000000-0000-4000-8000-0000000000f7';
function withSchedule(id, dues, extra = {}) {
  const like = h.state.facilities.find((f) => f.id === h.FAC_CDI);
  const total = dues.reduce((sum, [, amount]) => sum + amount, 0);
  state.facilities.push({ ...like, id, name: 'Ponte sintética', indexer: 'ipca', contract_id: null, provider_id: h.PROVIDER_A, schedule_version: 1, maturity_on: dues.at(-1)[0], ...extra });
  state.balances.push({ facility_id: id, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T00:00:00Z`, outstanding_amount: `${total}.00` });
  state.repayments.push(...dues.map(([due_on, amount]) => ({ facility_id: id, schedule_version: 1, due_on, principal_amount: `${amount}.00` })));
}
const balancesOf = (result) => result.data.funding.proposals[0].months.map((m) => m.balance);
const settling = (id = FAC_IPCA, amount_brl = 520000) => ({ proposal_ids: [P_PRE], received_on: ON, settles: { facility_id: id, amount_brl } });
/** A mesma conta sem a operação registrada, com a quitação e os juros ditos à mão. */
async function byHand(events) {
  setup();
  return balancesOf(await run({ ...INPUT, funding: { proposal_ids: [P_PRE], received_on: ON }, events }));
}

test('quitar operação sem juros calculados: vale o cronograma registrado, e os juros até a data são do valor do banco', async () => {
  setup();
  withSchedule(FAC_IPCA, [[monthDay(3, 10), 500000]]);
  const result = await run({ ...INPUT, funding: settling() });
  assert.equal(result.error, undefined);
  // Sem a quitação ninguém sabe os juros do vencimento; com ela, essa parcela não existe mais e o saldo sai.
  assert.equal(result.data.position.status, 'not_computable');
  const { settles } = result.data.funding;
  assert.deepEqual([settles.reading.principal, settles.reading.covers], ['500000.00', true]);
  assert.match(settles.interest_note, /^Os juros de Ponte sintética não foram calculados: o valor para quitar precisa trazer os juros até/);
  assert.doesNotMatch(settles.interest_note, /você informou/);
  assert.ok(result.coverage_gaps.some((gap) => gap.startsWith('Quitação de Ponte sintética: Os juros')));
  // A resposta mostra o saldo que existe, diz que é só com a proposta e nomeia o que falta sem ela.
  const table = result.blocks.find((b) => b.title === 'Saldo de caixa sob as suas premissas');
  assert.deepEqual(table.rows.map((row) => /^Com /.test(row.scenario)), [true]);
  assert.equal(result.blocks.find((b) => b.title === 'Saldo de caixa por mês').series.length, 1);
  assert.ok(result.blocks.some((b) => b.type === 'callout' && /^O saldo acima vale só para os cenários da tabela.*Falta: /.test(b.text)));
  assert.equal(result.coverage, 'partial');
  assert.deepEqual(balancesOf(result), await byHand([{ month: ON.slice(0, 7), label: 'Quitação à mão', outflow_brl: 520000 }]));

  // Parcela antes do crédito continua sendo devida, com juros que ninguém calculou: o saldo não sai.
  setup();
  withSchedule(FAC_IPCA, [[monthDay(1, 10), 100000], [monthDay(3, 10), 400000]]);
  const early = await run({ ...INPUT, funding: settling() });
  assert.equal(early.data.funding.proposals[0].position.status, 'not_computable');
  assert.equal(early.data.funding.settles.reading.principal, '400000.00');
});

test('juros por mês informados: param no mês da quitação se eram só dela; valendo para outra, continuam inteiros e isso é dito', async () => {
  const input = { ...INPUT, other_interest_monthly_brl: 7000, funding: settling() };
  setup();
  withSchedule(FAC_IPCA, [[monthDay(3, 10), 500000]]);
  const alone = await run(input);
  assert.equal(alone.data.position.status, 'computed_from_declared_premises');
  assert.match(alone.data.funding.settles.interest_note, /são só dela e param no mês da quitação\.$/);
  const settlement = { month: ON.slice(0, 7), label: 'Quitação à mão', outflow_brl: 520000 };
  const byMonth = (count) => Array.from({ length: count }, (_, i) => ({ month: monthDay(i).slice(0, 7), label: 'Juros à mão', outflow_brl: 7000 }));
  assert.deepEqual(balancesOf(alone), await byHand([settlement, ...byMonth(1)]));

  setup();
  withSchedule(FAC_IPCA, [[monthDay(3, 10), 500000]]);
  const other = '00000000-0000-4000-8000-0000000000f9', far = monthDay(20, 10);
  withSchedule(other, [[far, 300000]], { name: 'Outra sintética' });
  const shared = await run(input);
  assert.match(shared.data.funding.settles.interest_note, /valem também para outras operações e continuam inteiros depois da quitação\.$/);
  // A outra só vence depois do período: no plano dela entram os juros informados, em todos os meses.
  const months = balancesOf(shared).length;
  const hand = await byHand([settlement, ...byMonth(months - 1)]);
  assert.deepEqual(balancesOf(shared).slice(0, -1), hand.slice(0, -1));
});

test('quitação pelo cronograma: sem parcelas que fechem com o saldo a recusa diz isso; perda da instituição não cobra de novo a dívida quitada', async () => {
  setup();
  withSchedule(FAC_IPCA, [[monthDay(3, 10), 500000]]);
  state.repayments = [];
  assert.equal((await run({ ...INPUT, funding: settling() })).error, 'settlement_not_calculated');
  assert.match(scenarioRefusalText('settlement_not_calculated'), /cronograma de parcelas que feche com o saldo/);

  setup();
  // Outra instituição que não a da proposta; sem CDI na carteira, a proposta prefixada é a que calcula.
  withSchedule(FAC_IPCA, [[monthDay(6, 10), 500000]], { provider_id: h.PROVIDER_B });
  state.facilities = state.facilities.filter((f) => f.id === FAC_IPCA);
  const institution = 'Banco Sintético Beta', lossMonth = monthDay(2).slice(0, 7);
  const lost = await run({ ...INPUT, other_interest_monthly_brl: 7000, line_loss: { month: lossMonth, institutions: [institution] }, funding: settling() });
  assert.equal(lost.error, undefined);
  const [row] = lost.data.funding.proposals;
  assert.equal(row.with_loss.status, 'calculated');
  assert.equal(row.with_loss.called, '0.00');
  assert.deepEqual(row.with_loss.months, row.months, 'quitada antes, não há o que cobrar');
});
