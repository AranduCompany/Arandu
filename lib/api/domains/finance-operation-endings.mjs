// Operações que terminam em 90 dias e o que já existe para substituí-las (ARA-51, ARA-58). Só leitura, sob o JWT de quem pergunta.
// A solicitação é ligada ao contrato pelo evento que a própria renegociação grava (`rfq_created_from_contract`).
import { rest } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { OFFERS_OPEN, endingUntil, operationEndings, operationReplacements } from '../../finance/operation-endings.mjs';
import { operationLeftovers, requestSuccessors } from '../../finance/operation-leftovers.mjs';
import { GROUP_ENTITY } from '../../finance/financial-calendar.mjs';
import { mayBeSettled, settledContracts, withDebtClosed, withReplacedBy } from '../../finance/settled-contracts.mjs';
import { contractSuccessors } from '../../finance/contract-successor.mjs';
import { renewalSourceable } from '../../finance/contract-portfolio.mjs';

const LIMIT = 200;
const inList = (ids) => `(${ids.join(',')})`;

/**
 * Propostas e escolha das solicitações em curso, só com o que a comparação de prazos usa: quem enviou, em quantos dias contrata e até quando vale.
 * A registrada pela empresa conta quando pode ser comparada (conferida, da revisão atual, com o documento ao alcance).
 * @returns {Promise<Map<string,{received:{provider:string,contracting_days:string|null,valid_until:string|null}[], reviewing:number, choice:object|null}>>}
 */
async function readOffers(token, { org, requests }) {
  const going = (requests ?? []).filter((row) => OFFERS_OPEN.includes(row.status));
  if (!going.length) return new Map();
  const of = `&rfq_id=in.${inList(going.map((row) => row.id))}`, whole = (path) => completeRows(token, `${path}&limit=5000`, 5000), dates = 'contracting_days:terms->>contracting_days,valid_until:terms->>valid_until';
  const [portal, external, decisions] = await Promise.all([
    whole(`fin_proposals?select=id,rfq_id,provider_id,current_version&buyer_organization_id=eq.${org}${of}&status=in.(submitted,revised)&order=id.asc`),
    whole(`fin_external_proposal_current?select=id,rfq_id,provider_name,state,document_id,document_available,rfq_revision_matches,${dates}&organization_id=eq.${org}${of}&state=neq.withdrawn&order=id.asc`),
    going.some((row) => row.status === 'decided') ? whole(`fin_decisions?select=id,rfq_id,proposal_id,external_proposal_id,decided_at&organization_id=eq.${org}${of}&order=decided_at.desc,id.asc`) : []
  ]);
  const [versions, providers] = portal.length ? await Promise.all([
    whole(`fin_proposal_versions?select=proposal_id,version,${dates}&proposal_id=in.${inList(portal.map((row) => row.id))}&order=proposal_id.asc,version.asc`),
    whole(`fin_providers?select=id,name&organization_id=eq.${org}&id=in.${inList([...new Set(portal.map((row) => row.provider_id))])}&order=id.asc`)
  ]) : [[], []];
  const proposals = [
    ...portal.map((row) => {
      const sent = versions.find((v) => v.proposal_id === row.id && v.version === row.current_version);
      return { id: row.id, rfq_id: row.rfq_id, ready: true, provider: providers.find((p) => p.id === row.provider_id)?.name ?? 'instituição não identificada',
        contracting_days: sent?.contracting_days ?? null, valid_until: sent?.valid_until ?? null };
    }),
    ...external.map((row) => ({ id: row.id, rfq_id: row.rfq_id, ready: row.state === 'reviewed' && row.rfq_revision_matches && (!row.document_id || row.document_available), provider: row.provider_name, contracting_days: row.contracting_days, valid_until: row.valid_until ?? null }))
  ];
  return new Map(going.map(({ id, status }) => {
    const mine = proposals.filter((row) => row.rfq_id === id), ready = mine.filter((row) => row.ready), decision = status === 'decided' ? decisions.find((row) => row.rfq_id === id) : null;
    const chosen = decision && mine.find((row) => row.id === (decision.proposal_id ?? decision.external_proposal_id));
    return [id, { received: ready, reviewing: mine.length - ready.length, choice: chosen ? { ...chosen, decided_on: String(decision.decided_at).slice(0, 10) } : null }];
  }));
}

