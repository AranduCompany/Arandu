// Leitura oficial do IPCA mensal (SGS 433) para o canal de transmissão IPCA.
//
// Capturas só comprovam o que foi coletado até o corte; não comprovam a data
// de publicação do BCB nem reconstituem períodos anteriores à primeira coleta.
import { fetchSgsSeriesRows, normalizeSgsSeries, SGS_SERIES } from './bcb-sgs-series.mjs';
import { validCompetence } from './ipca-indexed-credit.mjs';
import { prepareSgsCapture } from './sgs-capture.mjs';

export const IPCA_SERIES_ID = 433;
export const IPCA_SERIES = SGS_SERIES[IPCA_SERIES_ID];

/** Replay de capturas verificadas: revisões posteriores ao corte não entram no resultado. */
export function replayIpca({ captures, cutoff }) {
  const instant = new Date(cutoff);
  if (typeof cutoff !== 'string' || !Number.isFinite(instant.getTime()) || instant.toISOString() !== cutoff || !Array.isArray(captures)) throw Error('Corte inválido');
  const versions = new Map(), seen = new Map();
  for (const capture of captures) {
    if (capture.series_id !== IPCA_SERIES_ID) throw Error('Série inválida');
    const checked = prepareSgsCapture({ seriesId: capture.series_id, from: capture.requested_from,
      through: capture.requested_through, rows: capture.rows, collectedAt: capture.collected_at, originUrl: capture.origin_url });
    if (checked.content_hash !== capture.content_hash) throw Error('Captura adulterada');
    if (capture.collected_at > cutoff) continue;
    for (const row of ipcaObservationsFromRows(capture.rows, { collectedAt: capture.collected_at })) {
      const old = versions.get(row.competence);
      const key = `${row.competence}:${row.known_at}`;
      if (seen.has(key) && seen.get(key) !== row.value) throw Error('Capturas conflitantes no mesmo instante');
      seen.set(key, row.value);
      if (!old || old.known_at < row.known_at || (old.known_at === row.known_at && capture.content_hash < old.capture_hash)) {
        versions.set(row.competence, { ...row, capture_hash: capture.content_hash });
      }
    }
  }
  return { series_id: IPCA_SERIES_ID, cutoff, publication_history: 'unknown',
    observations: [...versions.values()].sort((a,b) => a.competence.localeCompare(b.competence)) };
}

const shiftMonth = (day, months) => {
  const [year, month] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10);
};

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
  const instant = new Date(`${through}T00:00:00Z`);
  if (typeof through !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(through) || !Number.isFinite(instant.getTime())
    || instant.toISOString().slice(0, 10) !== through || through > now().toISOString().slice(0, 10)) throw new Error('Corte IPCA inválido.');
  const windows = [[shiftMonth(through, -23), shiftMonth(through, -12)], [shiftMonth(through, -11), shiftMonth(through, 0)]];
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

export const IPCA_TRAILING_METHODOLOGY = 'ipca-trailing-12m-exact-v2';

/** Acumula os 12 meses observados consecutivos com arredondamento único, simétrico. */
export function trailing12mPct(observations) {
  const observed = observations.filter(row => row.basis === 'observed');
  const competences = new Set();
  for (const { competence, value } of observed) {
    if (!validCompetence(competence) || typeof value !== 'string' || !IPCA_SERIES.value.test(value) ||
        competences.has(competence)) return null;
    competences.add(competence);
  }
  if (observed.length < 12) return null;
  const last = observed.sort((a, b) => a.competence.localeCompare(b.competence)).slice(-12);
  const index = competence => Number(competence.slice(0, 4)) * 12 + Number(competence.slice(5, 7));
  for (let i = 1; i < 12; i++) if (index(last[i].competence) !== index(last[i - 1].competence) + 1) return null;

  // Uma unidade da taxa publicada é 0,0001 ponto percentual, ou 1/1.000.000 do fator.
  const scale = 1000000n;
  let compound = 1n;
  for (const { value } of last) {
    const negative = value.startsWith('-');
    const [whole, fraction = ''] = value.replace('-', '').split('.');
    const units = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'));
    compound *= scale + (negative ? -units : units);
  }
  const cumulative = compound - scale ** 12n;
  const denominator = scale ** 11n; // converte o fator acumulado em unidades da taxa
  const negative = cumulative < 0n;
  const magnitude = negative ? -cumulative : cumulative;
  const rounded = (magnitude + denominator / 2n) / denominator;
  const sign = negative && rounded !== 0n ? '-' : '';
  const value = sign + rounded / 10000n + '.' + String(rounded % 10000n).padStart(4, '0');
  return { value, from: last[0].competence, through: last[11].competence, methodology: IPCA_TRAILING_METHODOLOGY };
}
