import { HttpError, json } from '../../api-core.mjs';
import { GUARANTEE_DEBT, clauseHomes, entityFilter, entityOrGroup, query } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { readScope, readStructure } from './finance-economic-structure.mjs';
import { markContracts } from './finance-operation-endings.mjs';
import { guaranteeOwner } from '../../finance/debt-guarantees.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { CALENDAR_MONTHS, buildFinancialCalendar, monthsFrom } from '../../finance/financial-calendar.mjs';

// Calendário financeiro (ARA-51).
//
// GET /api/finance/economic-twin/calendar?organization_id[&legal_entity_id][&months=3|6|12|24]
//   Sem legal_entity_id a leitura é do grupo: as entidades que a pessoa enxerga, sob RLS. Só leitura, sob o JWT do usuário.
//   Cada fonte é lida à parte: a que falhou volta em `unread`; nunca vazia nem zero. Só vale a partir de hoje: o cadastro é o
//   atual e não prova o que se sabia numa data passada.
const LIMIT = 1000;
export const CALENDAR_ENTRY_LIMIT = 2000;

/** Lê todas as fontes do calendário. `structure` pronta evita ler a dívida de novo; nula = a leitura dela falhou. */
export async function readFinancialCalendar(token, scope, months, structureRead) {
  const { org, entity, names, units = [] } = scope;
  const own = entity && entityFilter(units.length ? [entity, ...units.map((unit) => unit.id)] : entity);
  const asOf = todayUtc();
  const [year, month] = monthsFrom(asOf, months + 1).at(-1).split('-');
  const before = `${year}-${month}-01`;
  const mine = `&organization_id=eq.${org}`;
  const scoped = `${mine}${own ? `&legal_entity_id=${own}` : ''}`;
  // Cláusula, garantia e contrato sem uma empresa específica valem para quem lê uma delas; a linha diz que são do grupo.
  // Prazo de uma unidade (filial) também entra, com o nome dela: data não se soma. As parcelas da unidade ficam fora e são ditas à parte.
  const shared = `${mine}${entityOrGroup(entity, units)}`;
  const here = new Set([entity, ...units.map((unit) => unit.id)]), inEntity = (row) => !entity || here.has(String(row.legal_entity_id ?? '').toLowerCase());
  const read = (path) => completeRows(token, `${path}&limit=${LIMIT}`, LIMIT);
  const attempt = async (work) => { try { return await work(); } catch { return null; } };
  // Na leitura de uma unidade, o prazo de cláusula da empresa dela também entra: a obrigação vale para a filial.
  const periods = attempt(() => read(`fin_obligation_monitor?select=id,obligation_id,title,kind,legal_entity_id,owner_id,task_id,due_on,cancellation_reason,facts${mine}${entityOrGroup(entity, clauseHomes(scope))}&due_on=lt.${before}&order=due_on.desc`));
  const [structure, covenants, waivers, guarantees, contracts, rfqs, tasks, approvals] = await Promise.all([
    structureRead !== undefined ? structureRead : attempt(() => readStructure(token, { ...scope, asOf }, { entryLimit: CALENDAR_ENTRY_LIMIT })),
    periods,
    attempt(async () => {
      const rows = await read(`fin_covenant_waivers?select=period_id,valid_until${mine}&status=eq.approved&valid_until=gte.${asOf}&valid_until=lt.${before}&order=valid_until.asc`);
      const known = await periods;
      if (known === null) throw new Error('periods_unread');
      const byId = new Map(known.map((row) => [row.id, row]));
      // Período fora do escopo lido (de outra empresa ou prazo depois do período pedido) não é nomeado aqui.
      return rows.flatMap((row) => { const period = byId.get(row.period_id); return period && !period.cancellation_reason ? [{ ...row, title: period.title, legal_entity_id: period.legal_entity_id }] : []; });
    }),
    // A garantia é da empresa da dívida que ela cobre, mesmo registrada antes de a operação mudar de empresa.
    attempt(async () => (await read(`fin_guarantees?select=id,description,facility_id,contract_id,legal_entity_id,ends_on${GUARANTEE_DEBT}${mine}&status=eq.active&ends_on=not.is.null&ends_on=lt.${before}&order=ends_on.asc`))
      .map((row) => ({ ...row, legal_entity_id: guaranteeOwner(row) })).filter((row) => !row.legal_entity_id || inEntity(row))),
    attempt(async () => {
      const rows = await read(`fin_contracts?select=id,title,product,status,provider_id,legal_entity_id,owner_id,ends_on,renewal_notice_days,auto_renew${shared}&status=in.(active,renewing)&order=ends_on.asc.nullslast`);
      const providers = await attempt(() => read(`fin_providers?select=id,name${mine}`));
      const byId = new Map((providers ?? []).map((row) => [row.id, row.name]));
      return (await markContracts(token, org, rows)).map((row) => ({ ...row, provider_name: byId.get(row.provider_id) ?? null }));
    }),
    attempt(() => read(`fin_rfqs?select=id,title,product,legal_entity_id,owner_id,response_deadline${scoped}&status=in.(open,collecting)&response_deadline=not.is.null&response_deadline=lt.${before}&order=response_deadline.asc`)),
    attempt(() => read(`fin_tasks?select=id,title,related_id,legal_entity_id,assignee_id,due_on${scoped}&status=eq.open&order=due_on.asc.nullslast`)),
    attempt(async () => {
      const [requests, stages] = await Promise.all([
        read(`fin_approval_requests?select=id,rfq_id,expires_at,fin_rfqs(title,product,legal_entity_id)${mine}&status=eq.pending&order=requested_at.desc`),
        read(`fin_approval_stages?select=request_id,status,due_at${mine}&status=eq.active&order=due_at.asc.nullslast`)
      ]);
      return requests.map((row) => ({ id: row.id, rfq_id: row.rfq_id, expires_at: row.expires_at, title: row.fin_rfqs?.title ?? null, legal_entity_id: row.fin_rfqs?.legal_entity_id ?? null,
        stages: stages.filter((stage) => stage.request_id === row.id) })).filter(inEntity);
    })
  ]);
  return buildFinancialCalendar({ asOf, months, structure, entityNames: names, sources: { covenants, waivers, guarantees, contracts, rfqs, tasks, approvals } });
}

export async function handleFinancialCalendar(req, res, { resource, sub, token, headers }) {
  if (resource !== 'economic-twin' || sub !== 'calendar') return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req);
  if (params.has('as_of')) throw new HttpError(400, 'O calendário é lido na data de hoje.', 'invalid_as_of');
  const months = params.has('months') ? Number(params.get('months')) : 12;
  if (!CALENDAR_MONTHS.includes(months)) throw new HttpError(400, 'Período: 3, 6, 12 ou 24 meses.', 'invalid_months');
  const scope = await readScope(token, params);
  json(res, 200, {
    ok: true, api_version: 'financial-calendar-v1', scope: scope.entity ? 'entity' : 'group',
    ...await readFinancialCalendar(token, scope, months),
    boundary: 'Datas e valores dos registros da empresa. Só principal: juros, correção e tarifas não entram. Moedas não são somadas.'
  }, headers);
  return true;
}
