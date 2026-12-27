import test from 'node:test';
import assert from 'node:assert/strict';
import { filterCount, groupOperations, limitPosition, monthlyPrincipal, operationRows, visibleOperations } from '../../../lib/finance/portfolio-view.mjs';

const facility = (id, extra = {}) => ({ id, name: `Operação ${id}`, provider_name: 'Banco Sintético', currency: 'BRL', status: 'active', ...extra });
const facilities = [facility('a', { name: 'Linha cancelada', status: 'cancelled' }), facility('b', { name: 'Crédito rotativo', provider_name: 'Banco Ágil' }), facility('c'), facility('d', { currency: 'USD' })];
const balances = [
  { facility_id: 'b', as_of: '2026-12-20', outstanding_amount: '100.10' }, { facility_id: 'b', as_of: '2026-11-20', outstanding_amount: '900.00' },
  { facility_id: 'c', as_of: '2026-12-20', used_limit_amount: '50.00', outstanding_amount: null }, { facility_id: 'd', as_of: '2026-12-20', outstanding_amount: 200.2 }
];
const rows = operationRows({ facilities, balances, windows: [{ id: 'b' }, { id: 'a' }], reviewDue: [{ id: 'd' }] });

test('linhas: ativas primeiro, última fotografia e saldo que falta é null, nunca zero', () => {
  assert.deepEqual(rows.map((row) => row.id), ['b', 'c', 'd', 'a']);
  assert.equal(rows[0].outstanding, '100.10');
  assert.equal(rows[0].snapshots.length, 2);
  assert.deepEqual([rows[1].outstanding, rows[1].used, rows[1].no_balance], [null, '50.00', true]);
  // Operação encerrada não conta como pendência, mesmo que o servidor a cite.
  assert.deepEqual([rows[3].maturing, rows[3].no_balance], [false, false]);
});

test('vencida ou já substituída que segue ativa tem filtro próprio; encerrada não entra', () => {
  const own = operationRows({ facilities, balances, leftovers: [{ facility_id: 'c', reason: 'matured' }, { facility_id: 'a', reason: 'matured' }] });
  assert.equal(filterCount(own, 'confirmar-quitacao'), 1);
  assert.deepEqual(visibleOperations(own, { filter: 'confirmar-quitacao' }).map((row) => [row.id, row.leftover.reason]), [['c', 'matured']]);
  // Leitura que falhou chega como null: nenhuma linha é marcada, e a tela diz que não verificou.
  assert.equal(filterCount(operationRows({ facilities, balances, leftovers: null }), 'confirmar-quitacao'), 0);
});

test('no mesmo dia vale a fotografia gravada por último', () => {
  const [row] = operationRows({ facilities: [facility('x')], balances: [
    { facility_id: 'x', as_of: '2026-12-20', recorded_at: '2026-12-20T09:00:00Z', outstanding_amount: 1 }, { facility_id: 'x', as_of: '2026-12-20', recorded_at: '2026-12-20T15:00:00Z', outstanding_amount: 2 }] });
  assert.equal(row.outstanding, 2);
});

test('filtros contam o que mostram e a busca ignora acento e caixa', () => {
  assert.deepEqual(['todas', 'vencem', 'sem-saldo', 'revisar'].map((id) => filterCount(rows, id)), [4, 1, 1, 1]);
  for (const id of ['todas', 'vencem', 'sem-saldo', 'revisar']) assert.equal(visibleOperations(rows, { filter: id }).length, filterCount(rows, id));
  assert.deepEqual(visibleOperations(rows, { q: 'agil CREDITO' }).map((row) => row.id), ['b']);
  assert.deepEqual(visibleOperations(rows, { filter: 'sem-saldo', q: 'rotativo' }), []);
  assert.deepEqual(visibleOperations(rows, { q: 'filial', extra: (row) => (row.id === 'c' ? ['Filial Sul'] : []) }).map((row) => row.id), ['c']);
});

test('grupos somam em centavos por moeda, sem misturar, e contam o saldo que falta', () => {
  const [agil, sintetico] = groupOperations(rows, (row) => row.facility.provider_name);
  assert.deepEqual([agil.label, agil.totals, agil.unknown], ['Banco Ágil', [{ currency: 'BRL', amount: 100.1 }], 0]);
  assert.deepEqual([sintetico.rows.length, sintetico.totals, sintetico.unknown], [3, [{ currency: 'USD', amount: 200.2 }], 1]);
  const cents = operationRows({ facilities: ['x', 'y', 'z'].map((id) => facility(id)), balances: ['x', 'y', 'z'].map((id) => ({ facility_id: id, outstanding_amount: '0.10' })) });
  assert.equal(groupOperations(cents, () => 'Todas')[0].totals[0].amount, 0.3);
});

test('meses: soma por moeda, parcelas em ordem de data e operação sem projeção fica fora', () => {
  const byId = new Map(facilities.map((row) => [row.id, row]));
  const flow = (due_on, principal) => ({ due_on, principal, principal_cents: Math.round(principal * 100) });
  const out = monthlyPrincipal([
    { facility_id: 'b', currency: 'BRL', as_of: '2026-12-20', status: 'available', cashflows: [flow('2027-01-20', 0.1), flow('2027-02-20', 0.4)] },
    { facility_id: 'c', currency: 'BRL', as_of: '2026-12-20', status: 'available', cashflows: [flow('2027-01-05', 0.2)] },
    { facility_id: 'd', currency: 'USD', status: 'unavailable', reasons: ['balance_missing_or_invalid'], cashflows: [flow('2027-01-05', 9)] },
    { facility_id: 'fora', currency: 'BRL', status: 'available', cashflows: [flow('2027-01-05', 9)] }
  ], byId);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].months.map((row) => [row.month, row.total, row.share]), [['2027-01', 0.3, 0.75], ['2027-02', 0.4, 1]]);
  assert.deepEqual(out[0].months[0].payments.map((row) => row.facility.id), ['c', 'b']);
});

test('limite: o uso é comparado só ao limite das operações com uso registrado, e o resto fica à parte', () => {
  const view = (over) => ({ approved_limit: 10000000, used_limit: 6000000, available_limit: 4000000, limit_without_usage: 0, ...over });
  assert.deepEqual(limitPosition(view()), { state: 'measured', measured: 10000000, share: 60, without_usage: 0, without_usage_limit: 0 });
  assert.deepEqual(limitPosition(view({ approved_limit: 14550000.5, limit_without_usage: 2 })), { state: 'measured', measured: 10000000, share: 60, without_usage: 2, without_usage_limit: 4550000.5 });
  // Nenhum uso registrado não é uso zero nem disponível zero.
  assert.deepEqual(limitPosition(view({ approved_limit: 500000, used_limit: 0, available_limit: 0, limit_without_usage: 1 })), { state: 'unmeasured', measured: 0, share: null, without_usage: 1, without_usage_limit: 500000 });
  // Uso zero declarado é informação: o limite inteiro está disponível.
  assert.deepEqual([limitPosition(view({ used_limit: 0, available_limit: 10000000 })).state, limitPosition(view({ used_limit: 0, available_limit: 10000000 })).share], ['measured', 0]);
  assert.equal(limitPosition(view({ approved_limit: 0, used_limit: 0, available_limit: 0 })).state, 'none');
});
