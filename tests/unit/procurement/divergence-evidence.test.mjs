import test from 'node:test';
import assert from 'node:assert/strict';
import { competenceStart, divergenceEvidence, evidenceKnownUntil, paidAfterCutoffCount } from '../../../lib/finance/divergence-evidence.mjs';
import { realizedPaymentsAnalysis } from '../../../lib/finance/realized-payments.mjs';
import { investigatePaymentDivergences } from '../../../lib/finance/payment-divergence.mjs';
import { compareDivergenceFollowUp, CURRENT_KNOWLEDGE, followUpChanges, followUpReview } from '../../../lib/finance/economic-divergence-followup.mjs';
import { followUpChangeText, followUpHistoryView, divergenceFollowUpView } from '../../../lib/finance/economic-mission-copy.mjs';

const CUT = '2026-11-30';
const F = 'f1';
const pay = (id, principal, more = {}) => ({ id, facility_id: F, entry_kind: 'payment', reverses_payment_id: null, competence: '2026-10-01', paid_on: '2026-10-15', currency: 'BRL', principal_amount: principal,
  interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, verification_status: 'verified', verified_at: '2026-10-16T12:00:00Z', recorded_at: '2026-10-15T12:00:00Z', ...more });
const undo = (id, of, on) => pay(id, of.principal_amount, { entry_kind: 'reversal', reverses_payment_id: of.id, paid_on: on, recorded_at: `${on}T10:00:00Z`, verified_at: `${on}T11:00:00Z` });
const schedule = [{ facility_id: F, schedule_version: 1, due_on: '2026-10-15', principal_amount: '1000.00', recorded_at: '2026-01-05T12:00:00Z' }];
const read = (payments, { knownUntil, repayments = schedule, hash = 'a', methodology } = {}) => {
  const analysis = realizedPaymentsAnalysis({ payments, facilities: [{ id: F, name: 'Giro sintético', currency: 'BRL' }], repayments, from: competenceStart(CUT, 12), to: CUT, asOf: CUT, knownUntil, methodology });
  assert.equal(analysis.ok, true);
  return { ...investigatePaymentDivergences(analysis), as_of: CUT, months: 12, truncated: false, evidence_hash: hash.repeat(64), portfolio_hash: '9'.repeat(64) };
};
const NOW = '2026-12-20T15:00:00Z';
const wrong = pay('p1', '1500.00');
const compare = (payments, more = {}) => compareDivergenceFollowUp({ original: read([wrong], { methodology: more.methodology }), current: read(payments, { knownUntil: NOW, hash: 'b', ...more }), knowledge: CURRENT_KNOWLEDGE, paidAfterCutoff: 0 });

test('correção registrada depois do corte: a releitura do corte não vê, a do acompanhamento vê', () => {
  const fixed = [wrong, undo('r1', wrong, '2026-12-10'), pay('p2', '1000.00', { recorded_at: '2026-12-10T10:05:00Z', verified_at: '2026-12-11T09:00:00Z' })];
  assert.deepEqual(read(fixed).items.map((i) => i.difference), ['500.00'], 'sem o instante, vale só o que se sabia no corte');
  const result = compare(fixed);
  assert.deepEqual([result.records, result.items.map((i) => i.status)], ['changed', ['no_longer_observed']]);
  const review = followUpReview(result);
  assert.equal(review.status, 'review_candidate');
  assert.match(review.text, /não prova que a causa foi resolvida/);
});

test('o estorno segue o pagamento que desfaz: sem isso a correção dobraria o mês', () => {
  const late = pay('p3', '400.00', { paid_on: '2026-12-05', recorded_at: '2026-12-05T12:00:00Z' });
  // Pagamento feito depois do corte e seu estorno: nenhum dos dois entra na conta do corte.
  assert.deepEqual(compare([wrong, late, undo('r3', late, '2026-12-08')]).items.map((i) => [i.status, i.current_difference]), [['persistent', '500.00']]);
  // Só o estorno: o mês fica sem pagamento. Na versão anterior, aparecia como a parcela inteira paga a menos.
  const undone = [wrong, undo('r1', wrong, '2026-12-10')];
  assert.deepEqual(read(undone, { knownUntil: NOW }).items.map((i) => [i.status, i.difference]), [['no_payment_record', undefined]]);
  assert.deepEqual(read(undone, { knownUntil: NOW, methodology: 'realized-payments-v1' }).items.map((i) => i.difference), ['-1000.00']);
});

test('correção que ainda difere: a diferença nova é confirmada, menor que a original; missão antiga é relida pela regra dela', () => {
  const fixed = [wrong, { ...undo('r1', wrong, '2026-12-10'), verification_status: 'unverified', verified_at: null }, pay('p2', '1100.00', { recorded_at: '2026-12-10T10:05:00Z', verified_at: '2026-12-11T09:00:00Z' })];
  const now = compare(fixed);
  assert.deepEqual(now.items.map((i) => [i.status, i.current_difference]), [['reduced', '100.00']]);
  assert.equal(followUpReview(now).status, 'review_candidate');
  const old = compare(fixed, { methodology: 'realized-payments-v1' });
  assert.deepEqual(old.items.map((i) => [i.status, i.current_category]), [['reclassified', 'insufficient_data']]);
  // Versões diferentes não se comparam: a mudança de regra pareceria mudança nos registros.
  assert.equal(compareDivergenceFollowUp({ original: read([wrong], { methodology: 'realized-payments-v1' }), current: read(fixed, { knownUntil: NOW, hash: 'b' }) }).reason, 'not_comparable');
});

