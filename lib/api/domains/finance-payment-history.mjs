import { HttpError, json } from '../../api-core.mjs';
import { query, requireUuid, rest, entityFilter, memberOrganization } from './finance-core.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { readScope } from './finance-economic-structure.mjs';
import { paymentsToReview, pendingPayments } from '../../finance/payment-review.mjs';
import { installmentsDue, overdueInstallments, paymentLedger } from '../../finance/payment-ledger.mjs';
import { HISTORY_MONTHS, buildPaymentHistory, historyWindows } from '../../finance/payment-history.mjs';
import { groupLevelPayments } from '../../finance/group-level-debt.mjs';

// Evolução do custo pago e pago × cronograma (ARA-51).
//
// GET /api/finance/spend/history?organization_id[&legal_entity_id][&provider_id][&months=3|6|12]
//   Sem legal_entity_id a leitura é do grupo: as entidades que a pessoa enxerga, sob RLS. Só leitura, sob o JWT do usuário.
//   Na leitura de uma empresa, `group_level` diz o que foi lançado sem uma empresa específica, e `unit_level`, nas unidades dela: ficam à parte, fora de todo total.
//   provider_id recorta operações, pagamentos e tarifas de uma instituição, inclusive no que é dito à parte.
//   Pagamentos e operações são a base: se falharem, a leitura falha. Cronograma, tarifas e nomes que falharem voltam nulos e
//   a tela diz que não foram lidos.
//
// GET /api/finance/facility-payments?facility_id
//   Os lançamentos de uma operação, com estorno e conferência, e as parcelas vencidas sem lançamento. Lançar, conferir e
//   estornar continuam em finance-portfolio.mjs (POST); quem pode é decidido lá e no banco.
//
// GET /api/finance/facility-payments/open?organization_id
//   As parcelas vencidas sem lançamento, nos últimos 12 meses, de todas as operações que a pessoa enxerga, e os lançamentos que valem nelas, para registrar várias de
//   uma vez; a tela recorta por empresa. Se o cronograma ou os pagamentos falharem, a leitura falha: uma lista incompleta faria lançar o que já existe.
//
// GET /api/finance/facility-payments/unverified?organization_id
//   O que espera conferência, por fonte, sem o que a própria pessoa lançou. Conferir continua um a um no POST facility-payments/verify.
//
// GET /api/finance/facility-payments/pending?organization_id
//   As duas leituras acima em contagem por operação, para a fila da Central. Cada uma falha sozinha e volta nula.
const OPEN_BATCH_MONTHS = 12;
const PAYMENT_LIMIT = 5000;
const REPAYMENT_LIMIT = 20000;
const FEE_LIMIT = 2000;

async function readLedger(token, params) {
  const id = requireUuid(params.get('facility_id'), 'facility_id');
  const [facility] = await rest(token, `fin_facilities?select=id,organization_id,name,currency,indexer,provider_id,status&id=eq.${id}&limit=1`);
  if (!facility) throw new HttpError(404, 'Operação indisponível.', 'not_found');
  const mine = `&organization_id=eq.${facility.organization_id}&facility_id=eq.${id}`;
  const [payments, repayments] = await Promise.all([
    completeRows(token, 'fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,currency,principal_amount::text,interest_amount::text,monetary_correction_amount::text,fees_amount::text,charges_amount::text,'
      + `schedule_due_on,source_type,source_reference,evidence_reference,verification_status,verified_by,verified_at,verification_reason,recorded_by,recorded_at${mine}&order=paid_on.desc,id.asc&limit=1000`, 1000),
    completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text,recorded_at${mine}&order=due_on.asc&limit=5000`, 5000).catch(() => null)
  ]);
  return paymentLedger({ facility, payments, repayments, today: todayUtc() });
}

async function readOpenInstallments(token, org) {
  const today = todayUtc(), from = `${historyWindows(today, OPEN_BATCH_MONTHS + 1).months[0]}-01`;
  const facilities = await completeRows(token, `fin_facilities?select=id,name,currency,indexer,provider_id,status&organization_id=eq.${org}&status=in.(active,matured)&order=id.asc&limit=2000`, 2000);
  if (!facilities.length) return { as_of: today, installments: [], payments: [] };
  const ids = facilities.map((row) => row.id);
  const [payments, repayments] = await Promise.all([
    completeRows(token, 'fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,currency,principal_amount::text,interest_amount::text,monetary_correction_amount::text,fees_amount::text,charges_amount::text,verification_status,recorded_at'
      + `&organization_id=eq.${org}&competence=gte.${from}&order=competence.asc,id.asc&limit=${PAYMENT_LIMIT}`, PAYMENT_LIMIT, { facilities: ids }),
    completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text,recorded_at&organization_id=eq.${org}&order=due_on.asc,facility_id.asc&limit=${REPAYMENT_LIMIT}`, REPAYMENT_LIMIT, { facilities: ids })
  ]);
  const installments = overdueInstallments({ facilities, payments, repayments, today, months: OPEN_BATCH_MONTHS });
  if (installments === null) throw new HttpError(502, 'Não foi possível conferir as parcelas vencidas.', 'invalid_operational_response');
  const reversed = new Set(payments.filter((row) => row.entry_kind === 'reversal').map((row) => row.reverses_payment_id));
  const live = payments.filter((row) => row.entry_kind === 'payment' && row.verification_status !== 'rejected' && !reversed.has(row.id));
  return { as_of: today, installments, payments: live.map(({ id: _id, entry_kind: _kind, reverses_payment_id: _reverses, verification_status: _status, recorded_at: _on, ...row }) => row) };
}

