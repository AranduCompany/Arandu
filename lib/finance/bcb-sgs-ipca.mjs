// Leitura oficial do IPCA mensal (SGS 433) para o canal de transmissão IPCA.
//
// A série ainda não é capturada de forma persistente (fin_di_captures restringe series_id): a
// leitura é direta, com instante de coleta, e só vale como observação "conhecida agora". Para um
// corte histórico não há como provar o que o BCB publicava na data: nesse caso nenhuma observação
// é devolvida e o chamador cai em cenário declarado, rotulado como tal.
import { fetchSgsSeriesRows, normalizeSgsSeries, SGS_UNCAPTURED_SERIES } from './bcb-sgs-series.mjs';
import { validCompetence } from './ipca-indexed-credit.mjs';

export const IPCA_SERIES_ID = 433;
export const IPCA_SERIES = SGS_UNCAPTURED_SERIES[IPCA_SERIES_ID];

const shiftDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/** Observações mensais a partir de linhas SGS já normalizáveis. Competência = AAAA-MM; a série usa o dia 01. */
export function ipcaObservationsFromRows(rows, { collectedAt }) {
  const report = normalizeSgsSeries(IPCA_SERIES_ID, rows, { collectedAt, asOf: collectedAt.slice(0, 10), extended: true });
  return report.observations.map(({ date, value }) => {
    if (date.slice(8) !== '01' || !validCompetence(date.slice(0, 7))) throw new Error('Competência do IPCA fora do padrão mensal.');
    return { competence: date.slice(0, 7), value, known_at: collectedAt, basis: 'observed' };
  });
}

/** Duas janelas de até 366 dias cobrem 24 meses; a união é validada competência a competência. */
export async function fetchIpcaObservations({ through, fetcher = fetch, now = () => new Date() } = {}) {
  const windows = [[shiftDays(through, -731), shiftDays(through, -366)], [shiftDays(through, -365), through]];
  const observations = new Map();
  let collectedAt = null;
  const origins = [];
  for (const [from, to] of windows) {
    const captured = await fetchSgsSeriesRows({ seriesId: IPCA_SERIES_ID, from, through: to }, { fetcher, now, extended: true });
    collectedAt = captured.collectedAt;
    origins.push(captured.origin_url);
    for (const row of ipcaObservationsFromRows(captured.rows, { collectedAt: captured.collectedAt })) observations.set(row.competence, row);
  }
  return { observations: [...observations.values()].sort((a, b) => a.competence.localeCompare(b.competence)), collected_at: collectedAt, origins };
}

/** Acumulado dos 12 últimos meses observados e consecutivos, em % com 4 casas, por aritmética inteira. */
export function trailing12mPct(observations) {
  const observed = observations.filter((row) => row.basis === 'observed').sort((a, b) => a.competence.localeCompare(b.competence));
  if (observed.length < 12) return null;
  const last = observed.slice(-12);
  const index = (competence) => Number(competence.slice(0, 4)) * 12 + Number(competence.slice(5, 7));
  for (let i = 1; i < 12; i++) if (index(last[i].competence) !== index(last[i - 1].competence) + 1) return null;
  const SCALE = 10n ** 12n;
  let factor = SCALE;
  for (const { value } of last) {
    const negative = value.startsWith('-');
    const [whole, frac = ''] = value.replace('-', '').split('.');
    const units = BigInt(whole) * 10000n + BigInt(frac.padEnd(4, '0'));
    factor = factor * (1000000n + (negative ? -units : units)) / 1000000n;
  }
  const pct4 = ((factor - SCALE) * 1000000n + SCALE / 2n) / SCALE; // pontos percentuais x 1e4
  const negative = pct4 < 0n;
  const abs = negative ? -pct4 : pct4;
  return { value: `${negative ? '-' : ''}${abs / 10000n}.${String(abs % 10000n).padStart(4, '0')}`, from: last[0].competence, through: last[11].competence };
}
