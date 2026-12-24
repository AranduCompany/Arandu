import test from 'node:test';
import assert from 'node:assert/strict';
import { investigationFollowUp, previousExecution } from '../../../lib/finance/investigation-followup.mjs';
import { investigationTrail } from '../../../lib/finance/resolution-trail.mjs';

const info = { id: 'i', title: 'Dívida', state: 'open', as_of: '2026-12-23', premises_version: 1 };
const step = (seq, tool, more = {}) => ({ seq, tool, args: {}, status: 'ok', premises_version: 1, ...more });
const steps = [step(1, 'plan_investigation', { args: { goal: 'debt_service', cdi_scenarios: [{ shock_pp: '1' }] } }), step(2, 'get_debt_service'), step(3, 'get_payment_history', { args: { months: 6 } })];
const next = { planned: true, plan_stale: false, steps: [{ tool: 'get_debt_service', done: true, outcome: 'partial' }], sufficiency: { executable: 2, with_result: 2, partial: 2 } };
const signals = (map, after_cutoff = []) => ({ unchecked: [], after_cutoff, steps: Object.entries(map).map(([seq, kinds]) => ({ seq: Number(seq), records_after_step: kinds })) });
const follow = (more = {}) => investigationFollowUp({ investigation: info, steps, next, freshness: signals({ 2: ['balance_recorded'], 3: [] }), ...more });

test('refaz só o que foi feito antes do registro novo, com os parâmetros que a análise já tinha', () => {
  const out = follow();
  assert.deepEqual([out.mode, out.records, out.analyses], ['redo', ['balance_recorded'], [{ tool: 'get_debt_service', args: {}, seq: 2 }]]);
  assert.deepEqual(out.plan, steps[0].args, 'o plano é refeito com as hipóteses que já tinha');
  assert.deepEqual(follow({ freshness: signals({ 2: ['balance_recorded'], 3: ['payment_recorded'] }) }).analyses.map((a) => a.args), [{}, { months: 6 }]);
});

test('coleta de mercado, premissa antiga e execução já substituída não pedem para refazer', () => {
  assert.equal(follow({ freshness: signals({ 2: ['market_capture_collected'] }) }), null);
  assert.equal(follow({ steps: [steps[0], step(2, 'get_debt_service', { premises_version: 0 })] }), null);
  assert.equal(follow({ steps: [...steps, step(4, 'get_debt_service')], freshness: signals({ 2: ['balance_recorded'], 4: [] }) }), null, 'a etapa 4 já é a mesma análise refeita');
  for (const investigation of [{ ...info, state: 'consolidated' }, { ...info, state: 'paused' }]) assert.equal(follow({ investigation }), null);
  assert.equal(follow({ next: { ...next, plan_stale: true } }), null);
  assert.equal(follow({ freshness: null }), null);
});

test('registro feito depois do corte não é prometido aqui: o caminho é continuar em outra', () => {
  const freshness = signals({ 2: ['balance_recorded'] }, ['balance_recorded']);
  assert.equal(follow({ freshness }).mode, 'continue');
  assert.equal(follow({ freshness: signals({ 2: ['balance_recorded'] }, ['market_capture_collected']) }).mode, 'redo');
  const { headline } = investigationTrail({ investigation: info, steps, next, followUp: follow({ freshness }), format: { money: String, date: () => '23/12/2026' } });
  assert.equal(headline.action, 'continue');
  assert.match(headline.text, /depois de 23\/12\/2026 \(saldo\)/);
});

test('a trilha põe refazer na frente e, sem registro novo, leva a completar os dados', () => {
  const look = (followUp) => investigationTrail({ investigation: info, steps, next, followUp }).headline;
  assert.deepEqual([look(follow()).action, look(null).action], ['redo', 'data']);
  assert.match(look(follow()).text, /^1 análise foi feita antes de registros novos \(saldo\)\./);
  assert.match(look(null).text, /Complete os dados e refaça as análises, ou consolide/);
});

test('antes e depois compara a mesma análise, com os mesmos parâmetros e premissas', () => {
  const again = step(5, 'get_payment_history', { args: { months: 6 } });
  assert.equal(previousExecution([...steps, again], again).seq, 3);
  assert.equal(previousExecution([...steps, again], step(5, 'get_payment_history', { args: { months: 12 } })), null);
  assert.equal(previousExecution([step(3, 'get_payment_history', { status: 'error', args: { months: 6 } }), again], again), null);
});
