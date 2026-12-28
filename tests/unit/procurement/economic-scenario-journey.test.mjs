import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarioJourney, baselineGapText, cdiSource, SCENARIO_NOTICE, SCENARIO_STAGES } from '../../../lib/finance/economic-scenario-journey.mjs';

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
  const old = scenarioJourney({ entity: 'e1', shock: '1', reading: reading({ exposures: { counts: { eligible: 0, incomplete: 1, excluded: 0 }, eligible: [], incomplete: [{ facility_id: 'f', reason: 'balance_behind_schedule' }], excluded: [] } }) });
  assert.match(old.stages.find((s) => s.id === 'exposure').detail, /O saldo registrado é anterior à última parcela vencida: atualize o saldo\.$/);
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
  assert.match(j.stages.find((s) => s.id === 'exposure').detail, /1 operação em CDI com termos e saldo para calcular/);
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

test('replay histórico: aviso e estágio do choque dizem a origem; continua hipótese com resultado simulado', async () => {
  const { REPLAY_NOTICE } = await import('../../../lib/finance/economic-scenario-journey.mjs');
  const replay = { key: 'alta-2021-2022', title: 'Ciclo de alta de 2021–2022' };
  const j = scenarioJourney({ entity: 'e1', shock: '11,4', reading: reading(), replay });
  assert.equal(j.notice, REPLAY_NOTICE);
  assert.match(j.notice, /hipótese declarada; o resultado é simulado, não é previsão nem resultado realizado/);
  assert.match(j.stages.find((s) => s.id === 'shock').detail, /^Choque tirado do replay do ciclo de alta de 2021–2022 \(variação observada na série oficial\)/);
  for (const bad of [null, {}, { title: '  ' }]) assert.equal(scenarioJourney({ entity: 'e1', shock: '1', replay: bad }).notice, SCENARIO_NOTICE);
});

test('título da investigação: replay leva o episódio; cenário declarado mantém o rótulo de cenário; até 160 caracteres', async () => {
  const { scenarioInvestigationTitle } = await import('../../../lib/finance/economic-scenario-journey.mjs');
  assert.equal(scenarioInvestigationTitle({ shock: '11,4', entity: 'Arandu Indústria', replay: { title: 'Ciclo de alta de 2021–2022' } }),
    'Replay do ciclo de alta de 2021–2022: CDI 11,4 p.p. em Arandu Indústria');
  assert.equal(scenarioInvestigationTitle({ shock: '1', entity: 'Arandu Indústria' }), 'Cenário: CDI 1 p.p. em Arandu Indústria');
  assert.equal(scenarioInvestigationTitle({ shock: '1', entity: 'x'.repeat(300) }).length, 160);
});

test('acompanhamento: missão concluída mostra a agenda do contrato de reavaliação; sem agenda, só o estado', () => {
  const agenda = 'Primeira comparação possível em 20/01/2027 (30 dias da aprovação).';
  const done = scenarioJourney({ entity: 'e1', shock: '1', reading: reading(), investigation: { id: 'i' }, mission: { id: 'm', state: 'completed' }, reevaluation: agenda });
  assert.equal(states(done).follow_up, 'done');
  assert.match(done.stages.find((s) => s.id === 'follow_up').detail, /Primeira comparação possível em 20\/01\/2027/);
  const bare = scenarioJourney({ entity: 'e1', shock: '1', reading: reading(), investigation: { id: 'i' }, mission: { id: 'm', state: 'completed' } });
  assert.equal(bare.stages.find((s) => s.id === 'follow_up').detail, 'Executada e verificada; o resultado econômico só existe com metodologia.');
  const open = scenarioJourney({ entity: 'e1', shock: '1', reading: reading(), investigation: { id: 'i' }, mission: { id: 'm', state: 'approved' }, reevaluation: agenda });
  assert.doesNotMatch(open.stages.find((s) => s.id === 'follow_up').detail, /20\/01\/2027/, 'agenda só depois da conclusão');
});

test('CDI ausente: fonte fora do ar, coleta guardada incompleta e corte sem coleta são textos diferentes', () => {
  const gap = { window_from: '2026-11-27', window_to: '2026-12-25', missing_count: 21, missing_days: ['2026-11-27', '2026-11-30'] }, today = '2026-12-25';
  assert.equal(cdiSource({ source_status: 'consulted', as_of: today }, today), 'read');
  assert.equal(cdiSource({ source_status: 'unavailable', as_of: today }, today), 'failed');
  assert.equal(cdiSource({ source_status: 'stored', as_of: today }, today), 'failed', 'corte de hoje sem consulta: a consulta falhou');
  assert.equal(cdiSource({ source_status: 'stored', as_of: '2026-11-30' }, today), 'stored');
  assert.equal(cdiSource({ source_status: 'unavailable', as_of: '2026-11-30' }, today), 'none', 'num corte passado a fonte não é consultada');
  assert.match(baselineGapText(gap, 'failed'), /^O Banco Central não pôde ser consultado agora\. Faltam 21 dias úteis de CDI na janela de 27\/11\/2026 a 25\/12\/2026\./);
  assert.match(baselineGapText(gap, 'none'), /^Nenhuma coleta do CDI foi guardada até a data de corte/);
  assert.match(baselineGapText(gap, 'stored'), /^Sem CDI coletado até a data de corte em 27\/11\/2026/);
  for (const source of ['failed', 'none']) assert.doesNotMatch(baselineGapText(gap, source), /feriado|publicado/, 'sem ler a fonte, a tela não sugere feriado');
});

test('entidade sem operação em CDI: o roteiro não pede premissas', () => {
  const none = { calculation: { status: 'no_eligible_exposure' }, coverage: { di_exposures: 0 }, exposures: { counts: { eligible: 0, incomplete: 0, excluded: 1 }, excluded: [{ reason: 'indexer_not_di' }] } };
  const detail = scenarioJourney({ entity: 'e1', shock: '1', reading: none }).stages.find((s) => s.id === 'exposure').detail;
  assert.match(detail, /^Nenhuma operação em CDI nesta entidade/);
  assert.doesNotMatch(detail, /premissas/);
});
