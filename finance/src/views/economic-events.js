// Acontecimentos econômicos na Central: o que o Banco Central publicou, quais operações registradas dependem disso e quanto pesa.
// Tudo vem de economic-twin/events (lib/finance/economic-events.mjs); aqui só se desenha e se leva a pessoa ao próximo passo.
// A sequência do painel é a da decisão: o fato, as operações, os contratos, as parcelas, os covenants e a investigação.
import { EVENT_OF, EVENT_RULE, EVENT_SCENARIO, EVENT_STATE, EVIDENCE, eventChange, eventDate, eventHeadline, unreadSeries, eventPeriod, eventValue, HYPOTHESIS, impactReason, operationReason } from '../../../lib/finance/economic-event-copy.mjs';
import { covenantsReaching, REACH_TITLE, reachText } from '../../../lib/finance/covenant-reach.mjs';
import { covenantOverdue, covenantSituation } from '../../../lib/finance/covenant-panel-copy.mjs';
import { stateLabel } from '../../../lib/finance/economic-investigation-copy.mjs';
import { canPropose, investigationHref } from '../../../lib/finance/mission-state.mjs';
import { el, formatDate, formatDateTime, icon, moneyIn, plural, textSpan, todayIso } from '../core.js';
import { button, linkButton, mutedText, skeleton, tag, toast } from '../ui.js';
import { contextPanel, contractLabel, definitionList, recordLink } from './context-panel.js';
import { expectationBlock } from './market-expectations.js';

export const EVENT_PARAM = 'acontecimento';
const PARAM = EVENT_PARAM;
const small = (text) => mutedText(text, 'span');
const signed = (text) => (String(text).startsWith('-') ? `−${moneyIn(text.slice(1), 'BRL')}` : `${/^0+\.0+$/.test(text) ? '' : '+'}${moneyIn(text, 'BRL')}`);
const flowLabel = (flow) => (flow.horizon_months ? `nas parcelas em ${plural(flow.horizon_months, 'mês', 'meses')}` : 'nas parcelas até o vencimento');

function writeParam(value) {
  const url = new URL(location.href);
  if (value) url.searchParams.set(PARAM, value); else url.searchParams.delete(PARAM);
  history.replaceState(history.state, '', url.pathname + url.search.replace(/(acontecimento=[a-z]+)%3A/, '$1:') + url.hash);
}

/** O que a mudança toca nesta entidade, em uma linha. Sem operação ligada, diz isso em vez de calar. */
function reach(event) {
  const { direct, related } = event.exposure;
  if (!direct.length) return related.length ? `Relação indireta com ${plural(related.length, 'operação', 'operações')} em CDI` : `Nenhuma operação desta entidade depende ${EVENT_OF[event.kind]}`;
  const flow = event.impact.flow;
  return [plural(direct.length, 'operação', 'operações'), flow ? `${signed(flow.delta)} ${flowLabel(flow)}` : null].filter(Boolean).join(' · ');
}

function row(ctx, event, open) {
  if (event.state === 'unavailable' || event.state === 'unreadable') return el('li', { 'data-kind': event.kind }, [textSpan(eventHeadline(event)), small(event.state === 'unavailable' ? 'O Arandu ainda não leu esta série.' : 'Não foi possível ler a série agora.')]);
  const moved = event.state === 'changed';
  return el('li', { 'data-kind': event.kind, 'data-state': event.state, 'data-testid': 'economic-event' }, [
    el('button', { type: 'button', class: 'row-open', 'aria-haspopup': 'dialog', text: eventHeadline(event), onclick: () => open(event) }),
    moved ? small([event.kind === 'ipca' ? null : eventChange(event), event.kind === 'fx' ? 'em 30 dias' : eventPeriod(event)].filter(Boolean).join(event.kind === 'fx' ? ' ' : ' · ')) : small(event.state === 'stale' ? `${EVENT_STATE.stale}: ${eventDate(event.after.date)}` : eventPeriod(event)),
    moved || event.exposure.direct.length ? small(reach(event)) : null,
    event.investigation?.active ? small('Em investigação') : null
  ].filter(Boolean));
}

