import test from 'node:test';
import assert from 'node:assert/strict';
import { MISSION_ORIGINS, MISSION_SOURCE_TOOLS, missionGapText, missionNeedsEvent, stepOriginatesMission } from '../../../lib/finance/mission-origins.mjs';

const info = { state: 'open', premises_version: 2 };
const step = (tool, over = {}) => ({ seq: 3, tool, status: 'ok', premises_version: 2, result: { data: {} }, ...over });
const gap = (steps, over = {}) => missionGapText({ steps, investigation: info, role: 'analyst', ...over });

test('origens: as três leituras aceitas, cada uma com o que exige e um caminho que leva a empresa', () => {
  assert.deepEqual(MISSION_SOURCE_TOOLS, ['calculate_cdi_impact', 'trace_economic_impact', 'get_payment_divergences']);
  for (const origin of MISSION_ORIGINS) {
    assert.match(origin.needs, /^Precisa de /);
    assert.match(origin.path('e1'), /^\/finance\/[a-z-]+\.html\?(?:.*&)?entidade=e1/);
    assert.doesNotMatch(origin.path(null), /entidade/);
  }
});

test('etapa que vira proposta: ferramenta, resultado, premissas vigentes, valor, estado e papel', () => {
  assert.equal(stepOriginatesMission(step('calculate_cdi_impact'), info, 'analyst'), true);
  assert.equal(stepOriginatesMission(step('get_facilities'), info, 'analyst'), false);
  assert.equal(stepOriginatesMission(step('calculate_cdi_impact', { status: 'no_coverage' }), info, 'analyst'), false);
  assert.equal(stepOriginatesMission(step('calculate_cdi_impact', { premises_version: 1 }), info, 'analyst'), false);
  assert.equal(stepOriginatesMission(step('trace_economic_impact'), info, 'analyst'), false);
  assert.equal(stepOriginatesMission(step('trace_economic_impact', { result: { data: { effect: { status: 'calculated' } } } }), info, 'analyst'), true);
  assert.equal(stepOriginatesMission(step('calculate_cdi_impact'), { ...info, state: 'cancelled' }, 'admin'), false);
  assert.equal(stepOriginatesMission(step('calculate_cdi_impact'), info, 'viewer'), false);
});

test('investigação sem missão diz o que falta, sem prometer o que o servidor recusaria', () => {
  assert.match(gap([step('get_facilities')]), /^Nenhuma etapa desta investigação origina missão\. O que origina: choque no CDI, .+ ou divergência entre pagamento e cronograma\.$/);
  const needs = (steps, over = {}) => missionNeedsEvent({ steps, investigation: info, role: 'analyst', ...over });
  assert.deepEqual([needs([step('get_facilities')]), needs([step('trace_economic_impact')]), needs([], { role: 'viewer' }), needs([], { investigation: { ...info, state: 'consolidated' } })], [true, false, false, false]);
  assert.match(gap([step('calculate_cdi_impact')]), /^A etapa 3 já pode virar proposta/);
  assert.match(gap([step('calculate_cdi_impact', { premises_version: 1 })]), /premissas anteriores/);
  assert.match(gap([step('get_payment_divergences', { status: 'no_coverage' })]), /terminou sem resultado/);
  assert.match(gap([step('trace_economic_impact')]), /não chegou a um valor em reais/);
  assert.match(gap([step('calculate_cdi_impact')], { role: 'viewer' }), /^Propor missão cabe a/);
  assert.match(gap([step('calculate_cdi_impact')], { investigation: { ...info, state: 'paused' } }), /^Só uma investigação aberta ou consolidada/);
});
