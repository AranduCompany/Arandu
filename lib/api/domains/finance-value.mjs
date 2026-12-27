import { HttpError, json, readBody } from '../../api-core.mjs';
import { requireUuid, query, rest, rpc, memberOrganization } from './finance-core.mjs';
import { labelContracts } from './finance-presentation.mjs';
import { validateValueInput, validateObservation, valueFilters } from '../../finance/value-realization.mjs';
import { presentValuePage, presentValueDetail, valueInputFromForm } from '../../finance/value-presenter.mjs';
import { negotiatedValue, negotiatedValueCard, negotiatedValueInput, NEGOTIATION_UNREAD } from '../../finance/negotiated-value.mjs';
import { acceptedProposal } from '../../finance/decided-contract-terms.mjs';

const CONTRACT = 'id,title,provider_id,product,ends_on,proposal_id,starts_on,current_version,decision_id,external_proposal_id,external_proposal_version,legal_entity_id';
const CHUNK = 80;
/** Lê em partes: a lista de contratos não vira um endereço longo demais. */
async function among(token, ids, path) {
  const rows = [];
  for (let i = 0; i < ids.length; i += CHUNK) rows.push(...await rest(token, path(ids.slice(i, i + CHUNK).join(','))) || []);
  return rows;
}
/** Contratos de crédito decididos com proposta, sem negociação registrada: a conta de cada um, das versões que a instituição enviou. */
async function negotiations(token, contracts) {
  const from = contracts.filter((row) => row.product === 'credit' && row.decision_id && (row.proposal_id || row.external_proposal_id));
  if (!from.length) return [];
  const recorded = new Set((await among(token, from.map((row) => row.id), (ids) => `fin_value_records?select=contract_id&kind=eq.NEGOTIATED_SAVINGS&status=eq.active&contract_id=in.(${ids})&limit=1000`)).map((row) => row.contract_id));
  const open = from.filter((row) => !recorded.has(row.id));
  const portal = open.filter((row) => row.proposal_id);
  const [decisions, versions, external] = await Promise.all([
    among(token, portal.map((row) => row.decision_id), (ids) => `fin_decisions?select=id,proposal_id,snapshot&id=in.(${ids})&limit=${CHUNK}`),
    among(token, portal.map((row) => row.proposal_id), (ids) => `fin_proposal_versions?select=proposal_id,version,terms,submitted_at&proposal_id=in.(${ids})&order=proposal_id.asc,version.asc&limit=1000`),
    among(token, open.filter((row) => !row.proposal_id).map((row) => row.external_proposal_id), (ids) => `fin_external_proposal_versions?select=proposal_id,version,terms,currency,submitted_at:received_at&proposal_id=in.(${ids})&order=proposal_id.asc,version.asc&limit=1000`)
  ]);
  const decision = new Map(decisions.map((row) => [row.id, row]));
  return open.flatMap((contract) => {
    const own = contract.proposal_id ? versions.filter((row) => row.proposal_id === contract.proposal_id)
      : external.filter((row) => row.proposal_id === contract.external_proposal_id).map((row) => ({ ...row, origin: 'buyer_recorded_external' }));
    const accepted = contract.proposal_id ? acceptedProposal(decision.get(contract.decision_id))?.version : contract.external_proposal_version;
    const found = accepted ? negotiatedValue({ contract, versions: own, accepted }) : null;
    return found ? [{ contract, found }] : [];
  });
}

