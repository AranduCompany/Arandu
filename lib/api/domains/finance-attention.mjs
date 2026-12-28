// O que a dívida do grupo e as missões em andamento pedem de quem lê, para a fila do Painel (ARA-58). Só leitura, sob o JWT de quem pergunta.
import { HttpError, json } from '../../api-core.mjs';
import { memberOrganization, query } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { readOperationsQueue } from './finance-economic-missions.mjs';
import { readOperationEndings, readOperationLeftovers } from './finance-operation-endings.mjs';
import { readInstallmentsDue, readPending } from './finance-payment-history.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';

/** Parcela que vence nesta janela entra na fila: é o tempo de conferir o caixa. */
const DUE_DAYS = 7;

/** Pedidos de exceção que esta pessoa pode decidir: os de outra pessoa, para quem administra a equipe. Os demais seguem em Covenants. */
async function readExceptions(token, org, viewer) {
  const mine = `&organization_id=eq.${org}`;
  const waiting = (await completeRows(token, `fin_covenant_waivers?select=period_id,requested_by${mine}&status=eq.requested&order=period_id.asc&limit=500`, 500)).filter((row) => row.requested_by !== viewer);
  if (!waiting.length) return [];
  const ids = [...new Set(waiting.map((row) => row.period_id))].slice(0, 200);
  return completeRows(token, `fin_obligation_monitor?select=id,title,legal_entity_id,contract_id,task_id${mine}&id=in.(${ids.join(',')})&cancellation_reason=is.null&order=id.asc&limit=500`, 500);
}

// GET /api/finance/attention?organization_id
//   As mesmas leituras da Central, sem escolher uma empresa e numa requisição só. Cada parte falha sozinha e volta nula: nula nunca é "nada pendente".
export async function handleAttention(req, res, { resource, sub, token, session, headers }) {
  if (resource !== 'attention' || sub) return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const { id: org } = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']), asOf = todayUtc();
  const attempt = (read) => read.catch(() => null);
  const until = new Date(Date.parse(asOf) + DUE_DAYS * 86400000).toISOString().slice(0, 10);
  const [endings, leftovers, pending, queue, due, exceptions] = await Promise.all([attempt(readOperationEndings(token, { org, asOf })), attempt(readOperationLeftovers(token, { org, asOf })),
    attempt(readPending(token, org, session.user.id)), attempt(readOperationsQueue(token, org, null)),
    attempt(readInstallmentsDue(token, org, { from: asOf, until })), attempt(readExceptions(token, org, session.user.id))]);
  json(res, 200, { ok: true, as_of: asOf, debt: { endings, leftovers, missing: pending?.missing ?? null, review: pending?.review ?? null, due }, exceptions,
    // Proposta à espera de decisão vem da fila de decisões, que o Painel já lê.
    missions: queue && { groups: { act_now: queue.groups.act_now, reevaluate: queue.groups.reevaluate, comparable: queue.groups.comparable, review_open: queue.groups.review_open }, gaps: queue.gaps } }, headers);
  return true;
}
