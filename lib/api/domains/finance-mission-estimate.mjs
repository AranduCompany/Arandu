// GET /api/finance/economic-missions/estimate-check?organization_id&mission_id
//      Estimado e observado de uma missão (ARA-43): a hipótese gravada no plano contra a leitura publicada até hoje, a mesma conta
//      refeita com a dívida do corte e a taxa publicada, e as parcelas já vencidas contra os pagamentos registrados.
//
// Só leitura, sob o JWT de quem consulta (RLS). Não consulta o Banco Central, não grava observação e não muda a missão.
import { HttpError, json } from '../../api-core.mjs';
import { economicEvent, eventTimeline } from '../../finance/economic-events.mjs';
import { projectEconomicImpactReading } from '../../finance/economic-impact-read.mjs';
import { ESTIMATE_CHECK_METHODOLOGY, missionAssumption, missionEstimateCheck } from '../../finance/mission-estimate-check.mjs';
import { memberOrganization, query, requireUuid, rest } from './finance-core.mjs';
import { capturesOf, loadEventInputs } from './finance-economic-events.mjs';
import { loadMission } from './finance-economic-missions.mjs';
import { loadSnapshotSources, premisesFrom, projectSnapshot } from './finance-economic-twin.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';

const PAYMENT_LIMIT = 500;
const signed = (after, before) => { const [a, b] = [after, before].map((text) => Math.round(Number(text) * 10000)); return ((a - b) / 10000).toFixed(4); };

/** Última leitura publicada e quantas saíram depois da data em que a hipótese se apoiou. */
function publishedReading(indicator, captures, cutoff, since) {
  if (captures === null) return null;
  const event = economicEvent({ kind: indicator, captures, cutoff });
  const current = indicator === 'ipca' ? event.trailing?.after : event.after;
  if (!current) return { state: event.state, value: null, date: null, readings: 0 };
  const dates = since ? eventTimeline(indicator, captures, cutoff).dates.filter((date) => date > since) : [];
  return { state: event.state, value: current.value, date: event.after.date, readings: dates.length, event };
}

const operationsOf = (exposures, names) => exposures.eligible.map((row) => ({ facility_id: row.facility_id, name: names.get(row.facility_id) ?? null }));

/** Cenário de CDI (declarado ou capturado): a mesma leitura, com a taxa de partida gravada no plano. */
function runScenario({ snapshot, mission, assumption, value }) {
  const names = new Map(snapshot.exposures.map((row) => [row.facility_id, row.name]));
  const read = (rate) => {
    const reading = projectEconomicImpactReading({ snapshot, asOf: snapshot.as_of, baselineAnnualPct: assumption.from.value, shockPp: signed(rate, assumption.from.value), premisesByFacility: premisesFrom(mission.inputs?.premises), dues: 'amounts' });
    if (!reading.ok || !reading.totals) return null;
    return { installments: reading.totals.delta_installments, balance: null, operations: operationsOf(reading.exposures, names),
      dues: reading.exposures.eligible.flatMap((row) => row.impact.dues.map((due) => ({ facility_id: row.facility_id, name: names.get(row.facility_id) ?? null, due_on: due.due_on, installment: due.alternative }))) };
  };
  return { approved: read(assumption.to.value), published: read(value) };
}

/** Acontecimento publicado: o motor do indicador, com o ponto de partida gravado no plano e a leitura de agora. */
function runChange({ impactOf, mission, reading }) {
  const facts = mission.plan.facts;
  const recorded = { id: facts.event_id, kind: facts.indicator, state: 'changed', before: facts.before, after: facts.after, ...(facts.trailing ? { trailing: facts.trailing } : {}) };
  const read = (event) => {
    const impact = impactOf(event);
    return impact.status === 'calculated' ? { installments: impact.flow?.delta ?? null, balance: impact.stock?.delta ?? null, operations: impact.operations.filter((row) => row.flow !== null || row.stock !== null) } : null;
  };
  const current = { ...recorded, after: { ...recorded.after, value: reading.event.after.value }, ...(facts.trailing ? { trailing: { before: facts.trailing.before, after: reading.event.trailing?.after } } : {}) };
  return { approved: read(recorded), published: read(current) };
}

const balancesOf = (snapshot) => new Map(snapshot.exposures.map((row) => [row.facility_id, { name: row.name, status: row.status, currency: row.currency, outstanding: row.balance?.outstanding ?? null, balance_as_of: row.balance?.as_of ?? null }]));

