import test from 'node:test';
import assert from 'node:assert/strict';
import { reachedText, reevaluationSchedule, reevaluationText, REEVALUATION_CONTRACT, CHECKPOINT_DAYS } from '../../../lib/finance/economic-mission-reevaluation.mjs';
import { MIN_DAYS, MAX_DAYS, OUTCOME_METHODOLOGY } from '../../../lib/finance/economic-mission-outcome.mjs';
import { DIVERGENCE_FOLLOWUP_METHODOLOGY } from '../../../lib/finance/economic-divergence-followup.mjs';

const ID = '00000000-0000-4000-8000-0000000000f1';
const debt = (over = {}) => ({ id: ID, kind: 'debt_service_review', state: 'completed', decided_at: '2026-10-01T12:00:00Z', closed_at: '2026-10-01T12:30:00Z', evidence: { task_id: 't1' }, ...over });
const divergence = (over = {}) => ({ ...debt(), kind: 'payment_divergence_review', closed_at: '2026-10-05T09:00:00Z', ...over });

test('marcos reaproveitam os limites de mission-outcome-v2 em vez de redefini-los', () => {
  assert.equal(CHECKPOINT_DAYS[0], MIN_DAYS);
  assert.equal(CHECKPOINT_DAYS.at(-1), MAX_DAYS);
  assert.deepEqual([...CHECKPOINT_DAYS], [...CHECKPOINT_DAYS].sort((a, b) => a - b));
});

test('serviço da dívida: âncora na aprovação, leitura refeita a cada abertura, nada devido nem gravado', () => {
  const before = reevaluationSchedule({ mission: debt(), today: '2026-10-20' });
  assert.equal(before.method, OUTCOME_METHODOLOGY);
  assert.equal(before.anchor, '2026-10-01');
  assert.equal(before.due, null);
  assert.equal(before.next_on, '2026-10-31');
  assert.equal(before.writes, 'none');
  assert.equal(reevaluationText(before), 'Primeira comparação possível em 31/10/2026 (30 dias da aprovação).');
  const mid = reevaluationSchedule({ mission: debt(), today: '2026-12-21' });
  assert.deepEqual(mid.checkpoints.map((c) => c.state), ['covered', 'covered', 'future', 'future']);
  assert.equal(mid.due, null);
  assert.equal(reevaluationText(mid), 'Marco de 60 dias da aprovação atingido em 30/11/2026; a leitura acima é refeita a cada abertura. Próximo marco em 30/12/2026.');
  const end = reevaluationSchedule({ mission: debt(), today: '2027-06-01' });
  assert.equal(end.closed, true);
  // O marco recém-atingido vira aviso por 14 dias; depois some sozinho, porque não há observação a gravar que o encerre.
  const reached = (today, over) => reevaluationSchedule({ mission: debt(over), today }).reached;
  assert.deepEqual([reached('2026-10-30'), reached('2026-10-31')?.days, reached('2026-11-13')?.days, reached('2026-11-14'), reached('2026-11-30')?.days], [null, 30, 30, null, 60]);
  assert.equal(reevaluationSchedule({ mission: divergence(), today: '2026-10-31' }).reached, null, 'divergência tem marco devido, não aviso');
  const ready = reevaluationSchedule({ mission: debt(), today: '2026-11-02' });
  assert.match(reachedText(ready, 'cdi'), /^30 dias da aprovação completados em 31\/10\/2026\. .*juros pagos antes e depois.*não prova efeito/);
  assert.match(reachedText(ready, 'fx'), /cotação suposta com a publicada/);
  assert.doesNotMatch(reachedText(ready, 'fx'), /juros/);
  assert.equal(reachedText(before, 'cdi'), null);
  assert.match(reevaluationText(end), /^Acompanhamento automático encerrado: 180 dias da aprovação\./);
});

