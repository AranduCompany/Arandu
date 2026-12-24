// Expectativas de mercado do Focus (ARA-50): o que bancos, gestoras e consultorias projetam, compilado pelo Banco Central.
//
// Catálogo fechado, conferido em dadosabertos.bcb.gov.br/dataset/expectativas-mercado e na documentação da API Olinda:
//   * dólar: mediana mensal da cotação média do mês (R$ por US$). O valor de dezembro é o que o Focus divulga como o do ano;
//   * IPCA: mediana do acumulado nos próximos 12 meses, suavizada, e a mediana mensal da competência já publicada;
//   * Meta Selic: mediana por reunião do Copom.
//   * CDI: o Focus não pesquisa. A Selic esperada não vira CDI esperado.
//
// Regras:
//   * Expectativa é opinião de terceiros numa data. Não é fato, não é previsão do Arandu e não entra em cálculo sem ser
//     apresentada como hipótese.
//   * A estatística é diária, mas só é divulgada no primeiro dia útil da semana, com dados até a sexta anterior. No corte D
//     só vale a pesquisa que já tinha sido divulgada em D (sem look-ahead).
//   * O resultado publicado é comparado com a última pesquisa anterior a ele, nunca com uma posterior.
//   * Base de cálculo 0 (projeções informadas nos 30 dias anteriores), a mesma do relatório Focus.
import { nationalBankHolidaysBetween } from './brazil-bank-holidays.mjs';
import { readSgsJson } from './bcb-sgs-transport.mjs';

export const FOCUS_METHODOLOGY = 'market-expectations-v1';
export const FOCUS_SOURCE = Object.freeze({ name: 'Focus, Banco Central do Brasil', page: 'https://dadosabertos.bcb.gov.br/dataset/expectativas-mercado', license: 'Open Data Commons Open Database License (ODbL)' });
export const FOCUS_KINDS = Object.freeze(['fx', 'ipca', 'selic']);
/** Pesquisa mais velha que isto na data de corte não descreve mais o que o mercado espera. */
export const SURVEY_MAX_AGE_DAYS = 21;

const BASE = 'https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LOOKBACK_DAYS = 28;
const BOUNDS = Object.freeze({ fx: [1, 20], ipca: [-10, 100], selic: [0, 100] });
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const age = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const real = (date) => typeof date === 'string' && DAY.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && shift(date, 0) === date;

/** Última data de pesquisa já divulgada no dia `asOf`: a sexta anterior ao último primeiro-dia-útil-da-semana. */
export function publishedThrough(asOf) {
  if (!real(asOf)) throw new Error('Data de corte inválida.');
  const monday = shift(asOf, -((new Date(`${asOf}T00:00:00Z`).getUTCDay() + 6) % 7));
  const closed = new Set(nationalBankHolidaysBetween(monday, shift(monday, 4)));
  let release = monday;
  while (closed.has(release)) release = shift(release, 1);
  return shift(monday, asOf >= release ? -3 : -10);
}

const quoted = (text) => `'${text}'`;
function urlOf(resource, filters, order, top) {
  const url = new URL(BASE + resource);
  url.search = Object.entries({ $filter: filters.join(' and '), $orderby: order, $top: String(top), $format: 'json' }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return url;
}

function point(kind, row) {
  const [low, high] = BOUNDS[kind];
  const read = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high ? value.toFixed(4) : null);
  const [median, min, max] = [read(row.Mediana), read(row.Minimo), read(row.Maximo)];
  const respondents = row.numeroRespondentes;
  if ([median, min, max].includes(null) || Number(min) > Number(median) || Number(median) > Number(max) || !Number.isSafeInteger(respondents) || respondents < 1) throw new Error('O Focus retornou estatística inválida.');
  return { median, min, max, respondents };
}

/** Linhas da pesquisa mais recente até `through`. Linha de outro indicador, base ou data recusa a resposta inteira. */
function latest(rows, { kind, indicator, through }) {
  if (!Array.isArray(rows?.value)) throw new Error('O Focus retornou um formato inesperado.');
  for (const row of rows.value) {
    if (row?.Indicador !== indicator || row.baseCalculo !== 0 || !real(row.Data) || row.Data > through) throw new Error('O Focus retornou linhas fora do pedido.');
  }
  const surveyed = rows.value.map((row) => row.Data).sort().at(-1);
  return surveyed ? { surveyed_on: surveyed, rows: rows.value.filter((row) => row.Data === surveyed).map((row) => ({ row, ...point(kind, row) })) } : null;
}

