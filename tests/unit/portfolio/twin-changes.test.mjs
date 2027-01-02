import test from 'node:test';
import assert from 'node:assert/strict';
import { twinChanges } from '../../../lib/finance/twin-changes.mjs';
import { changesHeadline, startsEmpty } from '../../../lib/finance/twin-changes-copy.mjs';

const T0 = '2026-11-30T23:59:59.999Z', T1 = '2026-12-24T12:00:00.000Z', MID = '2026-12-10T10:00:00Z';
const row = (id, over = {}) => ({ facility_id: id, name: `Operação ${id}`, legal_entity_id: 'e1', contract_id: null, currency: 'BRL', indexer: 'cdi', status: 'active', balance: { as_of: '2026-11-28', outstanding: '100.00', conflict: false }, ...over });
const bal = (outstanding, as_of = '2026-12-10') => ({ as_of, outstanding, conflict: false });
const run = (over) => twinChanges({ since: T0, until: T1, payments: [], periods: [], measurements: [], reviews: [], ...over });

test('a dívida anterior chega à atual por entradas, saídas e variação, sem somar moedas', () => {
  const r = run({
    before: [row('a'), row('b', { balance: bal('250.50') }), row('usd', { currency: 'USD', balance: bal('40.00') }), row('sem', { balance: null })],
    after: [row('a', { balance: bal('80.25') }), row('b', { status: 'matured', balance: null }), row('usd', { currency: 'USD', balance: bal('40.00') }), row('sem', { balance: null }), row('nova', { balance: bal('500.00') })],
    created: new Map([['nova', MID]])
  });
  assert.deepEqual(r.debt.map(({ counted, ...rest }) => rest), [
    { currency: 'BRL', before: '350.50', after: '580.25', delta: '229.75', entered: '500.00', left: '250.50', changed: '-19.75', learned: '0.00', known_before: 2, known_after: 2, unknown_before: 1, unknown_after: 1 },
    { currency: 'USD', before: '40.00', after: '40.00', delta: '0.00', entered: '0.00', left: '0.00', changed: '0.00', learned: '0.00', known_before: 1, known_after: 1, unknown_before: 0, unknown_after: 0 }
  ]);
  assert.deepEqual(r.debt[0].counted, { entered: 1, left: 1, changed: 1, learned: 0 });
  assert.deepEqual(r.operations.map((o) => [o.facility_id, o.kind]), [['nova', 'added'], ['b', 'closed'], ['a', 'continued']], 'sem mudança não vira linha');
  assert.equal(r.unchanged, 2);
});

test('saldo que passou a ser conhecido é dado novo: nem dívida nova, nem variação a partir de zero', () => {
  const r = run({ before: [row('a', { balance: null })], after: [row('a', { balance: bal('900.00') })] });
  assert.equal(r.operations[0].balance.state, 'first');
  assert.equal(r.operations[0].balance.delta, null, 'sem saldo anterior não há diferença');
  assert.equal(r.debt[0].learned, '900.00');
  assert.equal(r.debt[0].entered, '0.00');
  assert.equal(r.debt[0].changed, '0.00');
  assert.equal(r.debt[0].unknown_before, 1);
});

test('saldo em conflito não é valor: some da conta e aparece como perdido', () => {
  const r = run({ before: [row('a')], after: [row('a', { balance: { as_of: '2026-12-10', outstanding: '100.00', conflict: true } })] });
  assert.equal(r.operations[0].balance.state, 'lost');
  assert.equal(r.debt[0].after, '0.00');
  assert.equal(r.debt[0].learned, '-100.00');
  assert.equal(r.debt[0].unknown_after, 1);
});

test('mesmo saldo com data-base nova é reconfirmação', () => {
  const r = run({ before: [row('a')], after: [row('a', { balance: bal('100.00') })] });
  assert.equal(r.operations[0].balance.state, 'reconfirmed');
  assert.equal(r.operations[0].balance.delta, '0.00');
});

test('cadastro mostra a mudança líquida e ignora ida e volta, campo sem efeito econômico e o que veio depois do corte', () => {
  const h = (changed_at, previous, current) => ({ facility_id: 'a', changed_at, previous, current });
  const r = run({ before: [row('a')], after: [row('a')], history: [
    h('2026-12-01T00:00:00Z', { maturity_on: '2027-01-31', spread_pct_year: 2 }, { maturity_on: '2027-06-30', spread_pct_year: 3 }),
    h('2026-12-05T00:00:00Z', { maturity_on: '2027-06-30', spread_pct_year: 3, notes: 'x' }, { maturity_on: '2027-12-31', spread_pct_year: 2, notes: 'y' }),
    h('2026-12-25T00:00:00Z', { maturity_on: '2027-12-31' }, { maturity_on: '2030-01-31' })
  ] });
  assert.deepEqual(r.operations[0].fields.map(({ field, before, after }) => [field, before, after]), [['maturity_on', '2027-01-31', '2027-12-31']]);
});

