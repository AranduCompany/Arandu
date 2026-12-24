// O aviso é gravado uma vez; o que ele pede pode já ter sido resolvido por outra pessoa (ARA-51). A leitura junta o nome do
// registro e, no aviso que pede decisão, como ela terminou. Tudo sob o acesso de quem lê: o que não foi lido fica sem dizer.
import { rest } from './finance-core.mjs';
import { missionStateLabel } from '../../finance/mission-state.mjs';
import { APPROVAL_OUTCOME } from '../../finance/approval-turn.mjs';

const idsOf = (rows, test) => [...new Set(rows.filter(test).map((row) => row.object_id))];
const read = (token, path) => rest(token, path).then((rows) => (Array.isArray(rows) ? rows : [])).catch(() => []);

/** Acrescenta `subject` (missão não vem na visão geral) e `settled` (texto, só quando a decisão pedida não espera mais ninguém). */
export async function withCurrentState(token, org, rows) {
  const missionIds = idsOf(rows, (row) => row.object_type === 'economic_mission');
  const asked = idsOf(rows, (row) => row.event_type === 'approval_requested' && row.object_type === 'rfq');
  const [missionRows, requests] = await Promise.all([
    missionIds.length ? read(token, `fin_economic_missions?select=id,objective,state&id=in.(${missionIds.join(',')})&limit=50`) : [],
    asked.length ? read(token, `fin_approval_requests?select=rfq_id,status&organization_id=eq.${org}&rfq_id=in.(${asked.join(',')})&order=requested_at.desc,id.desc&limit=200`) : []
  ]);
  const missions = new Map(missionRows.map((row) => [row.id, row]));
  const byRfq = Map.groupBy(requests, (row) => row.rfq_id);
  // Leitura no limite pode ter deixado de fora o pedido que ainda espera.
  const whole = requests.length < 200;
  const settled = (row) => {
    if (row.event_type === 'economic_mission_proposed') { const state = missions.get(row.object_id)?.state; return state && state !== 'proposed' ? missionStateLabel(state) : null; }
    if (row.event_type !== 'approval_requested' || !whole) return null;
    const own = byRfq.get(row.object_id) ?? [];
    return own.length && own.every((request) => request.status !== 'pending') ? APPROVAL_OUTCOME[own[0].status] ?? null : null;
  };
  return rows.map((row) => {
    const subject = missions.get(row.object_id)?.objective, done = settled(row);
    return { ...row, ...(subject ? { subject } : {}), ...(done ? { settled: done } : {}) };
  });
}
