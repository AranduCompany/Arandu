import test from 'node:test';
import assert from 'node:assert/strict';
import { declaredContext, economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { INVESTIGATION_TOOLS, nextSteps } from '../../../lib/api/domains/finance-economic-investigations.mjs';
import { buildArgs, hasParamForm } from '../../../lib/finance/economic-investigation-params.mjs';
import { eligibleToRun } from '../../../lib/finance/economic-investigation-run.mjs';
import { TOOL_LABEL } from '../../../lib/finance/tool-labels.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Propostas contra a cobertura mínima de juros, na conversa e na investigação (ARA-51, ARA-31). Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const TOOL = 'compare_proposal_interest_coverage', FLOOR = 'Cobertura de juros';
const RFQ = '00000000-0000-4000-8000-000000000a01', FROM_A = '00000000-0000-4000-8000-000000000b01', FROM_B = '00000000-0000-4000-8000-000000000b02';
const all = (said = '', asOf = TODAY) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf, declared: declaredContext(), userTexts: [said] });
const run = async (input, said = JSON.stringify(input)) => { const t = all(said)[TOOL]; assert.equal(t.schema.validate(input).success, true, 'argumentos aceitos'); return t.execute(input); };
const cells = (result) => result.blocks.flatMap((b) => [b.title ?? '', ...(b.rows ?? []).flatMap((r) => Object.values(r)), b.text ?? '']).join(' | ').replace(/\u00a0/g, ' ');
const offer = (more = {}) => ({ offered_amount: 1000000, interest_rate_month: 1.5, index: 'pre', term_months: 24, grace_months: 0, amortization: 'price', ...more });
function setup({ floor = true } = {}) {
  h.reset();
  state.facilities.forEach((f) => { if (f.id === h.FAC_CDI) f.name = 'Linha CDI'; });
  state.rfqs = [{ id: RFQ, title: 'Capital de giro 2027', status: 'comparing' }];
  state.proposals = [[FROM_A, h.PROVIDER_A], [FROM_B, h.PROVIDER_B]].map(([id, provider]) => ({ id, rfq_id: RFQ, provider_id: provider, status: 'submitted', current_version: 1 }));
  state.proposalVersions = [{ proposal_id: FROM_A, version: 1, terms: offer() }, { proposal_id: FROM_B, version: 1, terms: offer({ offered_amount: 2000000, amortization: 'sac' }) }];
  state.obligations = [{ id: 'o1', title: 'Dívida líquida / EBITDA', kind: 'financial_covenant', status: 'active' }, ...(floor ? [{ id: 'o2', title: FLOOR, kind: 'financial_covenant', status: 'active' }] : [])];
  state.covenants = [{ obligation_id: 'o1', metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', currency: null }, { obligation_id: 'o2', metric: 'EBITDA / despesa financeira', operator: 'ge', threshold: '2', unit: 'ratio', currency: null }];
}
const CASE = { covenant_title: FLOOR, ebitda_brl: 500000, interest_expense_brl: 200000, period_months: 3 };
/** Juros dos três primeiros meses, recalculados à parte. */
function interestOf({ principal, rate, months, system }) {
  const payment = principal * rate / (1 - (1 + rate) ** -months);
  let balance = principal, total = 0;
  for (let k = 0; k < 3; k += 1) { const interest = balance * rate; total += interest; balance -= system === 'price' ? payment - interest : principal / months; }
  return total;
}

test('está no catálogo da investigação, com nome e formulário; pede a pessoa e nunca roda sozinha', () => {
  assert.ok(INVESTIGATION_TOOLS.scenarios.includes(TOOL) && !INVESTIGATION_TOOLS.reads.includes(TOOL));
  assert.ok(TOOL_LABEL[TOOL] && hasParamForm(TOOL));
  assert.deepEqual(buildArgs(TOOL, { covenant_title: FLOOR, ebitda_brl: '500.000,00', interest_expense_brl: '200.000,00', period_months: '3', cdi_pct: '14,9' }).args, { ...CASE, cdi_pct: 14.9 });
  assert.deepEqual(buildArgs(TOOL, { covenant_title: FLOOR, ebitda_brl: '1' }).errors, ['Falta: Despesa financeira do período.', 'Falta: Período dos dois valores.']);
  assert.match(buildArgs(TOOL, { covenant_title: FLOOR, ebitda_brl: '1', interest_expense_brl: '1', period_months: '3', payoff_interest_brl: '1' }).errors[0], /informe também Operação quitada/);
});

test('índice de hoje e de cada proposta, na ordem do registro, com os juros do mesmo número de meses', async () => {
  setup();
  const result = await run({ ...CASE, ebitda_drop_pct: 10 });
  const { data } = result;
  assert.deepEqual([data.minimum, data.declared.period, data.today.map((c) => [c.ratio, c.situation, c.expense_room_brl])], ['≥ 2x', 'um trimestre', [['2,5x', 'Dentro do limite', '50000.00'], ['2,25x', 'Dentro do limite', '25000.00']]]);
  assert.deepEqual(data.proposals.map((p) => p.institution), ['Banco Sintético Alfa', 'Banco Sintético Beta']);
  const expected = [interestOf({ principal: 1000000, rate: 0.015, months: 24, system: 'price' }), interestOf({ principal: 2000000, rate: 0.015, months: 24, system: 'sac' })];
  data.proposals.forEach((p, i) => assert.ok(Math.abs(Number(p.interest_in_period_brl) - expected[i]) < 0.05, `${p.interest_in_period_brl} x ${expected[i]}`));
  assert.deepEqual(data.proposals.map((p) => p.cases.map((c) => c.situation)), [['Dentro do limite', 'Abaixo do mínimo'], ['Abaixo do mínimo', 'Abaixo do mínimo']]);
  assert.match(cells(result), /Não confirma conformidade nem prevê EBITDA/);
  assert.doesNotMatch(cells(result), /[0-9a-f]{8}-[0-9a-f]{4}|undefined|null|NaN|\d{4}-\d{2}-\d{2}|melhor|recomend|vencedor/i);
  assert.deepEqual([result.coverage, result.methodology, state.writes], ['calculated', 'coverage-proposals-v1', 0]);
});

test('proposta com a validade vencida continua na conta, e a leitura diz para confirmar', async () => {
  setup();
  const before = await run(CASE);
  state.proposalVersions.forEach((row) => { row.terms.valid_until = '2020-01-31'; });
  const after = await run(CASE);
  assert.deepEqual(after.data.proposals, before.data.proposals);
  assert.equal(Object.hasOwn(before.data, 'expired'), false);
  assert.match(cells(after), /Propostas com a validade vencida: Banco Sintético Alfa \(Capital de giro 2027\), em 31\/01\/2020; Banco Sintético Beta \(Capital de giro 2027\), em 31\/01\/2020\. Confirme com as instituições/);
});

test('CDI é premissa da pessoa: sem ele a proposta em CDI fica sem conta e as outras continuam', async () => {
  setup();
  state.proposalVersions[1].terms = offer({ index: 'cdi', index_spread: 3, interest_rate_month: undefined });
  const without = await run(CASE);
  assert.deepEqual([without.coverage, without.data.proposals[0].not_calculated, without.data.proposals[1].not_calculated], ['partial', null, 'Proposta em CDI: informe o CDI para ter a conta.']);
  assert.match(without.coverage_gaps[0], /^Banco Sintético Beta: Proposta em CDI/);
  const withCdi = await run({ ...CASE, cdi_pct: 14.9 });
  assert.equal(withCdi.data.proposals[1].not_calculated, null);
  assert.match(cells(withCdi), /CDI de 14,9% ao ano, constante/);
});

test('quitação: os juros da operação só saem da despesa quando a pessoa os informa', async () => {
  setup();
  const kept = await run({ ...CASE, settles_operation: 'Linha CDI' });
  assert.match(cells(kept), /Os juros de Linha CDI continuam na conta, porque não foram informados/);
  const removed = await run({ ...CASE, settles_operation: 'Linha CDI', payoff_interest_brl: 80000 });
  const after = (r) => Number(r.data.proposals[0].expense_after_brl);
  assert.equal(Math.round((after(kept) - after(removed)) * 100), 8000000);
  assert.equal((await run({ ...CASE, settles_operation: 'Linha inexistente' })).error, 'operation_not_found');
});

test('nada é assumido: cada valor precisa ter sido escrito; o período vale por extenso', async () => {
  setup();
  const text = 'EBITDA de 500.000,00 e despesa de 200.000,00 no trimestre';
  assert.equal((await run(CASE, text)).error, undefined);
  for (const [input, said] of [[CASE, 'A proposta cabe na cobertura de juros?'], [CASE, 'EBITDA de 500.000,00 e despesa de 200.000,00'], [{ ...CASE, period_months: 12 }, text], [{ ...CASE, cdi_pct: 14.9 }, text], [{ ...CASE, settles_operation: 'Linha CDI' }, text]]) {
    const result = await run(input, said);
    assert.deepEqual([result.error, result.coverage], ['assumption_not_declared', 'needs_user_input'], said);
  }
});

test('argumentos e nomes: limite de dívida não entra aqui, e o que falta é recusado', async () => {
  setup();
  const wrong = await run({ ...CASE, covenant_title: 'Dívida líquida / EBITDA' });
  assert.deepEqual([wrong.error, wrong.data.registered_coverage_limits], ['covenant_not_found', [FLOOR]]);
  assert.deepEqual(wrong.coverage_gaps, [`Não há covenant de cobertura de juros ativo com esse título. Registrado: ${FLOOR}.`]);
  assert.equal((await run({ ...CASE, proposal_ids: ['00000000-0000-4000-8000-000000000bff'] })).error, 'proposal_unavailable');
  const ok = (input) => all()[TOOL].schema.validate(input).success;
  for (const bad of [{}, { ...CASE, period_months: 4 }, { ...CASE, ebitda_brl: 0 }, { ...CASE, cdi_pct: 0 }, { ...CASE, payoff_interest_brl: 10 }, { ...CASE, settles_operation: 'Linha CDI', payoff_interest_brl: 300000 }, { ...CASE, ebitda_drop_pct: 100 }, { ...CASE, proposal_ids: [] }, { ...CASE, outro: 1 }]) assert.equal(ok(bad), false, JSON.stringify(bad));
  assert.equal((await all('', '2026-01-10')[TOOL].execute(CASE)).data.status, 'historical_cutoff_not_provable');
});

test('plano: só com proposta e covenant de cobertura, esperando os valores da pessoa; leitura que falha é dita', async () => {
  const steps = async (goal) => (await all().plan_investigation.execute({ goal })).data.steps;
  const plan = async (goal) => (await steps(goal)).find((s) => s.tool === TOOL);
  setup();
  for (const goal of ['refinancing', 'covenants']) assert.equal((await plan(goal)).status, 'needs_input', goal);
  assert.equal(await plan('concentration'), undefined);
  const next = nextSteps({ premises_version: 1 }, [{ seq: 1, tool: 'plan_investigation', status: 'ok', premises_version: 1, args: { goal: 'covenants' }, result: { data: { steps: await steps('covenants') } } }]);
  assert.ok(!eligibleToRun(next).some((s) => s.tool === TOOL));
  setup({ floor: false });
  assert.equal(await plan('covenants'), undefined);
  h.reset();
  assert.equal(await plan('covenants'), undefined);
  setup();
  state.failTable = 'fin_covenants';
  assert.deepEqual([(await plan('covenants')).status, (await plan('covenants')).note], ['no_coverage', 'Covenants não lidos agora.']);
});
