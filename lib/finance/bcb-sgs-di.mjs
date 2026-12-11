const validDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
// SGS 12 reports daily DI percent. The indexed simulator expects daily fractions.
export function normalizeSgsDi(rows, { collectedAt, asOf } = {}) {
  const timestamp = typeof collectedAt === 'string' ? new Date(collectedAt) : null;
  if (!validDate(asOf) || !timestamp || !Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== collectedAt || timestamp.toISOString().slice(0, 10) > asOf) {
    throw Error('Informe a referência e um horário de coleta UTC conhecido até essa data.');
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 15000) throw Error('Série SGS vazia ou fora do limite.');
  const seen = new Set();
  const observations = rows.map(row => {
    const parts = typeof row?.data === 'string' && /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row.data);
    const date = parts && [parts[3], parts[2], parts[1]].join('-');
    if (!validDate(date) || date > collectedAt.slice(0, 10) || seen.has(date)) throw Error('Data SGS inválida, futura ou duplicada.');
    seen.add(date);
    if (typeof row.valor !== 'string' || !/^\d{1,3}(?:\.\d{1,6})?$/.test(row.valor)) throw Error('Taxa diária SGS inválida ou com precisão não suportada.');
    const [whole, fraction = ''] = row.valor.split('.');
    const units = BigInt(whole + fraction.padEnd(6, '0'));
    return { date, dailyRate: `${units / 100000000n}.${String(units % 100000000n).padStart(8, '0')}` };
  }).sort((a, b) => a.date.localeCompare(b.date));
  return { observations, source: 'Banco Central do Brasil, SGS 12', original_unit: 'percentual diário', collected_at: collectedAt, as_of: asOf, publication_at: null, revision: null };
}

// A direct observation today does not establish what the source published on a past date.
// Retorna as linhas brutas com o instante de coleta, para o replay da ARA-24 (replayDi).
export async function fetchSgsDiRows({ from, through }, { fetcher = fetch, now = () => new Date() } = {}) {
  const requestedAt = now().toISOString();
  if (!validDate(from) || !validDate(through) || from > through || through > requestedAt.slice(0, 10) ||
      Date.parse(through) - Date.parse(from) > 366 * 86400000) {
    throw Error('Informe um intervalo válido de até 367 dias corridos, até a data atual em UTC.');
  }
  const dmy = date => date.split('-').reverse().join('/');
  const url = new URL('https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados');
  url.search = new URLSearchParams({ formato: 'json', dataInicial: dmy(from), dataFinal: dmy(through) });
  const response = await fetcher(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.body) throw Error('Consulta à série DI indisponível.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, raw = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 100000) {
        await reader.cancel();
        throw Error('Resposta do SGS acima do limite esperado.');
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    raw += decoder.decode();
  } finally { reader.releaseLock(); }
  const collectedAt = now().toISOString();
  const rows = JSON.parse(raw);
  // Valida o formato agora: a série só é aceita se normaliza e cabe no intervalo pedido.
  const report = normalizeSgsDi(rows, { collectedAt, asOf: collectedAt.slice(0, 10) });
  if (report.observations.some(row => row.date < from || row.date > through)) throw Error('O SGS retornou observações fora do intervalo solicitado.');
  return { rows, collectedAt, origin_url: url.href };
}

export async function fetchSgsDi(range, deps = {}) {
  const { rows, collectedAt, origin_url } = await fetchSgsDiRows(range, deps);
  const report = normalizeSgsDi(rows, { collectedAt, asOf: collectedAt.slice(0, 10) });
  return { ...report, series_id: 12, frequency: 'daily', origin_url };
}
