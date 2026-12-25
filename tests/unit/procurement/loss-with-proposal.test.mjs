import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { lossDate, lossWithProposal } from '../../../lib/finance/line-loss.mjs';
import { liquidityPlan, lossReading, planArgs, studyFrom, lossFrom } from '../../../lib/finance/liquidity-plan.mjs';
import { compareSaved, formFrom } from '../../../lib/finance/saved-scenarios.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Perda de uma instituição com o crédito de uma proposta no lugar (ARA-51). Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const ALFA = 'Banco Sintético Alfa', BETA = 'Banco Sintético Beta';
const RFQ = '00000000-0000-4000-8000-000000000a01', FROM_A = '00000000-0000-4000-8000-000000000b01', FROM_B = '00000000-0000-4000-8000-000000000b02';
const monthAt = (n) => { const d = new Date(`${TODAY}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 7); };
const TERMS = { ...h.PREMISES, startDate: `${TODAY.slice(0, 7)}-01` };
const PRE = { offered_amount: 1000000, interest_rate_month: 1.5, index: 'pre', term_months: 24, grace_months: 0, amortization: 'price', fees_amount: 10000 };
const CDI = { offered_amount: 2000000, index: 'cdi', index_spread: 3, term_months: 12, grace_months: 2, amortization: 'sac' };
const INPUT = { horizon_months: 12, cash_brl: 1500000, cash_source: 'Saldo consolidado dos bancos', inflow_monthly_brl: 400000, inflow_source: 'Orçamento aprovado de 2027', outflow_source: 'Tesouraria conferiu a lista' };
const run = (input) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext({ premises: { [h.FAC_CDI]: TERMS, [h.FAC_CDI2]: TERMS } }), userTexts: [JSON.stringify(input)] }).project_liquidity_position.execute(input);
const cents = (value) => { const v = BigInt(String(value).replace(/[-.]/g, '')); return String(value).startsWith('-') ? -v : v; };
const both = (lost, ids, { loss = 3, on = 2, settles } = {}) => ({ ...INPUT, line_loss: { month: monthAt(loss), institutions: [lost] }, funding: { proposal_ids: ids, received_on: `${monthAt(on)}-15`, ...(settles ? { settles } : {}) } });
function setup() {
  h.reset();
  state.facilities = state.facilities.filter((f) => f.id !== h.FAC_PRE);
  state.rfqs = [{ id: RFQ, title: 'Capital de giro 2027', status: 'comparing' }];
  state.proposals = [[FROM_A, h.PROVIDER_A], [FROM_B, h.PROVIDER_B]].map(([id, provider]) => ({ id, rfq_id: RFQ, provider_id: provider, status: 'submitted', current_version: 1 }));
  state.proposalVersions = [{ proposal_id: FROM_A, version: 1, terms: PRE }, { proposal_id: FROM_B, version: 1, terms: CDI }];
}

test('com a proposta no lugar, o mês muda exatamente o que a perda e o crédito mudam em separado', async () => {
  setup();
  const input = both(ALFA, [FROM_B]);
  const { data, error } = await run(input);
  assert.equal(error, undefined);
  const { funding: _f, ...lossOnly } = input, { line_loss: _l, ...offerOnly } = input;
  const base = (await run(INPUT)).data, lost = (await run(lossOnly)).data.line_loss.institutions[0], offer = (await run(offerOnly)).data.funding.proposals[0];
  assert.deepEqual(data.months, base.months, 'o plano com a dívida mantida não muda');
  assert.deepEqual(data.line_loss.institutions[0], lost, 'a perda sem crédito novo não muda');
  const { with_loss: swap, ...alone } = data.funding.proposals[0];
  assert.deepEqual(alone, offer, 'a proposta sozinha não muda');
  assert.equal(swap.status, 'calculated');
  assert.equal(swap.called, lost.called);
  swap.months.forEach((m, i) => {
    assert.equal(cents(m.balance), cents(lost.months[i].balance) + cents(offer.months[i].balance) - cents(base.months[i].balance), m.month);
  });
  assert.ok(cents(swap.position.lowest.balance) > cents(lost.position.lowest.balance));
  assert.equal(state.writes, 0);
});

test('proposta da própria instituição perdida não entra no lugar dela; as outras entram', async () => {
  setup();
  const { data, coverage_gaps: gaps } = await run(both(ALFA, [FROM_A, FROM_B]));
  assert.deepEqual(data.funding.proposals.map((row) => row.with_loss.status), ['not_calculated', 'calculated']);
  assert.match(data.funding.proposals[0].with_loss.reason_text, /^A proposta é de Banco Sintético Alfa, a instituição que deixaria de manter a dívida\.$/);
  assert.ok(gaps.some((gap) => /no lugar de Banco Sintético Alfa: A proposta é de/.test(gap)));
  const plan = liquidityPlan(data);
  assert.deepEqual([plan.loss.proposals.map((row) => row.label), plan.loss.proposals_refused.map((row) => row.label)], [[BETA], [ALFA]]);
  assert.ok(plan.months.every((row) => row.replaced.length === 1 && row.without.length === 1 && row.proposals.length === 2));
  assert.equal(plan.funding.proposals.some((row) => 'with_loss' in row), false);
});

test('a dívida é paga uma vez: quitada antes, sai da cobrança; cobrada antes, não é quitada de novo', async () => {
  setup();
  const settles = { facility_id: h.FAC_CDI, amount_brl: 2300000 };
  const quit = (await run(both(ALFA, [FROM_B], { settles }))).data, early = quit.funding.proposals[0];
  // A única operação da instituição foi quitada pelo crédito: não sobra nada a cobrar, e o caixa é o da proposta sozinha.
  assert.equal(early.with_loss.called, '0.00');
  assert.deepEqual(early.with_loss.months, early.months);
  assert.doesNotMatch(lossReading(liquidityPlan(quit))[1], /paga a cobrança/);
  const late = (await run(both(ALFA, [FROM_B], { loss: 2, on: 3, settles }))).data.funding.proposals[0];
  assert.equal(late.with_loss.status, 'not_calculated');
  assert.ok(late.with_loss.reason_text.includes(`já teria sido cobrada em ${lossDate(monthAt(2)).split('-').reverse().join('/')}, antes de o crédito entrar.`), late.with_loss.reason_text);
  // Quitar operação de outra instituição não muda o que esta cobra.
  const other = (await run(both(ALFA, [FROM_B], { settles: { facility_id: h.FAC_CDI2, amount_brl: 900000 } }))).data;
  assert.equal(other.funding.proposals[0].with_loss.called, other.line_loss.institutions[0].called);
});

test('sem o que cobrar não há troca; sem identificador, vale o nome; motor que não confere vira recusa', () => {
  const op = { facility_id: 'x', operation: 'Giro', channel: 'cdi', flows: [{ due_on: '2027-06-15', principal: 100n, interest: 1n }] };
  const base = { loss: { month: '2027-03', institution: ALFA, provider_id: 'a', operations: [op] }, provider: { id: 'b', name: BETA }, receivedOn: '2027-02-15', study: { events: [], payments: [], settles: null } };
  const plan = { ok: true, known_total: '1.00', position: { status: 'not_computable' }, months: [] };
  assert.equal(lossWithProposal({ ...base, loss: { ...base.loss, month: '2027-08' }, project: () => plan }), null);
  assert.equal(lossWithProposal({ ...base, provider: { id: null, name: ` ${ALFA.toUpperCase()}` }, project: () => plan }).status, 'not_calculated');
  assert.equal(lossWithProposal({ ...base, project: () => ({ ok: false }) }).status, 'not_calculated');
  assert.deepEqual(lossWithProposal({ ...base, project: () => plan }), { status: 'calculated', called: '1.00', known_total: '1.00', position: plan.position, months: [] });
});

test('blocos, frases e guardado: a troca tem nome próprio e nada é indicado', async () => {
  setup();
  const result = await run(both(ALFA, [FROM_B])), label = `Sem ${ALFA}, com ${BETA}`;
  assert.ok(result.blocks.find((b) => b.title === 'Saldo de caixa sob as suas premissas').rows.some((r) => r.scenario === label));
  assert.ok(result.blocks.find((b) => b.type === 'chart').series.some((s) => s.label === label));
  assert.match(result.sources[0].methodology, /line-loss-with-proposal-v1$/);
  assert.ok(!JSON.stringify(result.blocks).match(/melhor|vencedor|recomend/i));
  const plan = liquidityPlan(result.data), [first, second] = lossReading(plan);
  assert.match(first, /^Sem Banco Sintético Alfa, /);
  assert.match(second, /^Sem Banco Sintético Alfa e com o crédito de Banco Sintético Beta, .* As tarifas da proposta não foram informadas e ficam fora\.$/);
  const step = { seq: 1, tool: 'project_liquidity_position', status: 'ok', args: both(ALFA, [FROM_B]), executed_at: '2026-12-25T12:00:00Z', result: { data: result.data } };
  const { values } = formFrom([step]);
  assert.deepEqual(planArgs(values, [], studyFrom(values), lossFrom(values)).args, step.args);
  const board = compareSaved([{ investigation: { id: '1', title: 'P', as_of: TODAY, state: 'open' }, steps: [step] }]);
  assert.deepEqual(board.scenarios[0].columns.map((c) => c.label), ['Taxas atuais', `Sem ${ALFA}`, label]);
  assert.equal(board.rows.find((row) => row.id === 'liquidity_lowest').cells[0][2].value, result.data.funding.proposals[0].with_loss.position.lowest.balance);
  // Só com propostas, cada uma também tem coluna no quadro lado a lado.
  const { line_loss: _l, ...only } = step.args, alone = { ...step, args: only, result: { data: (await run(only)).data } };
  assert.deepEqual(compareSaved([{ investigation: { id: '2', title: 'Q', as_of: TODAY, state: 'open' }, steps: [alone] }]).scenarios[0].columns.map((c) => c.label), ['Taxas atuais', `Com ${BETA}`]);
});