test('cronograma e termos: primeira versão é diferente de revisão, e o detalhe vem do catálogo do produto', () => {
  const versions = [
    { contract_id: 'c', version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T00:00:00Z', terms: { indexer: 'cdi', spread_pct_year: 2 } },
    { contract_id: 'c', version: 2, effective_from: '2026-12-01', recorded_at: MID, terms: { indexer: 'cdi', spread_pct_year: 1.5 } },
    { contract_id: 'c', version: 3, effective_from: '2027-06-01', recorded_at: MID, terms: { indexer: 'cdi', spread_pct_year: 1 } }
  ];
  const r = run({ before: [row('a', { contract_id: 'c' })], after: [row('a', { contract_id: 'c' })], versions, products: new Map([['c', 'credit']]),
    history: [{ facility_id: 'a', changed_at: MID, previous: { schedule_version: 1 }, current: { schedule_version: 2 } }] });
  const [o] = r.operations;
  assert.equal(o.schedule.first, false);
  assert.deepEqual([o.terms.from, o.terms.to], [1, 2], 'termo com vigência futura ainda não vale');
  assert.deepEqual(o.terms.changes.map((c) => [c.key, c.before, c.after]), [['spread_pct_year', 2, 1.5]]);
});

test('operação trocada de entidade entra e sai sem virar dívida nova', () => {
  const entrou = run({ before: [], after: [row('a')], created: new Map([['a', '2026-01-01T00:00:00Z']]) });
  assert.equal(entrou.operations[0].kind, 'moved_in');
  const saiu = run({ before: [row('a')], after: [] });
  assert.equal(saiu.operations[0].kind, 'moved_out');
  assert.equal(saiu.debt[0].left, '100.00');
});

test('pagamentos contam lançamentos e estornos da janela; não lidos aparecem como não lidos', () => {
  const p = (recorded_at, entry_kind = 'payment') => ({ facility_id: 'a', entry_kind, recorded_at });
  const r = run({ before: [row('a')], after: [row('a')], payments: [p('2026-11-01T00:00:00Z'), p(MID), p(MID), p(MID, 'reversal')] });
  assert.deepEqual(r.operations[0].payments, { recorded: 2, reversed: 1 });
  assert.deepEqual(run({ before: [row('a')], after: [row('a')], payments: null, reviews: null }).unread, ['payments', 'covenants']);
});

test('covenant medido no período traz a medição anterior da mesma cláusula', () => {
  const period = (id, period_end) => ({ id, obligation_id: 'o', title: 'Dívida líquida / EBITDA', period_end, facts: { metric: 'Dívida líquida / EBITDA', unit: 'ratio', operator: 'le', threshold: '2.5' } });
  const r = run({ periods: [period('p2', '2026-11-30'), period('p1', '2026-08-31')],
    measurements: [{ period_id: 'p2', measured_value: '2.1', recorded_at: MID }, { period_id: 'p1', measured_value: '2.3', recorded_at: '2026-09-02T00:00:00Z' }, { period_id: 'outra', measured_value: '9', recorded_at: MID }],
    reviews: [{ period_id: 'p2', status: 'compliant', reviewed_at: '2026-12-11T00:00:00Z' }] });
  assert.equal(r.covenants.length, 1, 'medição de período fora do recorte não entra');
  assert.equal(r.covenants[0].measured.value, '2.1');
  assert.deepEqual(r.covenants[0].previous, { value: '2.3', period_end: '2026-08-31' });
  assert.equal(r.covenants[0].review.status, 'compliant');
});

test('os dois momentos precisam estar em ordem', () => {
  assert.throws(() => twinChanges({ since: T1, until: T0 }), /anterior/);
});

test('momento anterior sem dívida registrada: diz que tudo entrou depois, sem comparar com o vazio', () => {
  const first = run({ before: [], after: [row('a'), row('b', { balance: null })], created: new Map([['a', MID], ['b', MID]]) });
  assert.equal(startsEmpty(first), true);
  assert.equal(changesHeadline(first), 'As 2 operações foram registradas depois da data escolhida.');
  assert.equal(changesHeadline(run({ before: [], after: [row('a')], created: new Map([['a', MID]]) })), 'A operação foi registrada depois da data escolhida.');
  // Dívida anterior sem saldo é dívida que existia; e sem operação nenhuma não há o que ter entrado.
  assert.equal(startsEmpty(run({ before: [row('a', { balance: null })], after: [row('a'), row('b')], created: new Map([['b', MID]]) })), false);
  assert.equal(startsEmpty(run({ before: [], after: [] })), false);
});
