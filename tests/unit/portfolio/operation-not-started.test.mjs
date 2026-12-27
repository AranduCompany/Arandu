import test from 'node:test';
import assert from 'node:assert/strict';
import { started, startsLater } from '../../../lib/finance/operation-start.mjs';
import { buildDebtStructure } from '../../../lib/finance/debt-structure.mjs';
import { nextDue } from '../../../lib/finance/maturity-only.mjs';
import { buildDataQuality } from '../../../lib/finance/data-quality.mjs';
import { counterpartyBoard } from '../../../lib/finance/counterparty-board.mjs';
import { filterCount, operationRows } from '../../../lib/finance/portfolio-view.mjs';
import { portfolioViews } from '../../../lib/finance/portfolio.mjs';
import { debtIntelligence } from '../../../lib/finance/debt-intelligence.mjs';
import { operationsWithoutSchedule } from '../../../lib/finance/schedule-batch.mjs';
import { buildExecutiveReport } from '../../../lib/finance/executive-report.mjs';
import { buildFinancialCalendar, monthRuler } from '../../../lib/finance/financial-calendar.mjs';
import { debtSnapshot, upcomingCommitments } from '../../../lib/finance/central-brief.mjs';
import { liquidityPosition } from '../../../lib/finance/liquidity-position.mjs';

const AS_OF = '2026-12-27', START = '2027-01-14';
const exposure = (id, extra = {}) => ({ facility_id: id, name: `Operação ${id}`, legal_entity_id: 'e1', contract_id: null, currency: 'BRL', indexer: 'pre', status: 'active', balance: { as_of: '2026-12-20', outstanding: '100.00', conflict: false }, ...extra });
const registry = (rows) => new Map(rows.map(([id, starts_on, provider_id = 'p1']) => [id, { provider_id, provider: `Banco ${provider_id}`, starts_on, maturity_on: '2028-12-27', schedule_version: 0 }]));
const item = (id, outstanding = null) => ({ facility_id: id, status: 'unavailable', as_of: outstanding === null ? null : '2026-12-20', outstanding, cashflows: [], reasons: [outstanding === null ? 'balance_missing_or_invalid' : 'future_schedule_missing'] });
const structure = (exposures, starts) => buildDebtStructure({ asOf: AS_OF, exposures, registry: registry(starts), entityNames: new Map([['e1', 'Matriz']]), scheduleItems: exposures.map((e) => item(e.facility_id, e.balance?.outstanding ? Number(e.balance.outstanding) : null)) });

test('ainda não começou: início depois do corte e nenhum saldo; no dia do início, ou com saldo, vale a regra de sempre', () => {
  assert.equal(startsLater(START, AS_OF), START);
  assert.equal(startsLater(START, START), null);
  assert.equal(startsLater(START, AS_OF, true), null);
  for (const value of [null, undefined, '', 'amanhã']) assert.equal(startsLater(value, AS_OF), null);
});

test('estrutura: fica fora das participações sem virar lacuna de saldo nem de cronograma', () => {
  const s = structure([exposure('a'), exposure('b', { balance: null }), exposure('c', { balance: null })], [['a', null], ['b', START], ['c', '2026-01-10']]);
  const read = (id) => s.operations.find((o) => o.facility_id === id);
  assert.deepEqual([read('b').balance_state, read('b').starts_on, read('b').outstanding], ['not_started', START, null]);
  assert.deepEqual([read('c').balance_state, read('c').starts_on], ['missing', undefined], 'sem saldo depois do início continua sendo lacuna');
  assert.deepEqual([s.by_currency[0].outstanding, s.by_currency[0].operations_without_balance, s.by_currency[0].operations_not_started], ['100.00', 2, 1]);
  const cover = (id) => { const c = s.coverage.find((row) => row.id === id); return [c.covered, c.total, c.missing.map((row) => row.facility_id)]; };
  assert.deepEqual(cover('balance'), [1, 2, ['c']]);
  assert.equal(cover('schedule')[1], 2);
  assert.ok(!cover('schedule')[2].includes('b'));
  // Contrato e vencimento continuam devidos: a operação já foi contratada.
  assert.ok(cover('contract')[2].includes('b'));
  const due = nextDue(read('b'));
  assert.deepEqual([due.on, due.text, due.note], [null, 'Ainda não começou', 'começa em 14/01/2027']);
});

test('com saldo registrado antes da data, a operação já conta como as outras', () => {
  const s = structure([exposure('b')], [['b', START]]);
  assert.deepEqual([s.operations[0].balance_state, s.operations[0].outstanding, s.by_currency[0].operations_not_started], ['known', '100.00', 0]);
});