export async function handleFinanceValue(req, res, { resource, sub, token, headers }) {
  if (resource !== 'value') return false;
  if (req.method === 'GET' && sub === 'detail') {
    const id = requireUuid(query(req).get('id'), 'id');
    const rows = await rest(token, `fin_value_records?select=*&id=eq.${id}&limit=1`);
    if (!rows?.[0]) throw new HttpError(404, 'Registro indisponível para sua conta.', 'value_not_found');
    const [observations, methodology, entity] = await Promise.all([
      rest(token, `fin_value_observations?select=*&record_id=eq.${id}&order=created_at.desc&limit=50`),
      rest(token, `fin_value_methodologies?select=*&id=eq.${rows[0].methodology_id}&limit=1`),
      rows[0].legal_entity_id ? rest(token, `fin_legal_entities?select=legal_name&id=eq.${rows[0].legal_entity_id}&limit=1`) : []
    ]);
    json(res, 200, { ok: true, record: rows[0], observations, methodology: methodology?.[0], ...presentValueDetail({ record: rows[0], observations, methodology: methodology?.[0], entity: entity?.[0]?.legal_name }) }, headers);
    return true;
  }
  if (req.method === 'GET' && !sub) {
    const q = query(req);
    const org = await memberOrganization(token, q.get('organization_id'), ['BUYER']);
    let f;
    try { f = valueFilters(q); } catch (e) { throw new HttpError(400, e.message, 'invalid_value_filters'); }
    const entity = q.get('legal_entity_id') ? requireUuid(q.get('legal_entity_id'), 'legal_entity_id') : null;
    const provider = q.get('provider_id') ? requireUuid(q.get('provider_id'), 'provider_id') : null;
    const after = q.get('after') ? requireUuid(q.get('after'), 'after') : null;
    const common = { p_org: org.id, p_start: f.start, p_end: f.end, p_kind: f.kind, p_currency: f.currency, p_entity: entity, p_provider: provider, p_product: f.product };
    const [rows, totals, contracts] = await Promise.all([
      rpc(token, 'fin_list_value', { ...common, p_after: after, p_limit: f.limit }),
      rpc(token, 'fin_value_totals', common),
      rest(token, `fin_contracts?select=${CONTRACT}&organization_id=eq.${org.id}&order=title.asc&limit=200`).then((found) => labelContracts(token, org.id, found))
    ]);
    // O cartão segue os filtros da lista, menos o período: a negociação ainda não é um registro.
    const wanted = !after && f.product !== 'acquiring' && (!f.kind || f.kind === 'NEGOTIATED_SAVINGS')
      ? (contracts || []).filter((row) => (!provider || row.provider_id === provider) && (!entity || row.legal_entity_id === entity)) : [];
    const negotiated = await negotiations(token, wanted).then((found) => negotiatedValueCard(found.filter(({ found: value }) => !f.currency || !value.currency || value.currency === f.currency)),
      (error) => { if (error?.status === 401) throw error; return NEGOTIATION_UNREAD; });
    const more = rows.length > f.limit;
    const page = rows.slice(0, f.limit);
    json(res, 200, { ok: true, totals, filters: f, ...presentValuePage({ rows: page, totals, next: more ? page.at(-1).id : null, contracts: contracts || [], negotiated }) }, headers);
    return true;
  }
  if (req.method === 'POST' && sub === 'negotiated') {
    const b = await readBody(req);
    const org = await memberOrganization(token, b.organization_id, ['BUYER']);
    const id = requireUuid(b.contract_id, 'contract_id');
    const [contract] = await labelContracts(token, org.id, await rest(token, `fin_contracts?select=${CONTRACT}&id=eq.${id}&organization_id=eq.${org.id}&limit=1`));
    if (!contract) throw new HttpError(404, 'Contrato indisponível para sua conta.', 'value_contract_not_found');
    // A conta é refeita aqui, dos registros: o navegador só manda o que a pessoa conferiu e escreveu.
    const found = (await negotiations(token, [contract]))[0]?.found;
    if (!found || found.reason) throw new HttpError(409, found?.reason ?? 'Esta negociação já foi registrada, ou a proposta só teve uma versão.', 'negotiated_value_unavailable');
    if (Number(b.from) !== found.from) throw new HttpError(409, 'As versões da proposta mudaram desde que você abriu o formulário. Recarregue e confira os valores.', 'negotiated_value_changed');
    if (!found.fees_known && b.no_fees !== true) throw new HttpError(400, 'Nenhuma das versões informa tarifas. Confirme que não há, ou use “Registrar estimativa” com o custo completo.', 'negotiated_value_fees');
    const input = negotiatedValueInput(found, { organization_id: org.id, contract_id: contract.id, title: b.title, reason: b.reason, guarantee: b.guarantee, provider: contract.provider_name, request: contract.rfq_title });
    const error = validateValueInput(input);
    if (error) throw new HttpError(400, error, 'invalid_value');
    json(res, 201, { ok: true, id: await rpc(token, 'fin_record_value', { p_org: org.id, p_contract: contract.id, p_input: input }), period: { start: input.period_start, end: input.period_end } }, headers);
    return true;
  }
  if (req.method === 'POST' && !sub) {
    const b = valueInputFromForm(await readBody(req));
    const org = await memberOrganization(token, b.organization_id, ['BUYER']);
    const error = validateValueInput(b);
    if (error) throw new HttpError(400, error, 'invalid_value');
    const id = await rpc(token, 'fin_record_value', { p_org: org.id, p_contract: requireUuid(b.contract_id, 'contract_id'), p_input: b });
    json(res, 201, { ok: true, id, period: { start: b.period_start, end: b.period_end } }, headers);
    return true;
  }
  if (req.method === 'POST' && ['observe', 'invalidate'].includes(sub)) {
    const b = await readBody(req);
    const id = requireUuid(b.record_id, 'record_id');
    if (sub === 'observe') {
      const error = validateObservation(b);
      if (error) throw new HttpError(400, error, 'invalid_value_observation');
    } else if (typeof b.reason !== 'string' || b.reason.trim().length < 3 || b.reason.length > 1000 || /[<>]/.test(b.reason)) throw new HttpError(400, 'Justifique a invalidação (3 a 1000 caracteres, sem HTML).', 'invalid_value_reason');
    const result = await rpc(token, sub === 'observe' ? 'fin_observe_value' : 'fin_invalidate_value', { p_record: id, p_input: b });
    json(res, 201, { ok: true, id: result }, headers);
    return true;
  }
  throw new HttpError(405, 'Método indisponível.', 'method_not_allowed');
}
