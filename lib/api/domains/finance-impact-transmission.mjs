// GET /api/finance/economic-twin/transmission?organization_id&legal_entity_id&event=fx[:AAAA-MM][&as_of]
//   A cadeia de um acontecimento econômico até a decisão (ARA-44): exposição, contrato, operação, parcelas por mês, covenants, plano
//   de caixa, cenários e renegociações, investigação e missões. Só leitura e sob o acesso de quem consulta. O cálculo é o dos
//   acontecimentos (finance-economic-events.mjs); aqui só se lê o que já está registrado e se liga por identificador.
//   Uma leitura que falha vira "não lido" no elo dela e não derruba os outros.
import { HttpError, json } from '../../api-core.mjs';
import { EVENT_KINDS } from '../../finance/economic-events.mjs';
import { impactTransmission, TRANSMISSION_METHODOLOGY } from '../../finance/impact-transmission.mjs';
import { liquidityPlan } from '../../finance/liquidity-plan.mjs';
import { missionIndicator, OPEN_MISSION_STATES } from '../../finance/mission-state.mjs';
import { query, requireUuid, rest } from './finance-core.mjs';
import { readSavedEvidence, savedList } from './finance-economic-scenarios.mjs';
import { readScope } from './finance-economic-structure.mjs';
import { optional, readChainRecords } from './finance-impact-chain.mjs';
import { loadExternalComparison } from './finance-external-proposals.mjs';
import { loadProposalsWithTerms } from './finance-proposals-read.mjs';

const KINDS = Object.keys(EVENT_KINDS);
/** Motores de cenário que respondem a cada indicador. Selic não tem motor próprio e não vira CDI. Alternativas de estrutura entram pela operação estudada. */
const SCENARIOS_OF = Object.freeze({ fx: ['compare_fx_scenarios'], ipca: ['compare_ipca_scenarios', 'compare_multifactor_scenarios'],
  cdi: ['compare_cdi_scenarios', 'compare_multifactor_scenarios', 'compare_refinancing_alternative'], selic: [] });
const SAVED_SHOWN = 5;
const MISSION_LIMIT = 40;
const inList = (ids) => `(${ids.join(',')})`;

async function savedFor(token, org, entity, { kind, exposure }, saved) {
  const exposed = new Set(exposure.direct.map((row) => String(row.facility_id).toLowerCase()));
  const usable = saved.filter((row) => row.tools.some((tool) => SCENARIOS_OF[kind].includes(tool)) || row.studied.some((id) => exposed.has(id))).slice(0, SAVED_SHOWN)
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

/** Renegociações em curso ou contratadas que nasceram dos contratos expostos, com quantas propostas cada uma recebeu. */
export async function renegotiationsOf(token, org, contracts) {
  if (!contracts.length) return [];
  const started = await rest(token, `fin_events?select=entity_id,metadata,happened_at&organization_id=eq.${org}&entity_type=eq.contract&event_type=eq.renewal_rfq_started&entity_id=in.${inList(contracts)}&order=happened_at.desc,id.desc&limit=200`) || [];
  const contractOf = new Map(started.filter((row) => row.metadata?.rfq_id).map((row) => [row.metadata.rfq_id, row.entity_id]));
  if (!contractOf.size) return [];
  const rfqs = await rest(token, `fin_rfqs?select=id,title,status,response_deadline&organization_id=eq.${org}&id=in.${inList([...contractOf.keys()].slice(0, 50))}&status=not.in.(cancelled,closed)&order=updated_at.desc&limit=50`) || [], ids = rfqs.map((row) => row.id);
  // Pela própria solicitação, e não pelas propostas que ainda entram no caixa: a contratada saiu de lá e recebeu propostas.
  const proposals = ids.length ? (await Promise.all([loadProposalsWithTerms(token, ids), loadExternalComparison(token, ids)])).flat() : [];
  return rfqs.map((row) => ({ rfq_id: row.id, title: row.title, status: row.status, response_deadline: row.response_deadline, contract_id: contractOf.get(row.id), proposals: proposals.filter((p) => p.rfq_id === row.id).length }));
}

/** Missões nascidas da investigação deste acontecimento e as revisões de dívida em curso na entidade pelo mesmo indicador. */
async function missionsFor(token, org, entity, event) {
  const select = `fin_economic_missions?select=id,kind,state,objective,origin,proposed_by,created_at,approval_expires_at,legal_entity_id&organization_id=eq.${org}&legal_entity_id=eq.${entity}`;
  const [linked, same] = await Promise.all([
    event.investigation ? rest(token, `${select}&origin->investigation->>id=eq.${event.investigation.id}&order=created_at.desc&limit=${MISSION_LIMIT}`) : [],
    event.kind === 'selic' ? [] : rest(token, `${select}&kind=eq.debt_service_review&state=in.${inList(OPEN_MISSION_STATES)}&order=created_at.desc&limit=${MISSION_LIMIT}`)]);
  const shape = (row, relation) => ({ id: row.id, kind: row.kind, state: row.state, objective: row.objective, proposed_by: row.proposed_by, created_at: row.created_at, approval_expires_at: row.approval_expires_at, legal_entity_id: row.legal_entity_id, relation });
  const ids = new Set((linked || []).map((row) => row.id));
  return [...(linked || []).map((row) => shape(row, 'investigation')), ...(same || []).filter((row) => !ids.has(row.id) && missionIndicator(row) === event.kind).map((row) => shape(row, 'same_indicator'))];
}

/** @param {{org:string,entity:string,asOf:string,names:Map<string,string>}} scope */
export async function readTransmission(token, scope, kind, now = () => new Date()) {
  const { org, entity } = scope;
  const [{ cutoff, investigations_read, event, structure, covenants }, list] = await Promise.all([readChainRecords(token, scope, kind, now), optional(() => savedList(token, org, entity))]);
  const contracts = [...new Set(event.exposure.direct.map((row) => row.contract_id).filter(Boolean))];
  const [saved, renegotiations, missions] = await Promise.all([list && optional(() => savedFor(token, org, entity, event, list.saved)), optional(() => renegotiationsOf(token, org, contracts)),
    investigations_read ? optional(() => missionsFor(token, org, entity, event)) : undefined]);
  return { cutoff, transmission: impactTransmission({ event, entity: scope.entity, structure, covenants, plan: saved?.plan, saved: saved?.usable, renegotiations, missions }) };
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