/** O fato: valor de antes e de agora, variação, leitura, fonte e revisões. */
export function happened(event) {
  const label = event.kind === 'ipca' ? 'Mês anterior' : 'Antes';
  return [definitionList([
    event.before ? [label, `${eventValue(event.kind, event.before.value)} em ${event.kind === 'ipca' ? formatDate(event.before.date).split(' ').slice(2).join(' ') : formatDate(event.before.date)}`] : null,
    ['Agora', `${eventValue(event.kind, event.after.value)} em ${event.kind === 'ipca' ? formatDate(event.after.date).split(' ').slice(2).join(' ') : formatDate(event.after.date)}`],
    eventChange(event) ? ['Variação', eventChange(event)] : null,
    event.trailing?.after ? ['Em 12 meses', [eventValue('ipca', event.trailing.after.value), event.trailing.before ? `(era ${eventValue('ipca', event.trailing.before.value)})` : null].filter(Boolean).join(' ')] : null,
    ['Lido em', formatDateTime(event.read_at)],
    ['Fonte', el('a', { href: event.source.page, target: '_blank', rel: 'noopener noreferrer', text: `${event.source.name}, série ${event.source.series}` })]
  ]), mutedText(EVENT_RULE[event.kind]),
  ...event.revisions.map((r) => el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan(`A fonte reviu o valor de ${formatDate(r.date)}: era ${eventValue(event.kind, r.before)} e passou a ${eventValue(event.kind, r.after)}, lido em ${formatDateTime(r.read_at)}.`)]))];
}

function operations(ctx, event, structure) {
  const known = new Map((structure?.structure?.operations ?? []).map((o) => [o.facility_id, o]));
  const item = (r, { evidence = true } = {}) => {
    const o = known.get(r.facility_id);
    const contract = r.contract_id ? recordLink(ctx, 'contrato', r.contract_id, contractLabel({ provider_name: o?.institution })) : textSpan('Sem contrato vinculado');
    const [label, tone] = evidence && r.evidence ? EVIDENCE[r.evidence.basis] : [];
    return el('li', { 'data-testid': evidence ? 'event-operation' : 'event-related' }, [
      el('div', { class: 'event-op' }, [recordLink(ctx, 'operacao', r.facility_id, r.name ?? 'Operação sem nome'), el('strong', { class: 'num', text: r.outstanding === null ? 'Saldo não informado' : moneyIn(r.outstanding, r.currency) })]),
      el('div', { class: 'event-op-note' }, [contract, o?.next_due_on ? small(`${o.next_due_on === o.maturity_on ? 'Vence' : 'Próxima parcela'} em ${formatDate(o.next_due_on)}`) : null, label ? tag(label, tone) : null].filter(Boolean))]);
  };
  const { direct, related, undetermined, unsupported } = event.exposure;
  const missing = [...undetermined.map((r) => `${r.name ?? 'Operação sem nome'}: ${event.kind === 'fx' ? 'moeda' : 'indexador'} não informado`), ...unsupported.map((r) => `${r.name ?? 'Operação sem nome'}: em ${r.currency}, sem cotação oficial lida aqui`)];
  return [
    { title: 'Operações atingidas', testid: 'event-operations', body: direct.length ? el('ul', { class: 'event-ops', role: 'list' }, direct.map((r) => item(r)))
      : mutedText(`Nenhuma das ${plural(event.exposure.active, 'operação ativa', 'operações ativas')} desta entidade depende ${EVENT_OF[event.kind]}.`) },
    related.length ? { title: 'Relação indireta', testid: 'event-related-list', body: [mutedText('Hipótese, não vínculo: estas operações seguem o CDI, que é outra série. Nenhum valor é atribuído a elas.'), el('ul', { class: 'event-ops', role: 'list' }, related.map((r) => item(r, { evidence: false })))] } : null,
    missing.length ? { title: 'O que não dá para afirmar', body: el('ul', { class: 'impact-list', role: 'list' }, missing.map((text) => el('li', { text }))) } : null
  ];
}

function effect(event) {
  const { impact, limit } = event;
  if (impact.status !== 'calculated') return { title: 'Efeito', testid: 'event-effect', body: mutedText(impactReason(impact.reason)) };
  const named = new Map(event.exposure.direct.map((r) => [r.facility_id, r.name]));
  const out = impact.operations.filter((o) => o.stock === null && o.flow === null);
  return { title: 'Efeito estimado', testid: 'event-effect', body: [
    definitionList([
      impact.flow ? ['Parcelas', `${signed(impact.flow.delta)} ${impact.flow.horizon_months ? `em ${plural(impact.flow.horizon_months, 'mês', 'meses')}` : 'até o vencimento'}`] : null,
      impact.stock ? ['Saldo em reais', signed(impact.stock.delta)] : null,
      limit.state === 'above' || limit.state === 'below' ? ['Limite da empresa', `${limit.state === 'above' ? 'Atinge' : 'Abaixo de'} ${moneyIn(limit.limit, 'BRL')}, o limite do monitor do CDI`] : null
    ]),
    impact.stock && impact.flow ? mutedText('Parcelas e saldo são duas leituras da mesma dívida: não se somam.') : null,
    mutedText(HYPOTHESIS[impact.hypothesis]),
    limit.state === 'no_limit' ? mutedText('A empresa não declarou um limite nesta entidade: o Arandu não diz se o valor é relevante.') : null,
    out.length ? el('ul', { class: 'impact-list', role: 'list' }, out.map((o) => el('li', { text: `Fora do cálculo: ${named.get(o.facility_id) ?? 'operação sem nome'} (${operationReason(o.reason) ?? 'faltam dados'}).` }))) : null
  ].filter(Boolean) };
}