test('divergência: âncora na conclusão, marco vencido sem observação fica devido com chave estável', () => {
  const s = reevaluationSchedule({ mission: divergence(), today: '2026-12-21', observations: [] });
  assert.equal(s.method, DIVERGENCE_FOLLOWUP_METHODOLOGY);
  assert.equal(s.anchor, '2026-10-05');
  // 30 dias = 04/11, 60 = 04/12: os dois vencidos; vale o mais recente.
  assert.deepEqual(s.due, { trigger: 'checkpoint', days: 60, since: '2026-12-04', key: `${ID}:${REEVALUATION_CONTRACT}:d60` });
  assert.equal(s.next_on, '2027-01-03');
  assert.equal(reevaluationText(s), 'Reavaliação devida: marco de 60 dias da conclusão da revisão em 04/12/2026, sem observação registrada desde então. Registrar a observação não muda as anteriores.');
  // Mesma entrada, mesma resposta (determinístico).
  assert.deepEqual(reevaluationSchedule({ mission: divergence(), today: '2026-12-21', observations: [] }), s);
});

test('divergência: observação no marco ou depois cobre; observação anterior ao marco não cobre', () => {
  const covered = reevaluationSchedule({ mission: divergence(), today: '2026-12-21', observations: [{ observed_at: '2026-12-10T10:00:00Z' }] });
  assert.equal(covered.due, null);
  assert.equal(reevaluationText(covered), 'Próxima reavaliação em 03/01/2027.');
  const early = reevaluationSchedule({ mission: divergence(), today: '2026-12-21', observations: [{ observed_at: '2026-11-10T10:00:00Z' }] });
  assert.equal(early.due.days, 60, 'observação de novembro cobre o marco de 30 dias, não o de 60');
  assert.deepEqual(early.checkpoints.slice(0, 2).map((c) => c.state), ['covered', 'due']);
});

test('divergência: registro alterado depois da última observação torna a reavaliação devida fora do calendário', () => {
  const s = reevaluationSchedule({ mission: divergence(), today: '2026-12-21', observations: [{ observed_at: '2026-12-05T10:00:00Z' }], recordsChangedAt: '2026-12-15T08:00:00Z' });
  assert.deepEqual(s.due, { trigger: 'records_changed', days: null, since: '2026-12-15', key: `${ID}:${REEVALUATION_CONTRACT}:r2026-12-15` });
  assert.match(reevaluationText(s), /^Reavaliação devida: registros alterados em 15\/12\/2026, depois da última observação\./);
  // Alteração anterior à última observação ou no futuro não dispara.
  for (const recordsChangedAt of ['2026-10-20', '2026-12-01', '2027-01-01']) {
    assert.equal(reevaluationSchedule({ mission: divergence(), today: '2026-12-21', observations: [{ observed_at: '2026-12-05T10:00:00Z' }], recordsChangedAt }).due, null, recordsChangedAt);
  }
});

test('divergência: evidência nova não espera o primeiro marco, e aparece junto do marco vencido', () => {
  // Quatro dias depois da conclusão, sem observação: há o que reler.
  const early = reevaluationSchedule({ mission: divergence(), today: '2026-10-12', observations: [], recordsChangedAt: '2026-10-09T08:00:00Z' });
  assert.deepEqual(early.due, { trigger: 'records_changed', days: null, since: '2026-10-09', first: true, key: `${ID}:${REEVALUATION_CONTRACT}:r2026-10-09` });
  assert.match(reevaluationText(early), /registros destas competências mudaram em 09\/10\/2026, depois da leitura que originou a missão/);
  // No mesmo dia da observação, vale a hora.
  const at = (hour) => reevaluationSchedule({ mission: divergence(), today: '2026-10-12', observations: [{ observed_at: '2026-10-09T10:00:00Z' }], recordsChangedAt: `2026-10-09T${hour}:00:00Z` }).due;
  assert.equal(at('08'), null);
  assert.equal(at('12').trigger, 'records_changed');
  const both = reevaluationSchedule({ mission: divergence(), today: '2026-12-21', observations: [], recordsChangedAt: '2026-12-15T08:00:00Z' });
  assert.equal(both.due.key, `${ID}:${REEVALUATION_CONTRACT}:d60`, 'o marco vencido mantém a chave');
  assert.match(reevaluationText(both), /marco de 60 dias .* Registros destas competências mudaram em 15\/12\/2026\./);
  // Serviço da dívida é relido a cada abertura: evidência nova não vira observação a gravar.
  assert.equal(reevaluationSchedule({ mission: debt(), today: '2026-12-21', recordsChangedAt: '2026-12-15T08:00:00Z' }).due, null);
});