/**
 * @param {{ org:string, asOf:string, entity?:string|null }} scope  `entity` ausente = todas as que a pessoa lê, com o nível do grupo
 * @returns {Promise<object[]|null>} null numa data passada: contrato e solicitação são lidos no estado de hoje
 */
export async function readOperationEndings(token, { org, asOf, entity = null }) {
  if (asOf < todayUtc()) return null;
  const mine = `&organization_id=eq.${org}`;
  const facilities = await completeRows(token, `fin_facilities?select=id,name,kind,legal_entity_id,contract_id,currency,status,maturity_on,amortization,schedule_version,approved_limit::text${mine}${entity ? `&legal_entity_id=eq.${entity}` : ''}&status=eq.active&maturity_on=gte.${asOf}&maturity_on=lte.${endingUntil(asOf)}&order=maturity_on.asc&limit=${LIMIT}`, LIMIT);
  if (!facilities.length) return [];
  const ids = inList(facilities.map((row) => row.id)), contractIds = [...new Set(facilities.map((row) => row.contract_id).filter(Boolean))];
  const attempt = (read) => read.catch(() => null);
  const [balances, repayments, contracts, events] = await Promise.all([
    attempt(completeRows(token, `fin_facility_balances?select=facility_id,as_of,recorded_at,outstanding_amount::text,used_limit_amount::text${mine}&facility_id=in.${ids}&as_of=lte.${asOf}&order=as_of.desc&limit=10000`, 10000)),
    attempt(completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text${mine}&facility_id=in.${ids}&order=due_on.asc&limit=10000`, 10000)),
    contractIds.length ? attempt(rest(token, `fin_contracts?select=id,status${mine}&id=in.${inList(contractIds)}&limit=${LIMIT}`)) : [],
    contractIds.length ? attempt(completeRows(token, `fin_events?select=id,entity_id,metadata${mine}&entity_type=eq.rfq&event_type=eq.rfq_created_from_contract&metadata->>contract_id=in.${inList(contractIds)}&limit=1000`, 1000)) : []
  ]);
  const origins = events && events.map((row) => ({ contract_id: row.metadata?.contract_id, rfq_id: row.entity_id }));
  const rfqIds = [...new Set((origins ?? []).map((row) => row.rfq_id))];
  const requests = rfqIds.length ? await attempt(completeRows(token, `fin_rfqs?select=id,title,status,created_at,response_deadline${mine}&id=in.${inList(rfqIds)}&limit=1000`, 1000)) : [];
  const offers = await attempt(readOffers(token, { org, requests }));
  return operationEndings({ asOf, facilities, balances, repayments, contracts, origins, requests, offers });
}

/** Solicitação ou renovação já registrada no lugar de cada operação da carteira, em qualquer prazo. Pela organização, e não por
 *  uma lista de identificadores. Leitura que falha deixa a operação como não verificada; a carteira continua abrindo. */
export async function readReplacements(token, { org, facilities }) {
  if (!facilities.some((row) => row.status === 'active' && row.contract_id)) return [];
  const mine = `&organization_id=eq.${org}`, attempt = (path, limit) => completeRows(token, `${path}&limit=${limit}`, limit).catch(() => null);
  const [contracts, events, requests] = await Promise.all([
    attempt(`fin_contracts?select=id,status${mine}&order=id.asc`, 5000),
    attempt(`fin_events?select=id,entity_id,metadata${mine}&entity_type=eq.rfq&event_type=eq.rfq_created_from_contract&order=id.asc`, 5000),
    attempt(`fin_rfqs?select=id,title,status,created_at,response_deadline${mine}&status=neq.cancelled&order=id.asc`, 5000)
  ]);
  return operationReplacements({ asOf: todayUtc(), facilities, contracts, requests, origins: events && events.map((row) => ({ contract_id: row.metadata?.contract_id, rfq_id: row.entity_id })) });
}

/**
 * Dívida ativa que já venceu ou cuja substituta contratada já começou. `held`: operações e saldos (ou a leitura deles em curso) de quem
 * chama; sem isso, lê aqui.
 * Leitura que falha derruba esta parte inteira: "nenhuma" só pode sair de leitura completa.
 * @returns {Promise<object[]|null>} null numa data passada: solicitação, contrato e situação são lidos no estado de hoje
 */
export async function readOperationLeftovers(token, { org, asOf, held = null }) {
  if (asOf < todayUtc()) return null;
  const mine = `&organization_id=eq.${org}`, whole = (path, limit) => completeRows(token, `${path}${mine}&order=id.asc&limit=${limit}`, limit);
  const [facilities, events] = await Promise.all([
    held?.facilities ?? whole(`fin_facilities?select=id,name,kind,legal_entity_id,contract_id,currency,status,starts_on,maturity_on&status=eq.active&or=(maturity_on.lt.${asOf},contract_id.not.is.null)`, 5000),
    // Carteira já em mãos e sem contrato: não há solicitação a procurar, só o vencimento a conferir.
    held && !held.facilities.some((row) => row.status === 'active' && row.contract_id) ? []
      : whole('fin_events?select=id,entity_id,metadata&entity_type=eq.rfq&event_type=eq.rfq_created_from_contract', 5000)
  ]);
  const active = facilities.filter((row) => row.status === 'active'), contracts = new Set(active.map((row) => row.contract_id).filter(Boolean));
  const origins = events.map((row) => ({ contract_id: row.metadata?.contract_id, rfq_id: row.entity_id })).filter((row) => contracts.has(row.contract_id));
  const requests = origins.length ? await whole('fin_rfqs?select=id,title,status&status=eq.contracted', 5000) : [], started = new Set(origins.map((row) => row.rfq_id));
  const [decisions, signed] = requests.some((row) => started.has(row.id))
    ? await Promise.all([whole('fin_decisions?select=id,rfq_id', 5000), whole('fin_contracts?select=id,decision_id,starts_on&decision_id=not.is.null', 5000)]) : [[], []];
  const successors = requestSuccessors({ requests: requests.filter((row) => started.has(row.id)), decisions, contracts: signed, facilities: active });
  const read = (balances) => operationLeftovers({ asOf, facilities: active, balances, origins, requests, successors });
  if (held?.balances) return read(await held.balances);
  // Sem saldo nenhum em mãos, a primeira passada diz quais operações interessam; só o saldo delas é lido.
  const ids = read([]).map((row) => row.facility_id);
  if (!ids.length) return [];
  return read(await completeRows(token, `fin_facility_balances?select=facility_id,as_of,recorded_at,outstanding_amount::text${mine}${ids.length <= LIMIT ? `&facility_id=in.${inList(ids)}` : ''}&as_of=lte.${asOf}&order=as_of.desc&limit=20000`, 20000));
}

/**
 * Contratos em que toda operação já foi encerrada. Quase sempre são poucas encerradas, então a leitura começa por elas e só pergunta
 * pelas ativas dos mesmos contratos.
 */
async function readSettledContracts(token, { org, contractId = null }) {
  const read = (filter) => completeRows(token, `fin_facilities?select=id,name,contract_id,status&organization_id=eq.${org}${filter}&order=id.asc&limit=5000`, 5000);
  const closed = await read(`&status=eq.matured&contract_id=${contractId ? `eq.${contractId}` : 'not.is.null'}`), ids = [...new Set(closed.map((row) => row.contract_id))];
  if (!ids.length) return new Map();
  return settledContracts([...closed, ...await read(`&status=in.(active,prospective)&contract_id=${ids.length <= LIMIT ? `in.${inList(ids)}` : 'not.is.null'}`)]);
}

/** Os contratos com `debt_closed`. Sem contrato de crédito vigente nada é lido; se a leitura falhar, eles voltam como vieram. */
export async function markSettled(token, org, contracts) {
  if (!contracts.some(mayBeSettled)) return contracts;
  const settled = await readSettledContracts(token, { org, contractId: contracts.length === 1 ? contracts[0].id : null }).catch(() => null);
  return contracts.map((row) => withDebtClosed(row, settled));
}

/** Os contratos vigentes que nasceram de solicitações criadas a partir destes: solicitação, decisão e só então o contrato dela. Sem solicitação de renovação, uma ida ao banco basta. */
async function readSuccessorContracts(token, { org, contracts }) {
  const mine = `&organization_id=eq.${org}`, whole = (path) => completeRows(token, `${path}${mine}&order=id.asc&limit=5000`, 5000), asked = new Set(contracts.map((row) => row.id));
  const among = (column, ids) => (ids.length <= LIMIT ? `&${column}=in.${inList(ids)}` : '');
  const events = await whole(`fin_events?select=id,entity_id,metadata&entity_type=eq.rfq&event_type=eq.rfq_created_from_contract${contracts.length === 1 ? `&metadata->>contract_id=eq.${contracts[0].id}` : ''}`);
  const origins = events.map((row) => ({ contract_id: row.metadata?.contract_id, rfq_id: row.entity_id })).filter((row) => asked.has(row.contract_id));
  if (!origins.length) return new Map();
  const rfqs = [...new Set(origins.map((row) => row.rfq_id))];
  const [decisions, underway] = await Promise.all([whole(`fin_decisions?select=id,rfq_id${among('rfq_id', rfqs)}`), whole(`fin_rfqs?select=id${among('id', rfqs)}&status=in.(draft,open,collecting,comparing,decided)`)]);
  const chosen = decisions.filter((row) => rfqs.includes(row.rfq_id)).map((row) => row.id);
  if (!chosen.length) return new Map();
  const signed = await whole(`fin_contracts?select=id,title,decision_id,starts_on,provider:fin_providers(name)&status=in.(active,renewing)&decision_id=not.is.null${among('decision_id', chosen)}`);
  return contractSuccessors({ origins, decisions, underway: underway.map((row) => row.id), signed: signed.map(({ provider, ...row }) => ({ ...row, provider_name: provider?.name ?? null })) });
}

/** Os contratos com `replaced_by`. Leitura que falha devolve as linhas como vieram: nada é afirmado sobre substituto. */
async function markReplaced(token, org, contracts) {
  const asked = contracts.filter(renewalSourceable);
  if (!asked.length) return contracts;
  const successors = await readSuccessorContracts(token, { org, contracts: asked }).catch(() => null);
  return contracts.map((row) => (renewalSourceable(row) ? withReplacedBy(row, successors) : row));
}

/** O que o registro já diz do contrato e muda a pergunta sobre ele: a dívida encerrada e o substituto assinado. O que não pôde ser conferido vem marcado. */
export async function markContracts(token, org, contracts) {
  const [settled, replaced] = await Promise.all([markSettled(token, org, contracts), markReplaced(token, org, contracts)]);
  return settled.map((row, at) => {
    const known = Object.hasOwn(replaced[at], 'replaced_by'), missed = (mayBeSettled(row) && !Object.hasOwn(row, 'debt_closed')) || (renewalSourceable(row) && !known);
    return known || missed ? { ...row, ...(known ? { replaced_by: replaced[at].replaced_by } : {}), ...(missed ? { endings_unread: true } : {}) } : row;
  });
}

/** Só as linhas do recorte: as do grupo e das unidades valem para a empresa e vêm com o lugar delas dito. */
function placed(rows, { entity, names, units = [] }) {
  const unitNames = new Map(units.map((unit) => [unit.id, unit.name]));
  return rows.map((row) => ({ ...row, legal_entity_id: row.legal_entity_id && String(row.legal_entity_id).toLowerCase() })).filter((row) => !entity || !row.legal_entity_id || row.legal_entity_id === entity || unitNames.has(row.legal_entity_id))
    .map((row) => ({ ...row, entity: row.legal_entity_id ? names.get(row.legal_entity_id) ?? 'Não informada' : GROUP_ENTITY, place: !entity || row.legal_entity_id === entity ? null : row.legal_entity_id ? `da unidade ${unitNames.get(row.legal_entity_id)}` : 'no nível do grupo' }));
}

/** Operações do recorte que terminam em 90 dias, e as que já deviam ter saído da carteira. */
export const readScopeEndings = (token, scope) => readOperationEndings(token, { org: scope.org, asOf: scope.asOf }).then((rows) => placed(rows, scope));
export const readScopeLeftovers = (token, scope) => readOperationLeftovers(token, { org: scope.org, asOf: scope.asOf }).then((rows) => placed(rows, scope));