test('qualidade: saldo e cronograma não têm o que registrar ainda, e a contagem separa quem não começou', () => {
  const op = (id, more) => ({ facility_id: id, operation: `Operação ${id}`, legal_entity_id: 'e1', entity: 'Matriz', institution: 'Banco', contract_id: 'c', contract_version: 1, currency: 'BRL', indexer: 'pre', indexer_label: 'Prefixado', outstanding: null, maturity_on: '2028-12-27', schedule_state: 'no_balance', ...more });
  const facility = (id) => ({ id, rate_pct_year: 20, spread_pct_year: null, verified_at: '2026-12-26T10:00:00Z', review_after_days: 90 });
  const result = buildDataQuality({ today: AS_OF, structure: { ladder_status: 'available', operations: [op('b', { balance_state: 'not_started', starts_on: START }), op('c', { balance_state: 'missing' })] }, facilities: [facility('b'), facility('c')], history: null, payments: [], covenants: [], contracts: [], guarantees: [], facts: [], sources: [] });
  const [b, c] = ['b', 'c'].map((id) => result.operations.find((o) => o.facility_id === id));
  assert.deepEqual([b.cells.balance.state, b.cells.schedule.state, b.starts_on], ['none', 'none', START]);
  assert.match(b.cells.balance.text, /começa em 14\/01\/2027/);
  assert.deepEqual([c.cells.balance.state, c.cells.schedule.state, c.starts_on], ['gap', 'waits', undefined]);
  assert.deepEqual([result.by_currency[0].without_balance, result.by_currency[0].not_started], [1, 1]);
});

test('instituições e carteira contam à parte, sem oferecer o registro do saldo', () => {
  const s = structure([exposure('a'), exposure('b', { balance: null })], [['a', null, 'p1'], ['b', START, 'p2']]);
  const board = counterpartyBoard({ structure: s, facilities: [{ id: 'a', provider_id: 'p1' }, { id: 'b', provider_id: 'p2' }], today: AS_OF });
  const [first, second] = board.by_currency[0].institutions;
  assert.deepEqual([first.not_started, first.without_balance, second.not_started, second.without_balance], [0, 0, 1, 0]);
  assert.deepEqual([board.by_currency[0].without_balance, board.by_currency[0].not_started], [0, 1]);

  const facilities = [{ id: 'a', name: 'A', status: 'active', currency: 'BRL', starts_on: null }, { id: 'b', name: 'B', status: 'active', currency: 'BRL', starts_on: START }, { id: 'c', name: 'C', status: 'active', currency: 'BRL', starts_on: '2026-01-10' }];
  const balances = [{ facility_id: 'a', as_of: '2026-12-20', outstanding_amount: 100 }];
  const rows = operationRows({ facilities, balances, today: AS_OF });
  assert.deepEqual(rows.map((row) => [row.id, row.begins, row.no_balance]), [['a', null, false], ['b', START, false], ['c', null, true]]);
  assert.equal(filterCount(rows, 'sem-saldo'), 1);
  const [view] = portfolioViews({ facilities, balances, today: AS_OF }).currencies;
  assert.deepEqual([view.outstanding_unknown, view.not_started], [1, 1]);
  assert.equal(debtIntelligence({ facilities, balances, today: AS_OF }).currencies[0].facilities_without_balance, 1);
  assert.deepEqual(operationsWithoutSchedule(facilities, [{ facility_id: 'a', as_of: '2026-12-20', outstanding: 100 }], AS_OF).without_balance.map((row) => row.facility.id), ['c']);
});

test('plano de caixa: a que não começou não trava o saldo nem entra nele, e é nomeada; a sem saldo depois do início trava', () => {
  const quiet = { status: 'unavailable', facility_ids: [], periods: [], flows: {} };
  const paid = { facility_id: 'a', status: 'available', currency: 'BRL', reasons: [], cashflows: [{ due_on: '2027-02-10', principal_cents: '10000' }] };
  const plan = (starts_on) => liquidityPosition({ asOf: AS_OF, horizonMonths: 6, active: [{ id: 'a', name: 'Giro', currency: 'BRL' }, { id: 'b', name: 'Empréstimo prefixado', currency: 'BRL', starts_on, contract_id: 'k1' }], cdi: quiet, ipca: quiet, declared: [paid, item('b')],
    cash: { amount: '1000.00', source: 'Saldo dos bancos' }, inflow: { amount: '0.00', source: 'Orçamento aprovado' }, outflows: { source: 'Tesouraria conferiu a lista' }, otherInterestMonthly: '0.00' });
  const later = plan(START);
  assert.equal(later.position.status, 'computed_from_declared_premises');
  assert.equal(later.position.closing, '900.00');
  assert.deepEqual(later.coverage.not_started, [{ facility_id: 'b', operation: 'Empréstimo prefixado', starts_on: START, contract_id: 'k1' }]);
  assert.deepEqual(later.coverage.not_covered, []);
  const missing = plan('2026-12-01');
  assert.equal(missing.position.status, 'not_computable');
  assert.deepEqual([missing.coverage.not_started, missing.coverage.not_covered], [[], ['Empréstimo prefixado']]);
});

