import test from 'node:test';
import assert from 'node:assert/strict';
import { aheadRows, expectationReason, expectationScenarios, resultText } from '../../../lib/finance/market-expectation-copy.mjs';
import { economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';

// Textos das expectativas (ARA-50): de quem é, de quando é, e hipóteses que o formulário de cenários aceita como estão.
const tools = economicAgentTools({ token: 't', organizationId: 'o', entityId: 'e', entityLabel: 'E', asOf: '2026-12-24', declared: null });
const accepted = async (kind, scenarios) => (await tools[`compare_${kind}_scenarios`].schema.validate({ scenarios })).success;
const plain = (text) => text.replaceAll('\u00a0', ' ');
const point = (median, min, max, respondents = 120) => ({ median, min, max, respondents });
const fx = { kind: 'fx', surveyed_kind: 'fx', as_of: '2026-12-24', survey_state: 'current', observed: { value: '5.5000', trailing: null },
  survey: { surveyed_on: '2026-12-18', months: [['2026-11', '5.6'], ['2026-12', '5.68'], ['2027-06', '5.5848'], ['2027-12', '5.55'], ['2028-12', '5.6']].map(([month, median]) => ({ month, ...point(median, '4.80', '6.42') })) } };
const ipca = { ...fx, kind: 'ipca', surveyed_kind: 'ipca', observed: { value: '0.36', trailing: { value: '4.64' } }, survey: { surveyed_on: '2026-12-18', twelve_months: point('5.5211', '3.4372', '6.7180', 140) } };

test('resultado: acima, abaixo, igual e fora do intervalo, na precisão publicada', () => {
  const result = { month: '2026-10', median: '0.2640', actual: '0.14', difference_pp: '-0.12', outcome: 'below', outside_range: true };
  assert.equal(plain(resultText('ipca', result)), 'O IPCA de outubro veio 0,12 p.p. abaixo do esperado (0,26%), fora do intervalo que as instituições informaram.');
  assert.match(plain(resultText('ipca', { ...result, outcome: 'above', difference_pp: '0.12', outside_range: false })), /0,12 p\.p\. acima do esperado \(0,26%\)\.$/);
  assert.match(plain(resultText('selic', { median: '13.75', actual: '13.75', difference_pp: '0.00', outcome: 'as_expected' })), /^A Meta Selic ficou igual ao esperado: 13,75%/);
  assert.equal(resultText('fx', null), null);
});

test('à frente: fim deste ano, fim do próximo e as reuniões que importam, sem mês que já passou', () => {
  assert.deepEqual(aheadRows(fx).map((row) => row.label), ['dezembro de 2026, média do mês', 'dezembro de 2027, média do mês']);
  const meetings = [[2027, 1, '13.75'], [2027, 8, '12.25'], [2028, 1, '12.00'], [2028, 8, '10.5']].map(([year, number, median]) => ({ year, number, ...point(median, '9', '15') }));
  assert.deepEqual(aheadRows({ ...fx, kind: 'cdi', surveyed_kind: 'selic', survey: { surveyed_on: '2026-12-18', meetings } }).map((row) => row.label), ['Próxima reunião (1ª reunião de 2027)', 'Fim de 2027', 'Fim de 2028']);
  assert.deepEqual(aheadRows({ ...fx, survey: null }), []);
});

test('hipóteses prontas: o motor de cenários aceita, o nome guarda a origem e a base do IPCA é o publicado', async () => {
  for (const read of [fx, ipca]) {
    const { rows, about } = expectationScenarios(read);
    assert.equal(await accepted(read.kind, rows), true, JSON.stringify(rows));
    assert.match(about, /pesquisa Focus de/);
  }
  assert.deepEqual(expectationScenarios(fx).rows, [{ label: 'Focus 18/12/2026, mediana 12/2027', rate: '5,55' }, { label: 'Focus 18/12/2026, mínimo 12/2027', rate: '4,80' }, { label: 'Focus 18/12/2026, máximo 12/2027', rate: '6,42' }]);
  assert.deepEqual(expectationScenarios(ipca).rows[0], { label: 'IPCA publicado em 12 meses', ipca_annual_pct: '4,64' });
  for (const read of [{ ...fx, survey_state: 'stale' }, { ...fx, kind: 'selic' }, { ...ipca, observed: { value: '0.36', trailing: null } }, { ...fx, survey: { ...fx.survey, months: fx.survey.months.slice(0, 2) } }]) assert.equal(expectationScenarios(read), null);
});

test('todo motivo de não cálculo tem frase, sem código na tela', () => {
  for (const code of ['survey_unread', 'no_survey', 'survey_stale', 'cdi_not_surveyed', 'trailing_missing', 'no_exposure', 'stale_reading', 'no_reading', 'selic_without_engine', 'engine_refused']) {
    assert.ok(expectationReason(code)?.length > 10, code);
    assert.doesNotMatch(expectationReason(code), /_/, code);
  }
});
