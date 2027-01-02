import { neighborhood, relations } from '../../finance/economic-neighborhood.mjs';
import { HttpError, json } from '../../api-core.mjs';
import { clauseHomes, entityOrGroup, requireUuid, query, rest, memberOrganization } from './finance-core.mjs';
import { completeRows, loadSnapshotSources, projectSnapshot, scopeFrom } from './finance-economic-twin.mjs';
import { readOperationEndings, readOperationLeftovers } from './finance-operation-endings.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { declaredDebtSchedule } from '../../finance/debt-intelligence.mjs';
import { buildDebtStructure } from '../../finance/debt-structure.mjs';
import { covenantPanel } from '../../finance/covenant-panel.mjs';
import { covenantReach } from '../../finance/covenant-scenario-link.mjs';
import { guaranteePanel } from '../../finance/debt-guarantees.mjs';
import { groupLevelDebt, unitLevelDebt } from '../../finance/group-level-debt.mjs';
import { realizedPaymentsAnalysis } from '../../finance/realized-payments.mjs';
import { entityLabel } from '../../finance/entities.mjs';
import { repeatedRows, sameDebt } from '../../finance/repeated-records.mjs';

// Estrutura econômica do Digital Twin (ARA-58).
//
// GET /api/finance/economic-twin/structure?organization_id[&legal_entity_id][&as_of]
//   Sem legal_entity_id a leitura é do grupo: as entidades que a pessoa enxerga, sob RLS.
//   Seções independentes: estrutura e escada, covenants, garantias e pagamentos realizados. Falha de uma seção vira
//   `unavailable` com motivo; nunca vazio nem zero. Só leitura, sob o JWT do usuário.
//
// Corte passado: a composição é a do snapshot no corte. Escada, covenants e garantias não são prováveis para trás
// (cadastro e fatos de covenant são os de hoje) e ficam indisponíveis, com o motivo.

export const GROUP_LEVEL = '00000000-0000-0000-0000-000000000000';
const REPAYMENT_LIMIT = 20000;
const PAYMENT_LIMIT = 5000;
const PERIOD_LIMIT = 1000;
const GUARANTEE_LIMIT = 1000;
const ENTITY_LIMIT = 200;
const COST_MONTHS = 12;
const inList = (ids) => `(${ids.join(',')})`;

const failure = (error) => ({ status: 'unavailable', reason: error?.code === 'di_snapshot_too_large' ? 'volume_above_limit' : 'source_unavailable' });
export const section = async (read) => { try { return await read(); } catch (error) { return failure(error); } };

// Operação no nível de grupo não tem entidade; o snapshot exige uma. A sentinela só vive nesta projeção.
export const withGroupLevel = (sources) => ({
  ...sources,
  facilities: sources.facilities.map((row) => (row.legal_entity_id ? row : { ...row, legal_entity_id: GROUP_LEVEL })),
  facilityHistory: sources.facilityHistory.map((row) => (row.previous && Object.hasOwn(row.previous, 'legal_entity_id') && !row.previous.legal_entity_id
    ? { ...row, previous: { ...row.previous, legal_entity_id: GROUP_LEVEL } } : row))
});

const entityRows = (token, org) => completeRows(token, `fin_legal_entities?select=id,legal_name,short_name,parent_id&organization_id=eq.${org}&order=legal_name.asc&limit=${ENTITY_LIMIT}`, ENTITY_LIMIT);
/** Unidades (filiais) de uma empresa e, quando `entity` é uma unidade, a empresa dela; só as que a pessoa enxerga. */
function relatives(rows, entity) {
  const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase(), named = (row) => ({ id: String(row.id).toLowerCase(), name: row.short_name || row.legal_name });
  const above = entity && rows.find((row) => same(row.id, entity))?.parent_id, parent = above && rows.find((row) => same(row.id, above));
  return { units: entity ? rows.filter((row) => row.parent_id && same(row.parent_id, entity)).map(named) : [], parent: parent ? named(parent) : null,
    children: entity ? null : new Map(rows.map((row) => [named(row).id, rows.filter((unit) => unit.parent_id && same(unit.parent_id, row.id)).map((unit) => named(unit).id)])) };
}
export const readRelatives = async (token, { org, entity }) => relatives(await entityRows(token, org), entity);

