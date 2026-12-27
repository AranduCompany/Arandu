import test from 'node:test';
import assert from 'node:assert/strict';
import { declaredContext, economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { INVESTIGATION_TOOLS, nextSteps, runInvestigationTool } from '../../../lib/api/domains/finance-economic-investigations.mjs';
import { eligibleToRun } from '../../../lib/finance/economic-investigation-run.mjs';
import { hasParamForm } from '../../../lib/finance/economic-investigation-params.mjs';
import { changeDay } from '../../../lib/finance/twin-changes-copy.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// "Executar análises disponíveis" dispara as etapas sem perguntar nada. O que o plano oferece precisa rodar assim,
// e o resultado não pode dar zero nem prazo que o registro não sustenta (ARA-31, ARA-34). Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const shift = (day, n) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const tools = (asOf = TODAY) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf, declared: declaredContext(), userTexts: [] });
const covenant = () => {
  state.obligations = [{ id: 'o1', title: 'Dívida líquida / EBITDA', kind: 'financial_covenant', status: 'active', first_due_on: '2026-01-31', frequency: 'quarterly', legal_entity_id: ENT }];
  state.covenants = [{ obligation_id: 'o1', metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', currency: null }];
};
const GOALS = ['full_review', 'risk', 'inflation', 'scenario', 'concentration', 'costs', 'debt_service', 'refinancing', 'covenants', 'event', 'mission', 'liquidity', 'composite'];
// Os que abrem investigação; os outros dois planos são só da conversa.
const INVESTIGATION_GOALS = GOALS.slice(0, -2);

test('toda etapa oferecida como pronta roda só com o que o plano traz, e a que pede valores tem onde informá-los', async () => {
  h.reset(); covenant();
  let ran = 0;
  for (const goal of GOALS) {
    const investigation = { organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, premises: {}, premises_version: 1, objective_kind: goal };
    const run = (tool, args = {}) => runInvestigationTool({ token: 'user-jwt', investigation, label: 'Empresa Sintética', tool, args });
    const plan = { seq: 1, tool: 'plan_investigation', status: 'ok', premises_version: 1, args: { goal }, result: await run('plan_investigation', { goal }) };
    const next = nextSteps(investigation, [plan]);
    for (const step of eligibleToRun(next)) { await assert.doesNotReject(() => run(step.tool, step.args ?? {}), `${goal}: ${step.tool}`); ran += 1; }
    // Sem isto a investigação para num pedido que a tela não sabe atender. A missão tem o próprio caminho, a partir de uma etapa com resultado.
    if (INVESTIGATION_GOALS.includes(goal)) for (const step of next.steps.filter((s) => s.needs_input && s.ready && !INVESTIGATION_TOOLS.prepare.includes(s.tool))) assert.ok(hasParamForm(step.tool), `${goal}: ${step.tool} pede valores sem formulário`);
  }
  assert.ok(ran > 20, String(ran));
});

test('covenants: limite por extenso, última medição e o próximo período aberto, nunca o primeiro prazo do cadastro', async () => {
  h.reset(); covenant();
  const row = async (asOf) => { const r = await tools(asOf).get_covenants.execute({}); return { ...r.blocks[0].rows[0], gaps: r.coverage_gaps }; };
  assert.deepEqual({ ...(await row()), gaps: null }, { title: 'Dívida líquida / EBITDA', limit: '≤ 2,5x', measured: 'Sem medição', next: 'Nenhum período aberto', gaps: null });
  const facts = { metric: 'net_debt_ebitda', operator: 'le', threshold: '2.5', unit: 'ratio', currency: null };
  const base = { obligation_id: 'o1', title: 'Dívida líquida / EBITDA', legal_entity_id: ENT, cancellation_reason: null };
  state.periods = [{ ...base, id: 'p1', due_on: shift(TODAY, -60), period_start: shift(TODAY, -180), period_end: shift(TODAY, -90), facts: { ...facts, status: 'recorded', has_data: true, measured_value: '2.1', factual_result: true } }];
  const past = await row();
  assert.match(past.measured, /^2,1x em /);
  assert.equal(past.next, 'Nenhum período aberto', 'período medido e vencido não é próximo prazo');
  state.periods.push({ ...base, id: 'p2', due_on: shift(TODAY, 30), period_start: shift(TODAY, -89), period_end: shift(TODAY, -1), facts: { ...facts, status: 'due_soon', has_data: false } });
  assert.ok((await row()).next.startsWith(changeDay(shift(TODAY, 30))), (await row()).next);
  // Corte passado e leitura que falha são lacuna, não "sem medição".
  assert.deepEqual([(await row(shift(TODAY, -30))).measured, (await row(shift(TODAY, -30))).gaps[0].includes('corte passado')], ['Não lida', true]);
  state.failTable = 'fin_obligation_monitor';
  assert.deepEqual([(await row()).measured, (await row()).gaps[0]], ['Não lida', 'Medições e prazos dos covenants não lidos agora.']);
});

test('serviço projetado sem cronograma nem motor não vira zero; com um cronograma, volta a somar', async () => {
  h.reset();
  state.facilities = state.facilities.filter((f) => f.id === h.FAC_PRE);
  const none = await tools().get_projected_debt_service.execute({});
  assert.deepEqual([none.coverage, none.data.status, none.data.totals], ['none_calculable', 'no_schedule_or_engine', undefined]);
  assert.doesNotMatch(JSON.stringify(none.blocks), /R\$|0,00/);
  const gaps = async () => (await tools().get_projected_debt_service.execute({})).coverage_gaps;
  assert.deepEqual(await gaps(), ['Financiamento prefixado: sem cronograma de parcelas nem premissas de cálculo']);
  state.facilities[0].schedule_version = 1;
  state.repayments = [{ facility_id: h.FAC_PRE, organization_id: ORG, schedule_version: 1, due_on: shift(TODAY, 60), principal_amount: '500000.00', recorded_at: '2026-10-01T09:00:00Z' }];
  const some = await tools().get_projected_debt_service.execute({});
  assert.deepEqual([some.coverage, some.data.totals.principal, some.blocks[0].items[0].label], ['partial', '500000.00', 'Principal a pagar']);
  // Cronograma que existe e não fecha é outro problema, dito pelo motivo dele.
  state.repayments[0].principal_amount = '900000.00';
  assert.deepEqual(await gaps(), ['Financiamento prefixado: as parcelas declaradas somam mais que o saldo']);
});

test('sem operação em IPCA, a leitura de IPCA não é oferecida como pronta', async () => {
  h.reset();
  const step = async () => (await tools().plan_investigation.execute({ goal: 'inflation' })).data.steps.find((s) => s.tool === 'get_ipca_exposures');
  assert.deepEqual([(await step()).status, (await step()).note], ['no_coverage', 'Sem exposição ao IPCA registrada.']);
  state.facilities[0].indexer = 'ipca';
  assert.equal((await step()).status, 'available');
});

test('missões: sem escolher o recorte, a leitura é a da empresa', async () => {
  h.reset();
  const { schema, execute } = tools().list_economic_missions;
  assert.ok(schema.validate({}).success && schema.validate({ view: 'decisions' }).success && !schema.validate({ view: 'todas' }).success);
  assert.equal((await execute({})).data.view, 'entity');
  // Acompanhamento: a fila da tela de Missões, só na data de hoje e só da empresa escolhida.
  const now = Date.now(), mission = (n, over) => ({ id: `00000000-0000-4000-8000-0000000000${n}`, organization_id: h.ORG, legal_entity_id: h.ENT, kind: 'debt_service_review', objective: `Missão ${n}`, state: 'proposed', proposed_at: new Date(now - 86400000).toISOString(), created_at: new Date(now - 86400000).toISOString(), ...over });
  h.state.missions = [mission('a1'), mission('a2', { state: 'approved', approval_expires_at: new Date(now - 3600000).toISOString() }), mission('a3', { legal_entity_id: '00000000-0000-4000-8000-0000000000ff' })];
  const follow = await execute({ view: 'follow_up' });
  assert.deepEqual(follow.data.missions.map((m) => [m.objective, m.situation]), [['Missão a2', 'Aprovação vencida'], ['Missão a1', 'Aguardando decisão']]);
  assert.deepEqual(follow.blocks[0].rows.map((r) => r.href.includes(r.objective.slice(-2))), [true, true]);
  assert.equal(h.state.writes, 0);
  h.reset();
});
