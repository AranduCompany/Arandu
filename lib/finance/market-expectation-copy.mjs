// Textos das expectativas de mercado (ARA-50). Sempre diz de quem é a projeção e de quando é a pesquisa; nunca "vai ser".
import { eventDate, eventMonth, eventValue, EVENT_NAME, impactReason } from './economic-event-copy.mjs';

const NBSP = '\u00a0';
const MONTHS_AHEAD = 12;
const yearMonth = (month) => `${eventMonth(`${month}-01`)} de ${month.slice(0, 4)}`;
const addMonths = (month, n) => { const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n; return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`; };
const slash = (date) => date.split('-').reverse().join('/');

/** Dólar esperado é média de um mês: duas casas, como o Focus divulga. */
export const expectedValue = (kind, value) => (kind === 'fx' ? `R$${NBSP}${Number(value).toFixed(2).replace('.', ',')}` : eventValue(kind, value));
export const meetingName = ({ year, number }) => `${number}ª reunião de ${year}`;
export const surveyText = (row, surveyedOn) => `Pesquisa de ${eventDate(surveyedOn)} com ${row.respondents} ${row.respondents === 1 ? 'instituição' : 'instituições'}`;
export const rangeText = (kind, row) => `de ${expectedValue(kind, row.min).replace(' ao ano', '')} a ${expectedValue(kind, row.max).replace(' ao ano', '')}`;

/** Publicado contra o que o mercado esperava dias antes. `undefined` é não lido; null é sem pesquisa para comparar. */
export function resultText(kind, result) {
  if (!result) return null;
  const what = kind === 'ipca' ? `O IPCA de ${eventMonth(`${result.month}-01`)}` : 'A Meta Selic', came = kind === 'ipca' ? 'veio' : 'ficou';
  const expected = expectedValue(kind, result.median);
  if (result.outcome === 'as_expected') return `${what} ${came} igual ao esperado: ${eventValue(kind, result.actual)}.`;
  const gap = result.difference_pp.replace('-', '').replace('.', ',');
  return `${what} ${came} ${gap}${NBSP}p.p. ${result.outcome === 'above' ? 'acima' : 'abaixo'} do esperado (${expected})${result.outside_range ? ', fora do intervalo que as instituições informaram' : ''}.`;
}

/** Os pontos da pesquisa que respondem à pergunta de quem planeja: daqui a um ano e no fim de cada ano. */
export function aheadRows(read) {
  const { survey, surveyed_kind: kind, as_of: asOf } = read;
  if (!survey) return [];
  const row = (label, item) => ({ label, median: item.median, min: item.min, max: item.max, respondents: item.respondents });
  if (kind === 'ipca') return [row('Próximos 12 meses', survey.twelve_months)];
  if (kind === 'fx') {
    const now = asOf.slice(0, 7), wanted = new Set([`${now.slice(0, 4)}-12`, `${Number(now.slice(0, 4)) + 1}-12`, addMonths(now, MONTHS_AHEAD)]);
    return survey.months.filter((item) => item.month >= now && wanted.has(item.month)).map((item) => row(`${yearMonth(item.month)}, média do mês`, item));
  }
  const [next] = survey.meetings, last = (year) => survey.meetings.filter((item) => item.year === year).at(-1);
  const rows = [next, last(next.year), last(next.year + 1)].filter(Boolean);
  return [...new Set(rows)].map((item) => row(item === next ? `Próxima reunião (${meetingName(item)})` : `Fim de ${item.year}`, item));
}

const STATE = Object.freeze({
  unread: 'As expectativas de mercado não puderam ser lidas agora.',
  missing: 'Não há pesquisa divulgada para esta data de corte.',
  stale: 'A última pesquisa é antiga demais para servir de hipótese.'
});
export const surveyState = (state) => STATE[state] ?? null;
export const CDI_NOTE = 'O Focus não pesquisa o CDI. A Meta Selic esperada é uma referência: o Arandu não a converte em CDI nem calcula efeito a partir dela.';
export const EXPECTATION_BOUNDARY = 'São projeções de instituições de mercado, compiladas pelo Banco Central. Não são fato nem previsão do Arandu.';
export const EXPECTATION_HYPOTHESIS = Object.freeze({
  focus_fx_by_month: 'Hipótese: cada parcela de principal vence à mediana esperada para o mês dela, em vez da cotação publicada. Juros em dólar e proteção cambial não entram.',
  focus_ipca_12m: 'Hipótese: a inflação esperada para 12 meses, no lugar da publicada, se mantém até o fim de cada operação.'
});
const REASON = Object.freeze({
  survey_unread: STATE.unread, no_survey: STATE.missing, survey_stale: STATE.stale, cdi_not_surveyed: CDI_NOTE,
  trailing_missing: 'Falta o IPCA publicado de 12 meses seguidos para comparar com o esperado.'
});
export const expectationReason = (code) => REASON[code] ?? impactReason(code);
export const expectationOperationReason = (code) => (code === 'month_without_survey' ? 'há parcela em mês sem projeção na pesquisa' : null);

/** Hipóteses prontas para o formulário de cenários, com a origem no nome: é o nome que fica guardado com o cálculo. */
export function expectationScenarios(read) {
  const { kind, survey, as_of: asOf, survey_state: state } = read;
  if (state !== 'current' || !['fx', 'ipca'].includes(kind)) return null;
  const point = kind === 'ipca' ? survey.twelve_months : survey.months.find((item) => item.month === addMonths(asOf.slice(0, 7), MONTHS_AHEAD));
  if (!point) return null;
  const day = slash(survey.surveyed_on), when = kind === 'ipca' ? '12 meses' : slash(point.month), key = kind === 'ipca' ? 'ipca_annual_pct' : 'rate';
  const text = (value) => String(value).replace(/(\.\d{2}\d*?)0+$/, '$1').replace('.', ',');
  const rows = [['mediana', point.median], ['mínimo', point.min], ['máximo', point.max]].map(([name, value]) => ({ label: `Focus ${day}, ${name} ${when}`, [key]: text(value) }));
  if (kind === 'ipca') {
    if (!read.observed?.trailing) return null;
    rows.unshift({ label: 'IPCA publicado em 12 meses', [key]: text(read.observed.trailing.value) });
  }
  return { rows, about: `${kind === 'ipca' ? 'Inflação esperada para os próximos 12 meses' : `Dólar médio esperado para ${yearMonth(point.month)}`}: mediana, mínimo e máximo da pesquisa Focus de ${eventDate(survey.surveyed_on)}. São projeções de instituições; ao calcular, elas viram hipótese sua.` };
}

/** Uma linha para o painel e para o agente. */
export function expectationHeadline(read) {
  const [first] = read.kind === 'fx' ? aheadRows(read).slice(-1) : aheadRows(read);
  if (!first) return surveyState(read.survey_state) ?? STATE.missing;
  return `${EVENT_NAME[read.surveyed_kind]} esperado, ${first.label.toLowerCase()}: ${expectedValue(read.surveyed_kind, first.median)}, ${rangeText(read.surveyed_kind, first)}`;
}
