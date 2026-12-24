// Tarefa que nasce de um registro: marco de implantação, medição de covenant ou revisão de período. O banco conclui a
// tarefa quando o registro é gravado. Concluída à mão, ela saía da lista e o marco seguia em aberto; por isso a tela
// leva ao registro, e a caixa de concluir fica para as tarefas que não têm outro lugar onde se resolver.
const SOURCES = Object.freeze({
  implementation: { open: 'Registrar o marco', closed: 'Ver o marco', href: ({ id, item }) => `/finance/implementations.html?id=${id}${item ? `&item=${item}` : ''}` },
  covenant: { open: 'Registrar a medição', closed: 'Ver a medição', href: ({ id }) => `/finance/covenants.html?id=${id}` },
  performance: { open: 'Revisar o período', closed: 'Ver o período', href: ({ id }) => `/finance/performance.html?id=${id}` }
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `{ label, href }` do registro que resolve a tarefa; `null` quando ela se conclui aqui mesmo. */
export function taskSource(task) {
  const source = task?.source;
  const kind = Object.hasOwn(SOURCES, source?.kind ?? '') ? SOURCES[source.kind] : null;
  if (!kind || !UUID.test(source.id || '') || (source.item && !UUID.test(source.item))) return null;
  return { label: task.status === 'open' ? kind.open : kind.closed, href: kind.href(source) };
}
/** Quem responde pela tarefa: quem a assumiu ou, sem ninguém, quem responde pelo registro de origem. */
export const taskOwnerId = (task) => task?.assignee_id || task?.record_owner_id || null;
export const TASK_SOURCE_NOTE = 'Conclui sozinha quando o registro é feito.';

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
