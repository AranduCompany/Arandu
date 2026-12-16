import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDiExposureSnapshot } from '../../../lib/finance/economic-twin.mjs';
import {
  projectEconomicImpactReading, latestKnownBaselineDate, BASELINE_REFERENCE_POLICY, BASELINE_MAX_LAG_DAYS
} from '../../../lib/finance/economic-impact-read.mjs';

// ARA-54: a linha de base do CDI com o último dia útil já publicado no corte. O SGS publica o DI do dia depois do
// fechamento do dia (observado em 16/12/2026: às 22:05 em Brasília de um dia útil a série ainda terminava no dia útil
// anterior), então uma janela que exige o próprio dia do corte nunca fecha. Dados sintéticos; a série é o formato real.

const ORG = '00000000-0000-4000-8000-0000000000b1';
const ENT = '00000000-0000-4000-8000-00000000e0a1';
const F1 = '00000000-0000-4000-8000-0000000000f1';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const TERMS = { indexer: 'cdi', spread_pct_year: 2, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' };
const PREMISES = { startDate: '2026-11-01', termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética' };

const snapshotAt = (asOf) => projectDiExposureSnapshot({
  organizationId: ORG, entityId: ENT, asOf, facilityHistory: [],
  facilities: [{ id: F1, organization_id: ORG, legal_entity_id: ENT, contract_id: C1, currency: 'BRL', indexer: 'cdi', spread_pct_year: '2.0000', status: 'active', name: 'f1', created_at: '2026-01-01T00:00:00Z' }],
  versions: [{ contract_id: C1, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS }],
  balances: [{ facility_id: F1, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '2500000.00' }]
});

// CDI diário constante nos dias úteis até `through` (inclusive), `days` dias úteis, menos os pulados.
function capture({ through, collectedAt, skip = [], days = 30, rate = '0.050000' }) {
  const rows = [];
  let cursor = new Date(`${through}T00:00:00Z`);
  while (rows.length < days) {
    const iso = cursor.toISOString().slice(0, 10);
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !skip.includes(iso)) rows.unshift({ data: iso.split('-').reverse().join('/'), valor: rate });
    cursor = new Date(cursor.getTime() - 86400000);
  }
  return { rows, collectedAt };
}

const read = ({ asOf, captures, baselinePolicy, ...rest }) => projectEconomicImpactReading({
  snapshot: snapshotAt(asOf), asOf, captures, baselinePolicy, shockPp: '1.0000',
  premisesByFacility: { [F1]: PREMISES }, ...rest
});

// Sexta-feira 30/10/2026. A captura das 22:30 UTC do dia só tem até quinta 29/10.
const FRIDAY = '2026-10-30';
const liveShape = [capture({ through: '2026-10-29', collectedAt: '2026-10-30T22:30:00.000Z' })];

test('formato real do SGS: sem a política, o impacto fica indisponível; com ela, calcula com a janela até o último dia publicado e declara a defasagem', () => {
  const exact = read({ asOf: FRIDAY, captures: liveShape });
  assert.equal(exact.calculation.status, 'baseline_unavailable');
  assert.equal(exact.calculation.reason, 'baseline_capture_incomplete');
  assert.equal(exact.baseline, null);
  assert.equal(exact.totals, null, 'ausência de baseline não vira total zero');

  const known = read({ asOf: FRIDAY, captures: liveShape, baselinePolicy: 'latest_known' });
  assert.equal(known.calculation.status, 'calculated');
  assert.equal(known.baseline.window_to, '2026-10-29');
  assert.equal(known.baseline.window_business_days, 21);
  assert.equal(known.baseline.reference_policy, BASELINE_REFERENCE_POLICY);
  assert.equal(known.baseline.reference_lag_business_days, 1);
  assert.equal(known.baseline.annual_di_pct, '13.4246');
  assert.ok(known.limitations.includes('baseline_reference_precedes_as_of'));
  assert.equal(known.as_of, FRIDAY, 'a leitura segue no corte pedido; só a janela do CDI termina antes');
});

test('com o dia já publicado, a política dá o mesmo resultado numérico da janela exata e defasagem zero', () => {
  const sameDay = [capture({ through: FRIDAY, collectedAt: '2026-10-30T23:00:00.000Z' })];
  const exact = read({ asOf: FRIDAY, captures: sameDay });
  const known = read({ asOf: FRIDAY, captures: sameDay, baselinePolicy: 'latest_known' });
  assert.equal(exact.calculation.status, 'calculated');
  assert.equal(known.baseline.window_to, FRIDAY);
  assert.equal(known.baseline.reference_lag_business_days, 0);
  assert.equal(known.limitations.includes('baseline_reference_precedes_as_of'), false);
  assert.deepEqual(known.totals, exact.totals);
  assert.equal(known.baseline.annual_di_pct, exact.baseline.annual_di_pct);
  assert.equal(known.baseline.observation_digest, exact.baseline.observation_digest);
});

test('o número do impacto é o do motor com a mesma taxa: defasar a janela não muda a conta, só declara a data', () => {
  const lagged = read({ asOf: FRIDAY, captures: liveShape, baselinePolicy: 'latest_known' });
  const sameDay = read({ asOf: FRIDAY, captures: [capture({ through: FRIDAY, collectedAt: '2026-10-30T23:00:00.000Z' })], baselinePolicy: 'latest_known' });
  assert.deepEqual(lagged.totals, sameDay.totals, 'série constante: mesma taxa, mesmo total');
  assert.equal(lagged.baseline.observation_digest === sameDay.baseline.observation_digest, false, 'a prova da janela usada é distinta');
});

test('fim de semana: o último dia útil até a data é sexta, então não há defasagem', () => {
  const saturday = '2026-10-31';
  const known = read({ asOf: saturday, captures: [capture({ through: FRIDAY, collectedAt: '2026-10-31T22:30:00.000Z' })], baselinePolicy: 'latest_known' });
  assert.equal(known.calculation.status, 'calculated');
  assert.equal(known.baseline.window_to, FRIDAY);
  assert.equal(known.baseline.reference_lag_business_days, 0);
});

test('segunda-feira com a série até sexta: defasagem de um dia útil', () => {
  const monday = '2026-11-02';
  const known = read({ asOf: monday, captures: [capture({ through: FRIDAY, collectedAt: '2026-11-02T22:30:00.000Z' })], baselinePolicy: 'latest_known' });
  assert.equal(known.calculation.status, 'calculated');
  assert.equal(known.baseline.window_to, FRIDAY);
  assert.equal(known.baseline.reference_lag_business_days, 1);
});

test(`limite de ${BASELINE_MAX_LAG_DAYS} dias corridos: acima disso a linha de base fica indisponível, sem usar taxa velha`, () => {
  const lastKnown = '2026-10-23'; // sexta
  const cap = [capture({ through: lastKnown, collectedAt: '2026-10-28T22:30:00.000Z' })];
  const within = read({ asOf: '2026-10-28', captures: cap, baselinePolicy: 'latest_known' }); // 5 dias corridos
  assert.equal(within.calculation.status, 'calculated');
  assert.equal(within.baseline.reference_lag_business_days, 3);
  const beyond = read({ asOf: '2026-10-29', captures: [capture({ through: lastKnown, collectedAt: '2026-10-29T22:30:00.000Z' })], baselinePolicy: 'latest_known' }); // 6 dias
  assert.equal(beyond.calculation.status, 'baseline_unavailable');
  assert.equal(beyond.baseline, null);
  assert.equal(beyond.totals, null);
});

test('sem look-ahead: captura coletada depois do corte não define a linha de base do corte', () => {
  const late = [capture({ through: FRIDAY, collectedAt: '2026-10-31T09:00:00.000Z' })];
  const known = read({ asOf: FRIDAY, captures: late, baselinePolicy: 'latest_known' });
  assert.equal(known.calculation.status, 'baseline_unavailable');
  assert.equal(known.baseline, null);
});

test('a coleta exibida é a última efetivamente usada na janela do corte', () => {
  const exact = read({ asOf: FRIDAY, captures: liveShape, baselinePolicy: 'latest_known' });
  const future = capture({ through: FRIDAY, collectedAt: '2026-10-31T09:00:00.000Z', rate: '0.060000' });
  const result = read({ asOf: FRIDAY, captures: [...liveShape, future], baselinePolicy: 'latest_known' });
  assert.deepEqual(result.totals, exact.totals);
  assert.equal(result.baseline.collected_at, '2026-10-30T22:30:00.000Z');
  assert.equal(result.baseline.publication_history, 'unknown');
  assert.equal(result.baseline.observation_digest, exact.baseline.observation_digest);
});

test('feriado não declarado dentro da janela continua recusando o cálculo; declarado, calcula', () => {
  const holiday = '2026-10-12'; // segunda-feira, feriado nacional sem observação no SGS
  const cap = [capture({ through: '2026-10-29', collectedAt: '2026-10-30T22:30:00.000Z', skip: [holiday] })];
  const undeclared = read({ asOf: FRIDAY, captures: cap, baselinePolicy: 'latest_known' });
  assert.equal(undeclared.calculation.status, 'baseline_unavailable');
  assert.equal(undeclared.calculation.reason, 'baseline_capture_incomplete');
  const declared = read({ asOf: FRIDAY, captures: cap, baselinePolicy: 'latest_known', holidays: holiday });
  assert.equal(declared.calculation.status, 'calculated');
  assert.equal(declared.baseline.window_to, '2026-10-29');
});

test('data de linha de base fixada por quem chama (o monitor) vale mais que a política', () => {
  const fixed = read({ asOf: FRIDAY, baselineAsOf: '2026-10-29', captures: liveShape, baselinePolicy: 'latest_known' });
  assert.equal(fixed.calculation.status, 'calculated');
  assert.equal(fixed.baseline.window_to, '2026-10-29');
  assert.equal(fixed.baseline.reference_lag_business_days, 0, 'a data foi declarada por quem chama; não há defasagem inferida');
  assert.equal(fixed.limitations.includes('baseline_reference_precedes_as_of'), false);
});

test('sem a política, o resultado não ganha campos novos; política desconhecida é recusada', () => {
  const sameDay = [capture({ through: FRIDAY, collectedAt: '2026-10-30T23:00:00.000Z' })];
  const exact = read({ asOf: FRIDAY, captures: sameDay });
  assert.equal('reference_policy' in exact.baseline, false);
  assert.equal('reference_lag_business_days' in exact.baseline, false);
  const refused = read({ asOf: FRIDAY, captures: sameDay, baselinePolicy: 'qualquer' });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'invalid_baseline_policy');
});

