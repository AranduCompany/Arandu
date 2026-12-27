import test from 'node:test';
import assert from 'node:assert/strict';
import { realizedPaymentsAnalysis, REALIZED_PAYMENTS_METHODOLOGY, recordedPaymentsMethodology } from '../../../lib/finance/realized-payments.mjs';

const F = new Map([
  ['f1', { id: 'f1', name: 'Giro CDI', provider_id: 'p1', indexer: 'cdi', currency: 'BRL' }],
  ['f2', { id: 'f2', name: 'Bond IPCA', provider_id: 'p2', indexer: 'ipca', currency: 'BRL' }],
  ['f3', { id: 'f3', name: 'Trade USD', provider_id: 'p1', indexer: 'fixed', currency: 'USD' }]
]);
const names = new Map([['p1', 'Banco Um'], ['p2', 'Banco Dois']]);
const pay = (o) => ({ id: o.id ?? `${o.facility_id}-${o.competence}`, entry_kind: 'payment', verification_status: 'unverified', currency: 'BRL', principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...o });
const run = (payments, extra = {}) => realizedPaymentsAnalysis({ payments, facilities: F, providerNames: names, from: '2026-01-01', to: '2026-06-30', asOf: '2026-06-30', ...extra });

test('ausência de componente nunca vira zero; zero informado é zero', () => {
  const r = run([pay({ facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10', principal_amount: '1000.00' }),
    pay({ facility_id: 'f1', competence: '2026-02-01', paid_on: '2026-02-10', principal_amount: '1000.00', monetary_correction_amount: '0.00' })]);
  const c = r.by_currency[0];
  assert.equal(c.components.principal.total, '2000.00');
  assert.equal(c.components.interest.total, null, 'juros não informados');
  assert.equal(c.components.interest.entries_without_component, 2);
  assert.equal(c.components.monetary_correction.total, '0.00');
  assert.equal(c.components.monetary_correction.informed_entries, 1);
  assert.equal(c.cost_informed_total, '0.00');
  assert.equal(c.cost_complete, false);
});

test('estorno subtrai o original e rejeitado não entra', () => {
  const original = pay({ id: 'a', facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10', principal_amount: '500.00', interest_amount: '120.50' });
  const reversal = pay({ id: 'b', entry_kind: 'reversal', reverses_payment_id: 'a', facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-20', principal_amount: '500.00', interest_amount: '120.50' });
  const kept = pay({ id: 'c', facility_id: 'f1', competence: '2026-02-01', paid_on: '2026-02-10', principal_amount: '300.00', interest_amount: '80.00' });
  const rejected = pay({ id: 'd', facility_id: 'f1', competence: '2026-03-01', paid_on: '2026-03-10', principal_amount: '9999.00', verification_status: 'rejected' });
  const r = run([original, reversal, kept, rejected]);
  const c = r.by_currency[0];
  assert.equal(c.components.principal.total, '300.00');
  assert.equal(c.components.interest.total, '80.00');
  assert.equal(c.reversed_entries, 1);
  assert.equal(r.excluded.rejected, 1);
});

test('moedas nunca se somam e há quebra por operação, instituição, indexador e mês', () => {
  const r = run([
    pay({ facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10', interest_amount: '100.00' }),
    pay({ facility_id: 'f2', competence: '2026-01-01', paid_on: '2026-01-10', interest_amount: '50.00', monetary_correction_amount: '20.00' }),
    pay({ facility_id: 'f3', competence: '2026-01-01', paid_on: '2026-01-10', currency: 'USD', interest_amount: '10.00' })
  ]);
  assert.deepEqual(r.by_currency.map((c) => c.currency), ['BRL', 'USD']);
  const brl = r.by_currency[0];
  assert.equal(brl.components.interest.total, '150.00');
  assert.equal(r.by_currency[1].components.interest.total, '10.00');
  assert.deepEqual(brl.by_indexer.map((x) => [x.indexer, x.components.interest.total]), [['cdi', '100.00'], ['ipca', '50.00']]);
  assert.deepEqual(brl.by_institution.map((x) => x.institution), ['Banco Dois', 'Banco Um'].sort());
  assert.equal(brl.by_month.length, 1);
  assert.equal(brl.by_operation.find((o) => o.operation === 'Bond IPCA').components.monetary_correction.total, '20.00');
});

test('conciliação com o cronograma: igual, atraso, abaixo, acima, sem registro e ainda não vencida', () => {
  const repayments = [
    { facility_id: 'f1', schedule_version: 1, due_on: '2026-01-15', principal_amount: '1000.00' },
    { facility_id: 'f1', schedule_version: 2, due_on: '2026-01-15', principal_amount: '1000.00' },
    { facility_id: 'f1', schedule_version: 2, due_on: '2026-02-15', principal_amount: '1000.00' },
    { facility_id: 'f1', schedule_version: 2, due_on: '2026-03-15', principal_amount: '1000.00' },
    { facility_id: 'f1', schedule_version: 2, due_on: '2026-04-15', principal_amount: '1000.00' },
    { facility_id: 'f1', schedule_version: 2, due_on: '2026-05-15', principal_amount: '1000.00' },
    { facility_id: 'f1', schedule_version: 2, due_on: '2026-06-15', principal_amount: '1000.00' }
  ];
  const payments = [
    pay({ facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-15', principal_amount: '1000.00' }),
    pay({ facility_id: 'f1', competence: '2026-02-01', paid_on: '2026-02-20', principal_amount: '1000.00' }),
    pay({ facility_id: 'f1', competence: '2026-03-01', paid_on: '2026-03-15', principal_amount: '800.00' }),
    pay({ facility_id: 'f1', competence: '2026-04-01', paid_on: '2026-04-15', principal_amount: '1500.00' }),
    pay({ facility_id: 'f1', competence: '2026-06-01', paid_on: '2026-06-15', interest_amount: '10.00' })
  ];
  const r = run(payments, { repayments, asOf: '2026-05-31' });
  const by = Object.fromEntries(r.reconciliation.rows.map((x) => [x.month, x]));
  assert.equal(by['2026-01'].status, 'matched');
  assert.equal(by['2026-02'].status, 'matched_paid_late');
  assert.equal(by['2026-02'].days_late, 5);
  assert.equal(by['2026-03'].status, 'below_schedule');
  assert.equal(by['2026-03'].difference, '-200.00');
  assert.equal(by['2026-04'].status, 'above_schedule');
  assert.equal(by['2026-04'].difference, '500.00');
  assert.equal(by['2026-05'].status, 'no_payment_record');
  assert.match(by['2026-05'].detail, /não prova inadimplência/);
  assert.equal(by['2026-06'].status, 'not_yet_due', 'junho vence depois do corte e o pagamento depois do corte é ignorado');
  assert.equal(r.excluded.after_cutoff, 1);
  const text = JSON.stringify(r);
  assert.ok(!/cobran[çc]a indevida/i.test(text), 'a leitura nunca afirma cobrança indevida');
  assert.match(by['2026-03'].detail, /evidência insuficiente/);
});

test('principal sem parcela e pagamento sem principal informado não viram conclusão', () => {
  const repayments = [{ facility_id: 'f1', schedule_version: 1, due_on: '2026-02-15', principal_amount: '1000.00' }];
  const r = run([
    pay({ facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10', principal_amount: '700.00' }),
    pay({ facility_id: 'f1', competence: '2026-02-01', paid_on: '2026-02-10', interest_amount: '40.00' })
  ], { repayments });
  const by = Object.fromEntries(r.reconciliation.rows.map((x) => [x.month, x]));
  assert.equal(by['2026-01'].status, 'principal_without_schedule');
  assert.equal(by['2026-02'].status, 'principal_not_informed');
  assert.equal(by['2026-02'].realized_principal, null);
});

test('janela, corte e entradas inválidas', () => {
  assert.equal(run([], { from: '2026-07-01', to: '2026-06-30' }).ok, false);
  const r = run([
    pay({ facility_id: 'f1', competence: '2025-12-01', paid_on: '2025-12-10', principal_amount: '1.00' }),
    pay({ facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10', principal_amount: 'abc' }),
    pay({ facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10' }),
    pay({ facility_id: 'ghost', competence: '2026-01-01', paid_on: '2026-01-10', principal_amount: '1.00' }),
    pay({ facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10', principal_amount: '2.00' })
  ]);
  assert.deepEqual(r.excluded, { rejected: 0, outside_window: 1, invalid: 2, unknown_facility: 1, after_cutoff: 0 });
  assert.equal(r.by_currency[0].components.principal.total, '2.00');
  assert.equal(r.methodology, REALIZED_PAYMENTS_METHODOLOGY);
  assert.ok(r.limitations.includes('diferenca_nao_e_cobranca_indevida'));
});

test('determinístico: mesma entrada, mesma saída', () => {
  const input = [pay({ facility_id: 'f2', competence: '2026-01-01', paid_on: '2026-01-10', interest_amount: '5.00' }), pay({ facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10', interest_amount: '7.00' })];
  assert.deepEqual(run(input), run([...input].reverse()));
});

test('sem conferência só conta o que alguém ainda pode conferir: estorno e estornado ficam fora, sem mudar valores', () => {
  const p = { facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-10', interest_amount: '10.00', verification_status: 'unverified' };
  const rows = [pay({ ...p, id: 'wrong' }), pay({ ...p, id: 'undo', entry_kind: 'reversal', reverses_payment_id: 'wrong' }), pay({ ...p, id: 'right', interest_amount: '12.00' })];
  const [brl] = run(rows).by_currency;
  assert.deepEqual([brl.unverified_entries, brl.entries, brl.reversed_entries, brl.components.interest.total], [1, 3, 1, '12.00']);
  assert.equal(run(rows.slice(0, 2)).by_currency[0].unverified_entries, 0);
});

test('rejeição ou confirmação posterior ao corte ainda é pagamento sem verificação no corte', () => {
  const p = { facility_id: 'f1', competence: '2026-06-01', paid_on: '2026-06-29', recorded_at: '2026-06-30T23:59:59.999999Z' };
  const rows = [
    pay({ ...p, id: 'later-rejected', interest_amount: '10.00', verification_status: 'rejected', verified_at: '2026-07-01T00:00:00Z' }),
    pay({ ...p, id: 'later-confirmed', interest_amount: '20.00', verification_status: 'verified', verified_at: '2026-06-30T22:00:00-03:00' }),
    pay({ ...p, id: 'earlier-confirmed', interest_amount: '30.00', verification_status: 'verified', verified_at: '2026-06-30T23:59:59.999999Z' }),
    pay({ ...p, id: 'not-yet-recorded', interest_amount: '100.00', recorded_at: '2026-07-01T00:00:00Z' })
  ];
  const prior = run(rows);
  assert.equal(prior.by_currency[0].components.interest.total, '60.00');
  assert.equal(prior.by_currency[0].unverified_entries, 2);
  assert.equal(prior.excluded.after_cutoff, 1);
  const after = run(rows, { asOf: '2026-07-01' });
  assert.equal(after.by_currency[0].components.interest.total, '150.00');
  assert.equal(after.by_currency[0].unverified_entries, 1);
  assert.equal(after.excluded.rejected, 1);
});

test('estorno futuro não marca o original; original estornado não atribui atraso ao pagamento substituto', () => {
  const p = { facility_id: 'f1', competence: '2026-06-01', principal_amount: '1000.00' };
  const rows = [
    pay({ ...p, id: 'original', paid_on: '2026-06-17' }),
    pay({ ...p, id: 'reversal', paid_on: '2026-06-20', entry_kind: 'reversal', reverses_payment_id: 'original', recorded_at: '2026-06-20T12:00:00.000Z' }),
    pay({ ...p, id: 'replacement', paid_on: '2026-06-15', recorded_at: '2026-06-21T12:00:00.000Z' })
  ];
  const v1 = { facility_id: 'f1', schedule_version: 1, due_on: '2026-06-15', principal_amount: '1000.00', recorded_at: '2026-06-01T00:00:00.000Z' };
  const v2 = { ...v1, schedule_version: 2, principal_amount: '2000.00', recorded_at: '2026-07-01T00:00:00.000Z' };
  const repayments = [v1, v2];
  const before = run(rows, { repayments, asOf: '2026-06-19' });
  assert.equal(before.by_currency[0].reversed_entries, 0);
  assert.equal(before.reconciliation.rows[0].status, 'matched_paid_late');
  const after = run(rows, { repayments, asOf: '2026-06-21' });
  assert.equal(after.by_currency[0].reversed_entries, 1);
  assert.equal(after.reconciliation.rows[0].status, 'matched');
  assert.equal(after.reconciliation.rows[0].scheduled_principal, '1000.00');
});

// Um lançamento errado desfeito e refeito é a correção normal do produto. O estorno não passa por conferência.
const V1 = 'realized-payments-v1';
const JAN = [{ facility_id: 'f1', schedule_version: 1, due_on: '2026-01-15', principal_amount: '1000.00' }];
const wrong = pay({ id: 'wrong', facility_id: 'f1', competence: '2026-01-01', paid_on: '2026-01-15', principal_amount: '1500.00', verification_status: 'verified' });
const undo = pay({ ...wrong, id: 'undo', entry_kind: 'reversal', reverses_payment_id: 'wrong', paid_on: '2026-01-20', verification_status: 'unverified' });
const month = (payments, extra = {}) => run(payments, { repayments: JAN, ...extra }).reconciliation.rows;

test('mês corrigido por estorno compara só o que vale; a versão anterior segue igual para reproduzir o que foi gravado', () => {
  const right = pay({ ...wrong, id: 'right', principal_amount: '900.00' });
  const [now] = month([wrong, undo, right]);
  assert.deepEqual([now.status, now.difference, now.realized_principal, now.unverified_entries], ['below_schedule', '-100.00', '900.00', 0]);
  const [before] = month([wrong, undo, right], { methodology: V1 });
  assert.deepEqual([before.status, before.difference, before.unverified_entries], ['below_schedule', '-100.00', 1], 'antes o estorno esperava uma conferência que não existe');
  assert.equal(month([wrong, undo, { ...right, verification_status: 'unverified' }])[0].unverified_entries, 1, 'o lançamento novo ainda precisa de conferência');
  const versions = [run([wrong, undo, right], { repayments: JAN }), run([wrong, undo, right], { repayments: JAN, methodology: V1 })];
  assert.deepEqual(versions.map((r) => r.methodology), [REALIZED_PAYMENTS_METHODOLOGY, V1]);
  assert.deepEqual(versions[0].by_currency, versions[1].by_currency, 'os totais não mudam com a versão');
});

test('mês só com pagamento estornado volta a ser parcela sem lançamento, nunca "pago a menos"', () => {
  const [row] = month([wrong, undo]);
  assert.deepEqual([row.status, row.realized_principal, row.difference, row.reversed_entries, row.unverified_entries], ['no_payment_record', null, undefined, 1, 0]);
  assert.match(row.detail, /foi estornado e não há outro no lugar/);
  assert.equal(month([wrong, undo], { methodology: V1 })[0].status, 'below_schedule');
  assert.equal('reversed_entries' in month([])[0], false, 'sem estorno, a linha é a de sempre');
  // Sem parcela no mês, o par desfeito não vira "principal sem parcela declarada".
  assert.deepEqual(run([wrong, undo], { repayments: [] }).reconciliation.rows, []);
  // Parcela que ainda vai vencer continua a vencer.
  assert.equal(month([{ ...wrong, paid_on: '2026-01-05' }, { ...undo, paid_on: '2026-01-06' }], { asOf: '2026-01-10' })[0].status, 'not_yet_due');
});

test('lançamento estornado em outra moeda não impede comparar o que foi lançado certo', () => {
  const dollar = { ...wrong, currency: 'USD' }, right = pay({ ...wrong, id: 'right', principal_amount: '1000.00' });
  assert.equal(month([dollar, { ...undo, currency: 'USD' }, right])[0].status, 'matched');
  assert.equal(month([dollar, { ...undo, currency: 'USD' }, right], { methodology: V1 })[0].status, 'currency_mismatch');
});

test('estorno que não desfaz por inteiro um pagamento da leitura continua no mês, à espera de conferência', () => {
  assert.deepEqual([month([undo])[0].realized_principal, month([undo])[0].unverified_entries], ['-1500.00', 1], 'pagamento fora da leitura');
  assert.deepEqual([month([wrong, { ...undo, principal_amount: '500.00' }])[0].realized_principal, month([wrong, { ...undo, principal_amount: '500.00' }])[0].unverified_entries], ['1000.00', 1], 'valor diferente');
  assert.equal(month([wrong, undo, { ...undo, id: 'undo-2' }])[0].realized_principal, '-1500.00', 'segundo estorno do mesmo pagamento não some');
});

test('versão gravada decide a da releitura; versão desconhecida é recusada', () => {
  assert.equal(recordedPaymentsMethodology(['payment-divergence-v1']), V1);
  assert.equal(recordedPaymentsMethodology([undefined, V1]), V1);
  assert.equal(recordedPaymentsMethodology(['payment-divergence-v2']), REALIZED_PAYMENTS_METHODOLOGY);
  assert.equal(recordedPaymentsMethodology(), REALIZED_PAYMENTS_METHODOLOGY);
  assert.equal(run([], { methodology: 'realized-payments-v9' }).reason, 'unsupported_methodology');
});
