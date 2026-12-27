// Fila de resolução na Central (ARA-51): uma lista do que precisa de alguém, com o próximo passo na linha e o contexto
// inteiro num painel ao lado. A montagem e a ordem vêm de lib/finance/resolution-queue.mjs; aqui só se desenha. Decidir,
// executar e registrar continuam nas telas de cada coisa, onde o servidor confere papel, segregação e estado.
import { cutoffToday, el, icon, formatDate, formatDateTime, plural, textSpan, moneyIn } from '../core.js';
import { button, card, linkButton, loading, mutedText, tag } from '../ui.js';
import { RESOLUTION_GROUPS } from '../../../lib/finance/resolution-queue.mjs';
import { ORDER_NOTE, orderQueue, QUEUE_ORDERS } from '../../../lib/finance/resolution-order.mjs';
import { covenantValue } from '../../../lib/finance/covenant-panel-copy.mjs';
import { recordAttrs, recordRefAttrs } from '../../../lib/finance/record-links.mjs';
import { attemptsNote } from '../../../lib/finance/economic-event-disposition.mjs';
import { missionStateTone, missionHref } from '../../../lib/finance/mission-state.mjs';
import { assignForm, contextBody, contextPanel, operationFacts, operationLinks, taskLine } from './context-panel.js';

const PAGE = 8;
// Vale enquanto a página está aberta: a fila é refeita a cada ação, e a ordem escolhida não pode se perder com ela.
let order = 'urgency';
const moment = (value) => (String(value).length === 10 ? formatDate(value) : formatDateTime(value));
const pct = (v) => `${String(v).replace(/(\.\d{2})\d*$/, '$1').replace('.', ',')}%`;
// Variação leva sinal; valor de uma proposta (`plain`) não.
const signed = (f) => `${f.plain ? '' : f.sign === 'down' ? '−' : '+'}${moneyIn(f.amount, f.currency)}`;
const rateText = (event) => (event?.before ? `CDI anualizado: ${pct(event.before)} → ${pct(event.after)}` : null);

/** Uma frase por linha: a mudança de taxa, o dado que falta ou, numa proposta, de onde ela veio. O resto fica no painel. */
function summary(item) {
  const rate = rateText(item.event);
  if (item.kind === 'event') return rate ? `${rate}. ${item.what}` : item.what;
  if (item.group === 'decide') return [rate, item.origin[0]].filter(Boolean).join('. ').replace(/([^.])$/, '$1.') || item.what;
  return item.gaps.length && item.kind !== 'leftover' ? item.gaps.join(' ') : item.what;
}

function figureNode(item, own = null) {
  const f = item.figures[0] ?? (item.value ? null : own);
  if (f) return el('div', { class: 'res-figure' }, [el('strong', { text: signed(f) }), soft(`${f.label}${f.horizon_months ? ` em ${f.horizon_months} meses` : ''}`)]);
  if (item.value) return el('div', { class: 'res-figure' }, [el('strong', { text: item.value }), soft(item.basis)]);
  return null;
}

const soft = (text) => mutedText(text, 'span');
const amounts = (rows) => (rows.length ? el('ul', { class: 'context-amounts', role: 'list' }, rows.map(([when, what, value, note = null]) => el('li', {}, [
  el('span', {}, [when ? el('span', { text: when }) : null, soft(`${when ? ' · ' : ''}${what}`)].filter(Boolean)), el('strong', { text: value }), note ? soft(note) : null].filter(Boolean)))) : null);
const bullets = (rows) => (rows.length ? el('ul', { class: 'impact-list', role: 'list' }, rows.map((text) => el('li', { text }))) : null);

/** Proposta inteira, lida ao abrir o painel: limite, alternativas registradas, o que falta e o que a aprovação autoriza. */
function missionDetail(ctx, item) {
  const slot = el('div', { class: 'context-panel', 'data-testid': 'center-mission-detail' }, [loading('Lendo a proposta…')]);
  const query = new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: item.entity_id, mission_id: item.mission_id });
  Promise.all([ctx.api(`economic-missions?${query}`), import('./mission-context.js')]).then(([{ mission, task, outcome, reevaluation }, { missionSections, missionTrailNode }]) => {
    if (!mission?.plan) throw new Error('A proposta não foi lida.');
    slot.replaceChildren(missionTrailNode(ctx, { mission, task, outcome, reevaluation }), ...contextBody({ sections: missionSections(mission.plan, { deciding: item.group === 'decide' }) }).childNodes);
  }).catch(() => slot.replaceChildren(mutedText('Não foi possível ler a proposta inteira agora. Abra a missão para ver premissas e alternativas.')));
  return slot;
}

