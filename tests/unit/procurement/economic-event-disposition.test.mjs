import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_DISPOSITION, eventDisposition, attemptsNote } from '../../../lib/finance/economic-event-disposition.mjs';
import { INTAKE_OUTCOMES } from '../../../lib/finance/economic-mission-intake.mjs';

const UUID = '3f1f0e0a-0c5b-4f0e-9d6e-7a2f4c1b8d10';

test('todo resultado do motor tem texto próprio: nenhum fica sem explicação', () => {
  assert.deepEqual(Object.keys(EVENT_DISPOSITION).sort(), [...INTAKE_OUTCOMES].sort());
  for (const outcome of INTAKE_OUTCOMES) {
    const d = eventDisposition({ outcome, attempts: 1 });
    assert.equal(d.status, 'recorded', outcome);
    assert.equal(d.outcome, outcome);
    assert.ok(d.label.length > 3 && d.text.length > 20, outcome);
    assert.ok(['accent', 'neutral', 'warning', 'danger', 'success'].includes(d.tone), outcome);
  }
});

test('sem proposta nunca é dito como sem risco, e o evento continua investigável', () => {
  for (const outcome of ['skipped_policy_inactive', 'skipped_policy_changed', 'skipped_policy_revoked', 'skipped_not_authorized', 'rejected_evidence', 'dead']) {
    const d = eventDisposition({ outcome });
    assert.match(d.text, /não significa sem risco|não indica ausência de risco/i, outcome);
  }
  // Propor não autoriza nada: o texto da missão proposta diz que ela aguarda decisão humana e que nada foi executado.
  assert.match(eventDisposition({ outcome: 'proposed', mission_id: UUID }).text, /aguarda decisão humana.*nada foi executado/i);
});

test('textos e rótulos sem enum, UUID, SQLSTATE ou data ISO', () => {
  const rows = [...INTAKE_OUTCOMES.map((outcome) => ({ outcome, attempts: 3, next_attempt_at: '2026-12-16T12:05:00Z', processed_at: '2026-12-16T12:00:00Z', mission_id: UUID })),
    null, { outcome: 'inventado' }];
  const texts = [...rows.map((row) => eventDisposition(row)), eventDisposition(null, { available: false })].flatMap((d) => [d.label, d.text, attemptsNote(d)].filter(Boolean));
  for (const text of texts) {
    assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-/i, text);
    assert.doesNotMatch(text, /\b\d{4}-\d{2}-\d{2}/, text);
    assert.doesNotMatch(text, /skipped_|rejected_evidence|mission_in_execution|equivalent_mission|SQLSTATE/i, text);
    assert.doesNotMatch(text, /_[a-z]+/, text);
  }
});

test('ausência de registro e leitura que falhou são estados distintos, e nenhum vira "nada aconteceu"', () => {
  const pending = eventDisposition(null);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.outcome, null);
  assert.match(pending.label, /ainda não processado/i);
  const unavailable = eventDisposition(null, { available: false });
  assert.equal(unavailable.status, 'unavailable');
  assert.match(unavailable.text, /não indica que nada aconteceu/i);
  // Leitura que falhou vence um registro eventualmente presente: não se afirma resultado sem leitura confiável.
  assert.equal(eventDisposition({ outcome: 'proposed' }, { available: false }).status, 'unavailable');
  assert.notEqual(pending.label, unavailable.label);
});

test('resultado desconhecido é declarado como tal, sem afirmar nada', () => {
  const d = eventDisposition({ outcome: 'novo_resultado_futuro', attempts: 2 });
  assert.equal(d.status, 'unrecognized');
  assert.equal(d.outcome, null);
  assert.match(d.label, /não reconhecido/i);
  assert.equal(d.tone, 'neutral');
});

test('só relações gravadas: a missão vem do registro e entradas inválidas são descartadas', () => {
  assert.equal(eventDisposition({ outcome: 'proposed', mission_id: UUID }).mission_id, UUID);
  assert.equal(eventDisposition({ outcome: 'skipped_not_authorized', mission_id: null }).mission_id, null);
  assert.equal(eventDisposition({ outcome: 'proposed', mission_id: 42 }).mission_id, null);
  assert.equal(eventDisposition({ outcome: 'failed', attempts: 0 }).attempts, null);
  assert.equal(eventDisposition({ outcome: 'failed', attempts: '3' }).attempts, null);
  assert.equal(eventDisposition('texto').status, 'pending');
});

test('tentativas só aparecem para o que volta à fila ou foi encerrado', () => {
  assert.equal(attemptsNote(eventDisposition({ outcome: 'failed', attempts: 1 })), '1 tentativa até agora.');
  assert.equal(attemptsNote(eventDisposition({ outcome: 'deferred', attempts: 2 })), '2 tentativas até agora.');
  assert.equal(attemptsNote(eventDisposition({ outcome: 'dead', attempts: 5 })), '5 tentativas até encerrar.');
  assert.equal(attemptsNote(eventDisposition({ outcome: 'proposed', attempts: 1 })), null);
  assert.equal(attemptsNote(eventDisposition({ outcome: 'skipped_not_authorized', attempts: 4 })), null);
  assert.equal(attemptsNote(eventDisposition(null)), null);
  assert.equal(attemptsNote(null), null);
});

test('próxima tentativa é repassada como veio (a tela formata a data); o texto da falha não promete resultado', () => {
  const d = eventDisposition({ outcome: 'failed', attempts: 2, next_attempt_at: '2026-12-16T12:05:00Z' });
  assert.equal(d.next_attempt_at, '2026-12-16T12:05:00Z');
  assert.match(d.text, /tenta de novo sozinho/i);
  assert.doesNotMatch(d.text, /será proposta|vai propor/i);
  const dead = eventDisposition({ outcome: 'dead', attempts: 5 });
  assert.equal(dead.next_attempt_at, null);
  assert.match(dead.text, /não vai tentar de novo/i);
});
