import test from 'node:test';
import assert from 'node:assert/strict';
import { againstLimit, economicEvent, eventImpact, eventTimeline, exposedOperations, sortEvents } from '../../../lib/finance/economic-events.mjs';
import { eventChange, eventHeadline, unreadSeries, eventPeriod, eventValue, impactReason, investigationTitle } from '../../../lib/finance/economic-event-copy.mjs';
import { eventRequestKeys } from '../../../lib/api/domains/finance-economic-events.mjs';

// ARA-24/ARA-44: o que mudou lá fora e onde encosta na dívida registrada. Referências calculadas à mão.
const br = (date) => date.split('-').reverse().join('/');
const cap = (rows, collectedAt) => ({ rows: Object.entries(rows).map(([date, valor]) => ({ data: br(date), valor })), collectedAt });
const CUT = '2026-12-24T12:00:00.000Z';
const op = (over = {}) => ({ facility_id: 'f1', name: 'Giro', contract_id: 'c1', status: 'active', currency: 'BRL', indexer: 'cdi', balance: { outstanding: '1000000.00', as_of: '2026-12-01' }, ...over });
const terms = (t, version = 1) => new Map([['c1', { version, terms: t }]]);
const months = (from, count, valor) => Object.fromEntries(Array.from({ length: count }, (_, i) => [new Date(Date.UTC(2025, from + i, 1)).toISOString().slice(0, 10), valor]));

test('reler a mesma série não cria outro acontecimento nem outra versão do valor', () => {
  const rows = { '2026-10-01': '0.14', '2026-11-01': '0.36' };
  const once = economicEvent({ kind: 'ipca', captures: [cap(rows, '2026-12-10T10:00:00.000Z')], cutoff: CUT });
  const twice = economicEvent({ kind: 'ipca', captures: [cap(rows, '2026-12-24T10:00:00.000Z'), cap(rows, '2026-12-10T10:00:00.000Z')], cutoff: CUT });
  assert.equal(once.id, 'ipca:2026-11');
  assert.equal(twice.id, once.id);
  assert.deepEqual(twice.revisions, []);
  assert.equal(once.nature, 'fact');
  assert.deepEqual([once.before.value, once.after.value, once.change], ['0.14', '0.36', { unit: 'pp', value: '0.22' }]);
});

test('revisão da fonte aparece com o valor anterior e o corte antigo continua vendo o que se sabia', () => {
  const captures = [cap({ '2026-10-01': '0.14', '2026-11-01': '0.36' }, '2026-12-10T10:00:00.000Z'), cap({ '2026-10-01': '0.14', '2026-11-01': '0.38' }, '2026-12-20T10:00:00.000Z')];
  const now = economicEvent({ kind: 'ipca', captures, cutoff: CUT });
  assert.equal(now.after.value, '0.38');
  assert.deepEqual(now.revisions, [{ date: '2026-11-01', before: '0.36', after: '0.38', read_at: '2026-12-20T10:00:00.000Z' }]);
  const then = economicEvent({ kind: 'ipca', captures, cutoff: '2026-12-15T23:59:59.999Z' });
  assert.equal(then.after.value, '0.36');
  assert.deepEqual(then.revisions, []);
});

test('sem captura até o corte: não lido, nunca zero; captura futura não vaza', () => {
  const event = economicEvent({ kind: 'fx', captures: [cap({ '2026-12-23': '5.6568' }, '2026-12-24T10:00:00.000Z')], cutoff: '2026-12-23T23:59:59.999Z' });
  assert.equal(event.state, 'unavailable');
  assert.equal(event.after, null);
  assert.equal(eventHeadline(event), 'Dólar: ainda não lido');
  const unread = (kind) => ({ kind, state: 'unavailable' });
  assert.deepEqual([unreadSeries([event]), unreadSeries([unread('ipca'), { kind: 'fx', state: 'changed' }, unread('selic'), unread('cdi')])], [null, 'IPCA, Meta Selic e CDI: ainda não lidos']);
});

test('duas leituras no mesmo instante com valores diferentes: conflito declarado, sem escolher uma', () => {
  const at = '2026-12-24T10:00:00.000Z';
  const captures = [cap({ '2026-12-23': '5.60' }, at), cap({ '2026-12-23': '5.70' }, at)];
  assert.throws(() => eventTimeline('fx', captures, CUT));
  assert.equal(economicEvent({ kind: 'fx', captures, cutoff: CUT }).state, 'unreadable');
});