const MONTH = /^(0[1-9]|1[0-2])\/(\d{4})$/;
const MEETING = /^R(\d{1,2})\/(\d{4})$/;
const monthOf = (text) => { const m = MONTH.exec(text); if (!m) throw new Error('O Focus retornou uma referência inválida.'); return `${m[2]}-${m[1]}`; };
const meetingOf = (text) => { const m = MEETING.exec(text); if (!m || Number(m[1]) < 1 || Number(m[1]) > 8) throw new Error('O Focus retornou uma referência inválida.'); return { year: Number(m[2]), number: Number(m[1]) }; };
const strip = ({ row, ...rest }) => rest;
const unique = (rows, key) => { if (new Set(rows.map(key)).size !== rows.length) throw new Error('O Focus retornou referências repetidas.'); return rows; };

const ask = (url, fetcher) => readSgsJson(url, { fetcher, unavailableMessage: 'Consulta às expectativas de mercado indisponível.' });
const during = (through) => [`Data le ${quoted(through)}`, `Data ge ${quoted(shift(through, -LOOKBACK_DAYS))}`, 'baseCalculo eq 0'];

async function monthly(kind, indicator, through, fetcher, extra = [], top = 40) {
  const found = latest(await ask(urlOf('ExpectativaMercadoMensais', [`Indicador eq ${quoted(indicator)}`, ...extra, ...during(through)], 'Data desc', top), fetcher), { kind, indicator, through });
  return found && { surveyed_on: found.surveyed_on, months: unique(found.rows.map((r) => ({ month: monthOf(r.row.DataReferencia), ...strip(r) })), (r) => r.month).sort((a, b) => a.month.localeCompare(b.month)) };
}
async function meetings(through, fetcher) {
  const found = latest(await ask(urlOf('ExpectativasMercadoSelic', [`Indicador eq ${quoted('Selic')}`, ...during(through)], 'Data desc', 40), fetcher), { kind: 'selic', indicator: 'Selic', through });
  return found && { surveyed_on: found.surveyed_on, meetings: unique(found.rows.map((r) => ({ ...meetingOf(r.row.Reuniao), ...strip(r) })), (r) => `${r.year}/${r.number}`).sort((a, b) => a.year - b.year || a.number - b.number) };
}

/** O que o mercado espera daqui para a frente, na pesquisa mais recente já divulgada no corte. Sem pesquisa, null. */
export async function expectedAhead(kind, { asOf, fetcher = fetch }) {
  const through = publishedThrough(asOf);
  if (kind === 'fx') return monthly('fx', 'Câmbio', through, fetcher);
  if (kind === 'selic') return meetings(through, fetcher);
  const found = latest(await ask(urlOf('ExpectativasMercadoInflacao12Meses', [`Indicador eq ${quoted('IPCA')}`, `Suavizada eq ${quoted('S')}`, ...during(through)], 'Data desc', 1), fetcher), { kind: 'ipca', indicator: 'IPCA', through });
  if (found && found.rows[0].row.Suavizada !== 'S') throw new Error('O Focus retornou linhas fora do pedido.');
  return found && { surveyed_on: found.surveyed_on, twelve_months: strip(found.rows[0]) };
}

/**
 * O que o mercado esperava para o resultado que saiu: a última pesquisa antes dele. No IPCA, a competência some da pesquisa na
 * véspera da divulgação; na Selic, a próxima reunião da última pesquisa anterior à nova taxa é a que decidiu.
 */
export async function expectedBefore(event, { asOf, fetcher = fetch }) {
  if (!event.after || !['ipca', 'selic'].includes(event.kind)) return null;
  const published = publishedThrough(asOf);
  if (event.kind === 'ipca') {
    const month = event.after.date.slice(0, 7), found = await monthly('ipca', 'IPCA', published, fetcher, [`DataReferencia eq ${quoted(month.split('-').reverse().join('/'))}`], 1);
    if (found && found.months[0].month !== month) throw new Error('O Focus retornou linhas fora do pedido.');
    return found && { surveyed_on: found.surveyed_on, month, ...found.months[0] };
  }
  if (event.state !== 'changed' || !event.before) return null;
  const eve = shift(event.since, -1), found = await meetings(eve < published ? eve : published, fetcher);
  return found && { surveyed_on: found.surveyed_on, ...found.meetings[0] };
}

/** Publicado contra esperado, na precisão com que o resultado é publicado. Diferença em pontos percentuais. */
export function againstExpected(event, expected) {
  if (!expected || !event.after) return null;
  const hundredths = (text) => Math.round(Number(text) * 100);
  const gap = hundredths(event.after.value) - hundredths(expected.median);
  return { ...expected, actual: event.after.value, difference_pp: (gap / 100).toFixed(2), outcome: gap === 0 ? 'as_expected' : gap > 0 ? 'above' : 'below', outside_range: Number(event.after.value) > Number(expected.max) || Number(event.after.value) < Number(expected.min) };
}

export const surveyIsCurrent = (surveyedOn, asOf) => age(surveyedOn, asOf) <= SURVEY_MAX_AGE_DAYS;
