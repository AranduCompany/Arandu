import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { againstLimit, economicEvent, eventImpact, exposedOperations } from '../../../lib/finance/economic-events.mjs';
import { DI_TWIN_METHODOLOGY } from '../../../lib/finance/economic-twin.mjs';
import { IPCA_CONVENTION } from '../../../lib/finance/ipca-indexed-credit.mjs';
import { DI_CONVENTIONS } from '../../../lib/finance/contract-terms.mjs';

// ARA-31: a história oficial de 2025 e 2026 relida dia a dia, só com o que já se sabia em cada dia, contra uma referência calculada em
// Python sem código do Arandu (tests/fixtures/economic-events/generate_reference.py). Mede detecção, demora, falso alerta, valor e
// materialidade. A carteira é sintética. Convenção do benchmark: uma leitura por dia às 22h30 UTC; o CDI do dia só aparece no dia
// seguinte e o IPCA, no dia 12 do mês seguinte.
const load = (name) => JSON.parse(readFileSync(new URL(`../../fixtures/economic-events/${name}.json`, import.meta.url)));
const HISTORY = load('sgs-2025-2026'), REFERENCE = load('reference-2025-2026');
const DAY = 86400000;
const plus = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const nextMonth = (month) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 1)).toISOString().slice(0, 7);
const stepAt = (steps, date) => steps.findLast(([from]) => from <= date)?.[1];
const calendar = Array.from({ length: (Date.parse(HISTORY.through) - Date.parse(HISTORY.days[0])) / DAY + 1 }, (_, i) => plus(HISTORY.days[0], i));
const SERIES = {
  fx: { rows: HISTORY.days.map((date, i) => ({ date, valor: HISTORY.fx[i], known: date })), span: 90 },
  cdi: { rows: HISTORY.days.map((date) => ({ date, valor: stepAt(HISTORY.cdi_steps, date), known: plus(date, 1) })), span: 90 },
  selic: { rows: calendar.map((date) => ({ date, valor: stepAt(HISTORY.selic_steps, date), known: date })), span: 90 },
  ipca: { rows: HISTORY.ipca.map(([month, valor]) => ({ date: `${month}-01`, valor, known: `${nextMonth(month)}-12` })), span: 500 }
};
const cutoffOf = (date) => `${date}T23:59:59.999Z`;
/** O que a leitura diária de `date` traria: nada publicado depois dela. */
const capture = (kind, date) => ({ collectedAt: `${date}T22:30:00.000Z`, rows: SERIES[kind].rows.filter((r) => r.known <= date && r.date > plus(date, -SERIES[kind].span)).map((r) => ({ data: r.date.split('-').reverse().join('/'), valor: r.valor })) });
const eventOn = (kind, date) => economicEvent({ kind, captures: [capture(kind, plus(date, -1)), capture(kind, date)], cutoff: cutoffOf(date) });
// Do primeiro dia em que a janela de 30 dias existe até o fim da história.
const WALK = calendar.filter((date) => date >= plus(HISTORY.days[0], 40));

const { portfolio } = REFERENCE;
const facility = (id, over) => ({ facility_id: id, name: id, contract_id: `c-${id}`, status: 'active', currency: 'BRL', conflicts: [], ...over });

test('detecção: toda mudança da Meta Selic, do CDI e do IPCA vira um único acontecimento, no dia em que ficou conhecida, sem falso alerta', () => {
  const labels = {
    selic: REFERENCE.selic.map((c) => ({ id: `selic:${c.on}`, known: c.on, change: c.change })),
    cdi: REFERENCE.cdi.map((c) => ({ id: `cdi:${c.on}`, known: plus(c.on, 1), change: c.change })),
    ipca: REFERENCE.ipca.map((c) => ({ id: `ipca:${c.competence}`, known: c.known_on, change: c.change }))
  };
  for (const [kind, all] of Object.entries(labels)) {
    // O que já era conhecido na véspera do início não é acerto nem falso alerta.
    const expected = all.filter((c) => c.known >= WALK[0]), held = eventOn(kind, plus(WALK[0], -1)).id, alerts = new Map();
    for (const date of WALK) {
      const event = eventOn(kind, date);
      assert.notEqual(event.state, 'unreadable');
      if (event.state !== 'changed' || event.id === held) continue;
      const first = alerts.get(event.id);
      if (!first) alerts.set(event.id, { first: date, change: event.change.value });
      else assert.equal(event.change.value, first.change, `${event.id}: o valor não muda de um dia para o outro`);
    }
    assert.deepEqual([...alerts].map(([id, a]) => ({ id, known: a.first, change: a.change })), expected, kind);
  }
  assert.ok(REFERENCE.selic.length + REFERENCE.cdi.length + REFERENCE.ipca.length >= 30, 'o benchmark pede ao menos 30 casos rotulados');
});

