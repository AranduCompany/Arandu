// Fila de resolução na Central (ARA-51): uma lista do que precisa de alguém, com o próximo passo na linha e o contexto
// inteiro num painel ao lado. A montagem e a ordem vêm de lib/finance/resolution-queue.mjs; aqui só se desenha. Decidir,
// executar e registrar continuam nas telas de cada coisa, onde o servidor confere papel, segregação e estado.
import { el, icon, formatDate, formatDateTime, plural, textSpan, moneyIn } from '../core.js';
import { button, card, linkButton, loading, mutedText, tag } from '../ui.js';
import { RESOLUTION_GROUPS } from '../../../lib/finance/resolution-queue.mjs';
import { attemptsNote } from '../../../lib/finance/economic-event-disposition.mjs';
import { alternativeLabel, missionStateTone, missionHref } from '../../../lib/finance/economic-mission-copy.mjs';
import { assignForm, contextPanel, operationFacts, operationLinks, taskLine } from './context-panel.js';

const PAGE = 8;
const moment = (value) => (String(value).length === 10 ? formatDate(value) : formatDateTime(value));
const pct = (v) => `${String(v).replace(/(\.\d{2})\d*$/, '$1').replace('.', ',')}%`;
const signed = (f) => `${f.sign === 'down' ? '−' : '+'}${moneyIn(f.amount, f.currency)}`;
const rateText = (event) => (event?.before ? `CDI anualizado: ${pct(event.before)} → ${pct(event.after)}` : null);

/** Uma frase por linha: a mudança de taxa, o dado que falta ou, numa proposta, de onde ela veio. O resto fica no painel. */
function summary(item) {
  const rate = rateText(item.event);
  if (item.kind === 'event') return rate ? `${rate}. ${item.what}` : item.what;
  if (item.group === 'decide') return [rate, item.origin[0]].filter(Boolean).join('. ').replace(/([^.])$/, '$1.') || item.what;
  return item.gaps.length ? item.gaps.join(' ') : item.what;
}