export async function readScope(token, params) {
  const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  const org = organization.id;
  const entity = params.has('legal_entity_id') ? requireUuid(params.get('legal_entity_id'), 'legal_entity_id').toLowerCase() : null;
  const asOf = scopeFrom(params);
  const rows = await entityRows(token, org);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const names = new Map(rows.map((row) => [String(row.id).toLowerCase(), entityLabel(row, byId)]));
  if (entity && !names.has(entity)) throw new HttpError(404, 'Entidade indisponível para esta conta.', 'entity_not_found');
  // A leitura da empresa não soma as unidades e diz o que ficou nelas; a da unidade diz o que é da empresa.
  return { org, entity, asOf, names, ...relatives(rows, entity) };
}

/** Dívida das unidades da empresa, pelas mesmas fontes e no mesmo corte da leitura dela. */
export const unitDebt = (sources, { org, entity, asOf, units = [] }) => unitLevelDebt(units.map((unit) => ({ ...unit, exposures: projectSnapshot(sources, org, unit.id, asOf).exposures })), entity);

export async function readStructure(token, { org, entity, asOf, names, units }, { entryLimit, institutionLimit } = {}) {
  const sources = await loadSnapshotSources(token, org, asOf);
  const scoped = entity ? sources : withGroupLevel(sources);
  const entities = entity ? [entity] : [...names.keys(), GROUP_LEVEL];
  const exposures = entities.flatMap((id) => projectSnapshot(scoped, org, id, asOf).exposures);
  const active = exposures.filter((row) => row.status === 'active');
  const ids = active.map((row) => row.facility_id);
  const historical = asOf < todayUtc();
  const idFilter = ids.length <= 150 ? `&id=in.${inList(ids)}` : '';
  const facilityFilter = ids.length <= 150 ? `&facility_id=in.${inList(ids)}` : '';
  const [registryRows, repayments] = await Promise.all([
    ids.length ? completeRows(token, `fin_facilities?select=id,name,kind,currency,legal_entity_id,contract_id,provider_id,principal_amount::text,approved_limit::text,indexer,spread_pct_year,rate_pct_year,source_reference,created_at,starts_on,maturity_on,schedule_version,amortization&organization_id=eq.${org}${idFilter}&limit=2000`, 2000) : [],
    !ids.length ? [] : historical ? null
      : completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text&organization_id=eq.${org}${facilityFilter}&order=due_on.asc&limit=${REPAYMENT_LIMIT}`, REPAYMENT_LIMIT).catch(() => undefined)
  ]);
  const providerIds = [...new Set(registryRows.map((row) => row.provider_id).filter(Boolean))];
  // Nome da instituição é rótulo: se a leitura falhar, a participação continua válida e o rótulo diz que não foi consultado.
  const providers = providerIds.length ? await rest(token, `fin_providers?select=id,name&organization_id=eq.${org}&id=in.${inList(providerIds.slice(0, 200))}&limit=200`).catch(() => null) : [];
  const providerNames = new Map((providers ?? []).map((row) => [row.id, row.name]));
  const versions = new Map(), terms = new Map();
  for (const row of sources.versions) if (!versions.has(row.contract_id) || versions.get(row.contract_id) < Number(row.version)) { versions.set(row.contract_id, Number(row.version)); terms.set(row.contract_id, row.terms); }
  // Contrato assinado que ainda não começou: os termos registrados só passam a valer no início, e por isso não vêm nas fontes do corte.
  const ahead = [...new Set(active.filter((row) => row.begins_on && row.contract_id && !versions.has(row.contract_id)).map((row) => row.contract_id))].slice(0, 200);
  const upcoming = ahead.length ? await completeRows(token, `fin_contract_versions?select=contract_id,version&organization_id=eq.${org}&contract_id=in.${inList(ahead)}&effective_from=gt.${asOf}&recorded_at=lte.${encodeURIComponent(`${asOf}T23:59:59.999Z`)}&limit=2000`, 2000) : [];
  for (const row of upcoming) versions.set(row.contract_id, Math.max(Number(row.version), versions.get(row.contract_id) ?? 0));
  const contractOf = new Map(active.map((row) => [row.facility_id, row.contract_id]));
  // Forma de amortizar: a do cadastro ou, se ele não diz, a dos termos do contrato.
  const registry = new Map(registryRows.map((row) => [row.id, { provider_id: row.provider_id, provider: providerNames.get(row.provider_id) ?? (row.provider_id ? 'Instituição não consultada' : undefined), starts_on: row.starts_on ?? null, maturity_on: row.maturity_on, amortization: row.amortization ?? terms.get(contractOf.get(row.id))?.amortization ?? null, schedule_version: row.schedule_version }]));
  const schedule = Array.isArray(repayments)
    ? declaredDebtSchedule({ facilities: active.map((row) => ({ id: row.facility_id, currency: row.currency, status: 'active', schedule_version: registry.get(row.facility_id)?.schedule_version ?? 0 })), balances: sources.balances, repayments, today: asOf }).items
    : null;
  // O cadastro é o de hoje: num corte passado não dá para afirmar que os dois registros já se pareciam.
  const counted = new Set(ids), repeated = historical ? null : repeatedRows(registryRows.filter((row) => counted.has(row.id)), sameDebt);
  return { status: 'available', repeated: repeated && [...repeated].map(([facility_id, first]) => ({ facility_id, first: { facility_id: first.id, operation: first.name } })), ...buildDebtStructure({ asOf, exposures, registry, entityNames: names, contractVersions: versions, scheduleItems: schedule,
    ladderReason: historical ? 'historical_cutoff_not_provable' : 'source_unavailable', group: !entity, entryLimit, institutionLimit }),
    group_level: entity ? groupLevelDebt(projectSnapshot(withGroupLevel(sources), org, GROUP_LEVEL, asOf).exposures) : null, unit_level: entity ? unitDebt(sources, { org, entity, asOf, units }) : null };
}

/** Cláusulas da empresa, das unidades dela (ou da empresa acima da unidade) e do nível do grupo; cada uma diz onde está registrada. Medição não se soma, então ler juntas não mistura nada. */
export async function readCovenants(token, { org, entity, asOf, names, units, parent, children }) {
  if (asOf < todayUtc()) return { status: 'unavailable', reason: 'historical_cutoff_not_provable' };
  const rows = await completeRows(token, 'fin_obligation_monitor?select=id,obligation_id,contract_id,legal_entity_id,title,period_start,period_end,due_on,cancellation_reason,facts'
    + `&organization_id=eq.${org}${entityOrGroup(entity, clauseHomes({ units, parent }))}&kind=eq.financial_covenant&order=due_on.desc&limit=${PERIOD_LIMIT}`, PERIOD_LIMIT);
  const panel = covenantPanel({ rows, entityNames: names, today: asOf });
  // No recorte de uma empresa bastam as unidades dela; no de uma unidade, ela dentro da empresa.
  const below = children ?? new Map([[String(entity).toLowerCase(), (units ?? []).map((unit) => unit.id)], ...(parent ? [[parent.id, [entity]]] : [])]);
  return { status: 'available', ...panel, items: panel.items.map((item) => ({ ...item, reach: covenantReach(item, below) })) };
}

/** Garantias ativas que a pessoa enxerga; o vínculo com as operações do recorte é feito depois, por identificador. */
async function readGuarantees(token, { org, asOf }) {
  if (asOf < todayUtc()) return { status: 'unavailable', reason: 'historical_cutoff_not_provable' };
  const rows = await completeRows(token, `fin_guarantees?select=id,legal_entity_id,facility_id,contract_id,kind,description,currency,committed_amount::text,ends_on,source&organization_id=eq.${org}&status=eq.active&order=id.asc&limit=${GUARANTEE_LIMIT}`, GUARANTEE_LIMIT);
  return { status: 'available', rows };
}
/** Ligadas às operações já lidas. Sem elas não há a que ligar, e a seção não é lida. */
const linkGuarantees = (read, structure, { entity, asOf }) => (read.status !== 'available' ? read
  : structure.status !== 'available' ? { status: 'unavailable', reason: 'source_unavailable' }
    : { status: 'available', ...guaranteePanel({ rows: read.rows, operations: structure.operations, entity, today: asOf }) });

/** Garantias de uma leitura à parte da tela, como a do Economic Agent: mesmos registros, mesmo vínculo, com as operações do recorte. */
export async function readGuaranteePanel(token, scope, known = null) {
  if (scope.asOf < todayUtc()) return { status: 'unavailable', reason: 'historical_cutoff_not_provable' };
  const [structure, read] = await Promise.all([known ?? readStructure(token, scope), readGuarantees(token, scope)]);
  return { ...linkGuarantees(read, structure, scope), operations: structure.operations };
}

async function readCosts(token, { org, entity, asOf }) {
  const end = new Date(`${asOf}T00:00:00Z`);
  const from = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - COST_MONTHS + 1, 1)).toISOString().slice(0, 10);
  const scope = `&organization_id=eq.${org}${entity ? `&legal_entity_id=eq.${entity}` : ''}`;
  const operations = completeRows(token, `fin_facilities?select=id,name,provider_id,currency,indexer${scope}&limit=2000`, 2000);
  const [payments, facilities] = await Promise.all([
    operations.then((rows) => completeRows(token, 'fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,currency,principal_amount::text,interest_amount::text,monetary_correction_amount::text,fees_amount::text,charges_amount::text,verification_status,verified_at,recorded_at'
      + `&organization_id=eq.${org}&competence=gte.${from}&competence=lte.${asOf}&paid_on=lte.${asOf}&recorded_at=lte.${asOf}T23:59:59.999Z&order=competence.asc&limit=${PAYMENT_LIMIT}`, PAYMENT_LIMIT, { facilities: entity ? rows.map((row) => row.id) : null })),
    operations
  ]);
  const result = realizedPaymentsAnalysis({ payments, facilities, from, to: asOf, asOf });
  if (!result.ok) return { status: 'unavailable', reason: 'source_unavailable' };
  return { status: 'available', methodology: result.methodology, months: COST_MONTHS, window: result.window, notes: result.notes,
    by_currency: result.by_currency.map((c) => ({ currency: c.currency, entries: c.entries, unverified_entries: c.unverified_entries, components: c.components, cost_informed_total: c.cost_informed_total, cost_complete: c.cost_complete,
      by_operation: c.by_operation.slice(0, 20).map((o) => ({ facility_id: o.facility_id, operation: o.operation, principal: o.components.principal.total, cost_informed_total: o.cost_informed_total, cost_complete: o.cost_complete })), operations_total: c.by_operation.length })) };
}

/** @returns {Promise<boolean>} true quando a rota foi tratada aqui. */
export async function handleEconomicStructure(req, res, { resource, sub, token, headers }) {
  if (resource !== 'economic-twin' || sub !== 'structure') return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req);
  const scope = await readScope(token, params);
  // GET structure?focus=indexer:cdi&relation=indexer&offset=0
  if (params.has('focus')) {
    const structure = await readStructure(token, scope);
    const offset = params.get('offset') ?? '0';
    const relation = params.get('relation');
    if (!/^\d{1,5}$/.test(offset) || Number(offset) > 10000 || (relation && !Object.hasOwn(relations, relation))) {
      throw new HttpError(400, 'Filtro inválido.', 'invalid_filter');
    }
    const graph = neighborhood(structure, { focus: params.get('focus'), relation, offset: Number(offset) });
    if (!graph) throw new HttpError(404, 'Registro indisponível neste recorte.', 'record_not_found');
    json(res, 200, { ok: true, graph }, headers);
    return true;
  }
  const [structure, covenants, costs, guarantees, endings, leftovers] = await Promise.all([section(() => readStructure(token, scope)), section(() => readCovenants(token, scope)), section(() => readCosts(token, scope)), section(() => readGuarantees(token, scope)),
    // Como as renovações na fila da Central: todas as entidades que a pessoa lê, cada uma com o nome da dela.
    section(async () => ({ status: 'available', items: await readOperationEndings(token, { org: scope.org, asOf: scope.asOf }) })),
    section(async () => ({ status: 'available', items: await readOperationLeftovers(token, { org: scope.org, asOf: scope.asOf }) }))]);
  json(res, 200, {
    ok: true, api_version: 'economic-structure-v1', as_of: scope.asOf, scope: scope.entity ? 'entity' : 'group', entities: scope.entity ? 1 : scope.names.size,
    structure, covenants, costs, guarantees: linkGuarantees(guarantees, structure, scope), endings, leftovers,
    boundary: 'Leitura dos registros da empresa. Não projeta juros, não conclui conformidade e não recomenda operação ou instituição.'
  }, headers);
  return true;
}
