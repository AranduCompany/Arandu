import test from 'node:test';
import assert from 'node:assert/strict';
import { missionHref, missionResultSummary } from '../../../lib/finance/economic-mission-copy.mjs';

const ENT = '00000000-0000-4000-8000-0000000000e1';
const MISSION = '00000000-0000-4000-8000-0000000000a1';

test('missionHref leva à missão na entidade dela e recusa identificadores inválidos', () => {
  assert.equal(missionHref({ mission_id: MISSION, legal_entity_id: ENT }), `/finance/economic-impact.html?entidade=${ENT}&missao=${MISSION}`);
  assert.equal(missionHref({ id: MISSION, legal_entity_id: ENT }), `/finance/economic-impact.html?entidade=${ENT}&missao=${MISSION}`);
  for (const row of [null, {}, { mission_id: MISSION }, { mission_id: 'x', legal_entity_id: ENT }, { mission_id: `${MISSION}&a=1`, legal_entity_id: ENT }, { mission_id: MISSION, legal_entity_id: 'javascript:alert(1)' }]) {
    assert.equal(missionHref(row), null);
  }
});

test('resultado separa tarefa, revisão, resultado observado e benefício atribuível', () => {
  const text = missionResultSummary({ task_status: 'done', review_notes: 2, observed_status: 'measured', attribution_status: 'not_established' });
  assert.match(text, /^Tarefa interna concluída pela equipe\. 2 registro\(s\) de revisão\. Resultado econômico observado: medido nos juros pagos registrados\. Benefício atribuível à missão: não comprovado\.$/);
  assert.match(missionResultSummary({ task_status: 'open', review_notes: 0, observed_status: 'not_measured' }), /Sem registro de revisão\. Resultado econômico observado: ainda não medido\./);
});

test('leitura que falhou aparece como não consultada, nunca como zero ou benefício', () => {
  const text = missionResultSummary({ task_status: null, review_notes: null, observed_status: null });
  assert.equal(text, 'Estado da tarefa não consultado. Resultado econômico: não consultado. Benefício atribuível à missão: não comprovado.');
  assert.doesNotMatch(text, /\b0\b|economia|ganho/i);
  // Mesmo com resultado medido, o benefício nunca é declarado atribuído.
  assert.match(missionResultSummary({ task_status: 'done', review_notes: 1, observed_status: 'measured', attribution_status: 'established' }), /Benefício atribuível à missão: não comprovado\./);
});
