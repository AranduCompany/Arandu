import test from 'node:test';
import assert from 'node:assert/strict';
import { compositionChanges } from '../../../lib/finance/twin-composition-changes.mjs';
import { facilityStates } from '../../../lib/finance/economic-twin.mjs';
import { compositionGap, compositionRows, compositionStill, coverageChanges } from '../../../lib/finance/twin-changes-copy.mjs';

const T0 = '2026-11-30T23:59:59.999Z', T1 = '2026-12-24T12:00:00.000Z';
const row = (id, outstanding, over = {}) => ({ facility_id: id, name: `Operação ${id}`, legal_entity_id: 'e1', contract_id: null, currency: 'BRL', indexer: 'cdi', status: 'active', balance: outstanding === null ? null : { as_of: '2026-11-28', outstanding, conflict: false }, ...over });
const states = (rows) => new Map(Object.entries(rows).map(([id, state]) => [id, { provider_id: 'p1', maturity_on: '2029-01-10', schedule_version: 1, ...state }]));
const PROVIDERS = new Map([['p1', 'Banco Alfa'], ['p2', 'Banco Beta']]);
const run = (over) => compositionChanges({ since: T0, until: T1, providers: PROVIDERS, ...over });
const dimension = (result, id, currency = 'BRL') => result.currencies.find((c) => c.currency === currency).dimensions.find((d) => d.id === id);
const lines = (d) => compositionRows(d, 'BRL').map((r) => [r.group, r.before, r.after, r.change].map((text) => text.replace(/\u00a0/g, ' ')));

test('participação por indexador e instituição nos dois momentos, conferida à mão, sem somar moedas', () => {
  const before = [row('a', '600.00'), row('b', '400.00', { indexer: 'pre' }), row('usd', '50.00', { currency: 'USD', indexer: 'usd' })];
  const after = [row('a', '900.00'), row('b', '300.00', { indexer: 'pre' }), row('usd', '50.00', { currency: 'USD', indexer: 'usd' })];
  const base = states({ a: {}, b: { provider_id: 'p2' }, usd: {} });
  const r = run({ before, after, statesBefore: base, statesAfter: base });
  assert.deepEqual(lines(dimension(r, 'indexer')), [['CDI', '60,00% · R$ 600,00', '75,00% · R$ 900,00', '+15,00 p.p.'], ['Prefixado', '40,00% · R$ 400,00', '25,00% · R$ 300,00', '−15,00 p.p.']]);
  assert.deepEqual(lines(dimension(r, 'institution')).map(([group, , , change]) => [group, change]), [['Banco Alfa', '+15,00 p.p.'], ['Banco Beta', '−15,00 p.p.']]);
  assert.equal(dimension(r, 'maturity').changed, false);
  assert.deepEqual(r.currencies.map((c) => c.currency), ['BRL', 'USD']);
  assert.equal(compositionStill(r.currencies[1].dimensions), 'Mesma divisão por indexador, instituição e prazo final.');
  assert.equal(r.currencies[0].dimensions.some((d) => d.id === 'entity'), false, 'uma empresa só não tem divisão por empresa');
});

test('o cadastro de antes vem do histórico: troca de instituição e de vencimento não reescreve o passado', () => {
  const facility = { id: 'a', provider_id: 'p2', maturity_on: '2027-03-10', schedule_version: 1 };
  const history = [{ facility_id: 'a', changed_at: '2026-12-10T10:00:00Z', previous: { provider_id: 'p1', maturity_on: '2029-03-10', schedule_version: 0 } }];
  const r = run({ before: [row('a', '100.00')], after: [row('a', '100.00')], statesBefore: facilityStates([facility], history, T0), statesAfter: facilityStates([facility], history, T1) });
  assert.deepEqual(lines(dimension(r, 'institution')), [['Banco Beta', 'Nenhuma operação', '100,00% · R$ 100,00', '+100,00 p.p.'], ['Banco Alfa', '100,00% · R$ 100,00', 'Nenhuma operação', '−100,00 p.p.']]);
  assert.deepEqual(lines(dimension(r, 'maturity')).map(([group, , , change]) => [group, change]), [['Vence em até 12 meses', '+100,00 p.p.'], ['Vence depois de 12 meses', '−100,00 p.p.']]);
  assert.deepEqual(coverageChanges(r.coverage).map((c) => [c.label, c.counts, c.lines]), [['Cronograma de principal registrado', '0 de 1 antes, 1 de 1 agora', ['Passou a ter: Operação a.']]]);
});

test('prazo final muda também só com a passagem do tempo', () => {
  const same = states({ a: { maturity_on: '2027-12-10' }, b: { maturity_on: null }, c: { maturity_on: '2026-12-15' } }), rows = [row('a', '100.00'), row('b', '100.00'), row('c', '200.00')];
  const r = run({ before: rows, after: rows, statesBefore: same, statesAfter: same });
  assert.deepEqual(lines(dimension(r, 'maturity')).map(([group, before, after]) => [group, before.split(' ')[0], after.split(' ')[0]]),
    [['Vencimento final já passado', 'Nenhuma', '50,00%'], ['Vence em até 12 meses', '50,00%', '25,00%'], ['Vence depois de 12 meses', '25,00%', 'Nenhuma'], ['Vencimento final não informado', '25,00%', '25,00%']]);
  assert.equal(dimension(r, 'indexer').changed, false);
});

test('saldo desconhecido não vira zero: o grupo fica sem diferença, e a tela diz quantas ficaram fora', () => {
  const both = states({ a: {}, b: {} });
  const r = run({ before: [row('a', '100.00'), row('b', null, { indexer: 'ipca' })], after: [row('a', '100.00'), row('b', '300.00', { indexer: 'ipca' })], statesBefore: both, statesAfter: both });
  assert.deepEqual(lines(dimension(r, 'indexer')), [['IPCA', 'Saldo desconhecido', '75,00% · R$ 300,00', 'Não comparável'], ['CDI', '100,00% · R$ 100,00', '25,00% · R$ 100,00', '−75,00 p.p.']]);
  assert.match(compositionGap(r.currencies[0]), /fora das participações: 1 antes e 0 agora/);
  assert.deepEqual(coverageChanges(r.coverage)[0], { id: 'balance', label: 'Saldo conhecido na data de corte', counts: '1 de 2 antes, 2 de 2 agora', complete: true, lines: ['Passou a ter: Operação b.'] });
  // Sem nenhum saldo conhecido em um dos lados não há participação a comparar.
  assert.deepEqual(run({ before: [row('a', null)], after: [row('a', '1.00')], statesBefore: both, statesAfter: both }).currencies, []);
});

test('cobertura separa lacuna resolvida, dado perdido e operação que entrou sem ele; encerrada não conta como resolvida', () => {
  const conflict = { as_of: '2026-12-10', outstanding: '10.00', conflict: true };
  const r = run({ before: [row('a', '10.00'), row('sai', null)], after: [row('a', '10.00', { balance: conflict }), row('nova', null), row('sai', null, { status: 'matured' })],
    statesBefore: states({ a: {}, sai: {} }), statesAfter: states({ a: {}, nova: { schedule_version: 0 }, sai: {} }) });
  const [balance, contract] = coverageChanges(r.coverage);
  assert.deepEqual(balance, { id: 'balance', label: 'Saldo conhecido na data de corte', counts: '1 de 2 antes, 0 de 2 agora', complete: false, lines: ['Deixou de ter: Operação a.', 'Entrou sem o dado: Operação nova.'] });
  assert.deepEqual(contract.lines, ['Entrou sem o dado: Operação nova.']);
});
