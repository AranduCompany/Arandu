// Operação que termina logo (ARA-51, ARA-58): quanto ainda se deve, o que vence no último dia e em que pé está a substituição.
// Função pura sobre registros já lidos. Não recomenda renovar nem trocar de instituição, e não supõe que falte plano: quitar com
// o próprio caixa é uma saída que o registro não mostra. Leitura que falhou é dita, nunca vira "nada registrado".
import { declaredDebtSchedule } from './debt-intelligence.mjs';
import { latestBalances } from './portfolio.mjs';
import { proposalValidity } from './proposal-validity.mjs';
import { AWAITING_RESPONSE, availableOn, contractingTiming, responseTiming } from './refinancing-timeline.mjs';

export const ENDING_DAYS = 90;
const DAY = 86400000;
export const endingUntil = (asOf) => new Date(Date.parse(`${asOf}T00:00:00Z`) + ENDING_DAYS * DAY).toISOString().slice(0, 10);

// Linha em que o que acaba é a disponibilidade, além do saldo.
const LINES = new Set(['revolving_credit', 'overdraft', 'receivables_line', 'guarantee_line']);
// Da mais adiantada para a menos: havendo mais de uma solicitação do mesmo contrato, vale a que já andou mais.
const PROGRESS = ['contracted', 'decided', 'comparing', 'collecting', 'open', 'draft'];
/** Estados em que as propostas recebidas, ou a escolhida, dizem se a troca cabe antes do vencimento. */
export const OFFERS_OPEN = Object.freeze(['decided', 'comparing', 'collecting', 'open']);
const cents = (value) => (value === null || value === undefined ? null : Math.round(Number(value) * 100));
const amount = (value) => (value === null ? null : (value / 100).toFixed(2));

/**
 * O que as instituições já enviaram, contra o vencimento: só o prazo para contratar que elas informaram, contado de hoje ou,
 * havendo escolha, do dia dela. `reviewing`: registradas pela empresa e ainda fora da comparação. `expired`: com a validade vencida,
 * só quando há; `standing`: as que não venceram e cabem no prazo. Validade ou prazo não informado não conta contra a proposta.
 */
function offersReading({ received, reviewing = 0, choice }, { maturityOn, asOf }) {
  const timing = contractingTiming({ proposals: received, maturityOn, asOf }), on = choice && availableOn(choice.decided_on, choice.contracting_days);
  const past = (row) => proposalValidity(row, asOf)?.expired === true, isLate = (row) => (availableOn(asOf, row.contracting_days) ?? '') > maturityOn, expired = received.filter(past).length;
  return { received: received.length, reviewing, late: timing?.late ?? [], unknown: timing?.unknown.length ?? 0,
    ...(expired ? { expired, standing: received.filter((row) => !past(row) && !isLate(row)).length } : {}),
    choice: choice && { provider: choice.provider, available_on: on, late: on !== null && on > maturityOn, ...(past(choice) ? { expired_on: proposalValidity(choice, asOf).on } : {}) } };
}

function replacementOf(facility, { asOf, contracts, origins, requests, offers }) {
  if (!facility.contract_id) return { state: 'no_contract', request: null };
  const contract = contracts?.find((row) => row.id === facility.contract_id);
  if (!contract || !origins || !requests) return { state: 'unread', request: null };
  const started = new Set(origins.filter((row) => row.contract_id === contract.id).map((row) => row.rfq_id));
  const [request] = requests.filter((row) => started.has(row.id) && PROGRESS.includes(row.status))
    .sort((a, b) => PROGRESS.indexOf(a.status) - PROGRESS.indexOf(b.status) || String(b.created_at).localeCompare(String(a.created_at)));
  if (request) {
    // Enquanto a resposta é esperada, o prazo dela diz se a substituição ainda cabe antes do vencimento.
    // Prazo que não veio na leitura não é prazo que não existe.
    const deadline = request.response_deadline, response = deadline !== undefined && AWAITING_RESPONSE.includes(request.status) ? responseTiming({ deadline, maturityOn: facility.maturity_on, asOf }) : null;
    // `offers`: por solicitação em curso; `null` quando a leitura falhou, ausente quando quem chama não lê propostas.
    const sent = offers === null ? null : offers?.get(request.id), going = offers === null ? OFFERS_OPEN.includes(request.status) : Boolean(sent);
    return { state: 'request', request: { id: request.id, title: request.title, status: request.status, ...(response ? { response: { ...response, deadline } } : {}), ...(going ? { offers: sent && offersReading(sent, { maturityOn: facility.maturity_on, asOf }) } : {}) } };
  }
  return { state: contract.status === 'renewing' ? 'renewing' : 'none', request: null };
}

