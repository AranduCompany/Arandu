// Identidade e validação de capturas SGS; não faz I/O nem persiste dados.
import { createHash } from 'node:crypto';
import { normalizeSgsDi } from './bcb-sgs-di.mjs';
import { normalizeSgsSeries, SGS_SERIES_IDS } from './bcb-sgs-series.mjs';

const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + 'T00:00:00.000Z')) && new Date(value + 'T00:00:00.000Z').toISOString().slice(0,10) === value;

export function prepareSgsCapture({seriesId, from, through, rows, collectedAt, originUrl}) {
  if (![12,...SGS_SERIES_IDS,433].includes(seriesId) || !validDay(from) || !validDay(through) || from > through ||
      typeof collectedAt !== 'string' || new Date(collectedAt).toISOString() !== collectedAt || through > collectedAt.slice(0,10)) throw Error('Captura SGS inválida');
  const url = new URL(originUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'api.bcb.gov.br' || url.username || url.password || url.port ||
      url.pathname !== `/dados/serie/bcdata.sgs.${seriesId}/dados`) throw Error('Origem SGS inválida');
  const normalized = seriesId === 12 ? normalizeSgsDi(rows,{collectedAt,asOf:collectedAt.slice(0,10)}) : normalizeSgsSeries(seriesId,rows,{collectedAt,asOf:collectedAt.slice(0,10),extended:seriesId === 433});
  if (seriesId === 433 && normalized.observations.some(row => !row.date.endsWith('-01'))) throw Error('Competência IPCA inválida');
  if (normalized.observations.some(row => row.date < from || row.date > through)) throw Error('Observação fora do intervalo');
  const rawRows = rows.map(row=>({data:row.data,valor:row.valor})).sort((a,b)=>a.data.split('/').reverse().join('-').localeCompare(b.data.split('/').reverse().join('-')));
  const content = {series_id:seriesId,requested_from:from,requested_through:through,rows:rawRows,collected_at:collectedAt,origin_url:url.href};
  return {...content, content_hash:createHash('sha256').update(JSON.stringify(content)).digest('hex')};
}