test('dólar: variação, saldo, parcelas e lado do limite batem com a referência em cada dia com cotação', () => {
  const usd = { currency: 'USD', indexer: 'fixed' };
  const book = [facility('perto', { ...usd, balance: { outstanding: portfolio.usd_in_horizon } }), facility('longe', { ...usd, balance: { outstanding: portfolio.usd_beyond } }), facility('sem saldo', { ...usd, balance: null })];
  const exposure = exposedOperations('fx', book);
  let above = 0;
  for (const wanted of REFERENCE.fx) {
    const event = eventOn('fx', wanted.on);
    const fxCashflows = new Map([['perto', [plus(wanted.on, 200), portfolio.usd_in_horizon]], ['longe', [plus(wanted.on, 500), portfolio.usd_beyond]]].map(([id, [due_on, principal]]) => [id, { status: 'available', cashflows: [{ due_on, principal, interest: null }] }]));
    const impact = eventImpact({ event, exposure, snapshot: {}, asOf: wanted.on, cutoff: cutoffOf(wanted.on), fxCashflows });
    assert.equal(event.before.date, wanted.before_on, wanted.on);
    assert.deepEqual([event.change.value, impact.stock?.delta, impact.flow?.delta], [wanted.change_pct, wanted.stock, wanted.flow], wanted.on);
    assert.equal(impact.incomplete, 1, 'a operação sem saldo é contada, nunca vira zero');
    assert.equal(againstLimit(impact, Number(portfolio.usd_limit.replace('.', ''))).state, wanted.above_limit ? 'above' : 'below', wanted.on);
    above += wanted.above_limit;
  }
  assert.ok(above > 50 && REFERENCE.fx.length - above > 50, 'os dois lados do limite têm casos');
});

test('IPCA: acumulado de 12 meses e parcelas do contrato batem com a referência em cada divulgação', () => {
  for (const wanted of REFERENCE.ipca) {
    const asOf = wanted.known_on, event = eventOn('ipca', asOf), month = asOf.slice(0, 7);
    const months = portfolio.ipca.term_months, ends = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + months, 1)).toISOString().slice(0, 7);
    const row = facility('ipca', { indexer: 'ipca', classification: 'outside_di', balance: { outstanding: portfolio.ipca.balance, as_of: asOf },
      ipca_source: { facility: { currency: 'BRL', starts_on: `${month}-05`, maturity_on: `${ends}-05` }, contract_version: { version: 1, terms: { indexer: 'ipca', spread_pct_year: Number(portfolio.ipca.spread_pct_year),
        ipca_convention: IPCA_CONVENTION, ipca_lag_months: portfolio.ipca.lag_months, ipca_negative_policy: 'allowed', amortization: wanted.system, payment_schedule: 'mensal; sem carência; pagamento: fim do período' } } } });
    const observations = SERIES.ipca.rows.filter((r) => r.known <= asOf).map((r) => ({ competence: r.date.slice(0, 7), value: r.valor, basis: 'observed' }));
    const impact = eventImpact({ event, exposure: exposedOperations('ipca', [row]), snapshot: { as_of: asOf, exposures: [row] }, asOf, cutoff: cutoffOf(asOf), ipcaObservations: observations });
    assert.deepEqual([event.trailing.before.value, event.trailing.after.value], [wanted.trailing_before, wanted.trailing_after], wanted.competence);
    assert.deepEqual([impact.status, impact.flow?.delta], ['calculated', wanted.flow], `${wanted.competence} ${wanted.system}`);
  }
});

// O motor arredonda a taxa de cada período a 8 casas (convenção declarada) e a parcela ao centavo; a mesma tolerância derivada de
// economic-impact-reference.test.mjs, somada nos dois cenários e em todas as parcelas. Aqui dá menos de R$ 0,90 sobre R$ 2,5 milhões.
const CDI_TOLERANCE = 2 * portfolio.cdi.term_months * (Number(portfolio.cdi.balance) * 1e-8 + 0.01);

test('CDI: toda mudança chega a um valor, o da referência, mesmo com feriado nas semanas anteriores e sem calendário declarado', () => {
  let checked = 0;
  for (const wanted of REFERENCE.cdi) {
    const asOf = plus(wanted.on, 1);
    if (asOf < WALK[0]) continue;
    const event = eventOn('cdi', asOf);
    const row = facility('cdi', { indexer: 'cdi', classification: 'calculable_di_252', balance: { outstanding: portfolio.cdi.balance }, declared_terms: { di_convention: DI_CONVENTIONS[0], di_percentage: '100', spread_pct_year: portfolio.cdi.spread_pct_year },
      contract_schedule: { startDate: wanted.schedule_start, termMonths: portfolio.cdi.term_months, system: wanted.system, holidays: 'nenhum', source: 'carteira sintética' } });
    const impact = eventImpact({ event, exposure: exposedOperations('cdi', [row]), snapshot: { methodology: DI_TWIN_METHODOLOGY, as_of: asOf, cutoff: cutoffOf(asOf), exposures: [row] }, asOf, cutoff: cutoffOf(asOf) });
    assert.deepEqual([event.before.value, event.after.value], [wanted.before, wanted.after], wanted.on);
    assert.equal(impact.status, 'calculated', `${wanted.on}: ${impact.reason}`);
    assert.ok(Math.abs(Number(impact.flow.delta) - Number(wanted.flow)) <= CDI_TOLERANCE, `${wanted.on} ${wanted.system}: ${impact.flow.delta}, referência ${wanted.flow}`);
    checked += 1;
  }
  assert.equal(checked, 8);
});

test('controle negativo: uma leitura que olhasse um dia à frente seria reprovada', () => {
  const change = REFERENCE.cdi.find((c) => c.on >= WALK[0]);
  assert.notEqual(eventOn('cdi', change.on).id, `cdi:${change.on}`, 'no dia da mudança o Banco Central ainda não publicou o CDI');
  const peek = economicEvent({ kind: 'cdi', captures: [capture('cdi', plus(change.on, 1))], cutoff: cutoffOf(change.on) });
  assert.equal(peek.state, 'unavailable', 'captura posterior ao corte não entra');
});