/** Os covenants do contrato e, à parte, os que medem a dívida da empresa ou do grupo inteiro. */
function covenants(ctx, event, structure, entity) {
  const { direct } = event.exposure;
  if (!direct.length) return [];
  if (structure?.covenants?.status !== 'available') return [{ title: 'Covenants', body: mutedText('Os covenants não puderam ser lidos agora.') }];
  const items = covenantsReaching(structure.covenants.items, direct.map((r) => ({ ...r, legal_entity_id: entity }))), of = (link) => items.filter((c) => c.link === link);
  const rows = (list) => el('ul', { class: 'event-ops', role: 'list' }, list.map((c) => { const late = covenantOverdue(c, formatDate), [situation, tone] = covenantSituation(c), notes = [c.link === 'scope' ? small(reachText(c)) : null, tone !== 'neutral' ? tag(situation, tone) : null, late ? small(late) : null].filter(Boolean); return el('li', {}, [
    el('div', { class: 'event-op' }, [recordLink(ctx, 'obrigacao', c.obligation_id, c.title), c.next?.due_on ? small(`Prazo ${formatDate(c.next.due_on)}`) : null].filter(Boolean)),
    notes.length ? el('div', { class: 'event-op-note' }, notes) : null].filter(Boolean)); }));
  const own = of('contract'), wide = of('scope'), uncalculated = 'O efeito sobre o índice não foi calculado.';
  return [
    direct.some((r) => r.contract_id) ? { title: REACH_TITLE.contract, testid: 'event-covenants', body: own.length ? [rows(own), mutedText(`Estão nos contratos atingidos. ${uncalculated}`)] : mutedText('Nenhum covenant financeiro ativo nesses contratos.') } : null,
    wide.length ? { title: REACH_TITLE.scope, testid: 'event-covenants-scope', body: [rows(wide), mutedText(`A dívida entra na conta, seja qual for o contrato. ${uncalculated}`)] } : null
  ];
}

export const eventInvestigationHref = (investigation, entity) => `/finance/investigations.html?entidade=${encodeURIComponent(entity)}&investigacao=${encodeURIComponent(investigation.id)}`;

/** Continuar a investigação da mudança ou abrir uma. Sem operação ligada, sem permissão ou com corte no passado, não há botão. */
export function investigateAction(ctx, event, { scope, message, onChanged = () => {} }) {
  const entity = scope.legal_entity_id;
  if (event.investigation?.active) return linkButton(canPropose(ctx.viewer?.role) ? 'Continuar investigação' : 'Ver investigação', ctx.href(investigationHref({ id: event.investigation.id, legal_entity_id: entity })), { variant: 'primary' });
  const exposed = event.exposure.direct.length || event.exposure.related.length;
  if (!exposed || !(ctx.can('edit_profile') || canPropose(ctx.viewer?.role)) || scope.as_of < todayIso()) return null;
  return button('Investigar', { variant: 'primary', iconName: 'arrowRight', onClick: async (click) => {
    const control = click.currentTarget;
    control.disabled = true; message.hidden = true;
    try {
      const { investigation, created } = await ctx.send('economic-investigations/from-indicator', { organization_id: scope.organization_id, legal_entity_id: entity, event_id: event.id });
      toast(created ? 'Investigação aberta.' : 'Esta mudança já tinha uma investigação; ela foi aberta.', 'success');
      location.assign(ctx.href(`${eventInvestigationHref(investigation, entity)}${created ? '&plano=1' : ''}`));
    } catch (error) {
      message.textContent = error.message || 'A investigação não foi aberta. Tente de novo.'; message.hidden = false; control.disabled = false;
      if (error.code === 'economic_event_changed') onChanged();
    }
  } });
}
/** Da mudança à decisão: a mesma entidade e a mesma data, na aba do Digital Twin que segue a cadeia elo a elo. */
export const transmissionHref = (event, scope) => `/finance/twin.html?${new URLSearchParams({ entidade: scope.legal_entity_id, [EVENT_PARAM]: event.kind, ...(scope.as_of < todayIso() ? { corte: scope.as_of } : {}) })}#dependencias`;

