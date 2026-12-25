import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDataQuality } from '../../../lib/finance/data-quality.mjs';
import { buildPaymentHistory } from '../../../lib/finance/payment-history.mjs';

const today = '2026-12-23';
const op = (id, more = {}) => ({ facility_id: id, operation: `Operação ${id}`, legal_entity_id: 'e', entity: 'Matriz', institution: 'Banco', contract_id: 'c', contract_version: 1, currency: 'BRL', indexer: 'cdi', indexer_label: 'CDI',
  outstanding: '1000.10', balance_state: 'known', balance_as_of: '2026-12-01T10:00:00Z', maturity_on: '2028-01-01', schedule_state: 'declared', ...more });
const facility = (id, more = {}) => ({ id, rate_pct_year: null, spread_pct_year: 2.1, verified_at: '2026-12-01T10:00:00Z', review_after_days: 90, ...more });
const structure = (operations, more = {}) => ({ operations, ladder_status: 'available', ...more });
const payment = (id, facility_id, month, more = {}) => ({ id, facility_id, entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-15`, currency: 'BRL', verification_status: 'verified', principal_amount: '100.00', interest_amount: '10.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...more });
const due = (facility_id, month) => ({ facility_id, schedule_version: 1, due_on: `${month}-15`, principal_amount: '100.00' });
const history = (ids, payments, repayments = []) => buildPaymentHistory({ asOf: today, months: 3, payments, repayments, facilities: ids.map((id) => ({ id, name: `Operação ${id}`, currency: 'BRL', indexer: 'cdi' })), fees: [] });
const build = (operations, { payments = [], repayments = [], facilities = operations.map((o) => facility(o.facility_id)), ...more } = {}) =>
  buildDataQuality({ today, structure: structure(operations), facilities, history: history(operations.map((o) => o.facility_id), payments, repayments), payments, covenants: [], contracts: [], guarantees: [], facts: [], sources: [], ...more });
const cells = (result, id = 'a') => result.operations.find((o) => o.facility_id === id).cells;

test('operação completa conta como em dia; o saldo por moeda não se mistura nem vira zero', () => {
  const result = build([op('a'), op('b', { outstanding: null, balance_state: 'missing', schedule_state: 'no_balance' }), op('c', { currency: 'USD', outstanding: null, balance_state: 'missing', schedule_state: 'no_balance' })]);
  assert.deepEqual([result.operations_ready, result.operations_total], [1, 3]);
  assert.deepEqual(result.by_currency, [{ currency: 'BRL', operations: 2, ready: 1, without_balance: 1, outstanding: '1000.10', outstanding_ready: '1000.10' }, { currency: 'USD', operations: 1, ready: 0, without_balance: 1, outstanding: null, outstanding_ready: null }]);
  // Sem saldo, o cronograma espera: uma pendência só, não duas.
  assert.equal(cells(result, 'b').schedule.state, 'waits');
  assert.equal(result.operations.find((o) => o.facility_id === 'b').gaps, 1);
});

test('cada dado que falta diz o motivo e o campo que o resolve', () => {
  const result = build([op('a', { indexer: 'pre' }), op('b', { indexer: null, maturity_on: null, contract_id: null, contract_version: null, schedule_state: 'inconsistent' }), op('c', { balance_state: 'conflict', outstanding: null, contract_version: null, schedule_state: 'missing' })],
    { facilities: [facility('a'), facility('b'), facility('c', { spread_pct_year: null })] });
  assert.deepEqual([cells(result).rate.state, cells(result).rate.field], ['gap', 'rate_pct_year']);
  assert.deepEqual(['rate', 'maturity', 'contract', 'schedule'].map((key) => [cells(result, 'b')[key].state, cells(result, 'b')[key].field ?? cells(result, 'b')[key].action]), [['gap', 'indexer'], ['gap', 'maturity_on'], ['gap', 'contract_id'], ['gap', 'schedule']]);
  assert.match(cells(result, 'c').balance.text, /Nenhum foi escolhido/);
  assert.equal(cells(result, 'c').rate.field, 'spread_pct_year');
  assert.equal(cells(result, 'c').contract.action, 'terms');
  assert.equal(result.operations[0].facility_id, 'b', 'quem tem mais lacunas vem primeiro');
});

test('cronograma que existe e não confere: diz o motivo e abre o registro que resolve', () => {
  const run = (schedule_reasons, schedule_state = 'inconsistent') => { const [o] = build([op('a', { schedule_state, schedule_reasons })], { facilities: [facility('a')] }).operations; return [o.cells.schedule.text, o.cells.schedule.action, o.mismatches, o.gaps]; };
  assert.deepEqual(run(['principal_exceeds_balance']), ['O cronograma registrado não confere: as parcelas declaradas somam mais que o saldo.', 'schedule', 1, 1]);
  // Parcela venceu depois do último saldo: quem está velho é o saldo, não o cronograma.
  assert.deepEqual(run(['payments_since_balance_unknown']), ['O cronograma registrado não confere: há parcelas vencidas depois do último saldo: atualize o saldo.', 'balance', 1, 1]);
  assert.deepEqual(run([]), ['O cronograma registrado não confere: saldo e cronograma não conferem.', 'schedule', 1, 1]);
  assert.deepEqual(run([], 'missing'), ['Nenhum cronograma de principal registrado.', 'schedule', 0, 1]);
});

test('prazo de revisão é o declarado na operação, para o saldo e para o cadastro', () => {
  const old = { balance_as_of: '2026-10-01T10:00:00Z' };
  const run = (days) => cells(build([op('a', old)], { facilities: [facility('a', { review_after_days: days, verified_at: '2026-10-01T10:00:00Z' })] }));
  assert.deepEqual([run(90).balance.state, run(90).review.state], ['ok', 'ok']);
  assert.deepEqual([run(60).balance.state, run(60).review.state, run(60).balance.on], ['check', 'check', '2026-10-01']);
  assert.equal(cells(build([op('a')], { facilities: [facility('a', { verified_at: null })] })).review.action, 'confirm');
});

test('pagamentos: parcela sem lançamento, sem conferência, sem juros e nada a registrar são situações diferentes', () => {
  const months = ['2026-10', '2026-11'];
  const run = (payments, repayments = months.map((month) => due('a', month))) => cells(build([op('a')], { payments, repayments })).payments;
  assert.deepEqual([run([payment('1', 'a', '2026-10')]).text, run([payment('1', 'a', '2026-10')]).months], ['1 parcela vencida sem pagamento lançado.', [{ month: '2026-11', principal: '100.00' }]]);
  const both = months.map((month, i) => payment(String(i), 'a', month));
  assert.equal(run(both).state, 'ok');
  assert.equal(run([both[0], { ...both[1], verification_status: 'unverified' }]).action, 'verify');
  assert.match(run(both.map((row) => ({ ...row, interest_amount: null }))).text, /sem os juros informados/);
  assert.equal(run([], []).state, 'none');
  // Lançamento estornado não fica à espera de conferência.
  const wrong = payment('9', 'a', '2026-11', { verification_status: 'unverified' });
  assert.equal(run([...both, wrong, { ...wrong, id: '10', entry_kind: 'reversal', reverses_payment_id: '9' }]).state, 'ok');
});

test('fonte não lida nunca conta como em dia', () => {
  const result = buildDataQuality({ today, structure: structure([op('a', { schedule_state: 'not_verified' })], { ladder_status: 'source_unavailable' }), facts: null });
  assert.deepEqual(Object.entries(cells(result)).filter(([, cell]) => cell.state === 'unread').map(([key]) => key), ['rate', 'schedule', 'payments', 'review']);
  assert.equal(result.operations_ready, 0);
  assert.ok(result.outside.every((group) => group.read === false && group.total === null));
  assert.equal(result.sources, null);
});

test('fora das operações: covenant por fazer, contrato sem término, garantia incompleta e documento por conferir', () => {
  const period = (id, obligation_id, facts) => ({ id, obligation_id, title: obligation_id, due_on: '2026-12-03', period_start: '2026-09-01', period_end: '2026-11-30', facts });
  const result = build([op('a')], {
    covenants: [period('p1', 'Alavancagem', { status: 'awaiting_data', metric: 'x', has_data: false }), period('p2', 'Cobertura', { status: 'compliant', metric: 'x', has_data: true, review_id: 'r' })],
    contracts: [{ id: 'k1', title: null, ends_on: null }, { id: 'k2', title: 'Mútuo', ends_on: '2028-01-01' }],
    guarantees: [{ id: 'g', description: 'Aval', committed_amount: null, facility_id: null, ends_on: '2027-01-01' }],
    facts: [{ extraction_id: 'x', title: 'Cédula', status: 'needs_review' }, { extraction_id: 'x', title: 'Cédula', status: 'extracted' }, { extraction_id: 'y', title: 'Aditivo', status: 'confirmed' }] });
  assert.deepEqual(result.outside.map((group) => [group.key, group.items.length, group.total]), [['covenants', 1, 2], ['contracts', 1, 2], ['guarantees', 1, 1], ['documents', 1, 2]]);
  assert.deepEqual([result.outside[0].items[0].action, result.outside[0].items[0].late], ['Registrar medição', true]);
  assert.equal(result.outside[2].items[0].text, 'Falta informar: valor, operação.');
  assert.equal(result.outside[3].items[0].text, '2 dados esperam confirmação.');
  // No recorte de uma entidade, documento não entra: ele não tem entidade.
  assert.equal(build([op('a')], { facts: undefined }).outside.some((group) => group.key === 'documents'), false);
});
