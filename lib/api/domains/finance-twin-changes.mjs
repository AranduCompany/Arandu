// GET /api/finance/economic-twin/changes  o que mudou no Digital Twin entre dois momentos (ARA-44).
//      organization_id[&legal_entity_id][&as_of][&since=AAAA-MM-DD|last_analysis|investigacao:<id>|missao:<id>]
// Só leitura, sob o acesso de quem pede. Sem `since`, compara com a última análise guardada; sem análise, com 30 dias antes.
// A partir de uma investigação vale a última etapa dela; a partir de uma missão, a decisão (ou a proposta, se ninguém decidiu).
import { HttpError, json } from '../../api-core.mjs';
import { clauseHomes, entityOrGroup, markGroupLevel, query, rest, PAYMENT_FACILITY, paymentsOfEntity } from './finance-core.mjs';
import { completeRows, loadSnapshotSources, projectSnapshot } from './finance-economic-twin.mjs';
import { GROUP_LEVEL, readScope, withGroupLevel } from './finance-economic-structure.mjs';
import { facilityStates, todayUtc, validDay } from '../../finance/economic-twin.mjs';
import { twinChanges, TWIN_CHANGES_METHODOLOGY, versionAt } from '../../finance/twin-changes.mjs';
import { compositionChanges } from '../../finance/twin-composition-changes.mjs';
import { installmentChanges } from '../../finance/twin-installment-changes.mjs';
import { repaymentVersionsFor } from './finance-portfolio-context.mjs';
import { parseRecordRef } from '../../finance/record-links.mjs';

export const DEFAULT_DAYS = 30;
const LIMIT = 5000;
const DAY = 86400000;
export const endOf = (day) => `${day}T23:59:59.999Z`;
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Última etapa concluída no recorte (ou de uma investigação), até o corte. `undefined` = não lida. */
export async function lastAnalysis(token, { org, entity, until, investigation = null }) {
  try {
    const steps = await rest(token, `fin_economic_investigation_steps?select=investigation_id,executed_at&organization_id=eq.${org}${entity ? `&legal_entity_id=eq.${entity}` : ''}${investigation ? `&investigation_id=eq.${investigation}` : ''}&status=eq.ok&executed_at=lt.${encodeURIComponent(until)}&order=executed_at.desc&limit=1`);
    if (!Array.isArray(steps)) return undefined;
    if (!steps[0]) return null;
    const rows = await rest(token, `fin_economic_investigations?select=id,title,legal_entity_id&organization_id=eq.${org}&id=eq.${steps[0].investigation_id}&limit=1`).catch(() => null);
    return { at: new Date(steps[0].executed_at).toISOString(), investigation: rows?.[0] ?? null };
  } catch { return undefined; }
}

async function missionMoment(token, { org, entity, until, id }) {
  const row = (await rest(token, `fin_economic_missions?select=id,objective,state,legal_entity_id,proposed_at,created_at,decided_at&organization_id=eq.${org}&id=eq.${id}${entity ? `&legal_entity_id=eq.${entity}` : ''}&limit=1`))?.[0];
  if (!row) throw new HttpError(404, 'Missão indisponível neste recorte.', 'mission_not_found');
  const at = new Date(row.decided_at ?? row.proposed_at ?? row.created_at).toISOString();
  if (at >= until) throw new HttpError(400, 'A missão é posterior à data de corte.', 'invalid_since');
  return { kind: 'mission', at, decided: Boolean(row.decided_at), mission: { id: row.id, legal_entity_id: row.legal_entity_id, objective: row.objective } };
}

const RECORDS = ['investigacao', 'missao'];
/** Momento anterior pedido: { kind: 'default'|'last_analysis'|'day'|'record' }. */
export function sinceFrom(value, asOf) {
  if (value === null || value === undefined || value === '') return { kind: 'default' };
  if (value === 'last_analysis') return { kind: 'last_analysis' };
  const record = parseRecordRef(value);
  if (record && RECORDS.includes(record.kind)) return { kind: 'record', record };
  if (!validDay(value)) throw new HttpError(400, 'Informe a data inicial no formato AAAA-MM-DD.', 'invalid_since');
  if (value >= asOf) throw new HttpError(400, 'A data inicial precisa ser anterior à data de corte.', 'invalid_since');
  return { kind: 'day', day: value };
}

