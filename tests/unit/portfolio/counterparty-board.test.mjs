import test from 'node:test';
import assert from 'node:assert/strict';
import { counterpartyBoard } from '../../../lib/finance/counterparty-board.mjs';
import { counterpartyEffect } from '../../../lib/finance/counterparty-effect.mjs';
import { buildDebtStructure } from '../../../lib/finance/debt-structure.mjs';
import { leftTexts } from '../../../lib/finance/maturity-only.mjs';

const today = '2026-12-23';
const exposure = (id, outstanding, more = {}) => ({ facility_id: id, name: `Operação ${id}`, legal_entity_id: 'e', status: 'active', currency: 'BRL', indexer: 'cdi', contract_id: null, balance: outstanding === null ? null : { outstanding, as_of: '2026-12-01' }, ...more });
const available = (id, flows) => ({ facility_id: id, status: 'available', cashflows: flows.map(([due_on, principal]) => ({ due_on, principal })) });
const run = (exposures, registry, scheduleItems, more = {}) => counterpartyBoard({ today, contracts: [], guarantees: [], covenants: [],
  structure: buildDebtStructure({ asOf: today, exposures, registry: new Map(Object.entries(registry)), scheduleItems, entryLimit: 5000, institutionLimit: 5000 }), ...more });
const REG = { a: { provider_id: 'p1', provider: 'Atlas', maturity_on: '2027-06-01' }, b: { provider_id: 'p2', provider: 'Boreal', maturity_on: '2030-01-01' }, c: { provider_id: 'p2', provider: 'Boreal', maturity_on: null }, d: { provider_id: 'p1', provider: 'Atlas', maturity_on: '2027-03-01' } };

test('participação por moeda, com o que vence em 12 meses e a operação sem saldo contada à parte', () => {
  const out = run([exposure('a', '300.00'), exposure('b', '700.10'), exposure('c', null), exposure('d', '50.00', { currency: 'USD' })], REG,
    [available('a', [['2027-01-10', 100], ['2028-02-10', 200]])]);
  const [brl, usd] = out.by_currency;
  assert.deepEqual([brl.currency, brl.outstanding, brl.without_balance, brl.due_12m], ['BRL', '1000.10', 1, '100.00']);
  assert.deepEqual(brl.institutions.map((r) => [r.name, r.outstanding, r.share_bps, r.operations, r.without_balance, r.due_12m]), [['Boreal', '700.10', 7000, 2, 1, '0.00'], ['Atlas', '300.00', 3000, 1, 0, '100.00']]);
  assert.deepEqual([usd.currency, usd.outstanding, usd.institutions[0].share_bps, usd.due_12m], ['USD', '50.00', 10000, '50.00']);
  assert.deepEqual(out.relations.find((r) => r.provider_id === 'p1').debt.map((d) => d.currency), ['BRL', 'USD']);
});

test('sem data não vira zero em silêncio; escada não lida deixa o vencimento nulo', () => {
  const undated = run([exposure('c', '80.00')], REG, []);
  assert.deepEqual([undated.by_currency[0].institutions[0].due_12m, undated.by_currency[0].institutions[0].undated, undated.by_currency[0].institutions[0].next_due_on], ['0.00', '80.00', null]);
  // O total da moeda também sabe que há saldo sem data, e a instituição diz por quê quando o motivo é um só.
  assert.deepEqual([undated.by_currency[0].undated, undated.by_currency[0].institutions[0].next_due_note], ['80.00', 'falta o vencimento ou o cronograma']);
  const partial = run([exposure('a', '300.00'), exposure('c', '80.00')], REG, [available('a', [['2027-01-10', 300]])]);
  assert.deepEqual([partial.by_currency[0].due_12m, partial.by_currency[0].undated, partial.by_currency[0].institutions.map((r) => r.next_due_note)], ['300.00', '80.00', [null, 'falta o vencimento ou o cronograma']]);
  const mixed = run([exposure('b', null), exposure('c', '80.00')], REG, []);
  assert.equal(mixed.by_currency[0].institutions[0].next_due_note, null);
  const unread = run([exposure('a', '80.00')], REG, null);
  assert.deepEqual([unread.by_currency[0].due_12m, unread.by_currency[0].institutions[0].due_12m, unread.by_currency[0].institutions[0].undated], [null, null, null]);
  const nothing = run([exposure('a', null)], REG, []);
  assert.deepEqual([nothing.by_currency[0].outstanding, nothing.by_currency[0].institutions[0].outstanding, nothing.by_currency[0].institutions[0].share_bps, nothing.by_currency[0].institutions[0].due_12m], [null, null, null, null]);
});

