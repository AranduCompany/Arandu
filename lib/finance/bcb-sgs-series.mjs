// Séries oficiais do Banco Central (SGS) para a fonte point-in-time do Economic Digital Twin (ARA-24).
//
// Catálogo fechado: só entram séries com código, unidade, periodicidade e licença conferidos na
// página oficial de dados abertos do BCB (dadosabertos.bcb.gov.br). O CDI diário (SGS 12) continua
// em bcb-sgs-di.mjs, porque alimenta o motor de acumulação; aqui o valor é preservado como texto
// decimal exatamente como publicado, sem conversão de unidade.
//
// Regras:
//   * Nada é presumido: série fora do catálogo, valor fora do formato ou data futura recusam.
//   * Conhecimento no corte = capturas coletadas até o corte. Uma consulta feita hoje não
//     estabelece o que a fonte publicava numa data passada (sem look-ahead).
//   * Capturas diferentes com valores diferentes para a mesma data ficam visíveis como revisão.
//   * Observação mais velha que a tolerância da série é rotulada como desatualizada; sem
//     observação conhecida, o estado é indisponível, nunca zero.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LICENSE = 'Open Data Commons Open Database License (ODbL)';

const SGS_IPCA = Object.freeze({
  433: Object.freeze({
    id: 433,
    name: 'Índice nacional de preços ao consumidor-amplo (IPCA) - variação mensal',
    unit: 'percentual ao mês (variação mensal, competência no dia 01)',
    frequency: 'monthly',
    value: /^-?\d{1,2}(?:\.\d{1,4})?$/,
    // IBGE divulga a competência até cerca do dia 10 do mês seguinte: a última competência
    // (dia 01) tem até ~71 dias na véspera da divulgação seguinte.
    max_age_days: 75,
    license: LICENSE,
    page: 'https://www3.bcb.gov.br/sgspub/consultarvalores/consultarValoresSeries.do?method=consultarSeries&series=433'
  })
});


export const SGS_SERIES = Object.freeze({
  11: Object.freeze({
    id: 11,
    name: 'Taxa de juros - Selic',
    unit: 'percentual ao dia',
    frequency: 'daily',
    value: /^\d{1,3}(?:\.\d{1,8})?$/,
    max_age_days: 5,
    license: LICENSE,
    page: 'https://dadosabertos.bcb.gov.br/dataset/11-taxa-de-juros---selic'
  }),
  432: Object.freeze({
    id: 432,
    name: 'Taxa de juros - Meta Selic definida pelo Copom',
    unit: 'percentual ao ano',
    frequency: 'daily',
    value: /^\d{1,3}(?:\.\d{1,4})?$/,
    max_age_days: 5,
    license: LICENSE,
    page: 'https://dadosabertos.bcb.gov.br/dataset/432-taxa-de-juros---meta-selic-definida-pelo-copom'
  }),
  1: Object.freeze({
    id: 1,
    name: 'Taxa de câmbio - Livre - Dólar americano (venda) - diário',
    unit: 'R$ por US$',
    frequency: 'daily',
    value: /^\d{1,3}\.\d{1,6}$/,
    max_age_days: 5,
    license: LICENSE,
    page: 'https://dadosabertos.bcb.gov.br/dataset/1-taxa-de-cambio---livre---dolar-americano-venda---diario'
  }),
  ...SGS_IPCA
});

export const SGS_SERIES_IDS = Object.freeze(Object.keys(SGS_SERIES).map(Number).sort((a, b) => a - b));


