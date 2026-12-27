import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { liquidityPlan, missingTasks } from '../../../lib/finance/liquidity-plan.mjs';
import { proposalCashflow } from '../../../lib/finance/proposal-cashflow.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;

const id = (n) => `00000000-0000-4000-8000-00000000${n}`;
const RFQ = id('0c01'), OPEN_RFQ = id('0c02'), CHOSEN = id('0d01'), LOST = id('0d02'), OPEN = id('0d03'), DECISION = id('0e01'), KONTRACT = id('0f01'), NEW = id('0f02');
const monthDay = (n, day = 14) => { const d = new Date(`${TODAY}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, day)).toISOString().slice(0, 10); };
const START = monthDay(1);
const TERMS = { offered_amount: 4200000, interest_rate_month: 1.4, index: 'pre', term_months: 23, grace_months: 0, amortization: 'sac', fees_amount: 1500, valid_until: monthDay(0, 1), contracting_days: 90 };
const PREMISES = { ...h.PREMISES, startDate: `${TODAY.slice(0, 7)}-01` };
const INPUT = { horizon_months: 12, cash_brl: 1500000, cash_source: 'Saldo consolidado dos bancos', inflow_monthly_brl: 400000, inflow_source: 'Orçamento aprovado de 2027', outflow_source: 'Tesouraria conferiu a lista' };
const tools = (input = {}) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext({ premises: { [h.FAC_CDI]: PREMISES, [h.FAC_CDI2]: PREMISES } }), userTexts: [JSON.stringify(input)] });
const run = (input) => tools(input).project_liquidity_position.execute(input);
const cents = (value) => BigInt(value.replace('.', ''));

function setup() {
  h.reset();
  state.facilities = state.facilities.filter((f) => f.id !== h.FAC_PRE);
  state.rfqs = [{ id: RFQ, title: 'Refinanciamento', status: 'contracted' }, { id: OPEN_RFQ, title: 'Capital de giro', status: 'comparing' }];
  state.proposals = [[CHOSEN, RFQ, h.PROVIDER_A, 'accepted'], [LOST, RFQ, h.PROVIDER_B, 'rejected'], [OPEN, OPEN_RFQ, h.PROVIDER_B, 'submitted']].map(([proposal, rfq_id, provider_id, status]) => ({ id: proposal, rfq_id, provider_id, status, current_version: 1 }));
  state.proposalVersions = [CHOSEN, LOST, OPEN].map((proposal_id) => ({ proposal_id, version: 1, terms: TERMS }));
  state.contracts = [{ id: KONTRACT, decision_id: DECISION, starts_on: START, product: 'credit', status: 'active' }];
  state.decisions = [{ id: DECISION, rfq_id: RFQ, proposal_id: CHOSEN, external_proposal_id: null }];
}
const contracted = (more = {}) => ({ id: NEW, organization_id: ORG, legal_entity_id: ENT, contract_id: KONTRACT, provider_id: h.PROVIDER_A, name: 'Empréstimo prefixado', kind: 'term_loan', currency: 'BRL', indexer: 'pre', rate_pct_year: '18.1559', starts_on: START, maturity_on: monthDay(24), status: 'active', ...more });

test('contratada que ainda não começou não trava o plano, e a lacuna dita é a data, não o saldo', async () => {
  setup();
  const before = await run(INPUT);
  state.facilities.push(contracted());
  const after = await run(INPUT);
  assert.equal(after.data.position.status, 'computed_from_declared_premises');
  assert.deepEqual(after.data.months, before.data.months, 'nem o crédito nem as parcelas entram sozinhos');
  assert.deepEqual(after.data.coverage.not_started, [{ facility_id: NEW, operation: 'Empréstimo prefixado', starts_on: START, contract_id: KONTRACT }]);
  assert.ok(after.coverage_gaps.some((gap) => /^Empréstimo prefixado começa em .* fora desta conta/.test(gap)));
  assert.ok(!after.coverage_gaps.some((gap) => /saldo registrado/.test(gap)));
});

test('a proposta que virou contrato entra no estudo com a data do início, e as recusadas da mesma solicitação não', async () => {
  setup();
  state.facilities.push(contracted());
  const listed = (await tools().list_credit_proposals.execute({})).data.proposals;
  assert.deepEqual(listed.map((row) => row.proposal_id).sort(), [CHOSEN, OPEN].sort());
  assert.match(listed.find((row) => row.proposal_id === CHOSEN).request, /contratada, começa em/);
  const base = await run(INPUT), result = await run({ ...INPUT, funding: { proposal_ids: [CHOSEN], received_on: START } });
  assert.equal(result.error, undefined);
  const [row] = result.data.funding.proposals, flow = proposalCashflow({ terms: TERMS, receivedOn: START });
  assert.deepEqual(row.contracted, { contract_id: KONTRACT, starts_on: START, text: `Contratada, começa em ${START.split('-').reverse().join('/')}` });
  const last = base.data.months.at(-1).month, paid = flow.payments.filter((p) => p.due_on.slice(0, 7) <= last).reduce((sum, p) => sum + p.principal + p.interest, 0n);
  assert.equal(cents(row.position.closing) - cents(base.data.position.closing), cents(flow.gross) - cents(flow.fees) - paid);
  // Contrato assinado: a validade vencida e o prazo de contratação da proposta deixam de ser aviso.
  assert.equal(row.checks, undefined);
  assert.equal((await run({ ...INPUT, funding: { proposal_ids: [LOST], received_on: START } })).error, 'proposal_unavailable');
});

test('dinheiro que já entrou tem saldo na carteira: a proposta sai do estudo para não contar duas vezes', async () => {
  setup();
  state.facilities.push(contracted());
  state.balances.push({ facility_id: NEW, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T00:00:01Z`, outstanding_amount: '4200000.00' });
  assert.equal((await run({ ...INPUT, funding: { proposal_ids: [CHOSEN], received_on: START } })).error, 'proposal_unavailable');
  setup();
  state.contracts[0].starts_on = monthDay(0, 1);
  assert.equal((await run({ ...INPUT, funding: { proposal_ids: [CHOSEN], received_on: START } })).error, 'proposal_unavailable', 'contrato que já começou entra pela carteira');
});