test('cronograma revisado depois do corte vale na releitura do acompanhamento', () => {
  const revised = [...schedule, { ...schedule[0], schedule_version: 2, principal_amount: '1500.00', recorded_at: '2026-12-12T12:00:00Z' }];
  assert.equal(read([wrong], { repayments: revised }).items.length, 1);
  assert.deepEqual(compare([wrong], { repayments: revised }).items.map((i) => i.status), ['no_longer_observed']);
});

test('instante inválido é recusado em vez de alargar a leitura', () => {
  assert.equal(realizedPaymentsAnalysis({ payments: [], facilities: [], from: '2026-01-01', to: CUT, asOf: CUT, knownUntil: '2026-12-20' }).reason, 'invalid_cutoff');
});

test('evidência nova: só registro das mesmas competências, pago até o corte, posterior à leitura de origem', () => {
  const knownUntil = evidenceKnownUntil({ asOf: CUT, executedAt: '2026-12-02T09:00:00Z' });
  assert.equal(knownUntil, '2026-12-01T00:00:00.000Z', 'investigação aberta depois com corte passado só conhecia o corte');
  assert.equal(evidenceKnownUntil({ asOf: CUT, executedAt: '2026-11-30T09:00:00Z' }), '2026-11-30T09:00:00.000Z', 'no próprio dia do corte, vale a hora da execução');
  const changed = (payments, repayments = []) => divergenceEvidence({ asOf: CUT, months: 12, knownUntil, payments, repayments }).changed_at;
  assert.equal(changed([wrong]), null);
  assert.equal(changed([pay('p2', '1000.00', { recorded_at: '2026-12-10T10:05:00Z', verified_at: null })]), '2026-12-10T10:05:00.000Z');
  assert.equal(changed([pay('p2', '1000.00', { verified_at: '2026-12-11T09:00:00Z' })]), '2026-12-11T09:00:00.000Z', 'conferência também muda a leitura');
  assert.equal(changed([undo('r1', wrong, '2026-12-10')]), '2026-12-10T11:00:00.000Z', 'estorno de pagamento anterior ao corte conta');
  assert.equal(changed([], [{ due_on: '2026-10-15', recorded_at: '2026-12-12T12:00:00Z' }]), '2026-12-12T12:00:00.000Z');
  // Rotina de outras competências, pagamento feito depois do corte (e seu estorno) e parcela fora da janela não pedem reavaliação.
  const late = pay('p3', '400.00', { paid_on: '2026-12-05', recorded_at: '2026-12-05T12:00:00Z' });
  assert.equal(changed([pay('p4', '900.00', { competence: '2026-12-01', paid_on: '2026-12-15', recorded_at: '2026-12-15T12:00:00Z' }), late, undo('r3', late, '2026-12-08'),
    pay('p5', '10.00', { competence: '2025-11-01', recorded_at: '2026-12-15T12:00:00Z' })], [{ due_on: '2026-12-15', recorded_at: '2026-12-12T12:00:00Z' }]), null);
});

test('pagamento feito depois do corte é contado e dito, sem virar resolução', () => {
  const late = pay('p3', '400.00', { paid_on: '2026-12-05' }), gone = pay('p6', '1.00', { paid_on: '2026-12-06' });
  assert.equal(paidAfterCutoffCount({ asOf: CUT, months: 12, payments: [late, gone, undo('r6', gone, '2026-12-07'), pay('p7', '1.00', { paid_on: '2026-12-06', verification_status: 'rejected' }), undo('r1', wrong, '2026-12-10')] }), 1);
  const result = { ...compare([wrong], { hash: 'a' }), paid_after_cutoff: 1 };
  const review = followUpReview(result);
  assert.equal(review.status, 'no_observed_change');
  assert.match(review.text, /A divergência persiste nos dados\. 1 pagamento destas competências foi feito depois do corte e fica fora desta comparação\./);
  const rows = divergenceFollowUpView(result).summary;
  assert.ok(rows.some(([label]) => label === 'Registros considerados'));
  assert.ok(rows.some(([label]) => label === 'Pagamentos feitos depois do corte'));
});

test('observação antiga diz que só via até o corte, e a troca de alcance aparece entre as duas', () => {
  const now = compare([wrong], { hash: 'a' });
  const { knowledge, paid_after_cutoff, ...before } = now;
  const [change] = followUpChanges(before, now);
  assert.deepEqual([change.field, change.from, change.to], ['knowledge', 'cutoff', 'observation_date']);
  assert.equal(followUpChangeText(change), 'Registros considerados: só os feitos até o corte da investigação → todos até a data da observação');
  assert.deepEqual(followUpChanges(now, now), []);
  assert.equal(followUpChangeText(followUpChanges(now, { ...now, paid_after_cutoff: 2 })[0]), 'Pagamentos feitos depois do corte, fora da comparação: 0 → 2');
  const row = { seq: 1, observed_at: NOW, review_status: 'no_observed_change', outcome: 'compared', changes: [] };
  assert.match(followUpHistoryView([row])[0].detail, /só com registros feitos até o corte da investigação$/);
  assert.doesNotMatch(followUpHistoryView([{ ...row, knowledge: CURRENT_KNOWLEDGE }])[0].detail, /até o corte/);
});