/** Tudo o que já foi lido sobre o item: o que houve, quanto, o que falta, quem age e para onde seguir. */
export function openResolutionItem(ctx, item, { facilities, entityLabel, primary, onChanged }) {
  const e = item.event;
  const d = item.disposition;
  const f = item.figures[0];
  const c = item.covenant;
  const exposures = e?.summary?.exposures ?? [];
  const operations = item.operations.map((id) => facilities.get(id)).filter(Boolean);
  const number = (value) => Number(value).toLocaleString('pt-BR');
  const mission = d?.mission;
  const horizon = (months) => (months ? ` em ${months} meses` : '');
  const retry = d && ['failed', 'deferred'].includes(d.outcome) && d.next_attempt_at ? `Próxima tentativa automática: ${formatDateTime(d.next_attempt_at)}.` : null;
  const attempts = d ? [attemptsNote(d), retry].filter(Boolean).join(' ') : '';
  return contextPanel({
    title: item.title, subtitle: entityLabel(item.entity_id),
    status: el('div', { class: 'context-status' }, [tag(item.status.label, item.status.tone), item.reason === item.status.label ? null : soft(item.reason)].filter(Boolean)),
    sections: [
      { title: item.kind === 'data' || item.kind === 'monitor' ? 'Situação' : 'O que aconteceu', body: [
        rateText(e) ? el('p', {}, [el('strong', { text: `${rateText(e)}.` }), textSpan(` Detectado em ${formatDateTime(e.at)}.`)]) : null,
        el('p', { text: item.what }), ...item.origin.map((text) => soft(`${text}.`)), attempts ? soft(attempts) : null,
        mission && missionHref(mission) ? el('p', {}, [el('a', { href: ctx.href(missionHref(mission)), ...recordAttrs('missao', mission.mission_id ?? mission.id), text: mission.objective ?? 'Missão ligada' }), ' ', tag(mission.state_label, mission.state ? missionStateTone(mission.state) : 'neutral')]) : null
      ] },
      { title: 'Quanto', body: [
        item.value ? el('p', {}, [el('strong', { text: item.value }), soft(` · ${item.basis}`)]) : null,
        !exposures.length && f ? el('p', {}, [el('strong', { text: signed(f) }), soft(` ${f.label}${horizon(f.horizon_months)} · ${f.basis}`)]) : null,
        ...(item.supporting ?? []).map((x) => el('p', {}, [soft(`${x.title}: `), el('strong', { text: x.value })])),
        amounts((item.entries ?? []).map((x) => [formatDate(x.due_on), x.operation, moneyIn(x.amount, facilities.get(x.facility_id)?.currency) ?? x.amount])),
        amounts(exposures.map((x) => [null, x.name, signed({ sign: x.delta.startsWith('-') ? 'down' : 'up', amount: x.delta.replace('-', ''), currency: 'BRL' }), `nas parcelas${horizon(x.horizon_months)}${x.material ? '' : ', abaixo do limite da empresa'}`])),
        c?.last_measurement ? el('p', {}, [textSpan('Última medição: '), el('strong', { text: covenantValue(c, c.last_measurement.value) }), soft(` · limite ${c.threshold === null ? 'não informado' : [c.operator, covenantValue(c, c.threshold)].filter(Boolean).join(' ')}`)]) : null
      ] },
      item.kind === 'mission' ? { node: missionDetail(ctx, item) } : null,
      item.repeats?.length ? { title: alike(item) ? 'Anteriores, com a mesma análise' : 'Com o mesmo nome e corte', body: [soft(`${alike(item) ? 'O objetivo e as premissas são os mesmos.' : 'As premissas podem ser diferentes.'} A que não for usar pode ser cancelada na página dela.`),
        el('div', { class: 'context-links' }, item.repeats.map((r) => linkButton(r.updated_at ? `Atualizada em ${formatDateTime(r.updated_at)}` : 'Abrir a outra', ctx.href(r.href), { size: 'sm', variant: 'ghost' })))] } : null,
      { title: 'O que falta', body: [bullets(item.gaps)] },
      { title: operations.length > 1 ? 'Operações envolvidas' : 'Operação envolvida', body: operations.flatMap((o) => [el('h4', { text: o.operation }), operationFacts(o), operationLinks(ctx, o)]) },
      { title: 'Quem age', testid: 'center-owner', body: [
        el('p', { text: [item.who && !item.assign.some((o) => o.task) ? `${item.who}.` : null, item.when ? `${item.when.label} ${moment(item.when.at)}.` : null].filter(Boolean).join(' ') || 'Sem responsável ou prazo registrado.' }),
        ...item.assign.map((o) => o.task).filter(Boolean).map((task) => taskLine(ctx, task)), assignForm(ctx, item.assign, { onDone: onChanged })
      ] },
      { title: 'Seguir para', body: [item.links.length ? el('div', { class: 'context-links' }, item.links.map((l) => linkButton(l.label, ctx.href(l.href), { size: 'sm', variant: 'ghost' }))) : null] }
    ].filter(Boolean),
    actions: [primary(item, { variant: 'primary' })]
  });
}