test('relatório: a que não começou é contada à parte e não aparece como falta de saldo', () => {
  const read = (exposures, starts) => buildExecutiveReport({ asOf: AS_OF, today: AS_OF, group: false, structure: structure(exposures, starts), calendar: null, board: null, history: null, events: null, monitorOn: null, queue: null, results: null, saved: null, quality: null });
  const text = JSON.stringify(read([exposure('a'), exposure('b', { balance: null })], [['a', null], ['b', START]]));
  assert.match(text, /1 operação; 1 ainda não começou/);
  assert.match(text, /Começa em 14\/01\/2027/);
  assert.match(text, /Operação b começa em 14\/01\/2027 e ainda não entra na dívida/);
  assert.doesNotMatch(text, /falta de saldo|Sem saldo registrado|sem saldo/);
  assert.match(JSON.stringify(read([exposure('a'), exposure('b', { balance: null })], [['a', null], ['b', null]])), /Fora do total por falta de saldo: Operação b/);
});

test('o início aparece no calendário e na Central, sem valor e sem ser contado como dívida ou como lacuna', () => {
  const s = structure([exposure('a'), exposure('b', { balance: null }), exposure('c', { balance: null })], [['a', null], ['b', START], ['c', null]]);
  const calendar = buildFinancialCalendar({ asOf: AS_OF, structure: s });
  const start = calendar.items.find((row) => row.kind === 'start');
  assert.deepEqual([start.on, start.title, start.group, start.amount, start.overdue, start.href], [START, 'Operação b', 'principal', undefined, false, '/finance/portfolio.html#facility-b']);
  assert.deepEqual(monthRuler(calendar).find((row) => row.month === '2027-01').totals, [], 'crédito que entra não é principal a pagar');
  assert.deepEqual(calendar.outside.filter((row) => row.reason === 'sem saldo registrado').map((row) => row.operation), ['Operação c']);

  const data = { structure: { ...s, status: 'available' } }, next = upcomingCommitments(data, AS_OF);
  assert.deepEqual(next.items.filter((row) => row.kind === 'start'), [{ kind: 'start', on: START, title: 'Operação b', facility_id: 'b' }]);
  const without = upcomingCommitments({ structure: { ...structure([exposure('a'), exposure('c', { balance: null })], [['a', null], ['c', null]]), status: 'available' } }, AS_OF);
  assert.equal(next.outside, without.outside, 'a que não começou não é operação fora da conta por falta de registro');
  assert.deepEqual([debtSnapshot(data).operations, debtSnapshot(data).with_balance, debtSnapshot(data).not_started], [3, 1, 1]);
  assert.equal(upcomingCommitments({ structure: { ...structure([exposure('b', { balance: null })], [['b', '2027-06-01']]), status: 'available' } }, AS_OF).items.length, 0, 'depois da janela fica para o calendário');
});

test('passado o início, a lacuna diz desde quando; operação antiga sem saldo não ganha data inventada', () => {
  assert.deepEqual([started('2026-12-27', AS_OF), started('2026-12-01', AS_OF), started('2026-01-10', AS_OF), started(START, AS_OF), started(null, AS_OF)], ['2026-12-27', '2026-12-01', null, null, null]);
  const s = structure([exposure('b', { balance: null }), exposure('c', { balance: null })], [['b', '2026-12-20'], ['c', '2026-01-10']]);
  assert.deepEqual(s.coverage.find((row) => row.id === 'balance').missing.map((row) => row.reason), ['começou em 20/12/2026 e ainda não tem saldo registrado', 'nenhum saldo registrado até a data de corte']);
  assert.deepEqual(s.operations.map((row) => row.began_on), ['2026-12-20', undefined]);
  const facility = (id) => ({ id, rate_pct_year: 20, spread_pct_year: null, verified_at: '2026-12-26T10:00:00Z', review_after_days: 90 });
  const quality = buildDataQuality({ today: AS_OF, structure: s, facilities: [facility('b'), facility('c')] });
  assert.deepEqual(['b', 'c'].map((id) => quality.operations.find((row) => row.facility_id === id).cells.balance.text), ['A operação começou em 20/12/2026 e ainda não tem saldo registrado.', 'Nenhum saldo registrado.']);
});
