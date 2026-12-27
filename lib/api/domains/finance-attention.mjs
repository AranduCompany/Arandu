// O que a dívida do grupo e as missões em andamento pedem de quem lê, para a fila do Painel (ARA-58). Só leitura, sob o JWT de quem pergunta.
import { HttpError, json } from '../../api-core.mjs';
import { memberOrganization, query } from './finance-core.mjs';
import { readOperationsQueue } from './finance-economic-missions.mjs';
import { readOperationEndings, readOperationLeftovers } from './finance-operation-endings.mjs';
import { readPending } from './finance-payment-history.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';

// GET /api/finance/attention?organization_id
//   As mesmas leituras da Central, sem escolher uma empresa e numa requisição só. Cada parte falha sozinha e volta nula: nula nunca é "nada pendente".
export async function handleAttention(req, res, { resource, sub, token, session, headers }) {
  if (resource !== 'attention' || sub) return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const { id: org } = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']), asOf = todayUtc();
  const attempt = (read) => read.catch(() => null);
  const [endings, leftovers, pending, queue] = await Promise.all([attempt(readOperationEndings(token, { org, asOf })), attempt(readOperationLeftovers(token, { org, asOf })),
    attempt(readPending(token, org, session.user.id)), attempt(readOperationsQueue(token, org, null))]);
  json(res, 200, { ok: true, as_of: asOf, debt: { endings, leftovers, missing: pending?.missing ?? null, review: pending?.review ?? null },
    // Proposta à espera de decisão vem da fila de decisões, que o Painel já lê.
    missions: queue && { groups: { act_now: queue.groups.act_now, reevaluate: queue.groups.reevaluate, comparable: queue.groups.comparable, review_open: queue.groups.review_open }, gaps: queue.gaps } }, headers);
  return true;
}