test('divergência: nada mudou desde a última observação, o marco lembra por 14 dias e sai sozinho', () => {
  // Leitura igual à última não é gravada de novo: sem prazo, a cobrança ficaria para sempre sem que ninguém pudesse atendê-la.
  const at = (today, over = {}) => reevaluationSchedule({ mission: divergence(), today, observations: [{ observed_at: '2026-10-06T10:00:00Z' }], recordsRead: true, ...over });
  const first = at('2026-11-04');
  assert.deepEqual([first.due.days, first.due.unchanged_since, first.due.until, first.due.key], [30, '2026-10-06', '2026-11-18', `${ID}:${REEVALUATION_CONTRACT}:d30`]);
  assert.equal(reevaluationText(first), 'Reavaliação devida: marco de 30 dias da conclusão da revisão em 04/11/2026. Nenhum registro destas competências mudou desde a última observação, em 06/10/2026. Se a leitura continuar igual, nada novo é gravado e este aviso sai em 18/11/2026.');
  assert.equal(at('2026-11-17').due.days, 30);
  const quiet = at('2026-11-18');
  assert.deepEqual([quiet.due, quiet.checkpoints[0].state, quiet.next_on], [null, 'unchanged', '2026-12-04']);
  assert.equal(reevaluationText(quiet), 'Próxima reavaliação em 04/12/2026.');
  assert.equal(at('2026-12-04').due.days, 60, 'o marco seguinte lembra de novo');
  assert.equal(at('2027-06-01').closed, true, 'depois do último marco o acompanhamento termina');
  // Sem observação alguma, a primeira sempre se grava; com registro novo ou registros não conferidos, a cobrança continua.
  assert.equal(at('2026-11-25', { observations: [] }).due.days, 30);
  assert.equal(at('2026-11-25', { recordsRead: false }).due.days, 30);
  assert.equal(at('2026-11-25', { recordsChangedAt: '2026-11-20T10:00:00Z' }).due.records_changed_on, '2026-11-20');
  assert.equal(at('2026-11-25', { recordsChangedAt: '2026-10-05T10:00:00Z' }).due, null, 'mudança anterior à observação já foi vista');
});

test('sem efeito executado, tarefa cancelada, sem âncora ou histórico ilegível: sem agenda, nunca "em dia"', () => {
  assert.equal(reevaluationSchedule({ mission: debt({ state: 'approved' }), today: '2026-12-21' }).reason, 'not_completed');
  assert.equal(reevaluationSchedule({ mission: debt({ evidence: null }), today: '2026-12-21' }).reason, 'no_executed_effect');
  const cancelled = reevaluationSchedule({ mission: debt(), today: '2026-12-21', taskStatus: 'cancelled' });
  assert.equal(cancelled.applicable, false);
  assert.equal(reevaluationText(cancelled), 'Sem reavaliação: a tarefa da missão foi cancelada.');
  assert.equal(reevaluationSchedule({ mission: debt({ decided_at: null }), today: '2026-12-21' }).reason, 'no_anchor');
  const unread = reevaluationSchedule({ mission: divergence(), today: '2026-12-21', observations: null });
  assert.equal(unread.reason, 'history_unavailable');
  assert.equal(unread.due, null);
  assert.match(reevaluationText(unread), /não é mostrada/);
  assert.equal(reevaluationSchedule({ mission: debt({ kind: 'outro' }), today: '2026-12-21' }).reason, 'kind_without_method');
});

test('o contrato não carrega valor econômico nem altera a missão recebida', () => {
  const mission = divergence();
  const frozen = JSON.stringify(mission);
  const s = reevaluationSchedule({ mission, today: '2026-12-21', observations: [] });
  assert.equal(JSON.stringify(mission), frozen);
  assert.doesNotMatch(JSON.stringify(s), /interest|amount|delta|benef|R\$/i);
});
