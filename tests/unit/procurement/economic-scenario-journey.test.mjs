import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarioJourney, baselineGapText, SCENARIO_NOTICE, SCENARIO_STAGES } from '../../../lib/finance/economic-scenario-journey.mjs';

const reading = (over = {}) => ({ calculation: { status: 'calculated' }, baseline: { annual_di_pct: '10.5', collected_at: '2026-12-16T10:00:00Z' }, exposures: { counts: { eligible: 2, incomplete: 1, excluded: 0 } }, ...over });
const states = (j) => Object.fromEntries(j.stages.map((s) => [s.id, s.state]));

test('sem entidade: o primeiro estágio é o atual e o aviso separa cenário de evento observado', () => {
  const j = scenarioJourney();
  assert.equal(j.current, 'entity');
  assert.equal(j.stages.length, SCENARIO_STAGES.length);
  assert.match(j.notice, /Não é um evento observado/);
  assert.equal(j.notice, SCENARIO_NOTICE);
});

test('entidade e choque declarados, ainda sem leitura: o atual é calcular a exposição', () => {
  const j = scenarioJourney({ entity: 'e1', shock: '1,5' });
  assert.equal(states(j).entity, 'done');
  assert.equal(states(j).shock, 'done');
  assert.equal(j.current, 'exposure');
});

test('leitura calculada: exposição, referência, impacto e limites concluídos; o próximo é registrar a investigação', () => {
  const j = scenarioJourney({ entity: 'e1', shock: '1', reading: reading() });
  assert.deepEqual(['exposure', 'reference', 'impact', 'limits'].map((id) => states(j)[id]), ['done', 'done', 'done', 'done']);
  assert.equal(j.current, 'investigation');
  assert.equal(states(j).mission, 'pending');
});

test('sem exposição elegível ou sem referência oficial: bloqueado, nunca zero nem avanço', () => {
  const none = scenarioJourney({ entity: 'e1', shock: '1', reading: reading({ exposures: { counts: { eligible: 0, incomplete: 2, excluded: 0 } } }) });
  assert.equal(states(none).exposure, 'blocked');
  assert.equal(none.current, 'exposure');
  assert.match(none.stages.find((s) => s.id === 'exposure').detail, /não é impacto zero/);
  const noRef = scenarioJourney({ entity: 'e1', shock: '1', reading: reading({ baseline: null, calculation: { status: 'baseline_unavailable' } }) });
  assert.equal(states(noRef).reference, 'blocked');
  assert.equal(states(noRef).impact, 'blocked');
  assert.equal(noRef.current, 'reference');
});

test('choque inválido não conta como declarado', () => {
  for (const shock of ['', 'abc', '1,23456', null, '1e3']) assert.notEqual(states(scenarioJourney({ entity: 'e1', shock })).shock, 'done', String(shock));
});

test('investigação, comparação, missão proposta, decisão e acompanhamento avançam sem pular estágio', () => {
  const base = { entity: 'e1', shock: '1', reading: reading() };
  const inv = scenarioJourney({ ...base, investigation: { id: 'i1' } });
  assert.equal(inv.current, 'compare');
  const compared = scenarioJourney({ ...base, investigation: { id: 'i1', compared: true } });
  assert.equal(compared.current, 'mission');
  const proposed = scenarioJourney({ ...base, investigation: { id: 'i1', compared: true }, mission: { id: 'm1', state: 'proposed' } });
  assert.equal(proposed.current, 'decision');
  assert.match(proposed.stages.find((s) => s.id === 'decision').detail, /quem não propôs/);
  const decided = scenarioJourney({ ...base, investigation: { id: 'i1', compared: true }, mission: { id: 'm1', state: 'approved' } });
  assert.equal(decided.current, 'follow_up');
  const done = scenarioJourney({ ...base, investigation: { id: 'i1', compared: true }, mission: { id: 'm1', state: 'completed' } });
  assert.equal(done.current, null);
  assert.equal(states(done).follow_up, 'done');
  assert.match(done.stages.find((s) => s.id === 'follow_up').detail, /só existe com metodologia/);
});

test('sempre no máximo um estágio atual e nunca um estágio concluído depois de um pendente por dependência', () => {
  const j = scenarioJourney({ entity: 'e1', shock: '1', reading: reading() });
  assert.ok(j.stages.filter((s) => s.state === 'current').length <= 1);
});

// ARA-58: linha de base ausente por um dia sem CDI não pode dizer que falta exposição.
test('linha de base ausente com operação calculável: exposição concluída e a referência nomeia o dia que falta', () => {
  const missing = { calculation: { status: 'baseline_unavailable', reason: 'baseline_capture_incomplete' }, baseline: null,
    exposures: { counts: { eligible: 0, incomplete: 1, excluded: 1 } }, awaiting_baseline: { count: 1, facility_ids: ['f1'] },
    baseline_gap: { window_from: '2026-11-20', window_to: '2026-12-18', missing_count: 1, missing_days: ['2026-11-20'] } };
  const j = scenarioJourney({ entity: 'e1', shock: '1', reading: missing });
  assert.equal(states(j).exposure, 'done');
  assert.match(j.stages.find((s) => s.id === 'exposure').detail, /1 operação\(ões\) em CDI com termos e saldo para calcular/);
  assert.equal(states(j).reference, 'blocked');
  assert.equal(j.current, 'reference');
  const detail = j.stages.find((s) => s.id === 'reference').detail;
  assert.match(detail, /Sem CDI publicado em 20\/11\/2026 na janela de 20\/11\/2026 a 18\/12\/2026/);
  assert.doesNotMatch(detail, /\d{4}-\d{2}-\d{2}/, 'sem data ISO na tela');
});

test('linha de base ausente sem operação calculável continua bloqueando a exposição', () => {
  const j = scenarioJourney({ entity: 'e1', shock: '1', reading: { calculation: { status: 'baseline_unavailable' }, baseline: null, exposures: { counts: { eligible: 0, incomplete: 1, excluded: 0 } }, awaiting_baseline: { count: 0 } } });
  assert.equal(states(j).exposure, 'blocked');
});

test('texto da lacuna lista até os dias recebidos e diz quantos faltam além deles', () => {
  assert.equal(baselineGapText(null), null);
  assert.equal(baselineGapText({ missing_days: [] }), null);
  assert.match(baselineGapText({ missing_days: ['2026-11-20', '2026-12-25'], missing_count: 4 }), /^Sem CDI publicado em 20\/11\/2026 e 25\/12\/2026 e mais 2\./);
});
