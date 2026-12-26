import test from 'node:test';
import assert from 'node:assert/strict';
import { cdiRows, debtSnapshot, recentChanges, upcomingCommitments } from '../../../lib/finance/central-brief.mjs';

const ENTRY = (due_on, amount, operation = 'Capital de giro', basis = 'schedule') => ({ facility_id: 'f1', operation, entity: 'Empresa', due_on, amount, basis });
const bucket = (key, amount, entries, entries_total = entries.length) => ({ key, amount, entries, entries_total });
const structure = (over = {}) => ({
  structure: {
    status: 'available', ladder_status: 'available', operations_total: 3,
    operations: [
      { facility_id: 'f1', schedule_state: 'declared', outstanding: '8000000.00', maturity_on: '2027-10-15' },
      { facility_id: 'f2', schedule_state: 'missing', outstanding: '500000.00', maturity_on: '2027-02-15' },
      { facility_id: 'f3', schedule_state: 'no_balance', outstanding: null, maturity_on: '2027-07-15' }
    ],
    coverage: [{ id: 'balance', covered: 2, total: 3 }],
    by_currency: [
      { currency: 'BRL', operations: 2, operations_without_balance: 1, outstanding: '8000000.00', dimensions: { indexer: [{ key: 'cdi', label: 'CDI', share_bps: 10000 }], institution: [{ key: 'i1', label: 'Banco A', share_bps: 10000 }] },
        ladder: { buckets: [bucket('d30', '0.10', [ENTRY('2027-01-15', '0.10')]), bucket('d90', '0.20', [ENTRY('2027-02-15', '0.20')]), bucket('d180', '5.00', [ENTRY('2027-05-15', '5.00')])] } },
      { currency: 'USD', operations: 1, operations_without_balance: 0, outstanding: '500000.00', dimensions: { indexer: [], institution: [] },
        ladder: { buckets: [bucket('d30', '0.00', []), bucket('d90', '500000.00', [ENTRY('2027-02-15', '500000.00', 'Dólar', 'final_maturity')])] } }
    ],
    ...over
  },
  covenants: { status: 'available', items: [
    { title: 'Dívida líquida / EBITDA', contract_id: 'c1', next: { due_on: '2027-01-31', state: 'Aguardando dados' } },
    { title: 'Depois da janela', contract_id: 'c1', next: { due_on: '2027-06-30', state: 'Aberto' } },
    { title: 'Já passou', contract_id: 'c1', next: { due_on: '2026-11-30', state: 'Vencido' } }
  ] }
});

test('compromissos: principal até 90 dias somado em centavos por moeda, com covenants na mesma linha do tempo', () => {
  const c = upcomingCommitments(structure(), '2026-12-23');
  assert.equal(c.status, 'available');
  assert.equal(c.until, '2027-03-23');
  assert.deepEqual(c.items.map((i) => [i.on, i.kind, i.title]), [
    ['2027-01-15', 'principal', 'Capital de giro'], ['2027-01-31', 'covenant', 'Dívida líquida / EBITDA'],
    ['2027-02-15', 'principal', 'Capital de giro'], ['2027-02-15', 'maturity', 'Dólar']
  ]);
  assert.deepEqual(c.totals, [{ currency: 'BRL', amount: '0.30', any: true }, { currency: 'USD', amount: '500000.00', any: true }]);
  assert.equal(c.outside, 1, 'a operação sem saldo fica fora da conta e é contada como fora');
});

test('compromissos: leitura que falhou ou cronograma não lido não vira zero', () => {
  const unread = upcomingCommitments(null, '2026-12-23');
  assert.equal(unread.status, 'unavailable');
  assert.deepEqual(unread.totals, []);
  const noLadder = upcomingCommitments(structure({ ladder_status: 'past_cutoff', by_currency: [{ currency: 'BRL', operations: 1, ladder: null }] }), '2026-12-23');
  assert.equal(noLadder.status, 'no_schedule');
  assert.deepEqual(noLadder.totals, []);
  assert.deepEqual(noLadder.items.map((i) => i.kind), ['covenant'], 'os prazos lidos continuam à vista');
});

test('compromissos: valor que não se lê em centavos deixa a moeda sem total', () => {
  const data = structure();
  data.structure.by_currency[0].ladder.buckets[0].amount = null;
  assert.deepEqual(upcomingCommitments(data, '2026-12-23').totals.map((t) => t.currency), ['USD']);
});