/** Painel do acontecimento, ao lado da Central. */
export function openEvent(ctx, event, { scope, structure, onChanged = () => {} }) {
  const entity = scope.legal_entity_id;
  const exposed = event.exposure.direct.length || event.exposure.related.length;
  const today = scope.as_of >= todayIso();
  const scenario = EVENT_SCENARIO[event.kind];
  const message = el('p', { class: 'field-error', role: 'alert', hidden: true });
  const investigate = investigateAction(ctx, event, { scope, message, onChanged });
  const [label, tone] = event.investigation ? stateLabel(event.investigation.state) : [];
  const follow = event.investigation === undefined ? mutedText('As investigações não puderam ser lidas agora.')
    : event.investigation ? el('div', { class: 'event-op' }, [recordLink(ctx, 'investigacao', event.investigation.id, event.investigation.title), tag(label, tone)])
      : mutedText(!exposed ? 'Sem operação ligada, não há o que investigar nesta entidade.' : !today ? 'A data de corte está no passado. Volte para hoje para abrir uma investigação.' : 'Nenhuma investigação aberta para esta mudança.');
  writeParam(event.id);
  const dialog = contextPanel({
    title: eventHeadline(event), subtitle: [EVENT_STATE[event.state], event.kind === 'ipca' ? null : eventPeriod(event)].filter(Boolean).join(' · ') || null,
    sections: [
      { title: 'O que aconteceu', testid: 'event-fact', body: happened(event) }, event.after ? { title: 'O que o mercado espera', testid: 'event-expectation', body: expectationBlock(ctx, { scope, kind: event.kind }) } : null, ...operations(ctx, event, structure), effect(event), ...covenants(ctx, event, structure, entity),
      { title: 'Seguimento', testid: 'event-follow', body: [follow, message] }
    ].filter(Boolean),
    actions: [scenario && event.exposure.direct.length ? linkButton('Comparar cenários', ctx.href(`/finance/economic-impact.html?entidade=${encodeURIComponent(entity)}&cenario=${scenario}#fatores`), { variant: 'ghost' }) : null,
      exposed && event.after ? linkButton('Seguir o impacto', ctx.href(transmissionHref(event, scope)), { variant: investigate ? 'secondary' : 'primary' }) : null, investigate]
  });
  dialog.dataset.testid = 'event-panel';
  dialog.addEventListener('close', () => { if (new URLSearchParams(location.search).get(PARAM) === event.id) writeParam(null); });
  return dialog;
}

const narrow = () => window.matchMedia('(max-width: 599px)').matches;

/** Bloco "Economia" ao lado da fila. Lê depois do resto: a Central não espera por ele. */
export function eventsBlock(ctx, { scope, structure }) {
  const body = el('div', { class: 'rail-body' }, skeleton(3));
  const node = el('details', { class: 'rail-block', 'data-testid': 'rail-economia', open: !narrow() || new URLSearchParams(location.search).has(PARAM) }, [
    el('summary', { class: 'rail-head' }, [el('h2', { text: 'Economia' }), icon('chevronDown', { size: 16 })]), body]);
  const open = (event) => openEvent(ctx, event, { scope, structure, onChanged: load });
  async function load() {
    try {
      const { events } = await ctx.api(`economic-twin/events?${new URLSearchParams(scope)}`);
      const moved = events.filter((e) => e.state === 'changed'), rest = events.filter((e) => e.state !== 'changed'), unread = unreadSeries(events);
      body.replaceChildren(el('ul', { class: 'changes', role: 'list' }, [...moved, ...rest.filter((e) => !unread || e.state !== 'unavailable')].map((e) => row(ctx, e, open)).concat(unread ? [el('li', { 'data-testid': 'events-unread' }, [textSpan(unread), small('O Arandu ainda não leu estas séries.')])] : [])));
      const asked = new URLSearchParams(location.search).get(PARAM);
      const wanted = asked && events.find((e) => e.id === asked);
      if (wanted && !document.querySelector('dialog[open]')) open(wanted);
      // Link de uma mudança que já foi substituída por outra: abre a atual do mesmo indicador, e a tela diz qual é.
      else if (asked && !wanted) writeParam(null);
    } catch {
      body.replaceChildren(mutedText('Os indicadores não puderam ser lidos agora. Isso não indica que nada mudou.'), button('Tentar de novo', { size: 'sm', variant: 'ghost', onClick: () => { body.replaceChildren(skeleton(3)); load(); } }));
    }
  }
  load();
  return node;
}
