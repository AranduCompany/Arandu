// GET /api/finance/economic-twin/transmission?organization_id&legal_entity_id&event=fx[:AAAA-MM][&as_of]
//   A cadeia de um acontecimento econômico até a decisão (ARA-44): exposição, contrato, operação, parcelas por mês, covenants, plano
//   de caixa, cenários e renegociações, investigação e missões. Só leitura e sob o acesso de quem consulta. O cálculo é o dos
//   acontecimentos (finance-economic-events.mjs); aqui só se lê o que já está registrado e se liga por identificador.
//   Uma leitura que falha vira "não lido" no elo dela e não derruba os outros.
import { HttpError, json } from '../../api-core.mjs';
import { EVENT_KINDS } from '../../finance/economic-events.mjs';
import { impactTransmission, TRANSMISSION_METHODOLOGY } from '../../finance/impact-transmission.mjs';
import { liquidityPlan } from '../../finance/liquidity-plan.mjs';
import { query, requireUuid, rest } from './finance-core.mjs';
import { readEconomicEvents } from './finance-economic-events.mjs';
import { readSavedEvidence, savedList } from './finance-economic-scenarios.mjs';
import { readCovenants, readScope, readStructure } from './finance-economic-structure.mjs';
import { cashProposals } from './finance-proposal-cash.mjs';

const KINDS = Object.keys(EVENT_KINDS);
/** Motores de cenário que respondem a cada indicador. Selic não tem motor próprio e não vira CDI. */
const SCENARIOS_OF = Object.freeze({ fx: ['compare_fx_scenarios'], ipca: ['compare_ipca_scenarios', 'compare_multifactor_scenarios'],
  cdi: ['compare_cdi_scenarios', 'compare_multifactor_scenarios', 'compare_debt_alternatives', 'compare_refinancing_alternative'], selic: [] });
const SAVED_SHOWN = 5;
const MISSION_LIMIT = 40;
const OPEN = ['proposed', 'approved', 'executing', 'verifying'];
const optional = (read) => read().catch(() => undefined);
const inList = (ids) => `(${ids.join(',')})`;

async function savedFor(token, org, entity, kind) {
  const { saved } = await savedList(token, org, entity);
  const usable = saved.filter((row) => row.tools.some((tool) => SCENARIOS_OF[kind].includes(tool))).slice(0, SAVED_SHOWN)
    .map(({ id, title, kind_label, as_of, saved_at, columns }) => ({ id, title, kind_label, as_of, saved_at, columns: columns.length }));
  // O plano de caixa mais recente que tem saldo: o que só lista vencimentos não diz nada sobre liquidez.
  let plan = null;
  for (const row of saved.filter((item) => item.tools.includes('project_liquidity_position')).slice(0, 3)) {
    const [{ steps }] = await readSavedEvidence(token, org, entity, [row.id]);
    const step = steps.find((item) => item.tool === 'project_liquidity_position' && item.status === 'ok');
    const read = step ? liquidityPlan({ ...step.result.data, as_of: step.as_of, events: step.args.events ?? [] }) : null;
    if (!read?.base) continue;
    plan = { id: row.id, title: row.title, as_of: step.as_of, saved_at: step.executed_at, horizon_months: read.horizon_months, lowest: read.base.lowest, minimum_cash: read.minimum_cash,
      first_negative_month: read.base.first_negative_month, first_month_below_minimum: read.base.first_month_below_minimum, below_minimum: read.base.below_minimum };
    break;
  }
  return { usable, plan };
}

/** Renegociações em curso que nasceram dos contratos expostos, com quantas propostas cada uma recebeu. */
async function renegotiationsOf(token, org, entity, contracts) {
  if (!contracts.length) return [];
  const started = await rest(token, `fin_events?select=entity_id,metadata,happened_at&organization_id=eq.${org}&entity_type=eq.contract&event_type=eq.renewal_rfq_started&entity_id=in.${inList(contracts)}&order=happened_at.desc,id.desc&limit=200`) || [];
  const contractOf = new Map(started.filter((row) => row.metadata?.rfq_id).map((row) => [row.metadata.rfq_id, row.entity_id]));
  if (!contractOf.size) return [];
  const [rfqs, { proposals }] = await Promise.all([
    rest(token, `fin_rfqs?select=id,title,status,response_deadline&organization_id=eq.${org}&id=in.${inList([...contractOf.keys()].slice(0, 50))}&status=not.in.(cancelled,closed)&order=updated_at.desc&limit=50`), cashProposals(token, { org, entity })]);
  return (rfqs || []).map((row) => ({ rfq_id: row.id, title: row.title, status: row.status, response_deadline: row.response_deadline, contract_id: contractOf.get(row.id), proposals: proposals.filter((p) => p.rfq_id === row.id).length }));
}