const validDate = (value) => {
  if (typeof value !== 'string' || !DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

function utcInstant(value) {
  const date = new Date(value);
  if (typeof value !== 'string' || !Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new Error('Informe um instante UTC canônico.');
  }
  return value;
}

export function seriesDefinition(seriesId, { extended = false } = {}) {
  const definition = Number.isInteger(seriesId) ? SGS_SERIES[seriesId] : undefined;
  if (!definition) throw new Error('Série fora do catálogo verificado.');
  return definition;
}

function describe(definition) {
  const { value, ...rest } = definition;
  return { ...rest, source: `Banco Central do Brasil, SGS ${definition.id}` };
}

/**
 * Normaliza a resposta JSON do SGS ({data: 'DD/MM/AAAA', valor: '...'}) de uma série do catálogo.
 * O valor é mantido como texto decimal publicado; zeros à direita são preservados.
 */
export function normalizeSgsSeries(seriesId, rows, { collectedAt, asOf, extended = false } = {}) {
  const definition = seriesDefinition(seriesId, { extended });
  const timestamp = typeof collectedAt === 'string' ? new Date(collectedAt) : null;
  if (!validDate(asOf) || !timestamp || !Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== collectedAt || collectedAt.slice(0, 10) > asOf) {
    throw new Error('Informe a referência e um horário de coleta UTC conhecido até essa data.');
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 15000) throw new Error('Série SGS vazia ou fora do limite.');
  const seen = new Set();
  const observations = rows.map((row) => {
    const parts = typeof row?.data === 'string' && /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row.data);
    const date = parts && [parts[3], parts[2], parts[1]].join('-');
    if (!validDate(date) || date > collectedAt.slice(0, 10) || seen.has(date)) throw new Error('Data SGS inválida, futura ou duplicada.');
    if (seriesId === 433 && !date.endsWith('-01')) throw new Error('Competência do IPCA fora do padrão mensal.');
    seen.add(date);
    if (typeof row.valor !== 'string' || !definition.value.test(row.valor)) throw new Error('Valor SGS inválido ou com precisão não suportada.');
    return { date, value: row.valor };
  }).sort((a, b) => a.date.localeCompare(b.date));
  return { series: describe(definition), observations, collected_at: collectedAt, as_of: asOf, publication_at: null };
}

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// A janela explicita datas não observadas sem presumir feriados ou atraso de publicação.
function historyInWindow({ byDate, window, definition }) {
  const observations = [...byDate.keys()].sort().map(date => {
    const versions = byDate.get(date);
    const observedAt = [...versions.keys()].sort().at(-1);
    const capture = versions.get(observedAt);
    return {
      date, value: capture.value, observed_at: observedAt,
      origin_url: capture.origin_url, capture_hash: capture.content_hash,
      revised: new Set([...versions.values()].map(version => version.value)).size > 1
    };
  });
  const unobserved = [];
  const day = new Date(window.from + 'T00:00:00Z');
  for (; day.toISOString().slice(0, 10) <= window.through; day.setUTCDate(day.getUTCDate() + 1)) {
    const candidate = definition.frequency === 'monthly' ? day.getUTCDate() === 1 : day.getUTCDay() % 6 !== 0;
    const date = day.toISOString().slice(0, 10);
    if (candidate && !byDate.has(date)) unobserved.push(date);
  }
  return {
    methodology: 'sgs-capture-window-v1',
    window: { from: window.from, through: window.through },
    publication_history: 'unknown',
    observations,
    unobserved_dates: unobserved,
    unobserved_basis: definition.frequency === 'monthly' ? 'month_start' : 'weekday_without_holiday_adjustment'
  };
}

/**
 * Última observação conhecida no corte, a partir de capturas com instante de coleta.
 * Retorna estado `current`, `stale` ou `unavailable`, a idade em dias corridos e as revisões
 * vistas entre capturas para a data apresentada.
 */
export function latestKnownObservation({ seriesId, captures, cutoff, window }) {
  const definition = seriesDefinition(seriesId);
  utcInstant(cutoff);
  const cutoffDay = cutoff.slice(0, 10);
  if (window && (!validDate(window.from) || !validDate(window.through) || window.from > window.through ||
      window.through > cutoffDay || daysBetween(window.from, window.through) > 366)) {
    throw new Error('Janela SGS inválida.');
  }
  const byDate = new Map();
  let ignoredAfterCutoff = 0;
  for (const capture of captures ?? []) {
    const collectedAt = utcInstant(capture?.collectedAt);
    if (collectedAt > cutoff) {
      ignoredAfterCutoff += 1;
      continue;
    }
    const report = normalizeSgsSeries(seriesId, capture.rows, { collectedAt, asOf: cutoffDay });
    for (const { date, value } of report.observations) {
      if (window && (date < window.from || date > window.through)) continue;
      if (!byDate.has(date)) byDate.set(date, new Map());
      const versions = byDate.get(date);
      const previous = versions.get(collectedAt);
      if (previous && previous.value !== value) throw new Error('Capturas SGS conflitantes no mesmo instante.');
      // Entre capturas equivalentes no mesmo instante, escolhe a menor identidade estável.
      if (!previous || (capture.content_hash ?? '') < (previous.content_hash ?? '')) {
        versions.set(collectedAt, { value, content_hash: capture.content_hash ?? null, origin_url: capture.origin_url ?? null });
      }
    }
  }
  const base = { series: describe(definition), cutoff, captures_after_cutoff_ignored: ignoredAfterCutoff };
  if (window) base.history = historyInWindow({ byDate, window, definition });
  if (byDate.size === 0) {
    return { ...base, status: 'unavailable', reason: 'no_capture_known_at_cutoff', observation: null };
  }
  const date = [...byDate.keys()].sort().at(-1);
  const versions = byDate.get(date);
  const ordered = [...versions.keys()].sort();
  const observedAt = ordered.at(-1);
  const distinct = new Set([...versions.values()].map(version => version.value));
  const age = daysBetween(date, cutoffDay);
  return {
    ...base,
    status: age > definition.max_age_days ? 'stale' : 'current',
    reason: age > definition.max_age_days ? 'observation_older_than_tolerance' : null,
    observation: { date, value: versions.get(observedAt).value, unit: definition.unit, observed_at: observedAt },
    age_days: age,
    max_age_days: definition.max_age_days,
    revision: {
      captures: ordered.length,
      revised: distinct.size > 1,
      versions: ordered.map((at) => ({ observed_at: at, value: versions.get(at).value }))
    }
  };
}

/**
 * Consulta uma série do catálogo no SGS. Retorna as linhas brutas com o instante de coleta,
 * para o replay point-in-time (latestKnownObservation).
 */
export async function fetchSgsSeriesRows({ seriesId, from, through }, { fetcher = fetch, now = () => new Date(), extended = false } = {}) {
  seriesDefinition(seriesId, { extended });
  const requestedAt = now().toISOString();
  if (!validDate(from) || !validDate(through) || from > through || through > requestedAt.slice(0, 10) ||
      Date.parse(through) - Date.parse(from) > 366 * 86400000) {
    throw new Error('Informe um intervalo válido de até 367 dias corridos, até a data atual em UTC.');
  }
  const dmy = (date) => date.split('-').reverse().join('/');
  const url = new URL(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${seriesId}/dados`);
  url.search = new URLSearchParams({ formato: 'json', dataInicial: dmy(from), dataFinal: dmy(through) });
  const response = await fetcher(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.body) throw new Error('Consulta à série oficial indisponível.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 100000) {
        await reader.cancel();
        throw new Error('Resposta do SGS acima do limite esperado.');
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    raw += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  const collectedAt = now().toISOString();
  const rows = JSON.parse(raw);
  const report = normalizeSgsSeries(seriesId, rows, { collectedAt, asOf: collectedAt.slice(0, 10), extended });
  if (report.observations.some((row) => row.date < from || row.date > through)) {
    throw new Error('O SGS retornou observações fora do intervalo solicitado.');
  }
  return { rows, collectedAt, origin_url: url.href };
}
