import test from 'node:test';
import assert from 'node:assert/strict';
import { realizedPaymentsAnalysis } from '../../../lib/finance/realized-payments.mjs';
import { investigatePaymentDivergences, PAYMENT_DIVERGENCE_VERSIONS } from '../../../lib/finance/payment-divergence.mjs';

const facilities = [{ id: 'f1', name: 'Giro', provider_id: 'p1', currency: 'BRL' }, { id: 'f2', name: 'Prefixado', provider_id: 'p1', currency: 'BRL' }];
let n = 0;
const pay = (facility_id, competence, paid_on, principal, verification_status = 'verified') => ({ id: `p${++n}`, facility_id, entry_kind: 'payment', competence, paid_on, currency: 'BRL', verification_status, principal_amount: principal });
const sched = (facility_id, due_on, principal_amount) => ({ facility_id, schedule_version: 1, due_on, principal_amount });
const run = (payments, repayments) => investigatePaymentDivergences({ reconciliation: realizedPaymentsAnalysis({ payments, facilities, repayments, from: '2026-01-01', to: '2026-12-31', asOf: '2026-12-31' }).reconciliation });
const byMonth = (r, op) => Object.fromEntries(r.items.filter((i) => i.operation === op).map((i) => [i.month, i]));

test('classifica nas três categorias, sem acusar cobrança indevida', () => {
  const r = run([
    pay('f1', '2026-01-01', '2026-01-15', '1000.00'),                 // igual → fora
    pay('f1', '2026-02-01', '2026-02-20', '1000.00'),                 // atraso de 5 dias → explicável
    pay('f1', '2026-03-01', '2026-03-15', '900.00'),                  // abaixo, verificado → confirmada
    pay('f1', '2026-04-01', '2026-04-15', '900.00', 'unverified'),    // abaixo, não verificado → insuficiente
    pay('f2', '2026-01-01', '2026-01-15', '800.00'), pay('f2', '2026-02-01', '2026-02-15', '1200.00') // compensam → explicável
  ], [sched('f1', '2026-01-15', '1000.00'), sched('f1', '2026-02-15', '1000.00'), sched('f1', '2026-03-15', '1000.00'), sched('f1', '2026-04-15', '1000.00'), sched('f1', '2026-05-15', '1000.00'), sched('f2', '2026-01-15', '1000.00'), sched('f2', '2026-02-15', '1000.00')]);
  assert.equal(r.matched_months, 1);
  const g = byMonth(r, 'Giro');
  assert.equal(g['2026-02'].category, 'explainable_difference');
  assert.equal(g['2026-02'].days_late, 5);
  assert.equal(g['2026-03'].category, 'confirmed_difference');
  assert.equal(g['2026-03'].difference, '-100.00');
  assert.ok(g['2026-03'].evidence_needed.length >= 2);
  assert.equal(g['2026-04'].category, 'insufficient_data');
  assert.equal(g['2026-05'].category, 'insufficient_data');
  assert.match(g['2026-05'].reason, /não prova inadimplência/);
  const p = byMonth(r, 'Prefixado');
  assert.equal(p['2026-01'].category, 'explainable_difference');
  assert.equal(p['2026-02'].category, 'explainable_difference');
  assert.deepEqual(r.counts, { confirmed_difference: 1, explainable_difference: 3, insufficient_data: 2 });
  assert.deepEqual(r.confirmed_net_by_currency, { BRL: '-100.00' });
  assert.ok(!/cobrança indevida/.test(JSON.stringify(r).replace(/não é, por si, cobrança indevida/g, '').replace(/diferenca_nao_e_cobranca_indevida/g, '')));
});

test('diferenças de mesmo sinal em meses vizinhos não se compensam', () => {
  const r = run([pay('f1', '2026-01-01', '2026-01-15', '900.00'), pay('f1', '2026-02-01', '2026-02-15', '900.00')], [sched('f1', '2026-01-15', '1000.00'), sched('f1', '2026-02-15', '1000.00')]);
  assert.deepEqual(r.items.map((i) => i.category), ['confirmed_difference', 'confirmed_difference']);
  assert.deepEqual(r.confirmed_net_by_currency, { BRL: '-200.00' });
});

test('pagamento sem parcela e sem principal ficam como dado insuficiente', () => {
  const r = run([pay('f1', '2026-06-01', '2026-06-15', '500.00'), { ...pay('f2', '2026-07-01', '2026-07-15', null), interest_amount: '10.00' }], [sched('f2', '2026-07-15', '100.00')]);
  const cats = Object.fromEntries(r.items.map((i) => [i.month, i.category]));
  assert.deepEqual(cats, { '2026-06': 'insufficient_data', '2026-07': 'insufficient_data' });
  assert.deepEqual(r.confirmed_net_by_currency, {});
});

test('entrada inválida é recusada', () => {
  assert.equal(investigatePaymentDivergences({}).reason, 'invalid_reconciliation');
});

test('itens levam referência opaca e estável da operação, nunca o id interno', () => {
  const r = run([pay('f1', '2026-01-01', '2026-01-15', '900.00'), pay('f2', '2026-01-01', '2026-01-15', '800.00')], [sched('f1', '2026-01-15', '1000.00'), sched('f2', '2026-01-15', '1000.00')]);
  assert.equal(r.items.length, 2);
  assert.ok(r.items.every((i) => /^op_[a-f0-9]{20}$/.test(i.operation_ref) && !('facility_id' in i)));
  assert.notEqual(r.items[0].operation_ref, r.items[1].operation_ref);
  assert.ok(!JSON.stringify(r).includes('"f1"') && !JSON.stringify(r).includes('"f2"'));
  assert.equal(r.items[0].operation_ref, run([pay('f1', '2026-01-01', '2026-01-15', '900.00')], [sched('f1', '2026-01-15', '1000.00')]).items[0].operation_ref);
});

test('mês corrigido por estorno volta a poder ser confirmado; a leitura gravada antes continua como estava', () => {
  const wrong = pay('f1', '2026-01-01', '2026-01-15', '1500.00'), undo = { ...pay('f1', '2026-01-01', '2026-02-02', '1500.00', 'unverified'), entry_kind: 'reversal', reverses_payment_id: wrong.id };
  const read = (payments, methodology) => investigatePaymentDivergences(realizedPaymentsAnalysis({ payments, facilities, repayments: [sched('f1', '2026-01-15', '1000.00')], from: '2026-01-01', to: '2026-12-31', asOf: '2026-12-31', ...(methodology ? { methodology } : {}) }));
  const fixed = [wrong, undo, pay('f1', '2026-01-01', '2026-01-15', '900.00')];
  const now = read(fixed), before = read(fixed, 'realized-payments-v1');
  assert.deepEqual([now.methodology, now.counts.confirmed_difference, now.confirmed_net_by_currency], ['payment-divergence-v2', 1, { BRL: '-100.00' }]);
  assert.deepEqual([before.methodology, before.counts.confirmed_difference, before.counts.insufficient_data], ['payment-divergence-v1', 0, 1]);
  assert.deepEqual(PAYMENT_DIVERGENCE_VERSIONS, [before.methodology, now.methodology]);
  // Só o estorno: não é "pagou 1.000 a menos", é parcela sem lançamento.
  const [undone] = read([wrong, undo]).items;
  assert.deepEqual([undone.category, undone.status, undone.difference], ['insufficient_data', 'no_payment_record', undefined]);
  assert.match(undone.reason, /foi estornado e não há outro no lugar; ausência de registro não prova inadimplência/);
});