async function readUnverified(token, org, viewer) {
  const today = todayUtc(), columns = 'id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,currency,principal_amount::text,interest_amount::text,monetary_correction_amount::text,fees_amount::text,charges_amount::text,'
    + 'source_type,source_reference,evidence_reference,verification_status,recorded_by,recorded_at';
  const waiting = await completeRows(token, `fin_facility_payments?select=facility_id,competence&organization_id=eq.${org}&entry_kind=eq.payment&verification_status=eq.unverified&order=competence.asc,id.asc&limit=${PAYMENT_LIMIT}`, PAYMENT_LIMIT);
  if (!waiting.length) return { groups: [], own: [], schedule_read: true };
  const ids = [...new Set(waiting.map((row) => row.facility_id))], from = waiting[0].competence;
  const [facilities, payments, repayments] = await Promise.all([
    completeRows(token, `fin_facilities?select=id,name,currency,indexer,provider_id,status&organization_id=eq.${org}&order=id.asc&limit=2000`, 2000),
    completeRows(token, `fin_facility_payments?select=${columns}&organization_id=eq.${org}&competence=gte.${from}&order=competence.asc,id.asc&limit=${PAYMENT_LIMIT}`, PAYMENT_LIMIT, { facilities: ids }),
    completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text,recorded_at&organization_id=eq.${org}&order=due_on.asc,facility_id.asc&limit=${REPAYMENT_LIMIT}`, REPAYMENT_LIMIT, { facilities: ids }).catch(() => null)
  ]);
  return paymentsToReview({ facilities, payments, repayments, viewer, today });
}

export async function readPending(token, org, viewer) {
  const optional = async (work) => { try { return await work(); } catch { return null; } };
  const [facilities, open, review] = await Promise.all([completeRows(token, `fin_facilities?select=id,name,legal_entity_id&organization_id=eq.${org}&order=id.asc&limit=2000`, 2000),
    optional(() => readOpenInstallments(token, org)), optional(() => readUnverified(token, org, viewer))]);
  return pendingPayments({ facilities, installments: open && open.installments, review });
}

/** Parcelas que vencem de hoje até `until`, de todas as operações ativas que a pessoa enxerga. Pagamento já lançado para o mesmo vencimento tira a parcela da lista. */
export async function readInstallmentsDue(token, org, { from, until }) {
  const mine = `&organization_id=eq.${org}`;
  const repayments = await completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text${mine}&due_on=gte.${from}&due_on=lte.${until}&order=due_on.asc,facility_id.asc&limit=2000`, 2000);
  if (!repayments.length) return [];
  const [facilities, payments] = await Promise.all([
    completeRows(token, `fin_facilities?select=id,name,legal_entity_id,currency,schedule_version,maturity_on${mine}&status=eq.active&order=id.asc&limit=2000`, 2000),
    completeRows(token, `fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,schedule_due_on${mine}&or=(entry_kind.eq.reversal,and(schedule_due_on.gte.${from},schedule_due_on.lte.${until}))&order=id.asc&limit=${PAYMENT_LIMIT}`, PAYMENT_LIMIT)
  ]);
  return installmentsDue({ facilities, repayments, payments, from, until });
}

/** Pagamentos do período, contra o cronograma. `scope` vem de readScope; `entity: 'group'` lê só o que não tem uma empresa; `provider` recorta uma instituição. */
export async function readPaymentHistory(token, { org, entity, asOf, provider = null }, months) {
  const window = historyWindows(asOf, months);
  const scoped = `&organization_id=eq.${org}${entity ? `&legal_entity_id=${entityFilter(entity)}` : ''}${provider ? `&provider_id=eq.${provider}` : ''}`;
  const known = `&recorded_at=lte.${asOf}T23:59:59.999Z`;
  const optional = async (work) => { try { return await work(); } catch { return null; } };
  const operations = completeRows(token, `fin_facilities?select=id,name,provider_id,currency,indexer,status,legal_entity_id${scoped}&order=name.asc&limit=2000`, 2000);
  const only = (rows) => (entity || provider ? rows.map((row) => row.id) : null);
  const [payments, facilities, fees, providers] = await Promise.all([
    // O pagamento segue a operação: quando ela muda de empresa, o que já foi pago vai junto.
    operations.then((rows) => completeRows(token, 'fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,currency,principal_amount::text,interest_amount::text,monetary_correction_amount::text,fees_amount::text,charges_amount::text,verification_status,verified_at,recorded_at'
      + `&organization_id=eq.${org}&competence=gte.${window.previousFrom}&competence=lte.${asOf}&paid_on=lte.${asOf}${known}&order=competence.asc,id.asc&limit=${PAYMENT_LIMIT}`, PAYMENT_LIMIT, { facilities: only(rows) })),
    operations,
    optional(() => completeRows(token, `fin_fee_observations?select=id,provider_id,service,currency,period_start,period_end,observed_amount::text,verification_status${scoped}&period_end=gte.${window.from}&period_start=lte.${asOf}&order=period_start.asc&limit=${FEE_LIMIT}`, FEE_LIMIT)),
    optional(() => completeRows(token, `fin_providers?select=id,name&organization_id=eq.${org}&limit=1000`, 1000))
  ]);
  // Operação encerrada só entra se teve pagamento no período: senão pareceria uma lacuna de lançamento.
  const paid = new Set(payments.map((row) => row.facility_id));
  const book = facilities.filter((row) => row.status === 'active' || paid.has(row.id));
  const ids = book.map((row) => row.id);
  const repayments = await optional(async () => (ids.length ? completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text,recorded_at&organization_id=eq.${org}`
    + `${known}&order=due_on.asc,facility_id.asc&limit=${REPAYMENT_LIMIT}`, REPAYMENT_LIMIT, { facilities: only(book) }) : []));
  const history = buildPaymentHistory({ asOf, months, payments, repayments, facilities: book, providerNames: providers && new Map(providers.map((row) => [row.id, row.name])), fees });
  if (!history.ok) throw new HttpError(502, 'Não foi possível montar a evolução dos pagamentos.', history.reason);
  return { history, payments, book };
}

/** Na leitura de uma empresa, o que foi pago ou cobrado sem uma empresa específica. Falha é dita, nunca vira "não há". */
export const readGroupPayments = async (token, scope, months) => (scope.entity
  ? readPaymentHistory(token, { ...scope, entity: 'group' }, months).then((read) => groupLevelPayments(read.history), () => ({ status: 'unavailable' })) : null);

/** O mesmo para as unidades (filiais) da empresa: uma leitura só, para todas elas. */
export const readUnitPayments = async (token, scope, months) => (scope.entity && scope.units?.length
  ? readPaymentHistory(token, { ...scope, entity: scope.units.map((unit) => unit.id) }, months).then((read) => groupLevelPayments(read.history), () => ({ status: 'unavailable' })) : null);

export async function handlePaymentHistory(req, res, { resource, sub, token, session, headers }) {
  if (resource === 'facility-payments' && !sub && req.method === 'GET') {
    json(res, 200, { ok: true, ...await readLedger(token, query(req)) }, headers);
    return true;
  }
  if (resource === 'facility-payments' && sub === 'open' && req.method === 'GET') {
    json(res, 200, { ok: true, ...await readOpenInstallments(token, (await memberOrganization(token, query(req).get('organization_id'), ['BUYER'])).id) }, headers);
    return true;
  }
  if (resource === 'facility-payments' && sub === 'pending' && req.method === 'GET') {
    json(res, 200, { ok: true, ...await readPending(token, (await memberOrganization(token, query(req).get('organization_id'), ['BUYER'])).id, session.user.id) }, headers);
    return true;
  }
  if (resource === 'facility-payments' && sub === 'unverified' && req.method === 'GET') {
    json(res, 200, { ok: true, ...await readUnverified(token, (await memberOrganization(token, query(req).get('organization_id'), ['BUYER'])).id, session.user.id) }, headers);
    return true;
  }
  if (resource !== 'spend' || sub !== 'history') return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req);
  const months = params.has('months') ? Number(params.get('months')) : HISTORY_MONTHS[0];
  if (!HISTORY_MONTHS.includes(months)) throw new HttpError(400, 'Período: 3, 6 ou 12 meses.', 'invalid_months');
  // As operações são lidas no estado de hoje: um corte passado misturaria a carteira atual com os pagamentos da época.
  if (params.has('as_of')) throw new HttpError(400, 'A evolução dos pagamentos é lida na data de hoje.', 'invalid_as_of');
  const provider = params.has('provider_id') ? requireUuid(params.get('provider_id'), 'provider_id').toLowerCase() : null;
  const scope = { ...await readScope(token, params), provider };
  const [{ history, book }, group_level, unit_level] = await Promise.all([readPaymentHistory(token, scope, months), readGroupPayments(token, scope, months), readUnitPayments(token, scope, months)]);
  const entityOf = new Map(book.map((row) => [row.id, scope.names.get(String(row.legal_entity_id ?? '').toLowerCase()) ?? 'Nível de grupo']));
  json(res, 200, { ...history, group_level, unit_level, scope: scope.entity ? 'entity' : 'group', api_version: 'payment-history-v1', entities: Object.fromEntries(entityOf),
    boundary: 'Só o que foi lançado. Diferença contra o cronograma não indica, por si, cobrança indevida ou inadimplência. Moedas não são somadas.' }, headers);
  return true;
}