/** De onde a comparação parte: { kind, at, … }; `at` nulo quando não há (ou não foi lida) análise. */
async function referenceOf(token, scope, since) {
  if (since.kind === 'day') return { kind: 'day', at: endOf(since.day), day: since.day };
  if (since.record?.kind === 'missao') return missionMoment(token, { ...scope, id: since.record.id });
  const analysis = await lastAnalysis(token, { ...scope, investigation: since.record?.id ?? null });
  if (analysis) return { kind: since.record ? 'investigation' : 'last_analysis', at: analysis.at, investigation: analysis.investigation };
  if (since.kind !== 'default') return { kind: since.record ? 'investigation' : 'last_analysis', at: null, unread: analysis === undefined };
  const day = shift(scope.asOf, -DEFAULT_DAYS);
  return { kind: 'day', at: endOf(day), day, analysis: analysis === undefined ? 'unread' : 'none' };
}

/** Leitura completa da comparação. `since` vem de sinceFrom. */
export async function readTwinChanges(token, { org, entity, asOf, names, units }, since = { kind: 'default' }, now = () => new Date()) {
  const until = asOf < todayUtc() ? endOf(asOf) : now().toISOString();
  const reference = await referenceOf(token, { org, entity, asOf, until }, since);
  if (reference.at === null) return { reference, until, comparison: null };
  const [comparison] = await changesFrom(token, { org, entity, asOf, names, units }, [reference.at], until, { composition: true });
  return { reference, until, comparison };
}