test('dólar compara com 30 dias antes; sem cotação perto do início da janela não compara', () => {
  const event = economicEvent({ kind: 'fx', captures: [cap({ '2026-11-20': '5.0000', '2026-12-22': '5.4000', '2026-12-23': '5.5000' }, '2026-12-24T10:00:00.000Z')], cutoff: CUT });
  assert.deepEqual([event.id, event.state, event.before.date, event.change], ['fx:2026-12', 'changed', '2026-11-20', { unit: 'pct', value: '10.00' }]);
  const gap = economicEvent({ kind: 'fx', captures: [cap({ '2026-10-01': '5.0000', '2026-12-23': '5.5000' }, '2026-12-24T10:00:00.000Z')], cutoff: CUT });
  assert.equal(gap.before, null);
  assert.equal(gap.state, 'steady');
  assert.match(eventPeriod(gap), /Falta uma leitura de 30 dias antes/);
});

test('leitura velha é dita como desatualizada e não vira cálculo', () => {
  const event = economicEvent({ kind: 'fx', captures: [cap({ '2026-10-20': '5.0000', '2026-11-20': '5.5000' }, '2026-11-20T20:00:00.000Z')], cutoff: CUT });
  assert.equal(event.state, 'stale');
  const exposure = exposedOperations('fx', [op({ currency: 'USD', indexer: 'fixed' })]);
  assert.equal(eventImpact({ event, exposure, snapshot: {}, asOf: '2026-12-24', cutoff: CUT }).reason, 'stale_reading');
});

const selic = (changedOn) => { const rows = {}; for (let d = Date.UTC(2026, 10, 1); d <= Date.UTC(2026, 11, 24); d += 86400000) { const date = new Date(d).toISOString().slice(0, 10); rows[date] = date < changedOn ? '14.00' : '13.75'; } return economicEvent({ kind: 'selic', captures: [cap(rows, '2026-12-24T10:00:00.000Z')], cutoff: CUT }); };

test('Meta Selic: o acontecimento é o dia da mudança, não o dia da leitura', () => {
  const event = selic('2026-12-10');
  assert.deepEqual([event.id, event.state, event.since, event.change], ['selic:2026-12-10', 'changed', '2026-12-10', { unit: 'pp', value: '-0.25' }]);
  const old = selic('2026-11-05');
  assert.equal(old.state, 'steady', 'mudança com mais de 45 dias não é novidade');
  assert.equal(old.id, 'selic:2026-11-05');
});

test('Selic não vira CDI: operação em CDI é relação indireta, sem número; sem nenhuma das duas não há exposição', () => {
  const event = selic('2026-12-10');
  const exposure = exposedOperations('selic', [op()], terms({ indexer: 'cdi' }));
  assert.equal(exposure.direct.length, 0);
  assert.equal(exposure.related.length, 1);
  assert.equal(Object.hasOwn(exposure.related[0], 'evidence'), false, 'hipótese não recebe prova');
  const impact = eventImpact({ event, exposure, snapshot: {}, asOf: '2026-12-24', cutoff: CUT });
  assert.deepEqual([impact.status, impact.reason, impact.stock, impact.flow], ['not_calculated', 'selic_not_cdi', null, null]);
  const fixed = exposedOperations('selic', [op({ indexer: 'fixed' })]);
  assert.equal(eventImpact({ event, exposure: fixed, snapshot: {}, asOf: '2026-12-24', cutoff: CUT }).reason, 'no_exposure');
  const own = exposedOperations('selic', [op({ indexer: 'selic' })]);
  assert.equal(eventImpact({ event, exposure: own, snapshot: {}, asOf: '2026-12-24', cutoff: CUT }).reason, 'selic_without_engine');
});

test('exposição só por campo registrado: evidência no contrato, só no cadastro, divergência e o que não dá para afirmar', () => {
  const dollar = op({ currency: 'USD', indexer: 'fixed' });
  assert.equal(exposedOperations('fx', [dollar], terms({ currency: 'USD' }, 2)).direct[0].evidence.basis, 'contract');
  assert.equal(exposedOperations('fx', [dollar], terms({})).direct[0].evidence.basis, 'registry');
  assert.equal(exposedOperations('fx', [dollar], terms({ currency: 'BRL' })).direct[0].evidence.basis, 'conflict');
  const mixed = exposedOperations('fx', [op({ currency: null }), op({ facility_id: 'f2', currency: 'EUR' }), op({ facility_id: 'f3', currency: 'USD', status: 'closed' })]);
  assert.deepEqual([mixed.direct.length, mixed.undetermined.length, mixed.unsupported[0].currency, mixed.active], [0, 1, 'EUR', 2]);
  assert.equal(exposedOperations('ipca', [op({ indexer: null })]).undetermined.length, 1);
});

