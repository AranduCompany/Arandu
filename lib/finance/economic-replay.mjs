// Replay histórico do CDI (historical-cdi-replay-v1, ARA-58 Frente 2).
//
// Mostra o ciclo do Arandu com um evento que de fato aconteceu, sem fingir que aconteceu agora. Quatro camadas que
// nunca se misturam:
//   1. Evento observado (histórico): o CDI publicado pelo Banco Central (SGS 12) em duas datas passadas, consultado na
//      hora e anualizado pelo MESMO método da linha de base dos Cenários (observedBaseline: janela de 21 datas
//      publicadas, capitalizada a 252). Nada é gravado: não vira captura do monitor nem evento material.
//   2. Cenário declarado: a variação entre as duas datas, aplicada como choque paralelo à dívida registrada hoje,
//      somente quando a pessoa pede.
//   3. Resultado simulado: a leitura do motor de impacto já existente, com o CDI observado hoje como base.
//   4. Resultado realizado: nenhum. Replay não gera pagamento, juros pagos nem benefício.
//
// As datas do catálogo são escolhidas; as taxas nunca são escritas aqui: vêm da série oficial a cada consulta.
import { normalizeSgsDi } from './bcb-sgs-di.mjs';
import { observedBaseline } from './economic-impact-read.mjs';

export const REPLAY_METHODOLOGY = 'historical-cdi-replay-v1';
export const REPLAY_WINDOW = 21;
/** Dias corridos pedidos ao SGS antes de cada data: cobrem 21 datas publicadas mesmo com feriados. */
export const REPLAY_FETCH_DAYS = 45;
/** Defasagem máxima entre a data pedida e a última data publicada na janela (fim de semana e feriado). */
const MAX_LAG_DAYS = 6;

export const HISTORICAL_EPISODES = Object.freeze([
  { key: 'alta-2021-2022', title: 'Ciclo de alta de 2021–2022', from: '2021-03-01', to: '2022-09-30' },
  { key: 'queda-2023-2024', title: 'Ciclo de queda de 2023–2024', from: '2023-07-31', to: '2024-06-28' },
  { key: 'alta-2024-2025', title: 'Ciclo de alta de 2024–2025', from: '2024-09-17', to: '2025-07-31' }
]);

export const episodeOf = (key) => HISTORICAL_EPISODES.find((episode) => episode.key === key) ?? null;

const DAY = 86400000;
const shift = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** Intervalo pedido ao SGS para a janela que termina em `date`. */
export const fetchRangeFor = (date) => ({ from: shift(date, -REPLAY_FETCH_DAYS), through: date });

const units = (text) => {
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const value = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'));
  return negative ? -value : value;
};
const ppText = (value) => {
  const abs = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${abs / 10000n}.${String(abs % 10000n).padStart(4, '0')}`;
};
const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });

/**
 * CDI anualizado na janela das 21 últimas datas publicadas até `date`, a partir das linhas brutas do SGS 12.
 * A janela é a das datas que a própria série publicou (dias úteis passados); nenhum feriado é presumido.
 */
export function historicalCdiAt({ rows, collectedAt, date }) {
  let observations;
  try {
    ({ observations } = normalizeSgsDi(rows, { collectedAt, asOf: collectedAt.slice(0, 10) }));
  } catch {
    return fail('series_invalid');
  }
  const until = observations.filter((row) => row.date <= date);
  if (until.length < REPLAY_WINDOW) return fail('window_incomplete', { published: until.length });
  const days = until.slice(-REPLAY_WINDOW).map((row) => row.date);
  if (Date.parse(date) - Date.parse(days.at(-1)) > MAX_LAG_DAYS * DAY) return fail('window_stale');
  const baseline = observedBaseline({ captures: [{ collectedAt, rows }], cutoff: collectedAt, expected: { ok: true, days, from: days[0], to: days.at(-1) } });
  if (!baseline.ok) return fail(baseline.reason);
  return { ok: true, date: days.at(-1), window_from: baseline.window_from, window_to: baseline.window_to,
    annual_di_pct: baseline.annual_di_pct, method: baseline.method, observation_digest: baseline.observation_digest };
}

/**
 * Evento histórico observado: CDI nas duas pontas do episódio e a variação, pronta para ser declarada como choque.
 * `start`/`end`: linhas brutas do SGS 12 de cada ponta, com o instante da consulta e a URL de origem.
 */
export function replayEvent({ episode, start, end }) {
  if (!episode) return fail('episode_unknown');
  const a = historicalCdiAt({ rows: start?.rows, collectedAt: start?.collectedAt, date: episode.from });
  if (!a.ok) return fail(a.reason, { side: 'start' });
  const b = historicalCdiAt({ rows: end?.rows, collectedAt: end?.collectedAt, date: episode.to });
  if (!b.ok) return fail(b.reason, { side: 'end' });
  const shock = units(b.annual_di_pct) - units(a.annual_di_pct);
  return {
    ok: true,
    methodology: REPLAY_METHODOLOGY,
    layer: 'historical_observed',
    episode: { key: episode.key, title: episode.title },
    start: a,
    end: b,
    shock_pp: ppText(shock),
    direction: shock > 0n ? 'up' : shock < 0n ? 'down' : 'flat',
    source: 'Banco Central do Brasil, SGS 12',
    consulted_at: [start.collectedAt, end.collectedAt].sort().at(-1),
    origin_urls: [start.origin_url, end.origin_url].filter(Boolean),
    realized: null,
    boundaries: [
      'Evento observado no passado, consultado agora na série oficial; não é captura do monitor nem evento material registrado.',
      'Aplicar a variação à dívida de hoje é um cenário declarado; o resultado é simulado e não é previsão.',
      'Replay não gera resultado realizado: nenhum pagamento, juro pago ou benefício.'
    ]
  };
}