test('o que fica fora da conta diz o motivo: dívida vencida e saldo antigo não são "sem data"', () => {
  const registry = { ...REG, e: { provider_id: 'p2', provider: 'Boreal', maturity_on: '2026-12-10' }, f: { provider_id: 'p2', provider: 'Boreal', maturity_on: '2029-05-01' }, g: { provider_id: 'p1', provider: 'Atlas', maturity_on: '2029-05-01' } };
  const gap = (id, reason) => ({ facility_id: id, status: 'unavailable', reasons: [reason] });
  const out = run([exposure('a', '300.00'), exposure('c', '80.00'), exposure('e', '42.00'), exposure('f', '22.50'), exposure('g', '9.00')], registry,
    [available('a', [['2027-01-10', 300]]), gap('e', 'payments_since_balance_unknown'), gap('f', 'payments_since_balance_unknown'), gap('g', 'principal_exceeds_balance')]);
  const [brl] = out.by_currency, of = (id) => brl.institutions.find((row) => row.provider_id === id);
  // Vencimento final passado vem antes do problema do cronograma, e cada motivo soma à parte, no total e na instituição.
  assert.deepEqual(of('p2').undated_parts, [{ kind: 'overdue', amount: '42.00' }, { kind: 'stale', amount: '22.50' }, { kind: 'undated', amount: '80.00' }]);
  assert.deepEqual(of('p1').undated_parts, [{ kind: 'mismatch', amount: '9.00' }]);
  assert.deepEqual(brl.undated_parts.map((part) => part.kind), ['overdue', 'stale', 'mismatch', 'undated']);
  assert.equal(brl.undated_parts.reduce((total, part) => total + Number(part.amount), 0), Number(brl.undated));
  assert.deepEqual(leftTexts(of('p2').undated_parts, (value) => `R$ ${value}`), ['R$ 42.00 com vencimento já passado', 'R$ 22.50 com o saldo a atualizar', 'R$ 80.00 sem data']);
  assert.deepEqual(run([exposure('a', '80.00')], REG, null).by_currency[0].undated_parts, [], 'escada não lida não vira motivo');
});

test('todas as instituições aparecem, mesmo depois da oitava, e operação sem instituição é nomeada', () => {
  const ids = Array.from({ length: 12 }, (_, i) => `f${i}`);
  const registry = Object.fromEntries(ids.map((id, i) => [id, { provider_id: `q${i}`, provider: `Banco ${String(i).padStart(2, '0')}`, maturity_on: '2027-02-01' }]));
  const out = run([...ids.map((id) => exposure(id, '10.00')), exposure('solta', '30.00')], registry, []);
  assert.equal(out.by_currency[0].institutions.length, 13);
  assert.deepEqual([out.by_currency[0].institutions[0].name, out.by_currency[0].institutions[0].provider_id], ['Instituição não informada', null]);
  assert.equal(out.by_currency[0].institutions.reduce((n, r) => n + Number(r.outstanding), 0), 150);
});

test('contratos, garantias e covenants chegam à instituição direto, pela operação ou pelo contrato', () => {
  const period = (id, status, more) => ({ id, obligation_id: id, title: id, due_on: '2026-12-01', period_start: '2026-09-01', period_end: '2026-11-30', facts: { status, metric: 'x', has_data: status !== 'awaiting_data', review_id: 'r' }, ...more });
  const out = run([exposure('a', '10.00')], REG, [], {
    contracts: [{ id: 'k1', provider_id: 'p1', status: 'active', ends_on: '2028-01-01' }, { id: 'k2', provider_id: 'p1', status: 'renewing', ends_on: null }, { id: 'k4', provider_id: 'p1', status: 'active', ends_on: '2026-01-10' }, { id: 'k3', provider_id: 'p3', status: 'ended', ends_on: '2020-01-01' }],
    guarantees: [{ id: 'g1', facility_id: 'a', currency: 'BRL', committed_amount: '5.50' }, { id: 'g2', contract_id: 'k1', currency: 'BRL', committed_amount: null }, { id: 'g3', provider_id: 'p2', currency: 'USD', committed_amount: '1.00' }],
    covenants: [period('c1', 'awaiting_data', { contract_id: 'k1' }), period('c2', 'compliant', { provider_id: 'p1' })] });
  const p1 = out.relations.find((r) => r.provider_id === 'p1');
  assert.deepEqual(p1.contracts, { live: 3, ended: 1, next_end_on: '2026-01-10', without_end: 1 }, 'o que passou da data de fim continua contado, e à parte');
  assert.deepEqual(p1.guarantees, [{ currency: 'BRL', count: 2, committed: '5.50', without_amount: 1 }]);
  assert.deepEqual([p1.covenants.total, p1.covenants.act, p1.covenants.group_level], [2, 1, 2]);
  assert.equal(out.relations.some((r) => r.provider_id === 'p3'), false, 'contrato encerrado não cria vínculo');
  assert.deepEqual(out.relations.find((r) => r.provider_id === 'p2').guarantees[0].currency, 'USD');
  const unread = run([exposure('a', '10.00')], REG, [], { contracts: null, guarantees: null, covenants: null });
  assert.deepEqual([unread.relations[0].contracts, unread.relations[0].guarantees, unread.relations[0].covenants, unread.read], [null, null, null, { contracts: false, guarantees: false, covenants: false }]);
});

