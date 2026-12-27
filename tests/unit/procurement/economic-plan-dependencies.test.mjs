import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

const tools = () => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'Sintética', asOf: h.TODAY, declared: declaredContext(), userTexts: [] });
const setup = () => { h.reset(); h.installFetch(); process.env.SUPABASE_URL = 'https://supabase.example.invalid'; process.env.SUPABASE_ANON_KEY = 'test-anon-key'; };
const planOf = async (goal) => (await tools().plan_investigation.execute({ goal })).data.steps;

test('plano composto separa disponível, aguarda declaração e sem cobertura', async () => {
  setup();
  const steps = await planOf('composite');
  const by = Object.fromEntries(steps.map((s) => [s.tool, s]));
  assert.equal(by.compare_covenant_ebitda.status, 'no_coverage', 'sem covenant registrado');
  assert.equal(by.compare_fx_scenarios.status, 'no_coverage', 'sem operação em USD');
  assert.equal(by.compare_composite_scenarios.status, 'needs_input', 'CDI tem exposição; faltam hipóteses escritas pela pessoa');
  assert.ok(by.compare_composite_scenarios.needs_input.length > 0);
  assert.ok(steps.every((s) => ['available', 'needs_input', 'no_coverage', 'blocked_by_dependency'].includes(s.status)));
});

test('etapa pronta fica bloqueada quando a etapa de que depende não tem cobertura', async () => {
  setup();
  h.state.facilities = [];
  h.state.obligations = [{ id: h.ENT }];
  const steps = await planOf('composite');
  const composite = steps.find((s) => s.tool === 'compare_composite_scenarios');
  assert.equal(composite.status, 'blocked_by_dependency');
  assert.equal(composite.blocked_by, 'get_capital_structure');
  const result = await tools().plan_investigation.execute({ goal: 'composite' });
  assert.ok(result.coverage_gaps.some((g) => g.includes('compare_composite_scenarios') && g.includes('depende de')));
  assert.match(JSON.stringify(result.blocks), /Bloqueada: depende da etapa/);
});

test('plano de liquidez inclui compromissos e declara o que a pessoa precisa informar', async () => {
  setup();
  const steps = await planOf('liquidity');
  const liq = steps.find((s) => s.tool === 'get_liquidity_commitments');
  assert.equal(liq.status, 'needs_input');
  assert.deepEqual(steps.map((s) => s.n), steps.map((_, i) => i + 1));
});

test('objetivo fora do catálogo é recusado pelo esquema', () => {
  setup();
  assert.equal(tools().plan_investigation.schema.validate({ goal: 'qualquer' }).success, false);
  assert.equal(tools().plan_investigation.schema.validate({ goal: 'composite' }).success, true);
});

test('o plano já escolhe a série oficial de cada objetivo: ler um índice não é hipótese da pessoa', async () => {
  setup();
  const series = async (goal) => (await planOf(goal)).filter((s) => s.tool === 'get_market_observation').map((s) => [s.status, s.args]);
  for (const goal of ['full_review', 'risk', 'scenario', 'refinancing', 'covenants', 'composite']) assert.deepEqual(await series(goal), [['available', { series_id: 432 }]], goal);
  assert.deepEqual(await series('inflation'), [['available', { series_id: 433 }]]);
  for (const id of [432, 433]) assert.equal(tools().get_market_observation.schema.validate({ series_id: id }).success, true);
});
