import test from 'node:test';
import assert from 'node:assert/strict';
import { freshTitle, investigationProgress, INVESTIGATION_GROUPS, sameInvestigation } from '../../../lib/finance/investigation-list.mjs';
import { investigationTrail } from '../../../lib/finance/resolution-trail.mjs';
import { nextSteps } from '../../../lib/api/domains/finance-economic-investigations.mjs';

const format = { money: String, date: (d) => d.split('-').reverse().join('/') };
const base = { id: 'i1', title: 'Custos', objective_kind: 'costs', state: 'open', as_of: '2026-12-24', premises_version: 1 };
const plan = (tools) => ({ seq: 1, tool: 'plan_investigation', status: 'ok', premises_version: 1, args: { goal: 'costs' }, executed_at: '2026-12-24T10:00:00Z', result: { data: { steps: tools.map((tool, n) => ({ n: n + 1, tool, ready: true, status: 'available' })) } } });
const ran = (seq, tool, more = {}) => ({ seq, tool, args: {}, status: 'ok', premises_version: 1, coverage: 'complete', coverage_gaps: [], executed_at: '2026-12-24T10:05:00Z', ...more });
const of = (investigation, steps, more = {}) => investigationProgress({ investigation, steps, missions: [], next: steps && nextSteps(investigation, steps), format, ...more });

test('a lista diz o mesmo passo que a investigação aberta, com o que falta', () => {
  const steps = [plan(['get_financial_costs', 'get_realized_payments']), ran(2, 'get_financial_costs')];
  const row = of(base, steps);
  const open = investigationTrail({ investigation: base, steps, next: nextSteps(base, steps), missions: [], format });
  assert.deepEqual([row.title, row.text, row.tone, row.steps_done], [open.headline.title, open.headline.text, open.headline.tone, open.done]);
  assert.equal(row.group, 'act');
  assert.deepEqual([row.results, row.planned], [1, 2]);
  assert.equal(of(base, []).title, 'Falta o plano');
});

test('registro novo depois da análise pede para refazer também na lista', () => {
  const steps = [plan(['get_financial_costs']), ran(2, 'get_financial_costs')];
  const freshness = { after_cutoff: [], steps: [{ seq: 2, records_after_step: ['payment_recorded'] }] };
  assert.equal(of(base, steps, { freshness }).title, 'Há registro novo para usar');
  const late = of(base, steps, { freshness: { ...freshness, after_cutoff: ['payment_recorded'] } });
  assert.match(late.text, /depois de 24\/12\/2026/);
});

test('missão viva tira a investigação da fila; missão encerrada sem efeito devolve; consolidada fica entre as encerradas', () => {
  const steps = [plan(['calculate_cdi_impact']), ran(2, 'calculate_cdi_impact')];
  const mission = (state, more = {}) => ({ id: 'm1', legal_entity_id: 'e1', state, proposed_at: '2026-12-24T11:00:00Z', ...more });
  const live = of(base, steps, { missions: [mission('proposed')] });
  assert.deepEqual([live.group, live.mission], ['mission', { id: 'm1', legal_entity_id: 'e1', state: 'proposed' }]);
  assert.equal(of(base, steps, { missions: [mission('rejected')] }).group, 'act');
  assert.equal(of({ ...base, state: 'consolidated' }, steps).group, 'closed');
  assert.equal(of({ ...base, state: 'cancelled', cancel_reason: 'Aberta por engano' }, steps).text, 'Aberta por engano');
  assert.deepEqual(INVESTIGATION_GROUPS.map((g) => g.key), ['act', 'mission', 'saved', 'closed']);
});

test('etapas não lidas não viram investigação sem plano; missões não lidas não viram "sem missão"', () => {
  assert.equal(of(base, null), null);
  const steps = [plan(['get_financial_costs']), ran(2, 'get_financial_costs')];
  const unread = of(base, steps, { missions: null });
  assert.equal(unread.mission, null);
  assert.equal(unread.group, 'act');
});

test('investigação igual em curso é encontrada pelo objetivo e pelo corte; encerrada não conta', () => {
  const row = (id, more = {}) => ({ id, objective_kind: 'costs', as_of: '2026-12-24', state: 'open', updated_at: '2026-12-24T10:00:00Z', ...more });
  const rows = [row('a'), row('b', { state: 'paused', updated_at: '2026-12-24T12:00:00Z' }), row('c', { state: 'consolidated' }), row('d', { state: 'cancelled' }), row('e', { as_of: '2026-12-23' }), row('f', { objective_kind: 'covenants' })];
  assert.deepEqual(sameInvestigation(rows, { kind: 'costs', asOf: '2026-12-24' }).map((r) => r.id), ['b', 'a']);
  assert.deepEqual(sameInvestigation(null, { kind: 'costs', asOf: '2026-12-24' }), []);
});

test('título padrão repetido ganha número e não reaproveita o de outra', () => {
  assert.equal(freshTitle('Custos', []), 'Custos');
  assert.equal(freshTitle('Custos', [{ title: 'Custos' }]), 'Custos (2)');
  assert.equal(freshTitle('Custos', [{ title: 'Custos' }, { title: 'Custos (2)' }, { title: 'Riscos' }]), 'Custos (3)');
});

test('cenário guardado não pede plano: tem situação própria, fora dos que precisam de alguém', () => {
  const saved = of(base, [ran(1, 'project_liquidity_position')]);
  assert.deepEqual([saved.group, saved.title, saved.tone], ['saved', 'Cenário guardado', 'neutral']);
  assert.match(saved.text, /corte em 24\/12\/2026/);
  // Cálculo sem resultado é dito; análise que não é cenário e plano registrado seguem o caminho de sempre.
  assert.deepEqual([of(base, [ran(1, 'project_liquidity_position', { status: 'no_coverage' })]).title, of(base, [ran(1, 'project_liquidity_position', { status: 'no_coverage' })]).group], ['Cenário sem resultado', 'act']);
  assert.equal(of(base, [ran(1, 'compare_fx_scenarios'), ran(2, 'get_financial_costs')]).title, 'Falta o plano');
  assert.equal(of(base, [plan(['compare_cdi_scenarios']), ran(2, 'compare_cdi_scenarios')]).group, 'act');
  // Interrompida, consolidada ou com missão viva: vale a situação da investigação.
  assert.equal(of({ ...base, state: 'paused' }, [ran(1, 'compare_fx_scenarios')]).group, 'act');
  assert.equal(of({ ...base, state: 'consolidated' }, [ran(1, 'compare_fx_scenarios')]).group, 'closed');
  assert.equal(of(base, [ran(1, 'compare_cdi_scenarios')], { missions: [{ id: 'm1', legal_entity_id: 'e1', state: 'proposed', proposed_at: '2026-12-24T11:00:00Z' }] }).group, 'mission');
  // Abrir investigação com o mesmo objetivo e corte não oferece continuar um cenário.
  const row = { id: 'a', objective_kind: 'costs', as_of: '2026-12-24', state: 'open', updated_at: '2026-12-24T10:00:00Z' };
  assert.deepEqual(sameInvestigation([{ ...row, progress: saved }, { ...row, id: 'b', progress: { group: 'act' } }], { kind: 'costs', asOf: '2026-12-24' }).map((r) => r.id), ['b']);
});
