import test from 'node:test';
import assert from 'node:assert/strict';
import { TRAIL_STEPS, investigationTrail, missionTrail } from '../../../lib/finance/resolution-trail.mjs';
import { gapText } from '../../../lib/finance/economic-investigation-copy.mjs';

const NOW = Date.parse('2026-12-23T15:00:00Z');
const plan = { problem: { statement: 'O CDI subiu.' }, facts: { as_of: '2026-12-20', baseline_annual_di_pct: '13.6500', eligible_outstanding_brl: '8000000.00' }, estimates: { delta_installments: '75407.41', horizon_months: 12 },
  alternatives: [{ key: 'no_action' }, { key: 'internal_review_task' }], proposal: { alternative: 'internal_review_task' } };
const base = { origin_kind: 'policy', state: 'proposed', proposed_by: 'ana', proposed_at: '2026-12-20T10:00:00Z', as_of: '2026-12-20', plan };
const approved = { ...base, state: 'approved', decided_at: '2026-12-23T14:00:00Z', approval_expires_at: '2026-12-23T18:00:00Z' };
const cfo = { id: 'cfo', role: 'finance_manager' };
const states = (trail) => Object.fromEntries(trail.steps.map((s) => [s.key, s.state]));
const mission = (m, more = {}) => missionTrail({ mission: m, viewer: cfo, now: NOW, ...more });

test('oito passos sempre na mesma ordem; proposta não é aprovação, aprovação não é efeito, efeito não é resultado', () => {
  const proposed = mission(base);
  assert.deepEqual(proposed.steps.map((s) => s.key), TRAIL_STEPS.map((s) => s.key));
  assert.deepEqual(states(proposed), { problem: 'done', context: 'done', evidence: 'done', impact: 'done', alternatives: 'done', decision: 'now', execution: 'todo', verification: 'todo' });
  assert.equal(proposed.done, 5);
  const yes = states(mission(approved));
  assert.deepEqual([yes.decision, yes.execution, yes.verification], ['done', 'now', 'todo']);
  const checking = states(mission({ ...approved, state: 'verifying', task_id: 't', lease_expires_at: '2026-12-23T15:05:00Z' }));
  assert.deepEqual([checking.execution, checking.verification], ['done', 'now']);
  const done = mission({ ...approved, state: 'completed', task_id: 't', closed_reason: 'effect_verified' }, { task: { status: 'done' }, outcome: { observed: { status: 'not_measured' } } });
  assert.equal(states(done).verification, 'partial', 'tarefa conferida não é resultado econômico');
  assert.match(done.headline.text, /isso não é resultado zero/);
});

test('reavaliação devida abre a missão concluída, com a revisão da equipe dita à parte e sem mudar o que foi feito', () => {
  const done = { ...approved, state: 'completed', task_id: 't', closed_reason: 'effect_verified' };
  const outcome = { observed: { status: 'not_measured' } };
  const due = { applicable: true, anchor_kind: 'closed_at', due: { trigger: 'records_changed', since: '2026-12-22', first: true } };
  const open = mission(done, { task: { status: 'open' }, outcome, reevaluation: due });
  assert.deepEqual([open.headline.title, open.headline.reread], ['Reavaliação devida', true]);
  assert.match(open.headline.text, /^Registros destas competências mudaram em 22\/12\/2026.* A revisão da equipe continua aberta\.$/);
  assert.doesNotMatch(mission(done, { task: { status: 'done' }, outcome, reevaluation: due }).headline.text, /continua aberta/);
  assert.deepEqual(states(open), states(mission(done, { task: { status: 'open' }, outcome })), 'os passos registrados não mudam');
  assert.equal(mission(done, { task: { status: 'open' }, outcome, reevaluation: { applicable: true, due: null } }).headline.title, 'Revisão em aberto');
});

