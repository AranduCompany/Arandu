// The SGS clock and the debt clock are distinct. Compare two observed windows
// against ONE portfolio at collection time, never against today's live source.
import { prepareSgsCapture } from './sgs-capture.mjs';
import { normalizeSgsDi } from './bcb-sgs-di.mjs';
import { projectDiExposureSnapshot } from './economic-twin.mjs';
import { expectedBusinessWindow, observedBaseline, projectEconomicImpactReading } from './economic-impact-read.mjs';

const cents = money => BigInt(money.replace('.', ''));
const iso = value => new Date(value).toISOString();

function observation(record, holidays) {
  const collectedAt = iso(record.collected_at);
  const asOf = collectedAt.slice(0, 10);
  const { rows } = record;
  const checked = prepareSgsCapture({
    seriesId: record.series_id, from: record.requested_from, through: record.requested_through,
    rows, collectedAt, originUrl: record.origin_url
  });
  if (record.series_id !== 12 || checked.content_hash !== record.content_hash) throw Error('invalid capture');
  const { observations } = normalizeSgsDi(rows, { collectedAt, asOf });
  const last = observations.at(-1);
  const expected = expectedBusinessWindow({ asOf: last.date, windowBusinessDays: 21, holidays });
  const captures = [{ collectedAt, rows }];
  const baseline = observedBaseline({ captures, cutoff: collectedAt, expected });
  if (!baseline.ok || expected.to !== last.date) return null;
  return {
    captures, observations,
    evidence: { hash: record.content_hash, origin: record.origin_url, collected_at: collectedAt,
      date: last.date, daily_fraction: last.dailyRate, annual_pct: baseline.annual_di_pct,
      from: expected.from, method: baseline.method }
  };
}

export function assessDi(input) {
  const { current, previous, calendar, org, entity, facilities, versions, balances } = input;
  const common = { method: 'di-monitor-v1', series_id: 12, currency: 'BRL', realized: null,
    calendar, window_business_days: 21, previous_hash: previous?.content_hash ?? null,
    collected_at: iso(current.collected_at), exposures: [] };
  const result = status => ({ ...common, status });
  if (!Number.isSafeInteger(input.cents) || input.cents <= 0) throw Error('invalid policy');
  if (input.ambiguous) return result('conflict');
  if (!previous) return result('first_capture');
  if (iso(previous.collected_at) >= common.collected_at) return result('conflict');
  let before, after;
  try {
    before = observation(previous, calendar);
    after = observation(current, calendar);
  } catch {
    return result('invalid_capture');
  }
  if (!before || !after) return result('incomplete_window');
  common.before = before.evidence;
  common.after = after.evidence;
  const day = common.collected_at.slice(0, 10);
  if (common.after.date < common.before.date) return result('conflict');
  if (Date.parse(day) - Date.parse(common.after.date) > 5 * 86400000 ||
      Date.parse(common.after.date) - Date.parse(common.before.date) > 5 * 86400000) return result('stale');
  const prior = new Map(before.observations.map(o => [o.date, o.dailyRate]));
  common.revisions = after.observations.filter(o => prior.has(o.date) && prior.get(o.date) !== o.dailyRate)
    .map(o => ({ date: o.date, before: prior.get(o.date), after: o.dailyRate }));
  common.new_observations = after.observations.filter(o => o.date > common.before.date).map(o => o.date);
  if (common.before.annual_pct === common.after.annual_pct) return result('unchanged');
  if (facilities.length > 500) return result('over_limit');

  const snapshot = projectDiExposureSnapshot({ organizationId: org, entityId: entity, asOf: day,
    cutoff: common.collected_at, facilities, versions, balances });
  // Reference = previous rate, alternative = current rate. Both windows are validated independently.
  const units = value => Number(value.replace('.', ''));
  const shockPp = ((units(common.after.annual_pct) - units(common.before.annual_pct)) / 10000).toFixed(4);
  const reading = projectEconomicImpactReading({
    snapshot, asOf: day, baselineAsOf: common.before.date, captures: before.captures, holidays: calendar, shockPp
  });
  if (!reading.ok || reading.alternative?.annual_di_pct !== common.after.annual_pct) return result('incomplete_window');
  common.coverage = reading.coverage;
  common.methodologies = [reading.methodology, reading.twin_methodology, reading.impact_methodology];
  common.limitations = reading.limitations;
  common.gaps = [...reading.exposures.incomplete, ...reading.exposures.excluded]
    .map(({ facility_id, reason }) => ({ facility_id, reason }));
  const provenance = new Map(reading.provenance.map(p => [p.facility_id, p]));
  const names = new Map(snapshot.exposures.map(row => [row.facility_id, row.name]));
  common.exposures = reading.exposures.eligible.map(row => {
    const delta = cents(row.impact.delta_installments);
    return {
      ...provenance.get(row.facility_id), name: names.get(row.facility_id), outstanding: row.outstanding,
      horizon_months: row.impact.horizon_months, delta_cents: String(delta),
      before_brl: row.impact.baseline_installments, after_brl: row.impact.alternative_installments,
      material: (delta < 0n ? -delta : delta) >= BigInt(input.cents)
    };
  });
  if (!common.exposures.length) return result('no_eligible');
  return result(common.exposures.some(e => e.material) ? 'material' : 'below_threshold');
}

export async function monitorDi(call, lease, clock = Date.now) {
  const started = clock();
  const fence = { p_run: lease.run_id, p_lease: lease.lease_token };
  let evaluated = 0, material = 0, failed = 0, attempted = 0;
  // Bound work even when the clock stalls or RPCs return unusually quickly.
  // SQL-side failures have already consumed an item and count too.
  while (attempted < 100 && clock() - started < 30000) {
    const input = await call('fin_di_monitor_next', fence);
    if (input === null) return { evaluated, material, failed, pending: false };
    attempted++;
    // A projeção SQL já registrou a tentativa sob a lease; não grava novamente.
    if (input.assessment_failed === true) { failed++; continue; }
    let evidence;
    try {
      evidence = assessDi(input);
    } catch {
      // A falha de cálculo sobre este snapshot não pode bloquear as outras entidades.
      // Registra recibo explícito, sem exposição nem impacto inventados. O banco
      // revalida política, captura e lease e programa retentativa delimitada.
      evidence = {
        method: 'di-monitor-v1', series_id: 12, currency: 'BRL', realized: null,
        status: 'assessment_failed', error_code: 'di_assessment_failed',
        collected_at: input.current.collected_at, previous_hash: input.previous?.content_hash ?? null,
        exposures: []
      };
    }
    const saved = await call('fin_di_monitor_record', { ...fence,
      p_policy: input.policy, p_capture: input.current.content_hash, p_evidence: evidence });
    // Uma falha de RPC, autorização ou fencing não pode ser mascarada.
    if (saved !== true) throw Error('monitor write failed');
    if (evidence.status === 'assessment_failed') failed++;
    else {
      evaluated++;
      if (evidence.status === 'material') material++;
    }
  }
  return { evaluated, material, failed, pending: true };
}