async function paymentsOf(token, org, facilities, from, through) {
  if (!facilities.length) return [];
  const rows = await rest(token, `fin_facility_payments?select=facility_id,paid_on,currency,schedule_due_on,principal_amount::text,interest_amount::text,monetary_correction_amount::text,entry_kind,verification_status`
    + `&organization_id=eq.${org}&facility_id=in.(${facilities.join(',')})&paid_on=gte.${from}&paid_on=lte.${through}&order=paid_on.asc,id.asc&limit=${PAYMENT_LIMIT + 1}`).catch(() => null);
  // Leitura cortada não prova ausência de pagamento.
  return Array.isArray(rows) && rows.length <= PAYMENT_LIMIT ? rows : null;
}

/**
 * Verifica várias missões da mesma entidade até `asOf`. Séries e dívida são lidas uma vez por indicador e por corte.
 * Uma missão que não se lê vira `unavailable`; não derruba as outras.
 */
export async function readMissionEstimates(token, { org, entity, missions, asOf = todayUtc(), now = () => new Date() }) {
  const cutoff = asOf < todayUtc() ? `${asOf}T23:59:59.999Z` : now().toISOString();
  const once = (make) => { const held = new Map(); return (key) => { if (!held.has(key)) held.set(key, make(key)); return held.get(key); }; };
  const captures = once((kind) => capturesOf(token, kind, cutoff));
  const inputs = once((key) => { const [at, kind] = key.split('|'); return loadEventInputs(token, { org, entity, asOf: at, kinds: [kind] }); });
  const snapshots = once((key) => { const [at, instant] = key.split('|'); return loadSnapshotSources(token, org, at).then((sources) => projectSnapshot(sources, org, entity, at, instant || undefined)); });

  return Promise.all(missions.map(async (mission) => {
    const assumption = missionAssumption(mission);
    if (!assumption) return missionEstimateCheck({ mission, today: asOf });
    const reading = publishedReading(assumption.indicator, await captures(assumption.indicator), cutoff, assumption.since);
    if (!reading?.value) return missionEstimateCheck({ mission, today: asOf, reading });
    try {
      let runs, before;
      if (assumption.basis === 'change') {
        const loaded = await inputs(`${mission.as_of}|${assumption.indicator}`);
        runs = runChange({ impactOf: loaded.impactOf, mission, reading });
        before = loaded.snapshot;
      } else {
        // A missão do monitoramento foi calculada no instante da captura, não no fim do dia.
        const instant = assumption.basis === 'policy' && mission.plan.facts.cutoff ? new Date(mission.plan.facts.cutoff).toISOString() : '';
        before = await snapshots(`${mission.as_of}|${instant}`);
        runs = runScenario({ snapshot: before, mission, assumption, value: reading.value });
      }
      const past = (runs.approved?.dues ?? []).filter((due) => due.due_on > mission.as_of && due.due_on <= asOf);
      const [current, payments] = await Promise.all([snapshots(`${asOf}|`), past.length ? paymentsOf(token, org, [...new Set(past.map((due) => due.facility_id))], mission.as_of, asOf) : []]);
      return missionEstimateCheck({ mission, today: asOf, reading, runs, before: balancesOf(before), after: balancesOf(current), payments });
    } catch (error) {
      if (error instanceof HttpError && error.status < 500) throw error;
      return missionEstimateCheck({ mission, today: asOf, reading, runs: { unavailable: 'records_unread' } });
    }
  }));
}

/** @returns {Promise<boolean>} true quando a rota foi tratada aqui. */
export async function handleMissionEstimate(req, res, { resource, sub, token, headers }) {
  if (resource !== 'economic-missions' || sub !== 'estimate-check' || req.method !== 'GET') return false;
  const params = query(req);
  const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  const mission = await loadMission(token, organization.id, requireUuid(params.get('mission_id'), 'mission_id'));
  const [check] = await readMissionEstimates(token, { org: organization.id, entity: mission.legal_entity_id, missions: [mission] });
  json(res, 200, { ok: true, api_version: ESTIMATE_CHECK_METHODOLOGY, check,
    boundary: 'Compara a hipótese aprovada com o que foi publicado e registrado. A diferença não é resultado da missão nem economia.' }, headers);
  return true;
}
