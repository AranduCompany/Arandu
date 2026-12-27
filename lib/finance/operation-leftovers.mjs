// Dívida que já devia ter saído da carteira (ARA-51, ARA-58): a substituta contratada já começou, ou o vencimento final passou, e a
// operação continua ativa com saldo. Função pura sobre registros já lidos. Não conclui que ela foi quitada nem que há atraso: diz o
// que o registro mostra e pede a confirmação. Enquanto isso ela soma na dívida, no calendário e nos cenários.
import { latestBalances } from './portfolio.mjs';

const day = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

/**
 * Operação que nasceu da contratação de cada solicitação, pelos registros: solicitação → decisão → contrato → operação.
 * @param {{ requests:{id:string,status:string}[], decisions:{id:string,rfq_id:string}[], contracts:{id:string,decision_id:string,starts_on?:string|null}[], facilities:object[] }} input
 * @returns {Map<string, {facility_id:string, operation:string, starts_on:string|null}[]>} por solicitação contratada
 */
export function requestSuccessors({ requests, decisions, contracts, facilities }) {
  const contracted = new Set(requests.filter((row) => row.status === 'contracted').map((row) => row.id));
  const decided = new Map(decisions.filter((row) => contracted.has(row.rfq_id)).map((row) => [row.id, row.rfq_id]));
  const out = new Map();
  for (const contract of contracts) {
    const request = decided.get(contract.decision_id);
    if (!request) continue;
    const rows = facilities.filter((row) => row.contract_id === contract.id && row.status === 'active')
      .map((row) => ({ facility_id: row.id, operation: row.name || 'Operação sem nome', starts_on: day(row.starts_on) ?? day(contract.starts_on) }));
    if (rows.length) out.set(request, [...(out.get(request) ?? []), ...rows]);
  }
  return out;
}

/**
 * @param {{ asOf:string, facilities:object[], balances?:object[]|null, origins?:{contract_id:string,rfq_id:string}[], requests?:object[],
 *   successors?:Map<string,object[]> }} input  `balances` null = leitura que falhou
 * @returns {object[]} operações ativas que pedem confirmação, da mais antiga para a mais recente
 */
export function operationLeftovers({ asOf, facilities, balances = [], origins = [], requests = [], successors = new Map() }) {
  const latest = latestBalances((balances ?? []).filter((row) => row.outstanding_amount !== null && row.outstanding_amount !== undefined));
  const titles = new Map(requests.map((row) => [row.id, row.title]));
  // A solicitação nasce do contrato, não da operação: com mais de uma no mesmo contrato, não dá para saber qual foi substituída.
  const sharing = facilities.filter((row) => row.status === 'active' && row.contract_id).reduce((map, row) => map.set(row.contract_id, (map.get(row.contract_id) ?? 0) + 1), new Map());
  const out = [];
  for (const row of facilities) {
    // Linha de garantia não é dinheiro devido.
    if (row.status !== 'active' || row.kind === 'guarantee_line') continue;
    const last = latest.get(row.id) ?? null;
    // Saldo zerado não soma em lugar nenhum: encerrar vira arrumação, não pendência.
    if (last && Number(last.outstanding_amount) === 0) continue;
    const known = last ? day(last.as_of) : null;
    const replaced = origins.filter((origin) => row.contract_id && origin.contract_id === row.contract_id)
      .flatMap((origin) => (successors.get(origin.rfq_id) ?? []).map((next) => ({ ...next, request: { id: origin.rfq_id, title: titles.get(origin.rfq_id) ?? null } })))
      // Saldo registrado da data de início em diante é a empresa dizendo o que ficou da antiga depois da troca.
      .filter((next) => next.facility_id !== row.id && next.starts_on && next.starts_on <= asOf && !(known && known >= next.starts_on))
      .sort((a, b) => a.starts_on.localeCompare(b.starts_on))[0] ?? null;
    const matured = day(row.maturity_on) && day(row.maturity_on) < asOf ? day(row.maturity_on) : null;
    if (!replaced && !matured) continue;
    out.push({ facility_id: row.id, operation: row.name || 'Operação sem nome', legal_entity_id: row.legal_entity_id ?? null, contract_id: row.contract_id ?? null, currency: row.currency,
      reason: replaced ? 'replaced' : 'matured', since: replaced ? replaced.starts_on : matured, maturity_on: day(row.maturity_on), matured: Boolean(matured),
      successor: replaced ? { facility_id: replaced.facility_id, operation: replaced.operation, starts_on: replaced.starts_on } : null, shared: Boolean(replaced) && sharing.get(row.contract_id) > 1, request: replaced?.request ?? null,
      outstanding: last ? String(last.outstanding_amount) : null, balance_as_of: known, balance_state: balances === null ? 'unread' : last ? 'known' : 'missing' });
  }
  return out.sort((a, b) => a.since.localeCompare(b.since) || a.operation.localeCompare(b.operation, 'pt-BR'));
}