function figureNode(item) {
  const f = item.figures[0];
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
  const section = (title, body) => (body.filter(Boolean).length ? el('section', { class: 'context-section' }, [el('h3', { text: title }), ...body.filter(Boolean)]) : null);
  ctx.api(`economic-missions?${query}`).then(({ mission }) => {
    const plan = mission?.plan;
    if (!plan) throw new Error('A proposta não foi lida.');
    const limit = plan.materiality?.threshold_amount ? `Limite de materialidade da empresa: ${moneyIn(plan.materiality.threshold_amount, plan.materiality.currency ?? 'BRL')}${plan.materiality.threshold_source ? ` (${plan.materiality.threshold_source})` : ''}.` : null;
    slot.replaceChildren(...[
      section('Por que importa', [plan.problem?.statement ? el('p', { text: plan.problem.statement }) : null, limit ? soft(limit) : null]),
      section('Alternativas registradas', [plan.alternatives?.length ? el('ul', { class: 'context-options', role: 'list' }, plan.alternatives.map((a) => el('li', {}, [
        el('div', {}, [el('strong', { text: alternativeLabel(a.key) }), ' ', plan.proposal?.alternative === a.key ? tag('Proposta', 'accent') : null].filter(Boolean)), el('p', { text: a.description }),
        a.risks?.length ? soft(`Risco: ${a.risks.join('; ')}.`) : null].filter(Boolean)))) : null]),
      section('O que falta', [bullets(plan.missing_information?.length ? plan.missing_information : plan.limitations ?? [])]),
      item.group === 'decide' && plan.action?.task_title ? section('O que a aprovação autoriza', [el('p', { text: `Só criar a tarefa interna “${plan.action.task_title}”. Nenhum pagamento, contratação ou envio a terceiros.` })]) : null
    ].filter(Boolean));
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
    status: el('div', { class: 'context-status' }, [tag(item.status.label, item.status.tone), soft(item.reason)]),
    sections: [
      { title: item.kind === 'data' || item.kind === 'monitor' ? 'Situação' : 'O que aconteceu', body: [
        rateText(e) ? el('p', {}, [el('strong', { text: `${rateText(e)}.` }), textSpan(` Detectado em ${formatDateTime(e.at)}.`)]) : null,
        el('p', { text: item.what }), ...item.origin.map((text) => soft(`${text}.`)), attempts ? soft(attempts) : null,
        mission && missionHref(mission) ? el('p', {}, [el('a', { href: ctx.href(missionHref(mission)), text: mission.objective ?? 'Missão ligada' }), ' ', tag(mission.state_label, mission.state ? missionStateTone(mission.state) : 'neutral')]) : null
      ] },
      { title: 'Quanto', body: [
        item.value ? el('p', {}, [el('strong', { text: item.value }), soft(` · ${item.basis}`)]) : null,
        !exposures.length && f ? el('p', {}, [el('strong', { text: signed(f) }), soft(` ${f.label}${horizon(f.horizon_months)} · ${f.basis}`)]) : null,
        ...(item.supporting ?? []).map((x) => el('p', {}, [soft(`${x.title}: `), el('strong', { text: x.value })])),
        amounts((item.entries ?? []).map((x) => [formatDate(x.due_on), x.operation, moneyIn(x.amount, facilities.get(x.facility_id)?.currency) ?? x.amount])),
        amounts(exposures.map((x) => [null, x.name, signed({ sign: x.delta.startsWith('-') ? 'down' : 'up', amount: x.delta.replace('-', ''), currency: 'BRL' }), `nas parcelas${horizon(x.horizon_months)}${x.material ? '' : ', abaixo do limite da empresa'}`])),
        c?.last_measurement ? el('p', {}, [textSpan('Última medição: '), el('strong', { text: number(c.last_measurement.value) }), soft(` · limite ${c.threshold === null ? 'não informado' : [c.operator, number(c.threshold)].filter(Boolean).join(' ')}`)]) : null
      ] },
      item.kind === 'mission' ? { node: missionDetail(ctx, item) } : null,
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

function row(ctx, item, options) {
  const { entityLabel, primary, showEntity } = options;
  const meta = [showEntity ? entityLabel(item.entity_id) : null, item.when ? `${item.when.label} ${moment(item.when.at)}` : null, item.who].filter(Boolean).join(' · ');
  return el('li', { class: `res-item tone-${item.status.tone}`, 'data-testid': 'center-item', 'data-group': item.group, 'data-kind': item.kind, 'data-key': item.key }, [
    el('div', { class: 'res-main' }, [
      el('div', { class: 'res-head' }, [el('button', { type: 'button', class: 'res-title', text: item.title, 'aria-haspopup': 'dialog', onclick: () => openResolutionItem(ctx, item, options) }), tag(item.status.label, item.status.tone)]),
      el('p', { class: 'res-what', text: summary(item) }),
      meta ? el('p', { class: 'res-meta', text: meta }) : null
    ].filter(Boolean)),
    figureNode(item),
    el('div', { class: 'res-action' }, [primary(item, { size: 'sm' })].filter(Boolean))
  ].filter(Boolean));
}

/** Cartão da fila. `primary(item, opts)` devolve o controle do próximo passo (link ou botão) ou null. */
export function resolutionQueueCard(ctx, queue, { entity, facilities, entityLabel, primary, onChanged }) {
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
  const options = { facilities, entityLabel, primary, onChanged, showEntity: Boolean(queue.other_entities) };
  function draw() {
    const scoped = inScope();
    for (const chip of chips) {
      chip.node.setAttribute('aria-pressed', String(chip.key === filter));
      chip.count.textContent = String(scoped.filter((i) => !chip.key || i.group === chip.key).length);
    }
    const rows = scoped.filter((i) => !filter || i.group === filter);
    list.replaceChildren(...rows.slice(0, shown).map((item) => row(ctx, item, options)));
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
  const subtitle = queue.items.length ? `${plural(queue.items.length, 'item', 'itens')} nos registros${queue.other_entities ? `, ${queue.other_entities} de outras entidades` : ''}. O que está parado ou vencendo vem primeiro.` : null;
  const node = card({ title: 'Para resolver', subtitle, headingLevel: 2, className: 'eco-queue', flush: true, body: [
    queue.items.length > 1 ? el('div', { class: 'res-filters' }, [el('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar por tipo de ação' }, chips.map((c) => c.node)), scopeToggle].filter(Boolean)) : null,
    list, empty, el('div', { class: 'res-foot' }, [more]),
    next || running ? el('p', { class: 'res-note muted small', text: [running, next].filter(Boolean).join(' ') }) : null,
    queue.unread.length ? el('div', { class: 'callout callout-warning compact', 'data-testid': 'center-unread' }, [icon('alert', { size: 14 }), el('div', {}, queue.unread.map((text) => el('p', { text })))]) : null
  ].filter(Boolean) });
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