/** Só as que o servidor reconheceu como a mesma análise, já com outra mais recente. */
const alike = (item) => item.repeats.every((r) => r.earlier);

/** O nome abre o contexto ao lado: o registro, o pedido de aprovação ou o que a fila já leu. */
function titleNode(ctx, item, options) {
  if (item.record && !item.covenant) return el('a', { class: 'res-title', href: ctx.href(item.href), ...recordRefAttrs(item.record), text: item.title });
  if (item.kind === 'approval' && !item.approval) return el('a', { class: 'res-title', href: ctx.href(item.href), text: item.title });
  return el('button', { type: 'button', class: 'res-title', text: item.title, 'aria-haspopup': 'dialog', onclick: () => (item.approval ? options.openApproval(item) : openResolutionItem(ctx, item, options)) });
}

function row(ctx, item, options, own = null) {
  const { entityLabel, primary, showEntity } = options;
  const meta = [showEntity ? entityLabel(item.entity_id) : null, item.when ? `${item.when.label} ${moment(item.when.at)}` : null, item.who, item.repeats?.length ? (alike(item) ? `Mais ${item.repeats.length} com a mesma análise, ${item.repeats.length === 1 ? 'anterior' : 'anteriores'}` : `Mais ${item.repeats.length} com o mesmo nome e corte`) : null].filter(Boolean).join(' · ');
  return el('li', { class: `res-item tone-${item.status.tone}`, 'data-testid': 'center-item', 'data-group': item.group, 'data-kind': item.kind, 'data-key': item.key }, [
    el('div', { class: 'res-main' }, [
      el('div', { class: 'res-head' }, [titleNode(ctx, item, options), tag(item.status.label, item.status.tone)]),
      el('p', { class: 'res-what', text: summary(item) }),
      meta ? el('p', { class: 'res-meta', text: meta }) : null
    ].filter(Boolean)),
    figureNode(item, own),
    el('div', { class: 'res-action' }, [primary(item, { size: 'sm' })].filter(Boolean))
  ].filter(Boolean));
}

