// Tarefa que nasce de um registro. Marco de implantação, medição de covenant e revisão de período: o banco conclui a
// tarefa quando o registro é gravado. Concluída à mão, ela saía da lista e o marco seguia em aberto; por isso a tela
// leva ao registro, e a caixa de concluir fica para as outras. Renovação e revisão de fatos (`manual`) também se resolvem
// no registro, mas é a pessoa quem diz que terminou: levam ao registro e mantêm a caixa.
// `contract`, na renovação: com a dívida encerrada ou o substituto assinado, já não há o que decidir lá.
// `roles`: quem o banco deixa concluir aquele registro. Para os demais o caminho é o mesmo, com o nome de quem só lê.
import { renewalOver } from './settled-contracts.mjs';

const MANAGERS = Object.freeze(['admin', 'finance_manager']);
const EDITORS = Object.freeze([...MANAGERS, 'analyst']);
const SOURCES = Object.freeze({
  implementation: { roles: EDITORS, open: 'Registrar o marco', closed: 'Ver o marco', href: ({ id, item }) => `/finance/implementations.html?id=${id}${item ? `&item=${item}` : ''}` },
  // `delivery`: entrega de documento ou informação, sem número a medir.
  covenant: { roles: EDITORS, open: 'Registrar a medição', review: 'Revisar a medição', closed: 'Ver a medição', waits: 'Medição registrada. Falta a revisão de outra pessoa.',
    delivery: { open: 'Registrar a entrega', review: 'Revisar a entrega', closed: 'Ver a entrega', waits: 'Entrega registrada. Falta a revisão de outra pessoa.' }, href: ({ id }) => `/finance/covenants.html?id=${id}` },
  performance: { roles: MANAGERS, open: 'Revisar o período', closed: 'Ver o período', href: ({ id }) => `/finance/performance.html?id=${id}` },
  renewal: { roles: MANAGERS, open: 'Decidir a renovação', closed: 'Ver o contrato', manual: true, href: ({ id }) => `/finance/contracts.html?abrir=contrato#contract-${id}` },
  extraction: { roles: EDITORS, open: 'Revisar os fatos', closed: 'Ver os fatos', manual: true, href: ({ id }) => `/finance/extractions.html?id=${id}` }
});
/** Títulos com que o banco abre a tarefa de renovação de um contrato, e pelos quais ele a reencontra no aditivo. */
export const RENEWAL_TASK_TITLES = Object.freeze(['Revisar renovação do contrato antes do aviso prévio', 'Revisar renovação de contrato', 'Revisar contrato vencido']);
/** O banco abre uma tarefa por documento com fatos a revisar: este começo e o título do documento, em até 200 caracteres. */
export const extractionTaskTitle = (documentTitle) => `Revisar fatos extraídos: ${documentTitle}`.slice(0, 200);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Obrigação com os dados registrados espera a revisão de quem não os registrou (`source.step`, `source.by`, lidos do período).
 * `null`: não está nesse passo; senão, se a revisão cabe a quem está olhando. A pedida a alguém é dessa pessoa.
 */
export function reviewTurn(task, role, viewerId = null) {
  if (task?.status !== 'open' || task.source?.kind !== 'covenant' || task.source.step !== 'review') return null;
  const { by } = task.source, asked = task.assignee_id && task.assignee_id !== by ? task.assignee_id : null;
  return (!role || MANAGERS.includes(role)) && !(viewerId && by === viewerId) && !(viewerId && asked && asked !== viewerId);
}
/** `{ label, href }` do registro que resolve a tarefa, com o nome do que a pessoa pode fazer lá (sem papel, o de quem registra) e, em `waits`, de quem é a vez; `null` quando ela se conclui aqui mesmo. */
export function taskSource(task, role, contract = null, viewerId = null) {
  const source = task?.source;
  const kind = Object.hasOwn(SOURCES, source?.kind ?? '') ? SOURCES[source.kind] : null;
  if (!kind || !UUID.test(source.id || '') || (source.item && !UUID.test(source.item))) return null;
  const words = source.delivery && kind.delivery ? kind.delivery : kind, turn = reviewTurn(task, role, viewerId);
  if (turn !== null) return turn ? { label: words.review, href: kind.href(source) } : { label: words.closed, href: kind.href(source), waits: words.waits };
  if (task.status === 'open' && source.step === 'settled') return { label: words.closed, href: kind.href(source), waits: 'O registro já está resolvido. Esta tarefa pode ser concluída.' };
  if (task.status === 'open' && source.kind === 'covenant' && source.step === 'treat') return { label: 'Ver o descumprimento', href: kind.href(source) };
  return { label: task.status === 'open' && !(source.kind === 'renewal' && renewalOver(contract)) && (!role || kind.roles.includes(role)) ? words.open : words.closed, href: kind.href(source) };
}
/**
 * Estados que a tarefa pode ter diante do registro que a conclui: o mesmo que o banco grava quando o registro muda.
 * `record` traz só os estados lidos do marco, do período de performance ou da obrigação.
 */