test('latestKnownBaselineDate: sem observação, calendário inválido ou captura recusada devolve null e deixa o motivo para a janela exata', () => {
  const cutoff = `${FRIDAY}T23:59:59.999Z`;
  assert.equal(latestKnownBaselineDate({ captures: [], cutoff, asOf: FRIDAY }), null);
  assert.equal(latestKnownBaselineDate({ captures: liveShape, cutoff, asOf: FRIDAY, holidays: 'não é data' }), null);
  assert.equal(latestKnownBaselineDate({ captures: liveShape, cutoff, asOf: 'ontem' }), null);
  assert.equal(latestKnownBaselineDate({ captures: [{ rows: [{ data: '31/02/2026', valor: '0.05' }], collectedAt: '2026-10-30T22:30:00.000Z' }], cutoff, asOf: FRIDAY }), null);
  assert.deepEqual(latestKnownBaselineDate({ captures: liveShape, cutoff, asOf: FRIDAY }), { date: '2026-10-29', lag_business_days: 1 });
});

test('o mesmo cálculo duas vezes dá o mesmo resultado (determinismo)', () => {
  const first = read({ asOf: FRIDAY, captures: liveShape, baselinePolicy: 'latest_known' });
  const second = read({ asOf: FRIDAY, captures: liveShape, baselinePolicy: 'latest_known' });
  assert.deepEqual(first, second);
});