test('compromissos: parcelas que o servidor cortou da lista são contadas', () => {
  const data = structure();
  data.structure.by_currency[0].ladder.buckets[1].entries_total = 12;
  assert.equal(upcomingCommitments(data, '2026-12-23').hidden, 11);
});

test('dívida registrada: por moeda, sem somar moedas, e só onde há saldo', () => {
  const s = debtSnapshot(structure());
  assert.deepEqual([s.operations, s.with_balance], [3, 2]);
  assert.deepEqual(s.currencies.map((c) => [c.currency, c.outstanding, c.operations]), [['BRL', '8000000.00', 1], ['USD', '500000.00', 1]]);
  assert.equal(s.currencies[0].top_institution.label, 'Banco A');
  assert.equal(debtSnapshot(null), null);
  const empty = structure({ by_currency: [{ currency: 'BRL', operations: 1, operations_without_balance: 1, outstanding: '0.00', dimensions: {} }] });
  assert.deepEqual(debtSnapshot(empty).currencies, [], 'operação sem saldo registrado não aparece como dívida zero');
});

test('mudanças: só o que tem data na janela, agrupado por tipo, com o evento do CDI na frente', () => {
  const r = recentChanges({
    asOf: '2026-12-23',
    briefing: { monitor: { enabled: true }, material_events: [{ happened_at: '2026-12-18T10:00:00Z' }],
      pending_decisions: [{ proposed_at: '2026-12-22T10:00:00Z', objective: 'Revisar a dívida' }, { proposed_at: '2026-10-01T10:00:00Z', objective: 'Antiga' }],
      recent_results: [{ closed_at: '2026-12-01T10:00:00Z', objective: 'Fora da janela' }] },
    investigations: [{ title: 'A', updated_at: '2026-12-23T09:00:00Z' }, { title: 'B', updated_at: '2026-12-21T09:00:00Z' }],
    exposures: [{ name: 'Capital de giro', balance: { recorded_at: '2026-12-20T09:00:00Z' } }, { name: 'Sem saldo', balance: null }]
  });
  assert.deepEqual(r.groups.map((g) => [g.kind, g.count, g.name]), [['event', 1, null], ['investigation', 2, null], ['proposal', 1, 'Revisar a dívida'], ['balance', 1, 'Capital de giro']]);
  assert.equal(r.total, 5);
  assert.deepEqual(r.unread, []);
});

test('mudanças: fonte não lida é dita, não some', () => {
  const r = recentChanges({ asOf: '2026-12-23', briefing: { monitor: { enabled: false } }, investigations: null, exposures: null });
  assert.deepEqual(r.unread, ['investigações', 'saldos']);
  assert.equal(r.total, 0);
  assert.equal(r.monitor_on, false);
});

test('monitor do CDI: sem operação em CDI ele não entra; indexador não confirmado e leitura que falhou, sim', () => {
  const twin = (di_rows, unknown_indexer = 0) => ({ summary: { di_rows, counts: { unknown_indexer } } });
  assert.deepEqual([twin(0), twin(2), twin(0, 1), null, {}].map(cdiRows), [0, 2, 1, null, null]);
  const on = (diRows, enabled = false) => recentChanges({ asOf: '2026-12-23', briefing: { monitor: { enabled } }, investigations: [], exposures: [], diRows }).monitor_on;
  assert.deepEqual([on(0), on(2), on(null), on(2, true)], [null, false, false, true]);
});

test('operação sem cronograma que vence depois da janela é contada: a parcela dela não está no total', () => {
  const base = structure();
  assert.equal(upcomingCommitments(base, '2026-12-23').unscheduled, 0);
  base.structure.operations.push({ facility_id: 'f4', schedule_state: 'missing', outstanding: '980000.00', maturity_on: '2029-09-15', maturity_only: true },
    { facility_id: 'f5', schedule_state: 'missing', outstanding: '10.00', maturity_on: '2027-02-15', maturity_only: true });
  const c = upcomingCommitments(base, '2026-12-23');
  assert.equal(c.unscheduled, 1);
  assert.equal(c.outside, 1, 'quem só tem vencimento final continua dentro da conta');
  assert.equal(upcomingCommitments(null, '2026-12-23').unscheduled, 0);
});