test('o título diz de quem é a vez e nunca pede decisão a quem propôs ou só lê', () => {
  assert.equal(mission(base).headline.title, 'Falta a sua decisão');
  assert.match(mission(base, { viewer: { id: 'ana', role: 'admin' } }).headline.text, /Você propôs esta missão/);
  const reader = mission(base, { viewer: { id: 'x', role: 'viewer' } }).headline;
  assert.equal(reader.title, 'Espera decisão');
  assert.match(reader.text, /administrador ou gestor financeiro/);
});

test('parada: aprovação vencida, execução interrompida e contexto mudado dizem o motivo e como seguir', () => {
  const late = mission({ ...approved, approval_expires_at: '2026-12-23T14:30:00Z' });
  assert.equal(states(late).execution, 'stopped');
  assert.match(late.headline.text, /proposta nova/);
  const lost = mission({ ...approved, state: 'executing', lease_expires_at: '2026-12-23T14:30:00Z' });
  assert.equal(states(lost).execution, 'stopped');
  assert.match(lost.headline.text, /não cria uma segunda tarefa/);
  const changed = mission({ ...approved, state: 'blocked', closed_reason: 'economic_context_changed' });
  assert.deepEqual([states(changed).execution, changed.headline.restart], ['stopped', true]);
  const refused = mission({ ...base, state: 'rejected', closed_reason: 'rejected_by_approver' });
  assert.deepEqual([states(refused).decision, states(refused).execution, refused.headline.restart ?? false], ['stopped', 'todo', false]);
});

test('divergência não ganha impacto: diz que não há estimativa', () => {
  const trail = mission({ ...base, kind: 'payment_divergence_review', objective: 'Revisar divergências.', origin_kind: 'user', origin: { investigation: { reproduced: true, coverage_gaps: ['x'] } }, plan: { facts: { as_of: '2026-12-15', confirmed_count: 3 } } });
  const at = (key) => trail.steps.find((s) => s.key === key);
  assert.deepEqual([at('impact').state, at('impact').text], ['partial', 'Diferença conferida nos registros, sem estimativa de impacto.']);
  assert.deepEqual([at('evidence').state, at('evidence').text], ['partial', 'Etapa da investigação reproduzida pelo servidor, com 1 lacuna.']);
  // A dívida do grupo, fora do escopo da empresa, não é lacuna da evidência.
  const scoped = mission({ ...base, kind: 'payment_divergence_review', objective: 'Revisar divergências.', origin_kind: 'user', plan: { facts: { as_of: '2026-12-15', confirmed_count: 3 } },
    origin: { investigation: { reproduced: true, coverage_gaps: ['1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: sem saldo registrado.'] } } }).steps.find((s) => s.key === 'evidence');
  assert.deepEqual([scoped.state, scoped.text], ['done', 'Etapa da investigação reproduzida pelo servidor.']);
});

const info = { id: 'i', title: 'Giro', state: 'open', as_of: '2026-12-20', premises_version: 1, objective_kind: 'refinancing' };
const step = (tool, more = {}) => ({ tool, status: 'ok', premises_version: 1, seq: 2, ...more });
const planned = (steps, sufficiency = {}) => ({ planned: true, plan_stale: false, steps, sufficiency: { executable: steps.length, with_result: steps.filter((s) => s.done).length, partial: 0, no_coverage: 0, error: 0, pending: steps.filter((s) => !s.done).length, uncovered_in_plan: 0, complete: false, ...sufficiency } });
const look = (more = {}) => investigationTrail({ investigation: info, now: NOW, viewer: cfo, ...more });

