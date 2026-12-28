// Transmissão de impacto no Digital Twin: a pessoa escolhe um acontecimento econômico e segue, elo a elo, por onde ele chega à
// dívida e o que falta decidir. O mapa de dependências, logo abaixo, acende o mesmo caminho.
// Tudo vem de economic-twin/transmission (lib/finance/impact-transmission.mjs); aqui só se desenha e se leva ao registro.
import { flowBars, gapText, PLAN_CHANGE, PUSH, roomText, STAGE, STAGE_STATE, stageFinding, transmissionHeadline, monthText } from '../../../lib/finance/impact-transmission-copy.mjs';
import { EVENT_NAME, EVENT_SCENARIO, eventFigure, EVIDENCE, HYPOTHESIS, impactReason, operationReason } from '../../../lib/finance/economic-event-copy.mjs';
import { stateLabel } from '../../../lib/finance/economic-investigation-copy.mjs';
import { missionHref, missionStateLabel, missionStateTone } from '../../../lib/finance/mission-state.mjs';
import { dataStep } from '../../../lib/finance/resolution-queue.mjs';
import { reopenScenarioHref } from '../../../lib/finance/saved-scenarios-copy.mjs';
import { recordPage } from '../../../lib/finance/record-links.mjs';
import { REACH_TITLE, reachText } from '../../../lib/finance/covenant-reach.mjs';
import { covenantOverdue, covenantSituation } from '../../../lib/finance/covenant-panel-copy.mjs';
import { measureText, signedAmount } from '../../../lib/finance/twin-changes-copy.mjs';
import { RFQ_STATUS, el, formatDate, icon, moneyIn, plural, textSpan } from '../core.js';
import { button, errorState, linkButton, mutedText, skeleton, tag } from '../ui.js';
import { definitionList, openOperation, recordLink } from './context-panel.js';
import { EVENT_PARAM, happened, investigateAction } from './economic-events.js';
import { expectationBlock } from './market-expectations.js';

const STEP_PARAM = 'elo';
const MARK = { done: 'check', partial: 'alert', missing: 'alert', hypothesis: 'info', unread: 'alert' };
const TONE = { partial: 'warning', missing: 'warning', hypothesis: 'neutral', unread: 'warning', empty: 'neutral', idle: 'neutral', todo: 'neutral', active: 'accent', na: 'neutral' };
const names = (row) => row.name ?? 'Operação sem nome';
const signed = (value) => signedAmount(value, 'BRL').replace('-', '−');

function setParams(values) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(values)) if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
  history.replaceState(history.state, '', url);
}

/**
 * @param {{ scope:{organization_id:string,legal_entity_id:string|null,as_of:string}, data:object, onPath:(ids:string[]|null)=>void, onEntity:(id:string)=>void, entities:{id:string,name:string}[] }} options
 *   `data` é economic-twin/structure já lido; `onPath` recebe as operações do caminho, para o mapa acendê-las.
 */