test('efeito da contratação: soma a proposta, tira só o que a pessoa disse que quita e não reordena', () => {
  const board = run([exposure('a', '300.00'), exposure('b', '700.00'), exposure('c', null)], REG, []);
  const proposals = [{ id: '1', provider_id: 'p3', provider_name: 'Cedro', amount: '1000' }, { id: '2', provider_id: 'p1', provider_name: 'Atlas', amount: 1000 }, { id: '3', provider_id: 'p2', provider_name: 'Boreal', amount: null }].map((row) => ({ ...row, currency: 'BRL' }));
  const plain = counterpartyEffect({ board, proposals });
  assert.deepEqual(plain.rows.map((r) => [r.name, r.before, r.before_bps, r.after, r.after_bps]), [['Cedro', null, null, '1000.00', 5000], ['Atlas', '300.00', 3000, '1300.00', 6500], ['Boreal', '700.00', 7000, null, null]]);
  assert.deepEqual([plain.total_before, plain.without_balance, plain.rows[0].largest], ['1000.00', 1, { name: 'Cedro', share_bps: 5000 }]);
  const swap = counterpartyEffect({ board, proposals, payoffId: 'b' });
  assert.deepEqual(swap.rows.slice(0, 2).map((r) => [r.after, r.total_after, r.after_bps]), [['1000.00', '1300.00', 7692], ['1300.00', '1300.00', 10000]]);
  // Operação sem saldo não pode ser quitada na conta: não há quanto tirar.
  assert.equal(counterpartyEffect({ board, proposals, payoffId: 'c' }).payoff, null);
  const small = counterpartyEffect({ board, proposals: [{ id: '1', provider_id: 'p1', provider_name: 'Atlas', amount: '10.10', currency: 'BRL' }] });
  assert.deepEqual(small.rows[0].largest, { name: 'Boreal', share_bps: 6930 });
  assert.equal(counterpartyEffect({ board, currency: 'EUR', proposals: [{ id: '1', provider_id: 'p1', provider_name: 'Atlas', amount: '10.00', currency: 'EUR' }] }).total_before, null);
});

test('efeito da contratação: valor em outra moeda ou sem moeda não soma com a dívida', () => {
  const board = run([exposure('a', '300.00')], REG, []);
  const { rows } = counterpartyEffect({ board, proposals: ['USD', null, 'BRL'].map((currency, i) => ({ id: String(i), provider_id: 'p1', provider_name: 'Atlas', amount: '100.00', currency })) });
  assert.deepEqual(rows.map((r) => [r.amount, r.after, r.reason]), [[null, null, 'other_currency'], [null, null, 'currency_missing'], ['100.00', '400.00', undefined]]);
  assert.deepEqual(board.operations.map((o) => o.contract_id), [null]);
});

test('sem cronograma e com vencimento depois de 12 meses, a instituição não fica com zero calado', () => {
  const out = run([exposure('a', '300.00'), exposure('b', '700.00')], REG, []);
  const [brl] = out.by_currency;
  assert.equal(brl.unscheduled, 1);
  assert.deepEqual(brl.institutions.map((r) => [r.name, r.due_12m, r.unscheduled]), [['Boreal', '0.00', 1], ['Atlas', '300.00', 0]]);
  assert.equal(run([exposure('b', '700.00')], { b: { ...REG.b, amortization: 'bullet' } }, []).by_currency[0].unscheduled, 0, 'pagamento único no vencimento: zero em 12 meses é a leitura certa');
});