/** Missões nascidas da investigação deste acontecimento e, para o CDI, as revisões de serviço da dívida em curso na entidade. */
async function missionsFor(token, org, entity, event) {
  const select = `fin_economic_missions?select=id,kind,state,objective,origin,proposed_by,created_at,approval_expires_at,legal_entity_id&organization_id=eq.${org}&legal_entity_id=eq.${entity}`;
  const [linked, same] = await Promise.all([
    event.investigation ? rest(token, `${select}&origin->investigation->>id=eq.${event.investigation.id}&order=created_at.desc&limit=${MISSION_LIMIT}`) : [],
    event.kind === 'cdi' ? rest(token, `${select}&kind=eq.debt_service_review&state=in.${inList(OPEN)}&order=created_at.desc&limit=${MISSION_LIMIT}`) : []]);
  const shape = (row, relation) => ({ id: row.id, kind: row.kind, state: row.state, objective: row.objective, proposed_by: row.proposed_by, created_at: row.created_at, approval_expires_at: row.approval_expires_at, legal_entity_id: row.legal_entity_id, relation });
  const ids = new Set((linked || []).map((row) => row.id));
  return [...(linked || []).map((row) => shape(row, 'investigation')), ...(same || []).filter((row) => !ids.has(row.id)).map((row) => shape(row, 'same_indicator'))];
}

/**
 * @param {{org:string,entity:string,asOf:string,names:Map<string,string>}} scope
 * @param {{ economic?:boolean }} [options] `economic`: só do acontecimento ao risco. O que a própria empresa decidiu ou guardou depois
 *   fica de fora, para a leitura gravada como evidência não mudar por causa dela mesma.
 */
export async function readTransmission(token, scope, kind, now = () => new Date(), { economic = false } = {}) {
  const { org, entity, asOf } = scope;
  const [{ events: [event], investigations_read, cutoff }, structure, covenants, saved] = await Promise.all([
    readEconomicEvents(token, { org, entity, asOf, kinds: [kind], dues: true, now }), optional(() => readStructure(token, scope)),
    optional(() => readCovenants(token, scope)), economic ? undefined : optional(() => savedFor(token, org, entity, kind))]);
  if (economic) return { cutoff, transmission: impactTransmission({ event: { ...event, investigation: undefined }, structure, covenants: covenants?.status === 'available' ? covenants.items : undefined }) };
  const contracts = [...new Set(event.exposure.direct.map((row) => row.contract_id).filter(Boolean))];
  const [renegotiations, missions] = await Promise.all([optional(() => renegotiationsOf(token, org, entity, contracts)),
    investigations_read ? optional(() => missionsFor(token, org, entity, event)) : undefined]);
  return { cutoff, transmission: impactTransmission({ event, structure, covenants: covenants?.status === 'available' ? covenants.items : undefined, plan: saved?.plan, saved: saved?.usable, renegotiations, missions }) };
}

export async function handleImpactTransmission(req, res, { resource, sub, token, headers }) {
  if (resource !== 'economic-twin' || sub !== 'transmission') return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req);
  const asked = params.get('event') ?? '', kind = asked.split(':')[0];
  if (!KINDS.includes(kind)) throw new HttpError(400, 'Escolha um acontecimento econômico válido.', 'invalid_event');
  requireUuid(params.get('legal_entity_id'), 'legal_entity_id');
  const { cutoff, transmission } = await readTransmission(token, await readScope(token, params), kind);
  json(res, 200, { ok: true, api_version: TRANSMISSION_METHODOLOGY, cutoff, ...transmission,
    // O link pode ser de uma mudança que já foi substituída por outra do mesmo indicador.
    superseded: asked.includes(':') && asked !== transmission.event.id,
    boundary: 'Liga o que já está registrado e calculado. Não recalcula covenant nem plano de caixa, não prevê e não recomenda operação ou instituição.'
  }, headers);
  return true;
}
