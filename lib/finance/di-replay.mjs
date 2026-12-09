import { normalizeSgsDi } from './bcb-sgs-di.mjs';

function utcInstant(value) {
  const date = new Date(value);
  if (typeof value !== 'string' || !Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new Error('Informe um instante UTC canônico.');
  }
  return value;
}

// Each capture keeps its original collection time. A query made today cannot
// establish the publication or revision history of yesterday's observations.
export function replayDi({ captures, cutoff, expectedDates }) {
  utcInstant(cutoff);
  const expected = new Set(expectedDates);
  if (expected.size === 0 || expected.size !== expectedDates.length || expectedDates.some(date =>
    typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    utcInstant(date + 'T00:00:00.000Z') > cutoff)) {
    throw new Error('Informe datas esperadas únicas até a data de corte.');
  }
  const byDate = new Map();
  for (const { rows, collectedAt } of captures) {
    if (utcInstant(collectedAt) > cutoff) continue;
    const report = normalizeSgsDi(rows, { collectedAt, asOf: cutoff.slice(0, 10) });
    for (const { date, dailyRate } of report.observations) {
      if (!expected.has(date)) continue;
      if (!byDate.has(date)) byDate.set(date, new Map());
      const versions = byDate.get(date);
      if (versions.has(collectedAt) && versions.get(collectedAt) !== dailyRate) {
        throw new Error('Capturas DI conflitantes no mesmo instante.');
      }
      versions.set(collectedAt, dailyRate);
    }
  }
  const observations = [], missingDates = [];
  for (const date of [...expected].sort()) {
    const versions = byDate.get(date);
    if (!versions) {
      missingDates.push(date);
      continue;
    }
    const observedAt = [...versions.keys()].sort().at(-1);
    observations.push({ date, dailyRate: versions.get(observedAt), observedAt });
  }
  return { seriesId: 12, unit: 'daily_fraction', cutoff, publicationHistory: 'unknown', observations, missingDates };
}
