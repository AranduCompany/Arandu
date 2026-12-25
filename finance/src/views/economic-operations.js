// Fila de operações (ARA-43) na Central e em Missões: o que precisa de ação, em qual entidade e por quê.
// Só lê e leva à missão. Aprovar, executar, retomar e registrar continuam na missão, onde o servidor confere de novo.
import { linkAttrs } from '../../../lib/finance/record-links.mjs';
import { el, formatDate, formatDateTime, icon, textSpan } from '../core.js';
import { card, errorState, loading, mutedText, tag } from '../ui.js';
import { missionHref } from '../../../lib/finance/mission-state.mjs';
import { operationReason, operationGapText } from '../../../lib/finance/economic-operations-queue.mjs';

const SECTIONS = [
  ['act_now', 'Execução e aprovação', 'Precisa de alguém com papel de aprovação.'],
  ['reevaluate', 'Reavaliações devidas', 'Registrar uma nova observação não muda as anteriores.'],
  ['comparable', 'Comparações já possíveis', 'A leitura é refeita quando você abre a missão. O aviso some 14 dias depois do marco.'],
  ['review_open', 'Revisões em aberto', 'A tarefa interna existe e ainda não foi concluída.']
];
const SHOWN = 5;

function when(item) {
  if (item.until) return `Vale até ${formatDateTime(item.until)}`;
  if (item.on) return `Em ${formatDate(item.on)}`;
  if (!item.since) return null;
  return `Desde ${item.since.length === 10 ? formatDate(item.since) : formatDateTime(item.since)}`;
}

function row(ctx, item, entityLabel) {
  const reason = operationReason(item.reason);
  const href = missionHref(item);
  return el('li', { class: 'ops-item', 'data-testid': 'operations-item', 'data-reason': item.reason }, [
    el('div', { class: 'ops-item-head' }, [href ? el('a', { ...linkAttrs(ctx, href), text: item.objective }) : el('span', { text: item.objective }), tag(reason.label, reason.tone)]),
    mutedText([entityLabel(item.legal_entity_id), when(item)].filter(Boolean).join(' · ')),
    el('p', { class: 'small', text: item.note ?? reason.text })
  ]);
}

/** Corpo da fila, sem o cartão. A lista inteira fica em Missões; aqui aparecem as primeiras de cada grupo. */
export function operationsBody(ctx, queue, { entityLabel }) {
  const nodes = [];
  for (const [key, title, note] of SECTIONS) {
    const items = queue.groups[key] ?? [];
    if (!items.length) continue;
    const rest = items.slice(SHOWN);
    const list = (rows) => el('ul', { class: 'impact-list', role: 'list', 'aria-label': title }, rows.map((item) => row(ctx, item, entityLabel)));
    nodes.push(el('section', { class: 'stack', 'data-operations': key }, [
      el('h3', { class: 'impact-subhead', text: `${title} (${items.length})` }), mutedText(note), list(items.slice(0, SHOWN)),
      rest.length ? el('details', {}, [el('summary', { text: `Ver mais ${rest.length}` }), list(rest)]) : null
    ].filter(Boolean)));
  }
  if (!nodes.length) nodes.push(mutedText(queue.gaps.length ? 'Nenhuma pendência entre os registros que puderam ser lidos.' : 'Nenhuma execução, aprovação de execução ou reavaliação pendente.'));
  const next = queue.groups.scheduled?.[0];
  if (next) nodes.push(mutedText(`Próxima reavaliação prevista para ${formatDate(next.on)} em ${entityLabel(next.legal_entity_id).replace(/\.$/, '')}.`));
  if (queue.groups.running?.length) nodes.push(mutedText(queue.groups.running.length === 1 ? '1 missão está sendo executada agora.' : `${queue.groups.running.length} missões estão sendo executadas agora.`));
  for (const gap of queue.gaps) nodes.push(el('p', { class: 'callout callout-warning compact', 'data-testid': 'operations-gap' }, [textSpan(operationGapText(gap))]));
  return nodes;
}

export const isOperationsQueue = (value) => Boolean(value?.groups && Array.isArray(value.groups.act_now) && Array.isArray(value.gaps));

/** Fila lida e vazia: uma linha. Cartão fica para quando há o que fazer. */
export const quietLine = (text) => el('p', { class: 'quiet-line' }, [icon('check', { size: 14 }), textSpan(text)]);

/** Cartão da fila do grupo na página Missões, com releitura própria. */
export function operationsPanel(ctx, { entityLabel }) {
  const slot = el('div', { class: 'stack', 'aria-live': 'polite', 'data-testid': 'operations-queue' });
  let seq = 0;
  async function refresh() {
    const turn = ++seq;
    if (!slot.childElementCount) slot.replaceChildren(loading('Verificando execuções e reavaliações…'));
    try {
      const queue = await ctx.api(`economic-missions?organization_id=${ctx.organization.id}&queue=operations`);
      if (turn !== seq) return;
      if (!isOperationsQueue(queue)) throw new Error('A resposta veio em formato inesperado.');
      const quiet = !queue.gaps.length && !queue.groups.running?.length && SECTIONS.every(([key]) => !queue.groups[key]?.length);
      if (quiet) slot.replaceChildren(quietLine(operationsBody(ctx, queue, { entityLabel }).map((node) => node.textContent).join(' ')));
      else slot.replaceChildren(card({ title: 'Precisa de ação', subtitle: 'Em todas as entidades que você pode ler. Nada aqui é executado sozinho.', body: operationsBody(ctx, queue, { entityLabel }) }));
    } catch (error) {
      if (turn === seq) slot.replaceChildren(errorState({ title: 'Não foi possível verificar execuções e reavaliações', error, onRetry: refresh }));
    }
  }
  return { node: slot, refresh };
}