test('empresa sem dívida estuda a primeira proposta: mês sem parcela não vale zero, e sem caixa a tela diz o que falta', async () => {
  setup();
  state.facilities = [];
  assert.equal((await run(INPUT)).data.status, 'no_active_facilities');
  const result = await run({ ...INPUT, funding: { proposal_ids: [OPEN], received_on: START } });
  assert.equal(result.error, undefined);
  const plan = liquidityPlan(result.data);
  assert.equal(plan.base.closing, '5900000.00', 'sem dívida, o plano sem proposta é só o caixa e as entradas declaradas');
  assert.equal(plan.months.length, 12);
  assert.deepEqual([...new Set(plan.months.map((row) => row.due))], [null]);
  assert.notEqual(plan.funding.proposals[0].outcome.closing, plan.base.closing);
  // Falta de caixa declarado é dita junto, para a pessoa saber o que resolver.
  const { cash_brl: _cash, cash_source: _source, ...rest } = INPUT;
  const missing = liquidityPlan((await run({ ...rest, funding: { proposal_ids: [OPEN], received_on: START } })).data);
  assert.equal(missing.months.length, 12);
  assert.deepEqual([missing.base, missing.funding.proposals[0].outcome], [null, null]);
  assert.ok(missing.missing.flatMap((reason) => missingTasks(reason, missing.coverage)).includes('o caixa na data de corte, com a fonte'));
});

test('só a operação que ainda não começou: o plano diz isso e a proposta dela calcula', async () => {
  setup();
  state.facilities = [contracted()];
  const alone = await run(INPUT);
  assert.equal(alone.data.position.closing, '5900000.00');
  assert.equal(alone.data.coverage.not_started.length, 1);
  const result = await run({ ...INPUT, funding: { proposal_ids: [CHOSEN], received_on: START } });
  assert.equal(result.data.funding.proposals[0].position.status, 'computed_from_declared_premises');
});

test('proposta de refinanciamento diz a dívida que troca, e o plano avisa enquanto as duas estão na conta', async () => {
  setup();
  state.facilities.push(contracted());
  const { name: old, contract_id: ORIGIN } = state.facilities.find((row) => row.id === h.FAC_CDI);
  state.events.push({ event_type: 'rfq_created_from_contract', entity_type: 'rfq', entity_id: RFQ, metadata: { contract_id: ORIGIN } });
  const listed = (await tools().list_credit_proposals.execute({})).data.proposals;
  assert.ok(listed.find((row) => row.proposal_id === CHOSEN).request.endsWith(`; para substituir ${old})`));
  assert.equal(listed.find((row) => row.proposal_id === OPEN).request, 'Capital de giro', 'dívida nova não ganha operação a trocar');
  const both = await run({ ...INPUT, funding: { proposal_ids: [CHOSEN], received_on: START } }), check = both.data.funding.proposals[0].checks.at(-1);
  assert.deepEqual([check.code, check.facility_id], ['replaced_still_counted', h.FAC_CDI]);
  assert.match(check.text, /Sem a quitação, as parcelas dela continuam na conta ao lado das novas/);
  assert.ok(both.coverage_gaps.some((gap) => gap.includes(`A solicitação é para substituir ${old}`)));
  const settled = await run({ ...INPUT, funding: { proposal_ids: [CHOSEN], received_on: START, settles: { facility_id: h.FAC_CDI, amount_brl: 700000 } } });
  assert.equal(settled.error, undefined);
  assert.ok(!(settled.data.funding.proposals[0].checks ?? []).some((row) => row.code === 'replaced_still_counted'));
});