/** Cartão da fila. `primary(item, opts)` devolve o controle do próximo passo (link ou botão) ou null. */
export function resolutionQueueCard(ctx, queue, { entity, facilities, entityLabel, primary, openApproval, onChanged }) {
  let filter = null;
  let onlyEntity = false;
  let shown = PAGE;
  const list = el('ul', { class: 'res-list', role: 'list', 'aria-label': 'Para resolver' });
  const more = button('', { variant: 'ghost', onClick: () => { shown += PAGE; draw(); } });
  const empty = el('p', { class: 'res-empty muted' });
  const inScope = () => queue.items.filter((i) => !onlyEntity || i.entity_id === entity);
  const chips = [[null, 'Tudo'], ...RESOLUTION_GROUPS.filter((g) => queue.counts[g.key]).map((g) => [g.key, g.label])]
    .map(([key, label]) => { const count = el('span', { class: 'chip-count' }); return { key, count, node: el('button', { type: 'button', class: 'chip', onclick: () => { filter = key; shown = PAGE; draw(); } }, [textSpan(label), ' ', count]) }; });
  const scopeToggle = queue.other_entities ? el('label', { class: 'res-scope' }, [el('input', { type: 'checkbox', onchange: (event) => { onlyEntity = event.target.checked; shown = PAGE; draw(); } }), textSpan('Só esta entidade')]) : null;
  const options = { facilities, entityLabel, primary, openApproval, onChanged, showEntity: Boolean(queue.other_entities) };
  const count = `${plural(queue.items.length, 'item', 'itens')} nos registros${queue.other_entities ? `, ${queue.other_entities} fora desta entidade` : ''}.`;
  let head = null;
  const subtitle = () => (queue.items.length ? `${count} ${ORDER_NOTE[order]}` : null);
  const sorter = el('label', { class: 'res-order' }, [textSpan('Ordenar por'), el('select', { class: 'input', name: 'ordem_da_fila', onchange: (event) => { order = event.target.value; shown = PAGE; draw(); } },
    QUEUE_ORDERS.map(({ key, label }) => el('option', { value: key, selected: key === order, text: label })))]);
  function draw() {
    const scoped = inScope();
    for (const chip of chips) {
      chip.node.setAttribute('aria-pressed', String(chip.key === filter));
      chip.count.textContent = String(scoped.filter((i) => !chip.key || i.group === chip.key).length);
    }
    const rows = scoped.filter((i) => !filter || i.group === filter);
    let left = shown;
    list.replaceChildren(...orderQueue(rows, order, { facilities, today: cutoffToday() }).flatMap((block) => {
      const visible = block.rows.slice(0, Math.max(0, left));
      left -= visible.length;
      return visible.length ? [block.label ? el('li', { class: 'res-block', 'data-block': block.key }, [el('h3', { text: block.label }), block.note ? soft(block.note) : null].filter(Boolean)) : null, ...visible.map(({ item, figure }) => row(ctx, item, options, figure))].filter(Boolean) : [];
    }));
    if (head) head.textContent = subtitle();
    const rest = rows.length - shown;
    more.hidden = rest <= 0;
    if (rest > 0) more.querySelector('.btn-label').textContent = `Ver mais ${rest}`;
    empty.hidden = Boolean(rows.length);
    empty.textContent = queue.items.length ? 'Nada neste filtro.' : queue.unread.length ? 'Nenhuma pendência entre os registros que puderam ser lidos.'
      : 'Nada espera ação nos registros desta entidade. Isso não significa ausência de risco: só entra aqui o que foi registrado ou detectado.';
  }
  draw();
  const next = queue.scheduled ? `Próxima reavaliação prevista para ${formatDate(queue.scheduled.on)} em ${entityLabel(queue.scheduled.legal_entity_id).replace(/\.$/, '')}.` : null;
  const running = queue.running ? `${plural(queue.running, 'missão está sendo executada', 'missões estão sendo executadas')} agora.` : null;
  const node = card({ title: 'Para resolver', subtitle: subtitle(), headingLevel: 2, className: 'eco-queue', flush: true, body: [
    queue.items.length > 1 ? el('div', { class: 'res-filters' }, [el('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar por tipo de ação' }, chips.map((c) => c.node)), el('div', { class: 'res-view' }, [scopeToggle, sorter].filter(Boolean))]) : null,
    list, empty, el('div', { class: 'res-foot' }, [more]),
    next || running ? el('p', { class: 'res-note muted small', text: [running, next].filter(Boolean).join(' ') }) : null,
    queue.unread.length ? el('div', { class: 'callout callout-warning compact', 'data-testid': 'center-unread' }, [icon('alert', { size: 14 }), el('div', {}, queue.unread.map((text) => el('p', { text })))]) : null
  ].filter(Boolean) });
  head = node.querySelector('.card-subtitle');
  // A situação no topo leva à mesma fila, já filtrada; o foco vai junto para quem usa teclado.
  node.showGroup = (key) => {
    const chip = chips.find((c) => c.key === key && c.node.isConnected);
    onlyEntity = false;
    const box = scopeToggle?.querySelector('input');
    if (box) box.checked = false;
    filter = chip ? key : null; shown = PAGE; draw();
    node.scrollIntoView({ block: 'start' });
    (chip?.node ?? list.querySelector('.res-title'))?.focus({ preventScroll: true });
  };
  return node;
}