/** Nome de cada instituição que aparece no cadastro, em qualquer dos momentos. Nome não lido não derruba a comparação. */
async function providerNames(token, org, states) {
  const ids = [...new Set(states.flatMap((rows) => [...rows.values()].map((row) => row.provider_id)).filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await rest(token, `fin_providers?select=id,name&organization_id=eq.${org}&id=in.(${ids.slice(0, 200).join(',')})&limit=200`).catch(() => null);
  return rows && new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * Uma comparação por momento de `froms`, todas até `until`, com uma leitura só das fontes a partir do momento mais antigo.
 * `composition` acrescenta participações, parcelas a vencer e cobertura nos dois momentos.
 */
export async function changesFrom(token, { org, entity, asOf, names = new Map(), units, parent }, froms, until, { composition = false } = {}) {
  const from = froms.reduce((oldest, at) => (Date.parse(at) < Date.parse(oldest) ? at : oldest));
  const range = `recorded_at=gt.${encodeURIComponent(from)}&recorded_at=lte.${encodeURIComponent(until)}`;
  const mine = `&organization_id=eq.${org}`, homes = clauseHomes({ units, parent });
  const attempt = (work) => work().catch(() => null);
  const [loaded, payments, periods, measurements, reviews] = await Promise.all([
    loadSnapshotSources(token, org, asOf, { historyFrom: from }),
    attempt(() => completeRows(token, `fin_facility_payments?select=facility_id,entry_kind,recorded_at${PAYMENT_FACILITY}${mine}${paymentsOfEntity(entity)}&${range}&order=recorded_at.asc&limit=${LIMIT}`, LIMIT)),
    attempt(async () => markGroupLevel(await completeRows(token, `fin_obligation_monitor?select=id,obligation_id,title,legal_entity_id,period_end,facts${mine}${entityOrGroup(entity, homes)}&kind=eq.financial_covenant&order=due_on.desc&limit=${LIMIT}`, LIMIT), entity, homes)),
    attempt(() => completeRows(token, `fin_covenant_measurements?select=period_id,measured_value::text,recorded_at${mine}&recorded_at=lte.${encodeURIComponent(until)}&order=recorded_at.desc&limit=${LIMIT}`, LIMIT)),
    attempt(() => completeRows(token, `fin_obligation_reviews?select=period_id,status,reviewed_at${mine}&reviewed_at=gt.${encodeURIComponent(from)}&reviewed_at=lte.${encodeURIComponent(until)}&order=reviewed_at.desc&limit=${LIMIT}`, LIMIT))
  ]);
  const sources = entity ? loaded : withGroupLevel(loaded);
  const entities = entity ? [entity] : [...names.keys(), GROUP_LEVEL];
  const at = (day, cutoff) => entities.flatMap((id) => projectSnapshot(sources, org, id, day, cutoff).exposures);
  const after = at(asOf, until);
  const contracts = [...new Set(after.map((row) => row.contract_id).filter(Boolean))];
  // O produto do contrato diz quais campos dos termos existem. Sem ele, a troca de versão aparece sem o detalhe.
  const products = contracts.length ? await rest(token, `fin_contracts?select=id,product&organization_id=eq.${org}&id=in.(${contracts.slice(0, 200).join(',')})&limit=200`).catch(() => null) : [];
  const created = new Map(loaded.facilities.map((row) => [row.id, row.created_at])), known = new Map((products ?? []).map((row) => [row.id, row.product]));
  const compare = (since) => ({ since, until, before: at(since.slice(0, 10), since), after, history: loaded.facilityHistory, versions: loaded.versions, payments, periods, measurements, reviews, created, products: known });
  if (!composition) return froms.map((since) => twinChanges(compare(since)));
  const statesAt = (moment) => facilityStates(loaded.facilities, loaded.facilityHistory, moment), statesAfter = statesAt(until), before = froms.map(statesAt);
  const versionsAt = (moment) => new Map([...new Set(loaded.versions.map((row) => row.contract_id))].flatMap((id) => { const row = versionAt(loaded.versions.filter((v) => v.contract_id === id), Date.parse(moment), moment.slice(0, 10)); return row ? [[id, Number(row.version)]] : []; }));
  const scheduled = [...new Set(after.map((row) => row.facility_id))].filter((id) => [statesAfter, ...before].some((states) => Number(states.get(id)?.schedule_version ?? 0) > 0));
  const [providers, repayments] = await Promise.all([providerNames(token, org, [statesAfter, ...before]),
    attempt(() => repaymentVersionsFor(token, org, scheduled, { dueFrom: from.slice(0, 10), until }))]);
  return froms.map((since, i) => {
    const input = compare(since), changes = twinChanges(input);
    const installments = repayments && installmentChanges({ since, until, before: input.before, after, statesBefore: before[i], statesAfter, repayments });
    return { ...changes, installments, unread: installments ? changes.unread : [...changes.unread, 'installments'], composition: compositionChanges({ since, until, before: input.before, after, statesBefore: before[i], statesAfter, versionsBefore: versionsAt(since), versionsAfter: versionsAt(until), providers, entityNames: names, group: !entity }) };
  });
}

export async function handleTwinChanges(req, res, { resource, sub, token, headers }) {
  if (resource !== 'economic-twin' || sub !== 'changes' || req.method !== 'GET') return false;
  const params = query(req);
  const scope = await readScope(token, params);
  const { comparison, ...rest_ } = await readTwinChanges(token, scope, sinceFrom(params.get('since'), scope.asOf));
  const named = comparison && { ...comparison, operations: comparison.operations.map((o) => ({ ...o, entity: scope.names.get(String(o.legal_entity_id).toLowerCase()) ?? 'Nível de grupo' })) };
  json(res, 200, { ok: true, api_version: TWIN_CHANGES_METHODOLOGY, scope: scope.entity ? 'entity' : 'group', as_of: scope.asOf, ...rest_, comparison: named,
    boundary: 'Compara registros em dois momentos. Não explica a causa nem classifica a mudança.' }, headers);
  return true;
}
