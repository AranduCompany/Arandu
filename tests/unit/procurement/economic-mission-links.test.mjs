import test from 'node:test';
import assert from 'node:assert/strict';
import { missionHref, investigationHref, missionResultSummary } from '../../../lib/finance/economic-mission-copy.mjs';

const ENT = '00000000-0000-4000-8000-0000000000e1';
const MISSION = '00000000-0000-4000-8000-0000000000a1';

test('missionHref leva à missão, na área Missões, na entidade dela e recusa identificadores inválidos', () => {
  assert.equal(missionHref({ mission_id: MISSION, legal_entity_id: ENT }), `/finance/missions.html?entidade=${ENT}&missao=${MISSION}`);
  assert.equal(missionHref({ id: MISSION, legal_entity_id: ENT }), `/finance/missions.html?entidade=${ENT}&missao=${MISSION}`);
  for (const row of [null, {}, { mission_id: MISSION }, { mission_id: 'x', legal_entity_id: ENT }, { mission_id: `${MISSION}&a=1`, legal_entity_id: ENT }, { mission_id: MISSION, legal_entity_id: 'javascript:alert(1)' }]) {
    assert.equal(missionHref(row), null);
  }
});

test('investigationHref leva à investigação, na área Investigações, na entidade dela e recusa identificadores inválidos', () => {
  const INV = '00000000-0000-4000-8000-0000000000b1';
  assert.equal(investigationHref({ id: INV, legal_entity_id: ENT }), `/finance/investigations.html?entidade=${ENT}&investigacao=${INV}`);
  assert.equal(investigationHref({ investigation_id: INV, legal_entity_id: ENT }), `/finance/investigations.html?entidade=${ENT}&investigacao=${INV}`);
  for (const row of [null, {}, { id: INV }, { id: 'x', legal_entity_id: ENT }, { id: `${INV}&a=1`, legal_entity_id: ENT }, { id: INV, legal_entity_id: 'javascript:alert(1)' }]) {
    assert.equal(investigationHref(row), null);
  }
});

test('resultado separa tarefa, revisão, resultado observado e benefício atribuível', () => {
  const text = missionResultSummary({ task_status: 'done', review_notes: 2, observed_status: 'measured', attribution_status: 'not_established' });
  assert.match(text, /^Tarefa interna concluída pela equipe\. 2 registros de revisão\. Resultado econômico observado: medido nos juros pagos registrados\. Benefício atribuível à missão: não comprovado\.$/);
  assert.match(missionResultSummary({ task_status: 'open', review_notes: 0, observed_status: 'not_measured' }), /Sem registro de revisão\. Resultado econômico observado: ainda não medido\./);
});

test('leitura que falhou aparece como não consultada, nunca como zero ou benefício', () => {
  const text = missionResultSummary({ task_status: null, review_notes: null, observed_status: null });
  assert.equal(text, 'Estado da tarefa não consultado. Resultado econômico: não consultado. Benefício atribuível à missão: não comprovado.');
  assert.match(missionResultSummary({ task_status: 'open', review_notes: null, observed_status: null }), /^Tarefa interna aberta\. Registros de revisão não consultados\. /);
  assert.doesNotMatch(text, /\b0\b|economia|ganho/i);
  // Mesmo com resultado medido, o benefício nunca é declarado atribuído.
  assert.match(missionResultSummary({ task_status: 'done', review_notes: 1, observed_status: 'measured', attribution_status: 'established' }), /Benefício atribuível à missão: não comprovado\./);
});