export function statesFromRecord(kind, record) {
  if (kind === 'implementation') return record.status === 'completed' ? ['done'] : record.plan_status === 'cancelled' ? ['cancelled'] : ['open'];
  if (kind === 'performance') return record.status === 'closed' ? ['done'] : ['open'];
  // Obrigação cancelada também se lê como não aplicável: a tarefa que já estava concluída continua assim.
  if (kind === 'covenant') return record.status === 'not_applicable' ? ['done', 'cancelled'] : ['compliant', 'waived'].includes(record.status) ? ['done'] : ['open'];
  return null;
}
/** O registro conclui a tarefa sozinho: não há o que marcar aqui. A que ficou aberta com o registro já resolvido (exceção aprovada) se conclui à mão. */
export const resolvesElsewhere = (task) => Boolean(taskSource(task)) && !SOURCES[task.source.kind].manual && !(task.status === 'open' && task.source.step === 'settled');
/** Quem responde pela tarefa: quem a assumiu ou, sem ninguém, quem responde pelo registro de origem. */
export const taskOwnerId = (task) => task?.assignee_id || task?.record_owner_id || null;
export const TASK_SOURCE_NOTE = 'Conclui sozinha quando o registro é feito.';
export const sourceNote = (task) => (task.source?.kind === 'covenant' ? 'Conclui sozinha depois da revisão de quem não registrou os dados.' : TASK_SOURCE_NOTE);

/** Marcos do mesmo plano com o mesmo prazo na ordem do plano; as outras tarefas ficam onde o servidor as pôs. */
export function inPlanOrder(rows) {
  const groups = new Map();
  rows.forEach((task, index) => {
    if (!task.source?.position) return;
    const key = `${task.source.id} ${task.due_on}`;
    groups.set(key, [...(groups.get(key) || []), index]);
  });
  const out = [...rows];
  for (const slots of groups.values()) {
    const sorted = slots.map((index) => rows[index]).sort((a, b) => a.source.position - b.source.position);
    slots.forEach((slot, index) => { out[slot] = sorted[index]; });
  }
  return out;
}

/**
 * Marcos em aberto do mesmo plano viram uma pendência só: são etapas em sequência de um trabalho, não trabalhos separados.
 * Devolve `{ task, plan }`; `plan` traz a contagem, o próximo marco na ordem do plano e o prazo mais próximo.
 */
export function groupPlanTasks(tasks) {
  const plans = new Map();
  for (const task of tasks) if (task.source?.kind === 'implementation' && taskSource(task)) plans.set(task.source.id, [...(plans.get(task.source.id) || []), task]);
  const seen = new Set();
  return tasks.flatMap((task) => {
    const steps = task.source?.kind === 'implementation' ? plans.get(task.source.id) : null;
    if (!steps || steps.length < 2) return [{ task, plan: null }];
    if (seen.has(task.source.id)) return [];
    seen.add(task.source.id);
    const next = steps.reduce((first, step) => ((step.source.position ?? Infinity) < (first.source.position ?? Infinity) ? step : first));
    return [{ task: next, plan: { title: `Implantação: ${steps.length} marcos em aberto`, next: next.title.replace(/^Implantação: /, ''),
      due_on: steps.map((step) => step.due_on).filter(Boolean).sort()[0] ?? null, label: 'Abrir o plano', href: `/finance/implementations.html?id=${next.source.id}` } }];
  });
}