test('investigação: a próxima ação sai do estado gravado', () => {
  const ready = { tool: 'get_facilities', ready: true, status: 'available', outcome: 'pending', needs_input: false };
  assert.equal(look().headline.action, 'plan');
  assert.deepEqual([look({ next: planned([ready]) }).headline.action, look({ next: planned([ready]) }).headline.title], ['run', '1 análise pronta para executar']);
  const input = look({ next: planned([{ ...ready, done: true, outcome: 'complete' }, { tool: 'compare_cdi_scenarios', ready: true, status: 'needs_input', needs_input: true, outcome: 'pending' }]), steps: [step('get_facilities')] });
  assert.deepEqual([input.headline.action, input.headline.tool, input.headline.step], ['input', 'compare_cdi_scenarios', 'impact']);
  // Escolher a série não é hipótese, e pedido sem formulário para abrir não vira o próximo passo.
  const asks = (tool) => look({ next: planned([{ ...ready, done: true, outcome: 'complete' }, { tool, ready: true, status: 'available', needs_input: true, outcome: 'pending' }]), steps: [step('get_facilities')] }).headline;
  assert.deepEqual([asks('get_market_observation').action, asks('get_market_observation').title], ['input', 'Falta escolher a série']);
  assert.deepEqual([asks('get_debt_service_profile').action, asks('prepare_mission_proposal').action], ['data', 'consolidate']);
  const complete = look({ next: planned([{ ...ready, done: true, outcome: 'complete' }], { complete: true }), steps: [step('get_facilities'), step('compare_debt_alternatives')] });
  assert.deepEqual([complete.headline.action, states(complete).evidence, states(complete).alternatives, states(complete).decision], ['consolidate', 'done', 'done', 'todo']);
  const blind = look({ next: planned([{ tool: 'get_ipca_exposures', ready: false, status: 'no_coverage', note: 'Sem operação em IPCA.' }]) });
  assert.deepEqual([blind.headline.action, blind.headline.text, states(blind).evidence], ['data', 'Sem operação em IPCA.', 'stopped']);
});

test('a cadeia do acontecimento conta como impacto só quando chegou a um valor', () => {
  const chain = (status) => states(look({ steps: [step('trace_economic_impact', { result: { data: { effect: { status } } } })] })).impact;
  assert.deepEqual([chain('calculated'), chain('not_calculated')], ['done', 'todo']);
  // Na lista a etapa vem sem o resultado inteiro, só com a situação do efeito.
  assert.equal(states(look({ steps: [step('trace_economic_impact', { effect: 'calculated', coverage_gaps: ['x'] })] })).impact, 'partial');
  // Dívida do grupo está fora do escopo da empresa: o plano de caixa dela não fica parcial por isso.
  const above = '1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: R$ 6.000.000,00 de saldo.';
  assert.equal(states(look({ steps: [step('trace_economic_impact', { effect: 'calculated', coverage_gaps: [above] })] })).impact, 'done');
  assert.equal(states(look({ steps: [step('trace_economic_impact')] })).impact, 'todo');
});

test('investigação interrompida retoma de onde parou; resultado de premissa antiga não conta; missão lida em falha é dita', () => {
  const paused = look({ investigation: { ...info, state: 'paused' }, steps: [step('get_facilities')], next: planned([]) });
  assert.deepEqual([paused.headline.action, states(paused).evidence], ['resume', 'stopped']);
  assert.equal(states(look({ investigation: { ...info, premises_version: 2 }, steps: [step('compare_cdi_scenarios')] })).impact, 'todo');
  assert.match(look({ missions: null }).steps.find((s) => s.key === 'decision').text, /não puderam ser lidas/);
});

test('com missão, a trilha da investigação continua nela; encerrada sem efeito, volta a ser da investigação', () => {
  const linked = look({ missions: [{ ...base, id: 'm' }] });
  assert.deepEqual([linked.headline.action, linked.headline.mission.id, states(linked).decision], ['mission', 'm', 'now']);
  const refused = look({ missions: [{ ...base, id: 'm', state: 'rejected' }] });
  assert.deepEqual([refused.headline.action, states(refused).decision], ['plan', 'stopped']);
});

test('lacuna na tela usa o nome da análise, não o da ferramenta', () => {
  assert.doesNotMatch(gapText('compare_cdi_scenarios: Faltam premissas.'), /compare_/);
  assert.equal(gapText('caixa disponível não registrado'), 'caixa disponível não registrado');
  assert.equal(gapText('nome_estranho: algo'), 'nome_estranho: algo');
});