/** O que já existe no lugar de cada operação ativa. Sem contrato ou sem nada registrado, a operação fica de fora: quem lê já sabe. */
export function operationReplacements({ asOf, facilities, contracts, origins, requests }) {
  return facilities.filter((row) => row.status === 'active').map((row) => ({ facility_id: row.id, ...replacementOf(row, { asOf, contracts, origins, requests }) }))
    .filter((row) => !['none', 'no_contract'].includes(row.state));
}

/**
 * @param {{ asOf:string, facilities:object[], balances?:object[]|null, repayments?:object[]|null, contracts?:object[]|null,
 *   origins?:{contract_id:string,rfq_id:string}[]|null, requests?:object[]|null,
 *   offers?:Map<string,{received:object[],reviewing:number,choice:object|null}>|null }} input  `null` = leitura que falhou
 * @returns {object[]} operações ativas com vencimento final entre a data e 90 dias depois, da mais próxima para a mais distante
 */
export function operationEndings({ asOf, facilities, balances = [], repayments = [], contracts = [], origins = [], requests = [], offers }) {
  const until = endingUntil(asOf);
  const ending = facilities.filter((row) => row.status === 'active' && row.maturity_on >= asOf && row.maturity_on <= until);
  const schedule = new Map(declaredDebtSchedule({ facilities: ending, balances: balances ?? [], repayments: repayments ?? [], today: asOf }).items.map((item) => [item.facility_id, item]));
  const latest = latestBalances(balances ?? []);
  return ending.map((row) => {
    const item = schedule.get(row.id), owed = balances === null ? null : cents(item.outstanding);
    // Só o cronograma que fecha com o saldo diz o que vence no último dia; sem cronograma, a operação em parcela única vence inteira.
    const last = item.status === 'available' ? item.cashflows.find((flow) => flow.due_on === row.maturity_on)?.principal_cents ?? null
      : repayments !== null && row.amortization === 'bullet' && item.reasons.every((code) => code === 'future_schedule_missing') ? owed : null;
    return { facility_id: row.id, operation: row.name, legal_entity_id: row.legal_entity_id ?? null, contract_id: row.contract_id ?? null, currency: row.currency, maturity_on: row.maturity_on,
      days: Math.round((Date.parse(row.maturity_on) - Date.parse(asOf)) / DAY), outstanding: amount(owed), balance_state: balances === null ? 'unread' : owed === null ? 'missing' : 'known', balance_as_of: item.as_of ?? null,
      last_principal: amount(last), ...(repayments === null ? { schedule_unread: true } : {}), used: LINES.has(row.kind) && owed === null ? amount(cents(latest.get(row.id)?.used_limit_amount)) : null, limit: LINES.has(row.kind) && row.approved_limit !== null && row.approved_limit !== undefined ? amount(cents(row.approved_limit)) : null, ...replacementOf(row, { asOf, contracts, origins, requests, offers }) };
  }).sort((a, b) => a.maturity_on.localeCompare(b.maturity_on) || a.operation.localeCompare(b.operation, 'pt-BR'));
}