export function transmissionPanel(ctx, { scope, data: twin, onPath, onEntity, entities }) {
  const choices = el('div', { class: 'chain-events', role: 'group', 'aria-label': 'Acontecimento econômico' });
  const body = el('div', { class: 'chain-body', 'data-testid': 'chain-body' });
  const node = el('section', { class: 'card twin-chain', 'aria-labelledby': 'chain-title', 'data-testid': 'twin-chain' }, [
    el('div', { class: 'chain-head' }, [el('h2', { class: 'card-title', id: 'chain-title', text: 'Da economia à decisão' }), mutedText('Escolha um acontecimento e siga por onde ele chega à dívida desta entidade.')]), choices, body]);
  if (!scope.legal_entity_id) {
    choices.replaceChildren();
    // Operação registrada no grupo, sem entidade, não aparece em nenhum dos caminhos: é dito aqui, com onde resolver.
    const loose = (twin?.structure?.operations ?? []).filter((o) => !o.legal_entity_id);
    body.replaceChildren(...[mutedText('O caminho é lido por entidade. Escolha uma:'), el('div', { class: 'chain-events' }, entities.map((row) => button(row.name, { size: 'sm', onClick: () => onEntity(row.id) }))),
      loose.length ? el('ul', { class: 'chain-gaps', role: 'list', 'aria-label': 'Operações fora do caminho' }, loose.map((o) => el('li', {}, [icon('alert', { size: 14 }), textSpan(`${o.operation}: registrada sem entidade, não entra em nenhum caminho.`), ctx.can('edit_profile') ? linkButton('Informar entidade', ctx.href(dataStep('indexer', o).href), { size: 'sm' }) : null].filter(Boolean)))) : null].filter(Boolean));
    return node;
  }

  const params = new URLSearchParams(location.search);
  let chosen = null, step = params.get(STEP_PARAM), only = null, seq = 0;
  const known = new Map((twin?.structure?.operations ?? []).map((o) => [o.facility_id, o]));

  async function loadEvents() {
    choices.replaceChildren(skeleton(1));
    try {
      const { events } = await ctx.api(`economic-twin/events?${new URLSearchParams(scope)}`);
      choices.replaceChildren(...events.map((event) => el('button', { type: 'button', class: 'chain-event', 'aria-pressed': 'false', dataset: { kind: event.kind }, onclick: () => choose(chosen === event.kind ? null : event.kind) }, [
        el('span', { class: 'chain-event-name', text: EVENT_NAME[event.kind] }), el('strong', { text: eventFigure(event) }),
        el('span', { class: 'map-sub', text: event.exposure.direct.length ? plural(event.exposure.direct.length, 'operação ligada', 'operações ligadas') : event.exposure.related.length ? 'Relação indireta' : 'Sem ligação' })])));
      const asked = (params.get(EVENT_PARAM) ?? '').split(':')[0];
      if (events.some((event) => event.kind === asked)) choose(asked, { keep: true });
    } catch (error) {
      choices.replaceChildren(errorState({ title: 'Os indicadores não puderam ser lidos agora', error, onRetry: loadEvents }));
    }
  }

  async function choose(kind, { keep = false } = {}) {
    const mine = ++seq;
    chosen = kind; only = null;
    if (!keep) step = null;
    for (const control of choices.querySelectorAll('.chain-event')) control.setAttribute('aria-pressed', String(control.dataset.kind === kind));
    setParams({ [EVENT_PARAM]: kind, [STEP_PARAM]: step });
    if (!kind) { body.replaceChildren(); onPath(null); return; }
    body.replaceChildren(skeleton(4));
    try {
      const data = await ctx.api(`economic-twin/transmission?${new URLSearchParams({ ...scope, event: kind })}`);
      if (mine === seq) draw(data);
    } catch (error) {
      if (mine === seq) { onPath(null); body.replaceChildren(errorState({ title: 'Não foi possível seguir o impacto', error, onRetry: () => choose(kind, { keep: true }) })); }
    }
  }

  function draw(data) {
    const states = new Map(data.stages.map((row) => [row.key, row]));
    // Abre no efeito, quando ele existe; senão, no elo em que a cadeia para.
    const start = states.has(step) && states.get(step).state !== 'na' ? step : data.stops_at ?? (states.get('flow').state === 'na' ? 'exposure' : 'flow');
    const panel = el('div', { class: 'chain-panel', id: 'chain-panel', role: 'region', 'aria-live': 'polite', tabindex: '-1', 'data-testid': 'chain-panel' });
    const steps = new Map();
    const list = el('ol', { class: 'chain-steps', role: 'list' }, data.stages.map((stage) => {
      const control = el('button', { type: 'button', class: 'chain-step', 'aria-controls': 'chain-panel', disabled: stage.state === 'na', dataset: { state: stage.state, step: stage.key }, onclick: () => show(stage.key) }, [
        el('span', { class: 'trail-mark', 'aria-hidden': 'true' }, MARK[stage.state] ? icon(MARK[stage.state], { size: 14 }) : null),
        el('span', { class: 'chain-step-text' }, [el('span', { class: 'chain-label' }, [textSpan(STAGE[stage.key][0]), el('span', { class: stage.state === 'done' ? 'sr-only' : 'trail-state', text: STAGE_STATE[stage.state] })]), el('span', { class: 'chain-finding', text: stageFinding(data, stage) })])]);
      const item = el('li', { 'data-state': stage.state }, control);
      steps.set(stage.key, { control, item });
      return item;
    }));
    const direct = data.operations.filter((row) => row.link === 'direct');
    const chips = direct.length > 1 ? el('div', { class: 'chips chain-chips', role: 'group', 'aria-label': 'Operação' }) : null;
    const shown = () => (only ? data.operations.filter((row) => row.facility_id === only) : data.operations);

    function show(key, { focus = false, quiet = false } = {}) {
      step = key;
      if (!quiet) setParams({ [EVENT_PARAM]: chosen, [STEP_PARAM]: key });
      for (const [id, { control, item }] of steps) { if (id === key) control.setAttribute('aria-current', 'step'); else control.removeAttribute('aria-current'); item.classList.toggle('is-open', id === key); }
      const order = data.stages.filter((stage) => stage.state !== 'na').map((stage) => stage.key), at = order.indexOf(key);
      const { state } = states.get(key), [title, nature] = STAGE[key];
      const gaps = data.gaps.filter((gap) => gap.stage === key && (!only || !gap.facility_id || gap.facility_id === only));
      const go = (target, label, iconName) => (target ? button(label, { size: 'sm', variant: 'ghost', iconName, attrs: { 'data-dir': iconName === 'arrowRight' ? 'next' : 'back' }, onClick: () => show(target, { focus: true }) }) : null);
      panel.replaceChildren(...[
        el('div', { class: 'chain-panel-head' }, [el('h3', { text: title }), tag(nature, 'neutral'), state === 'done' ? null : tag(STAGE_STATE[state], TONE[state])].filter(Boolean)),
        ...CONTENT[key](data, shown().filter((row) => row.link === 'direct'), shown().filter((row) => row.link === 'indirect')).filter(Boolean),
        gaps.length ? el('ul', { class: 'chain-gaps', role: 'list', 'aria-label': 'O que falta neste elo' }, gaps.map(gapItem)) : null,
        el('div', { class: 'chain-nav' }, [go(order[at - 1], at > 0 ? STAGE[order[at - 1]][0] : '', 'chevronLeft'), go(order[at + 1], at + 1 < order.length ? `Seguir: ${STAGE[order[at + 1]][0].toLowerCase()}` : '', 'arrowRight')].filter(Boolean))
      ].filter(Boolean));
      steps.get(key).item.append(panel);
      if (focus) { panel.focus({ preventScroll: true }); if (panel.getBoundingClientRect().bottom > innerHeight || panel.getBoundingClientRect().top < 0) steps.get(key).control.scrollIntoView({ block: 'nearest' }); }
    }
    function pick(id) {
      only = id;
      for (const control of chips?.children ?? []) control.setAttribute('aria-pressed', String((control.dataset.id || null) === id));
      onPath(only ? [only] : data.operations.map((row) => row.facility_id));
      show(step, { quiet: true });
    }
    chips?.append(...[{ facility_id: null, name: 'Todas as operações' }, ...direct].map((row) => el('button', { type: 'button', class: 'chip', dataset: { id: row.facility_id ?? '' }, 'aria-pressed': String(!row.facility_id), onclick: () => pick(row.facility_id) }, textSpan(names(row)))));
    const message = el('p', { class: 'field-error', role: 'alert', hidden: true });
    body.replaceChildren(...[
      el('div', { class: 'chain-top' }, [el('p', { class: 'chain-headline', role: 'status', text: transmissionHeadline(data) }), nextAction(data, message)].filter(Boolean)), message,
      data.superseded ? mutedText('O link era de uma mudança anterior deste indicador. Esta é a atual.') : null, chips, list
    ].filter(Boolean));
    show(start, { quiet: true });
    onPath(data.operations.map((row) => row.facility_id));
  }

  /** O próximo passo da cadeia, sempre à vista: a missão que espera, a investigação em curso ou a que ainda não foi aberta. */
  function nextAction(data, message) {
    const mission = data.next.kind === 'mission' && data.decision.missions.find((row) => row.id === data.next.mission_id);
    if (mission) return linkButton('Abrir missão', ctx.href(missionHref(mission)), { variant: 'primary', iconName: 'arrowRight' });
    if (!['continue', 'investigate'].includes(data.next.kind)) return null;
    const linked = (link) => data.operations.filter((row) => row.link === link);
    return investigateAction(ctx, { ...data.event, investigation: data.decision.investigation, exposure: { direct: linked('direct'), related: linked('indirect') } }, { scope, message, onChanged: () => choose(chosen, { keep: true }) });
  }

  // ───────── O que cada elo mostra ─────────
  const operationRow = (row, notes) => el('li', { 'data-testid': 'chain-operation' }, [
    el('div', { class: 'event-op' }, [known.has(row.facility_id) ? el('button', { type: 'button', class: 'row-open', 'aria-haspopup': 'dialog', text: names(row), onclick: () => openOperation(ctx, known.get(row.facility_id), twin) }) : recordLink(ctx, 'operacao', row.facility_id, names(row)), notes.value ?? null].filter(Boolean)),
    el('div', { class: 'event-op-note' }, notes.below.filter(Boolean))]);
  const rowsOf = (rows, notes) => (rows.length ? el('ul', { class: 'event-ops', role: 'list' }, rows.map((row) => operationRow(row, notes(row)))) : null);
  const small = (text) => mutedText(text, 'span');
  const num = (text) => el('strong', { class: 'num', text });

  // Uma leitura por indicador: ir e voltar entre os elos não consulta a fonte de novo.
  const surveys = new Map();
  const expected = (kind) => { if (!surveys.has(kind)) surveys.set(kind, expectationBlock(ctx, { scope, kind })); return surveys.get(kind); };

  const CONTENT = {
    event: (data) => (data.event.after ? [...happened(data.event), el('h4', { text: 'O que o mercado espera' }), expected(data.event.kind)] : [mutedText('Sem leitura da série, não há fato a mostrar.')]),
    exposure: (data, direct, indirect) => [
      rowsOf(direct, (row) => ({ value: tag(...EVIDENCE[row.contract_basis] ?? ['Só no cadastro', 'warning']), below: [row.institution ? small(row.institution) : null] })),
      indirect.length ? mutedText('Relação indireta: estas operações seguem o CDI, que é outra série. Nenhum valor é atribuído a elas.') : null, rowsOf(indirect, (row) => ({ below: [row.institution ? small(row.institution) : null] })),
      !direct.length && !indirect.length ? mutedText(`${stageFinding(data, { key: 'exposure', state: 'empty' })}. São ${plural(data.active_operations, 'operação ativa', 'operações ativas')} nesta entidade.`) : null],
    contract: (data, direct) => [rowsOf(direct, (row) => ({ value: row.contract_id ? recordLink(ctx, 'contrato', row.contract_id, row.institution ? `Contrato com ${row.institution}` : 'Contrato') : small('Sem contrato vinculado'),
      below: [tag(...EVIDENCE[row.contract_basis] ?? ['Só no cadastro', 'warning']), row.contract_version ? small(`Versão ${row.contract_version}`) : null] }))],
    operation: (data, direct) => [rowsOf(direct, (row) => ({ value: num(row.outstanding === null ? 'Saldo não informado' : moneyIn(row.outstanding, row.currency)),
      below: [row.balance_as_of ? small(`Saldo de ${formatDate(row.balance_as_of)}`) : null, row.next_due_on && row.next_due_on !== row.maturity_on ? small(`Próxima parcela em ${formatDate(row.next_due_on)}`) : null, row.maturity_on ? small(`Vence em ${formatDate(row.maturity_on)}`) : null] }))],
    flow(data, direct) {
      const { flow } = data;
      if (flow.status !== 'calculated') return [mutedText(impactReason(flow.reason))];
      const row = only ? direct[0] : null;
      const total = row ? row.flow : flow.total, stock = row ? row.stock : flow.stock, months = row ? row.months : flow.months;
      const { by, bars } = flowBars(months);
      return [
        el('dl', { class: 'chain-amounts' }, [['Parcelas', total, flow.horizon_months ? `Próximos ${plural(flow.horizon_months, 'mês', 'meses')}` : 'Até o vencimento'], ['Saldo em reais', stock, 'Conversão do saldo de hoje']].filter(([, value]) => value !== null)
          .map(([label, value, note]) => el('div', {}, [el('dt', { text: label }), el('dd', {}, [num(signed(value)), small(note)])]))),
        total !== null && stock !== null ? mutedText('Parcelas e saldo são duas leituras da mesma dívida: não se somam.') : null,
        bars.length ? el('figure', { class: 'chain-flow', 'data-testid': 'chain-flow' }, [el('figcaption', { text: by === 'month' ? 'Diferença nas parcelas, por mês' : 'Diferença nas parcelas, por ano' }),
          el('ul', { role: 'list' }, bars.map((bar) => el('li', { 'data-sign': bar.sign }, [textSpan(bar.label), el('span', { class: 'chain-bar', 'aria-hidden': 'true' }, el('span', { style: `width:${Math.max(bar.share, bar.sign === 'zero' ? 0 : 1)}%` })), num(signed(bar.delta))])))]) : null,
        !row && direct.length > 1 ? el('ul', { class: 'context-amounts', role: 'list' }, direct.map((item) => el('li', {}, [textSpan(names(item)), num(item.flow !== null ? signed(item.flow) : item.stock !== null ? `${signed(item.stock)} no saldo` : operationReason(item.reason) ?? 'Não calculado')]))) : null,
        mutedText(HYPOTHESIS[flow.hypothesis])];
    },
    risk(data, direct) {
      const { limit, covenants, liquidity } = data.risk;
      const linkOf = (row) => (only ? row.links.find((link) => link.facility_id === only)?.link : row.link);
      const items = covenants?.filter(linkOf), wide = items?.filter((row) => linkOf(row) === 'scope') ?? [], own = items?.filter((row) => linkOf(row) === 'contract') ?? [];
      const rows = (list) => el('ul', { class: 'event-ops', role: 'list' }, list.map((row) => { const late = covenantOverdue(row, formatDate), [situation, tone] = covenantSituation({ ...row, last_measurement: row.measured }); return el('li', { 'data-testid': 'chain-covenant' }, [
        el('div', { class: 'event-op' }, [recordLink(ctx, 'obrigacao', row.obligation_id, row.title), num(row.measured ? `${measureText(row.measured.value, row)} para limite ${row.operator} ${measureText(row.threshold, row)}` : 'Sem medição')]),
        el('div', { class: 'event-op-note' }, [linkOf(row) === 'scope' ? small(reachText(row)) : null, row.measured ? small(`Medido em ${formatDate(row.measured.period_end)}`) : null, tone !== 'neutral' ? tag(situation, tone) : null, late ? small(late) : null,
          roomText(row.room_pct) ? small(roomText(row.room_pct)) : null, row.push ? small(PUSH[row.push]) : null].filter(Boolean))]); }));
      return [
        el('h4', { text: REACH_TITLE.contract }),
        items === undefined ? mutedText('Os covenants não puderam ser lidos agora, ou a data de corte está no passado.') : !own.length ? mutedText('Nenhum covenant financeiro ativo nesses contratos.') : rows(own),
        wide.length ? el('h4', { text: REACH_TITLE.scope }) : null, wide.length ? rows(wide) : null,
        items?.length ? mutedText('O índice não foi recalculado. Para isso é preciso informar o EBITDA e o que entra no denominador.') : null,
        el('h4', { text: 'Caixa' }),
        liquidity === undefined ? mutedText('O plano de caixa não pôde ser lido agora.') : liquidity === null ? mutedText('Nenhum plano de caixa guardado para esta entidade.') : el('div', { 'data-testid': 'chain-plan' }, [
          definitionList([['Plano guardado', el('a', { href: ctx.href(reopenScenarioHref({ id: liquidity.id, legal_entity_id: scope.legal_entity_id })), text: liquidity.title })], ['Menor saldo', `${moneyIn(liquidity.lowest.balance, 'BRL')} em ${monthText(liquidity.lowest.month)}`],
            liquidity.minimum_cash ? ['Caixa mínimo', moneyIn(liquidity.minimum_cash, 'BRL')] : null, liquidity.effect_until_lowest !== null ? ['Efeito até esse mês', `${signed(liquidity.effect_until_lowest)} nas parcelas`] : null]),
          mutedText(PLAN_CHANGE[liquidity.change])]),
        limit.state === 'above' || limit.state === 'below' ? el('h4', { text: 'Limite da empresa' }) : null,
        limit.state === 'above' || limit.state === 'below' ? mutedText(`${limit.state === 'above' ? 'O efeito nas parcelas atinge' : 'O efeito nas parcelas fica abaixo de'} ${moneyIn(limit.limit, 'BRL')}, o limite que a empresa declarou.`) : null];
    },
    alternative(data, direct) {
      const { saved, renegotiations } = data.alternatives, contracts = new Set(direct.map((row) => row.contract_id)), scenario = EVENT_SCENARIO[data.event.kind];
      const talks = renegotiations?.filter((row) => !only || contracts.has(row.contract_id));
      return [
        el('h4', { text: 'Cenários guardados' }),
        saved === undefined ? mutedText('Os cenários não puderam ser lidos agora.') : saved.length ? el('ul', { class: 'event-ops', role: 'list' }, saved.map((row) => el('li', {}, [el('div', { class: 'event-op' }, [el('a', { href: ctx.href(reopenScenarioHref({ id: row.id, legal_entity_id: scope.legal_entity_id })), text: row.title }), small(row.kind_label)]),
          el('div', { class: 'event-op-note' }, [small(`Guardado em ${formatDate(row.saved_at)}`), row.saw_change === false ? tag('Antes desta mudança', 'warning') : null].filter(Boolean))]))) : mutedText('Nenhum cenário deste indicador foi guardado para esta entidade.'),
        el('h4', { text: 'Renegociações dos contratos' }),
        talks === undefined ? mutedText('As renegociações não puderam ser lidas agora.') : talks.length ? el('ul', { class: 'event-ops', role: 'list' }, talks.map((row) => el('li', {}, [el('div', { class: 'event-op' }, [el('a', { href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(row.rfq_id)}`), text: row.title }), small([RFQ_STATUS[row.status]?.label, row.proposals ? plural(row.proposals, 'proposta recebida', 'propostas recebidas') : row.status === 'draft' ? null : ['open', 'collecting'].includes(row.status) ? 'nenhuma proposta ainda' : 'nenhuma proposta recebida'].filter(Boolean).join(' · '))])])))
          : mutedText('Nenhuma renegociação aberta a partir destes contratos.'),
        scenario && direct.length ? el('div', { class: 'form-actions' }, linkButton('Comparar cenários', ctx.href(`/finance/economic-impact.html?entidade=${encodeURIComponent(scope.legal_entity_id)}&cenario=${scenario}#fatores`), { size: 'sm' })) : null,
        mutedText('Cenário é hipótese da pessoa, e proposta é condição declarada pela instituição. O Arandu não escolhe entre elas.')];
    },
    decision(data) {
      const { investigation, missions } = data.decision;
      const [label, tone] = investigation ? stateLabel(investigation.state) : [];
      return [
        el('h4', { text: 'Investigação' }),
        investigation === undefined ? mutedText('As investigações não puderam ser lidas agora.') : investigation ? el('div', { class: 'event-op' }, [recordLink(ctx, 'investigacao', investigation.id, investigation.title), tag(label, tone)]) : mutedText('Nenhuma investigação aberta para esta mudança.'),
        el('h4', { text: 'Missões' }),
        missions === undefined ? mutedText('As missões não puderam ser lidas agora.') : missions.length ? el('ul', { class: 'event-ops', role: 'list' }, missions.map((row) => el('li', { 'data-testid': 'chain-mission' }, [
          el('div', { class: 'event-op' }, [el('a', { href: ctx.href(missionHref(row)), text: row.objective }), tag(missionStateLabel(row.state), missionStateTone(row.state))]),
          el('div', { class: 'event-op-note' }, small(row.relation === 'investigation' ? 'Nasceu da investigação desta mudança' : 'Revisão do serviço da dívida em CDI, aberta por outro caminho'))]))) : mutedText('Nenhuma missão nasceu desta mudança. Uma missão é proposta dentro da investigação e só anda com aprovação de outra pessoa.')];
    }
  };
  function gapItem(gap) {
    const { text, fix } = gapText(gap);
    const target = fix === 'plan' ? { verb: 'Montar plano de caixa', href: `/finance/economic-impact.html?entidade=${encodeURIComponent(scope.legal_entity_id)}&cenario=liquidity` }
      : fix === 'covenant' ? { verb: 'Abrir covenant', href: recordPage('obrigacao', gap.obligation_id) ?? '/finance/covenants.html' } : fix && gap.facility_id ? dataStep(fix, gap, null, ctx.can('edit_profile')) : null;
    return el('li', {}, [icon('alert', { size: 14 }), textSpan(text), target ? linkButton(target.verb, ctx.href(target.href), { size: 'sm' }) : null].filter(Boolean));
  }

  loadEvents();
  return node;
}
