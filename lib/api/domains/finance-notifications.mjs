// O aviso é gravado uma vez; o que ele pede pode já ter sido resolvido por outra pessoa (ARA-51). A leitura junta o nome do
// registro e, no aviso que pede decisão, como ela terminou. O aviso de prazo é gravado no contrato com um texto só para todos:
// o registro de que ele trata está em `event_id`, e daqui saem o nome, o prazo, o endereço e se já foi resolvido.
// Tudo sob o acesso de quem lê: o que não foi lido fica sem dizer.
import { rest } from './finance-core.mjs';
import { missionStateLabel } from '../../finance/mission-state.mjs';
import { APPROVAL_OUTCOME } from '../../finance/approval-turn.mjs';
import { taskSource } from '../../finance/task-source.mjs';

const idsOf = (rows, test) => [...new Set(rows.filter(test).map((row) => row.object_id))];
const read = (token, path) => rest(token, path).then((rows) => (Array.isArray(rows) ? rows : [])).catch(() => []);

const PLAN_OVER = { accepted: 'Implantação aceita', cancelled: 'Implantação cancelada' };
const source = (kind, id, item) => taskSource({ status: 'done', source: { kind, id, ...(item ? { item } : {}) } })?.href ?? null;
/** Título com que o banco grava o aviso de prazo → de onde sai o registro e o que se diz dele. */
const WORK = Object.freeze({
  'Obrigação contratual a revisar': { path: 'fin_obligation_periods?select=id,due_on,obligation:fin_obligations(title,status),task:fin_tasks(status)',
    say: (row) => ({ subject: row.obligation?.title, due_on: row.due_on, href: source('covenant', row.id), settled: row.obligation?.status === 'cancelled' ? 'Obrigação cancelada' : row.task?.status === 'done' ? 'Período concluído pelo registro' : null }) },
  'Prazo de implantação': { path: 'fin_implementation_milestones?select=id,title,due_on,status,plan_id,plan:fin_implementation_plans(status)',
    say: (row) => ({ subject: row.title, due_on: row.due_on, href: source('implementation', row.plan_id, row.id), settled: row.status === 'completed' ? 'Marco concluído' : PLAN_OVER[row.plan?.status] ?? null }) },
  'Implantação atribuída': { path: 'fin_implementation_plans?select=id,title,target_go_live,status',
    say: (row) => ({ subject: row.title, due_on: row.target_go_live, due_label: 'Entrada em operação', href: source('implementation', row.id), settled: PLAN_OVER[row.status] ?? null }) },
  'Revisão de performance pendente': { path: 'fin_provider_performance_periods?select=id,title,review_due_on,status',
    say: (row) => ({ subject: row.title, due_on: row.review_due_on, href: source('performance', row.id), settled: row.status === 'closed' ? 'Revisão concluída' : null }) },
  // O marco do contrato vira uma tarefa com o nome e o prazo dele, e o aviso guarda a tarefa.
  'Marco de contrato': { path: 'fin_tasks?select=id,title,due_on,status',
    say: (row) => ({ subject: row.title, due_on: row.due_on, settled: { done: 'Tarefa concluída', cancelled: 'Tarefa cancelada' }[row.status] ?? null }) }
});
const present = (facts) => Object.fromEntries(Object.entries(facts).filter(([, value]) => value));

/** aviso → o que o registro dele diz hoje. Uma leitura por tipo de aviso presente na página. */
async function workNotices(token, org, rows) {
  const asked = rows.filter((row) => row.object_type === 'contract' && row.event_id && Object.hasOwn(WORK, row.title));
  const out = new Map();
  await Promise.all(Object.entries(WORK).map(async ([title, { path, say }]) => {
    const own = asked.filter((row) => row.title === title), ids = [...new Set(own.map((row) => row.event_id))];
    const found = new Map((ids.length ? await read(token, `${path}&organization_id=eq.${org}&id=in.(${ids.join(',')})&limit=50`) : []).map((row) => [row.id, row]));
    for (const row of own) if (found.has(row.event_id)) out.set(row.id, present(say(found.get(row.event_id))));
  }));
  return out;
}

const clip = (text, max = 140) => { const flat = String(text ?? '').replace(/\s+/g, ' ').trim(); return flat.length > max ? `${flat.slice(0, max).replace(/\s+\S*$/, '')}…` : flat; };
/** O que distingue avisos de mesmo título na mesma solicitação: a proposta e a versão que chegaram, e o começo do comentário. */
async function detailNotices(token, org, rows) {
  const ids = (types) => [...new Set(rows.filter((row) => types.includes(row.event_type) && row.event_id).map((row) => row.event_id))];
  const sent = ids(['proposal_received', 'proposal_revised']), said = ids(['mention', 'comment']);
  const [events, comments] = await Promise.all([
    sent.length ? read(token, `fin_events?select=id,entity_id,version:metadata->version&organization_id=eq.${org}&entity_type=eq.proposal&id=in.(${sent.join(',')})&limit=50`) : [],
    said.length ? read(token, `fin_comments?select=id,body&id=in.(${said.join(',')})&limit=50`) : []
  ]);
  return new Map([
    ...events.map((row) => [row.id, { proposal_id: row.entity_id, ...(Number.isInteger(row.version) ? { proposal_version: row.version } : {}) }]),
    ...comments.filter((row) => clip(row.body)).map((row) => [row.id, { excerpt: clip(row.body) }])
  ]);
}

/** Acrescenta `subject` (missão não vem na visão geral) e `settled` (texto, só quando o que o aviso pedia não espera mais ninguém); no aviso de prazo, também `due_on` e `href`; no de proposta, qual e em que versão; no de comentário, `excerpt`. */
export async function withCurrentState(token, org, rows) {
  const missionIds = idsOf(rows, (row) => row.object_type === 'economic_mission');
  const asked = idsOf(rows, (row) => row.event_type === 'approval_requested' && row.object_type === 'rfq');
  const [missionRows, requests, work, details] = await Promise.all([
    missionIds.length ? read(token, `fin_economic_missions?select=id,objective,state&id=in.(${missionIds.join(',')})&limit=50`) : [],
    asked.length ? read(token, `fin_approval_requests?select=rfq_id,status&organization_id=eq.${org}&rfq_id=in.(${asked.join(',')})&order=requested_at.desc,id.desc&limit=200`) : [],
    workNotices(token, org, rows),
    detailNotices(token, org, rows)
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
  return rows.map(({ event_id: event, ...row }) => {
    if (work.has(row.id)) return { ...row, ...work.get(row.id) };
    const subject = missions.get(row.object_id)?.objective, done = settled(row);
    return { ...row, ...details.get(event), ...(subject ? { subject } : {}), ...(done ? { settled: done } : {}) };
  });
}
