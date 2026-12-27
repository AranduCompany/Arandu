import { HttpError, json } from '../../api-core.mjs';
import { query, requireUuid } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { readScope } from './finance-economic-structure.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { reconcileBalances, settledSince } from '../../finance/balance-reconciliation.mjs';
import { pendingMovement, reconciliationTaskTitle } from '../../finance/balance-reconciliation-copy.mjs';

// Saldo × pagamentos × cronograma (ARA-34).
//
// GET /api/finance/balance-reconciliation?organization_id[&legal_entity_id][&facility_id]
//   Só leitura, sob o JWT da pessoa: operação que ela não enxerga não entra.
//   Pagamentos e cronograma são leituras à parte. Sem pagamentos nada é conferido; sem cronograma a conta segue e a resposta diz.
//   Com uma operação, todos os períodos voltam; na lista, só o que pede conferência.
const FACILITY_LIMIT = 2000, BALANCE_LIMIT = 10000, PAYMENT_LIMIT = 10000, REPAYMENT_LIMIT = 20000;

export async function readBalanceReconciliation(token, { org, entity = null, today }, { facilityId = null } = {}) {
  const mine = `&organization_id=eq.${org}`;
  const all = await completeRows(token, `fin_facilities?select=id,name,kind,currency,status,contract_id,legal_entity_id${mine}&status=in.(active,matured)${facilityId ? `&id=eq.${facilityId}` : ''}${entity ? `&legal_entity_id=eq.${entity}` : ''}&order=id.asc&limit=${FACILITY_LIMIT}`, FACILITY_LIMIT);
  // Da encerrada interessa a quitação recente; o histórico das demais não é lido.
  const closed = all.filter((row) => row.status === 'matured').map((row) => row.id);
  const recent = new Set(closed.length ? (await completeRows(token, `fin_facility_balances?select=id,facility_id${mine}&outstanding_amount=eq.0&as_of=gte.${settledSince(today)}&order=id.asc&limit=${BALANCE_LIMIT}`, BALANCE_LIMIT, { facilities: closed })).map((row) => row.facility_id) : []);
  const facilities = all.filter((row) => row.status !== 'matured' || recent.has(row.id));
  if (!facilities.length) return reconcileBalances({ today, facilities, balances: [], payments: [], repayments: [] });
  const only = { facilities: facilities.map((row) => row.id) };
  const read = (path, limit) => completeRows(token, `${path}${mine}&limit=${limit}`, limit, only);
  const [balances, payments, repayments] = await Promise.all([
    read(`fin_facility_balances?select=facility_id,as_of,outstanding_amount::text,source,source_reference,recorded_at&as_of=lte.${today}&order=id.asc`, BALANCE_LIMIT),
    read('fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,paid_on,currency,principal_amount::text,schedule_due_on,verification_status&order=id.asc', PAYMENT_LIMIT).catch(() => null),
    read('fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text&order=due_on.asc', REPAYMENT_LIMIT).catch(() => null)
  ]);
  return reconcileBalances({ today, facilities, balances, payments, repayments });
}

export async function handleBalanceReconciliation(req, res, { resource, sub, token, headers }) {
  if (resource !== 'balance-reconciliation' || sub) return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req);
  if (params.has('as_of')) throw new HttpError(400, 'Os saldos são conferidos na data de hoje.', 'invalid_as_of');
  const facilityId = params.has('facility_id') ? requireUuid(params.get('facility_id'), 'facility_id').toLowerCase() : null;
  const { org, entity } = await readScope(token, params);
  const [data, tasks] = await Promise.all([
    readBalanceReconciliation(token, { org, entity, today: todayUtc() }, { facilityId }),
    // A tarefa aberta é reconhecida pelo título e pelo contrato. Sem essa leitura, a conferência continua válida, e a tela
    // diz que não sabe se alguém já cuida do item (`tasks_read`).
    completeRows(token, `fin_tasks?select=id,title,related_id,due_on,assignee_id&organization_id=eq.${org}&status=eq.open&related_type=eq.contract&title=like.Conferir%20saldo*&limit=2000`, 2000).catch(() => null)
  ]);
  const open = new Map((tasks ?? []).map((task) => [`${task.related_id}|${task.title}`, { id: task.id, title: task.title, due_on: task.due_on, assignee_id: task.assignee_id }]));
  const operations = data.operations.map((row) => {
    const pending = pendingMovement(row);
    return { ...row, movements: facilityId ? row.movements : pending ? [pending] : [], task: pending && row.contract_id ? open.get(`${row.contract_id}|${reconciliationTaskTitle(row)}`) ?? null : null };
  });
  json(res, 200, { ok: true, api_version: 'balance-reconciliation-v1', ...data, tasks_read: tasks !== null, operations }, headers);
  return true;
}
