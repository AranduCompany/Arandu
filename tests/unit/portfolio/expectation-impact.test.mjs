import test from 'node:test';
import assert from 'node:assert/strict';
import { expectationImpact } from '../../../lib/finance/expectation-impact.mjs';
import { eventImpact } from '../../../lib/finance/economic-events.mjs';

// Parcelas se a mediana do Focus se confirmar (ARA-50). Os valores esperados são contas à mão, não saída do motor.
const AS_OF = '2026-12-24';
const event = { kind: 'fx', state: 'steady', before: { date: '2026-11-23', value: '5.4000' }, after: { date: '2026-12-23', value: '5.5000' } };
const op = (id) => ({ facility_id: id, name: id, outstanding: '100000.00', currency: 'USD' });
const months = (entries) => Object.entries(entries).map(([month, median]) => ({ month, median, min: median, max: median, respondents: 100 }));
const survey = { surveyed_on: '2026-12-18', months: months({ '2027-03': '5.5848', '2027-06': '5.5500', '2027-12': '5.4000' }) };
const flows = (...cashflows) => ({ status: 'available', reasons: [], cashflows: cashflows.map(([due_on, principal]) => ({ due_on, principal })) });
const run = (extra) => expectationImpact({ event, exposure: { direct: [op('a')], related: [] }, snapshot: null, asOf: AS_OF, cutoff: `${AS_OF}T12:00:00Z`, survey, ...extra });

test('dólar: cada parcela vai à mediana do mês em que vence', () => {
  const impact = run({ fxCashflows: new Map([['a', flows(['2027-03-15', '10000.00'], ['2027-06-15', '20000.00'], ['2027-12-15', '5000.00'], ['2028-03-15', '65000.00'])]]) });
  assert.equal(impact.status, 'calculated');
  assert.equal(impact.stock, null, 'a mediana é de um mês futuro; o saldo de hoje não é convertido por ela');
  assert.deepEqual(impact.operations[0].dues, [
    { due_on: '2027-03-15', delta: '848.00', rate: '5.5848' }, { due_on: '2027-06-15', delta: '1000.00', rate: '5.5500' }, { due_on: '2027-12-15', delta: '-500.00', rate: '5.4000' }]);
  assert.deepEqual(impact.flow, { delta: '1348.00', operations: 1, horizon_months: 12 }, '848 + 1.000 − 500; a parcela de 2028 está fora dos 12 meses');
  assert.equal(impact.hypothesis, 'focus_fx_by_month');
});

test('dólar: mês sem projeção tira a operação do cálculo em vez de usar outro mês', () => {
  const impact = run({ exposure: { direct: [op('a'), op('b'), op('c')], related: [] }, fxCashflows: new Map([['a', flows(['2027-06-15', '20000.00'])], ['b', flows(['2027-06-15', '20000.00'], ['2027-07-15', '1.00'])], ['c', { status: 'unavailable', cashflows: [] }]]) });
  assert.deepEqual(impact.operations.map((row) => [row.facility_id, row.flow, row.reason]), [['a', '1000.00', null], ['b', null, 'month_without_survey'], ['c', null, 'schedule_unavailable']]);
  assert.deepEqual([impact.flow.delta, impact.flow.operations, impact.incomplete], ['1000.00', 1, 2]);
  const far = run({ fxCashflows: new Map([['a', flows(['2028-06-15', '20000.00'])]]) });
  assert.deepEqual([far.status, far.operations[0].reason], ['not_calculated', 'no_principal_in_horizon']);
});

test('sem pesquisa, com pesquisa velha, sem fato ou sem operação não há número', () => {
  const reason = (extra) => { const impact = run({ fxCashflows: new Map([['a', flows(['2027-06-15', '20000.00'])]]), ...extra }); assert.equal(impact.flow, null); assert.equal(impact.stock, null); return impact.reason; };
  assert.equal(reason({ survey: undefined }), 'survey_unread');
  assert.equal(reason({ survey: null }), 'no_survey');
  assert.equal(reason({ survey: { ...survey, surveyed_on: '2026-11-20' } }), 'survey_stale');
  assert.equal(reason({ exposure: { direct: [], related: [] } }), 'no_exposure');
  assert.equal(reason({ event: { ...event, state: 'stale' } }), 'stale_reading');
  assert.equal(reason({ event: { ...event, after: null, state: 'unavailable' } }), 'no_reading');
  assert.equal(reason({ event: { ...event, kind: 'cdi' } }), 'cdi_not_surveyed');
  assert.equal(reason({ event: { ...event, kind: 'selic' } }), 'selic_without_engine');
});

test('IPCA: é a conta do acontecimento, com a mediana no lugar do acumulado de agora', () => {
  const ipca = { kind: 'ipca', state: 'steady', after: { date: '2026-11-01', value: '0.36' }, trailing: { after: { value: '4.6400', from: '2025-12', through: '2026-11' }, before: null } };
  const twelve = { surveyed_on: '2026-12-18', twelve_months: { median: '5.5211', min: '3.4372', max: '6.7180', respondents: 140 } };
  const snapshot = { organization_id: 'o', legal_entity_id: 'e', as_of: AS_OF, cutoff: `${AS_OF}T12:00:00Z`, exposures: [] };
  const impact = run({ event: ipca, survey: twelve, snapshot, exposure: { direct: [op('a')], related: [] } });
  const direct = eventImpact({ event: { ...ipca, state: 'changed', trailing: { before: ipca.trailing.after, after: { value: '5.5211' } } }, exposure: { direct: [op('a')], related: [] }, snapshot, asOf: AS_OF, cutoff: snapshot.cutoff });
  assert.deepEqual(impact, direct, 'sem operação calculável, a recusa é a do motor');
  assert.equal(run({ event: { ...ipca, trailing: { after: null, before: null } }, survey: twelve }).reason, 'trailing_missing');
});