test('efeito do dólar pelo motor canônico: saldo e parcelas separados; operação sem saldo fica de fora e é contada', () => {
  const event = economicEvent({ kind: 'fx', captures: [cap({ '2026-11-23': '5.0000', '2026-12-23': '5.5000' }, '2026-12-24T10:00:00.000Z')], cutoff: CUT });
  const usd = { currency: 'USD', indexer: 'fixed' };
  const exposure = exposedOperations('fx', [op({ ...usd, balance: { outstanding: '100000.00', as_of: '2026-12-01' } }), op({ ...usd, facility_id: 'f2', balance: null })]);
  const fxCashflows = new Map([['f1', { status: 'available', cashflows: [{ due_on: '2027-03-01', principal: '40000.00', interest: null }] }]]);
  const impact = eventImpact({ event, exposure, snapshot: {}, asOf: '2026-12-24', cutoff: CUT, fxCashflows });
  // US$ 100.000 × 0,50 = R$ 50.000; US$ 40.000 × 0,50 = R$ 20.000.
  assert.equal(impact.status, 'calculated');
  assert.deepEqual([impact.stock.delta, impact.flow.delta, impact.flow.horizon_months], ['50000.00', '20000.00', 12]);
  assert.equal(impact.incomplete, 1);
  assert.equal(impact.operations[1].reason, 'balance_missing');
  assert.equal(Object.hasOwn(impact, 'total'), false, 'saldo e parcelas não se somam');
  assert.equal(againstLimit(impact, 2000000).state, 'above', 'o limite se compara às parcelas');
  assert.equal(againstLimit(impact, 2000001).state, 'below');
  assert.equal(againstLimit(impact, null).state, 'no_limit');
  assert.equal(againstLimit({ ...impact, flow: null }, 100).state, 'not_comparable');
});

test('IPCA: o acumulado até o mês anterior só existe com 13 competências; sem ele o efeito não é calculado', () => {
  const at = '2026-12-24T10:00:00.000Z';
  const exposure = exposedOperations('ipca', [op({ indexer: 'ipca' })], terms({ indexer: 'ipca' }));
  const twelve = economicEvent({ kind: 'ipca', captures: [cap(months(11, 12, '0.40'), at)], cutoff: CUT });
  assert.equal(twelve.after.date, '2026-11-01');
  assert.equal(twelve.trailing.before, null);
  assert.equal(eventImpact({ event: twelve, exposure, snapshot: {}, asOf: '2026-12-24', cutoff: CUT }).reason, 'previous_trailing_missing');
  const thirteen = economicEvent({ kind: 'ipca', captures: [cap({ ...months(10, 12, '0.40'), '2026-11-01': '0.50' }, at)], cutoff: CUT });
  // 1,004^12 − 1 = 4,9070%; 1,004^11 × 1,005 − 1 = 5,0115%.
  assert.deepEqual([thirteen.trailing.before.value, thirteen.trailing.after.value], ['4.9070', '5.0115']);
});

test('lista: o que mudou e toca operação vem antes; a ordem não é nota de gravidade', () => {
  const e = (id, state, direct) => ({ id, state, exposure: { direct: Array(direct).fill({}) } });
  assert.deepEqual(sortEvents([e('parado', 'steady', 2), e('sem operação', 'changed', 0), e('velho', 'stale', 1), e('com operação', 'changed', 1)]).map((x) => x.id), ['com operação', 'sem operação', 'velho', 'parado']);
});

test('texto: arredonda como o Banco Central publica e o sinal acompanha', () => {
  const flat = (text) => text.replace(/\s/g, ' ');
  assert.equal(eventValue('cdi', '13.8999'), '13,90% ao ano');
  assert.equal(eventValue('ipca', '4.8164'), '4,82%');
  assert.equal(eventValue('ipca', '0.05'), '0,05%');
  assert.equal(eventValue('ipca', '9.995'), '10,00%');
  assert.equal(flat(eventValue('fx', '5.9708')), 'R$ 5,9708');
  assert.equal(eventValue('fx', null), null);
  assert.equal(eventChange({ change: { unit: 'pct', value: '-5.26' } }), '−5,26%');
  assert.equal(flat(eventChange({ change: { unit: 'pp', value: '0.22' } })), '+0,22 p.p.');
  assert.equal(eventHeadline(selic('2026-12-10')), 'Meta Selic de 14,00% para 13,75% ao ano');
  assert.equal(flat(eventPeriod(selic('2026-12-10'))), 'Desde 10 de dez de 2026');
  assert.equal(investigationTitle(selic('2026-12-10')), 'Meta Selic de 14,00% para 13,75% ao ano (10 de dez de 2026)');
  assert.ok(impactReason('código novo').length > 0, 'motivo desconhecido não vaza o código');
});

test('chave da investigação: a mesma mudança leva todos à mesma; entidade ou acontecimento diferente, não', () => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
  const keys = eventRequestKeys('org', 'entidade', 'fx:2026-12');
  assert.deepEqual(keys, eventRequestKeys('org', 'entidade', 'fx:2026-12'));
  assert.equal(new Set([...keys, ...eventRequestKeys('org', 'outra', 'fx:2026-12'), ...eventRequestKeys('org', 'entidade', 'fx:2026-11')]).size, 15);
  assert.ok(keys.every((key) => uuid.test(key)));
});
