import test from 'node:test';
import assert from 'node:assert/strict';
import { missionReviewNote } from '../../../lib/finance/economic-mission-copy.mjs';

const STATUSES = ['review_candidate', 'verify_records', 'no_observed_change', 'insufficient_evidence'];

test('cada sinal de reavaliação tem rótulo e tom próprios e mantém o texto do cálculo', () => {
  const seen = new Set();
  for (const status of STATUSES) {
    const note = missionReviewNote({ review_status: status, review_text: `texto do cálculo para ${status}` });
    assert.equal(note.status, status);
    assert.equal(note.text, `texto do cálculo para ${status}`, 'o texto vem do cálculo, sem segunda versão');
    assert.ok(note.label.length > 5);
    assert.ok(['warning', 'neutral'].includes(note.tone));
    seen.add(note.label);
  }
  assert.equal(seen.size, STATUSES.length);
  assert.equal(missionReviewNote({ review_status: 'review_candidate', review_text: 'x' }).tone, 'warning');
  assert.equal(missionReviewNote({ review_status: 'verify_records', review_text: 'x' }).tone, 'warning');
});

test('sem sinal, com sinal desconhecido ou sem texto: "não consultada", nunca "nada a reavaliar"', () => {
  for (const row of [null, {}, { review_status: null }, { review_status: 'qualquer' }, { review_status: 'review_candidate_v9', review_text: 'x' }]) {
    const note = missionReviewNote(row);
    assert.equal(note.status, null);
    assert.equal(note.label, 'Reavaliação não consultada');
    assert.match(note.text, /não indica que nada precise ser reavaliado/i);
  }
  // Sinal conhecido, texto ausente: o rótulo fica e o texto é o aviso de não consultado, sem inventar frase de resultado.
  const noText = missionReviewNote({ review_status: 'no_observed_change', review_text: '  ' });
  assert.equal(noText.status, 'no_observed_change');
  assert.match(noText.text, /não foi possível consultar/i);
});

test('a reavaliação não afirma benefício, economia nem atribuição', () => {
  for (const status of [...STATUSES, null]) {
    const { label, text } = missionReviewNote({ review_status: status, review_text: status ? 'A diferença observada pode ser examinada em revisão humana.' : undefined });
    assert.doesNotMatch(`${label} ${text}`, /economia|ganho|benefício comprovado|atribuíd/i);
    assert.doesNotMatch(`${label} ${text}`, /[0-9a-f]{8}-[0-9a-f]{4}-|_|\d{4}-\d{2}-\d{2}/);
  }
});
