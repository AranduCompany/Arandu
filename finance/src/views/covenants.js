// Covenants e obrigações (ARA-51): uma linha por cláusula, com o medido contra o limite, o prazo do período e o próximo passo.
// A linha abre o painel do período, onde ficam os formulários do servidor. Aqui nada conclui conformidade.
import { el, formatDate, icon, plural, textSpan, todayIso } from '../core.js';
import { button, card, emptyState, errorState, field, linkButton, loading, mutedText, tag, toastError } from '../ui.js';
import { entityName, focusOn, linkedEntity, loadEntities, selectedEntity } from './entities.js';
import { contractName, originContext } from './ledger.js';
import { openRecord } from './record-panel.js';
import { covenantValue, obligationState } from './record/covenant-shared.js';
import { memberName } from './shared/people.js';
import { keepReturnPoint, returnPoint } from './return-point.js';
import { OBLIGATION_KINDS, OPERATORS } from '../../../lib/finance/covenants.mjs';
import { BOARD_GROUPS, gaugeScale } from '../../../lib/finance/covenant-board.mjs';
import { boardStep, STEP_FORM } from '../../../lib/finance/covenant-actions.mjs';
import { canSimulateClause, clauseScenarioHref } from '../../../lib/finance/covenant-scenario-link.mjs';

const svg = (name, attrs, children = []) => { const node = document.createElementNS('http://www.w3.org/2000/svg', name); for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value); node.append(...children); return node; };
const soft = (text) => mutedText(text, 'span');
const LINKS = ['contract_id', 'provider_id', 'obligation_id', 'contrato', 'id'];
const FILTERS = [['contract_id', 'Contrato'], ['provider_id', 'Instituição'], ['legal_entity_id', 'Entidade']];

/** Medido contra o limite. A régua ajuda a comparar; o texto ao lado diz os mesmos números. */
function measure(item) {
  const limit = covenantValue(item.threshold, item);
  const rule = limit ? `limite ${OPERATORS[item.operator] ?? ''} ${limit}` : 'limite não informado';
  if (!item.metric) return el('div', { class: 'cov-measure' }, [soft('Entrega de documento ou informação, sem medição')]);
  if (!item.last) return el('div', { class: 'cov-measure' }, [el('strong', { text: 'Nunca medido' }), soft(rule)]);
  const { value, headroom, within_limit: within } = item.last;
  const scale = gaugeScale(value, item.threshold);
  const distance = headroom === null ? null : headroom.startsWith('-') ? `${covenantValue(headroom.slice(1), item)} fora do limite` : `folga de ${covenantValue(headroom, item)}`;
  return el('div', { class: `cov-measure${within === false ? ' is-outside' : ''}` }, [
    el('div', { class: 'cov-values' }, [el('strong', { text: covenantValue(value, item) }), soft(rule), distance ? el('span', { class: 'cov-distance', text: distance }) : null].filter(Boolean)),
    scale ? el('div', { class: 'cov-gauge', 'aria-hidden': 'true' }, [el('span', { class: 'cov-fill', style: `width:${scale.value}%` }), el('span', { class: 'cov-limit', style: `left:${scale.threshold}%` })]) : null,
    el('div', { class: 'cov-when' }, [soft([`Período até ${formatDate(item.last.period_end)}`, exceptionText(item)].filter(Boolean).join(' · ')), trend(item)].filter(Boolean))
  ].filter(Boolean));
}

/** Com a exceção aprovada, a linha já fala do próximo período: a exceção da última medição continua dita ao lado dela. */
const exceptionText = (item) => (item.last.waiver_until && item.status !== 'waived' ? `exceção até ${formatDate(item.last.waiver_until)}` : null);

/** Medições anteriores, da mais antiga à mais nova, com o limite tracejado. Só com três ou mais: com duas, o texto basta. */
function trend(item) {
  const points = item.history.map((h) => ({ ...h, n: Number(h.value) })).filter((h) => Number.isFinite(h.n));
  const limit = Number(item.threshold);
  if (points.length < 3 || !Number.isFinite(limit)) return null;
  const all = [...points.map((p) => p.n), limit];
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const y = (n) => 4 + (high === low ? 8 : ((high - n) / (high - low)) * 16);
  const x = (i) => 4 + (i * 88) / (points.length - 1);
  const text = `Últimas ${points.length} medições: ${points.map((p) => `${covenantValue(p.value, item)} em ${formatDate(p.period_end)}`).join('; ')}`;
  return svg('svg', { class: 'cov-trend', viewBox: '0 0 96 24', width: '96', height: '24', role: 'img', 'aria-label': text }, [
    svg('line', { class: 'cov-trend-limit', x1: '0', x2: '96', y1: String(y(limit)), y2: String(y(limit)) }),
    svg('polyline', { class: 'cov-trend-line', points: points.map((p, i) => `${x(i)},${y(p.n)}`).join(' ') }),
    ...points.map((p, i) => svg('circle', { class: p.within_limit === false ? 'cov-trend-out' : 'cov-trend-dot', cx: String(x(i)), cy: String(y(p.n)), r: i === points.length - 1 ? '3' : '2' }))]);
}

function when(item) {
  const grace = item.grace_until && item.grace_until > item.due_on ? formatDate(item.grace_until) : null;
  if (item.status === 'waived') return [`Exceção até ${formatDate(item.waiver_until)}`, null];
  if (item.group === 'done') return [`Prazo era ${formatDate(item.due_on)}`, null];
  return [`Prazo ${formatDate(item.due_on)}`, item.late ? ['Vencido', grace ? (item.grace_until < todayIso() ? `a tolerância acabou em ${grace}` : `com tolerância até ${grace}`) : null].filter(Boolean).join(', ') : null];
}

function boardRow(ctx, item, { entities }) {
  const step = item.step ? boardStep(item, ctx.viewer) : null;
  const [due, late] = when(item);
  // O verbo abre o formulário dele; tratar um descumprimento começa por ler o registro.
  const open = () => openRecord(ctx, `covenant:${item.period_id}`, step.able && item.step !== 'treat' ? { act: STEP_FORM[item.step] } : {});
  const bank = (ctx.data.contracts || []).find((row) => row.id === item.contract_id)?.provider_name ?? (ctx.data.providers || []).find((row) => row.id === item.provider_id)?.name ?? null;
  return el('li', { class: 'cov-row', 'data-testid': 'covenant-row', 'data-group': item.group, 'data-step': item.step ?? '' }, [
    el('div', { class: 'cov-main' }, [
      el('div', { class: 'cov-head' }, [el('a', { href: ctx.href(`/finance/covenants.html?id=${item.period_id}`), 'data-record': `covenant:${item.period_id}`, 'aria-haspopup': 'dialog', text: item.title }), tag(...obligationState(item.status))]),
      soft([OBLIGATION_KINDS[item.kind], bank, item.legal_entity_id ? entityName(entities, item.legal_entity_id) : 'Nível de grupo'].filter(Boolean).join(' · '))
    ]),
    measure(item),
    el('div', { class: 'cov-next' }, [el('strong', { text: due }), late ? el('span', { class: 'cov-late', text: late }) : null, soft(item.owner_id ? memberName(ctx.members, item.owner_id) : 'Sem responsável')].filter(Boolean)),
    el('div', { class: 'cov-action' }, [step ? button(step.label, { size: 'sm', onClick: open, attrs: { title: step.text, 'aria-label': `${step.label}: ${item.title}` } }) : null,
      canSimulateClause(item) ? linkButton('Simular', ctx.href(clauseScenarioHref(item)), { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `Simular: ${item.title}` } }) : null].filter(Boolean))
  ]);
}

export async function covenants(ctx) {
  const entities = await loadEntities(ctx);
  const params = new URLSearchParams(location.search);
  const manage = ['admin', 'finance_manager'].includes(ctx.viewer?.role);
  const options = {
    contract_id: (ctx.data.contracts || []).map((row) => [row.id, contractName(row)]), provider_id: (ctx.data.providers || []).map((row) => [row.id, row.name]),
    legal_entity_id: entities.rows.map((row) => [row.id, entityName(entities, row.id)])
  };
  const controls = Object.fromEntries(FILTERS.map(([key]) => {
    const control = el('select', { class: 'input' }, [['', key === 'legal_entity_id' ? 'Todas' : 'Todos'], ...options[key]].map(([value, text]) => el('option', { value, text })));
    // As telas econômicas mandam a empresa como `entidade`; sem link, vale a empresa em foco, como na Carteira e em Contratos.
    // Um link de contrato, instituição ou cláusula já traz o próprio recorte: o foco não o estreita.
    const focus = () => linkedEntity(entities) ?? (LINKS.some((name) => params.has(name)) || !entities.byId.has(selectedEntity()) ? null : selectedEntity());
    const wanted = params.get(key) ?? (key === 'legal_entity_id' ? focus() : null);
    // Filtro de link que não está na lista carregada continua valendo, com nome neutro.
    if (wanted && ![...control.options].some((o) => o.value === wanted)) control.add(new Option(key === 'contract_id' ? 'Contrato do link' : 'Selecionado pelo link', wanted));
    if (wanted) control.value = wanted;
    return [key, control];
  }));
  const origin = originContext(ctx, { contractId: params.get('contrato'), noun: 'covenants e obrigações', controls, filters: FILTERS, entities });
  const body = el('div', { class: 'stack' }, loading('Lendo as cláusulas…'));
  const actions = el('div', { class: 'actions' });
  ctx.header({ title: 'Covenants e obrigações', subtitle: 'O medido contra o limite de cada cláusula, o próximo prazo e o que falta fazer.', actions: [actions] });
  let group = null;
  let seq = 0;

  const contractStep = () => linkButton('Registrar contrato', ctx.href('/finance/contracts.html?acao=registrar-contrato'), { variant: 'primary', iconName: 'plus' });
  async function register(form) {
    try { (await import('./covenant-form.js')).openClauseForm(ctx, form, { entities, wanted: params.get('contrato') || controls.contract_id.value, contractStep: contractStep(), onSaved: load, onUncertain: load }); }
    catch (error) { toastError(error); }
  }
  const registerButton = (form, label, variant) => button(label, { variant, attrs: { 'data-intent': 'registrar-clausula' }, onClick: () => register(form) });
  /** Sem nenhuma cláusula: quem pode registrar recebe o passo; quem só lê, quem pode dar. */
  function firstClause(board) {
    const empty = board.empty ?? { title: 'Nenhuma cláusula neste recorte' }, form = manage ? board.forms?.[0] : null;
    if (!form) return { title: empty.title, text: 'Quem administra a organização ou responde pelo financeiro registra os limites e as entregas que os contratos pedem.' };
    const contracts = (form.fields.find(([key]) => key === 'contract_id')?.[2] ?? []).some(([id]) => id);
    return { ...empty, action: contracts ? registerButton(form, 'Registrar a primeira cláusula', 'primary') : contractStep() };
  }

  function draw(board) {
    const items = board.items ?? [];
    origin?.update();
    // Filtro sem cláusula não é empresa sem cláusula: diz o filtro e não convida a registrar a primeira.
    // Com uma só empresa cadastrada, escolhê-la não esconde nada: a lista dela já traz as do grupo.
    const filtered = FILTERS.some(([key]) => controls[key].value && !(key === 'legal_entity_id' && entities.rows.length === 1)) || params.has('obligation_id');
    // Sem nenhuma cláusula, o botão fica no próprio aviso: dois iguais na tela não ajudam.
    actions.replaceChildren(...(manage && (items.length || filtered) ? board.forms ?? [] : []).map((form) => registerButton(form, form.label, 'primary')));
    if (!items.length) { body.replaceChildren(emptyState({ iconName: 'calendar', ...(filtered ? { title: 'Nenhuma cláusula neste filtro', text: 'Pode haver cláusulas fora dele. Troque o filtro acima para ver as outras.' } : firstClause(board)) })); return; }
    const focus = controls.legal_entity_id.value, above = focus ? items.filter((item) => !item.legal_entity_id).length : 0;
    // Com uma unidade escolhida, as da empresa dela também entram: a obrigação vale para a filial.
    const parent = entities.byId.get(focus)?.parent_id, company = parent ? items.filter((item) => item.legal_entity_id === parent).length : 0;
    const included = [above ? `Inclui ${plural(above, 'cláusula registrada', 'cláusulas registradas')} no nível do grupo, sem uma empresa específica.` : null,
      company ? `Inclui ${plural(company, 'cláusula', 'cláusulas')} de ${entityName(entities, parent)}, a empresa desta unidade.` : null].filter(Boolean).join(' ');
    if (group && !board.counts[group]) group = null;
    const list = el('div', { class: 'stack' });
    const paint = () => list.replaceChildren(...BOARD_GROUPS.filter((g) => board.counts[g.key] && (!group || g.key === group)).map((g) => el('section', { class: 'cov-group', 'aria-label': g.label }, [
      el('div', { class: 'cal-group-head' }, [el('h2', { text: g.label }), soft(plural(board.counts[g.key], 'cláusula', 'cláusulas'))]),
      el('ul', { class: 'cov-list', role: 'list' }, items.filter((i) => i.group === g.key).map((i) => boardRow(ctx, i, { entities })))])));
    const chips = [{ key: null, label: 'Todas', count: items.length }, ...BOARD_GROUPS.map((g) => ({ ...g, count: board.counts[g.key] })).filter((g) => g.count)]
      .map((g) => el('button', { type: 'button', class: 'chip', 'aria-pressed': String(group === g.key), onclick: (event) => { group = g.key; for (const chip of event.currentTarget.parentElement.children) chip.setAttribute('aria-pressed', String(chip === event.currentTarget)); paint(); } }, [textSpan(g.label), ' ', el('span', { class: 'chip-count', text: String(g.count) })]));
    paint();
    const summary = [board.late ? plural(board.late, 'prazo vencido', 'prazos vencidos') : null, board.outside ? plural(board.outside, 'medição fora do limite', 'medições fora do limite') : null].filter(Boolean).join(' · ');
    body.replaceChildren(...[
      board.waivers_read === false ? el('p', { class: 'callout callout-warning compact', role: 'status' }, [icon('alert', { size: 14 }), textSpan('Os pedidos de exceção não puderam ser lidos agora. Podem existir decisões pendentes que não aparecem aqui.')]) : null,
      included ? mutedText(included) : null,
      card({ className: 'cov-card', body: [el('div', { class: 'cov-tools' }, [el('div', { class: 'chips', role: 'group', 'aria-label': 'Situação' }, chips), summary ? el('p', { class: 'cov-summary', role: 'status', text: summary }) : null].filter(Boolean)), list] }),
      mutedText('Dados ausentes ≠ conformidade. Medição dentro do limite só vira conclusão depois da revisão de outra pessoa.')
    ].filter(Boolean));
  }

  async function load() {
    const mine = ++seq;
    const query = new URLSearchParams({ organization_id: ctx.organization.id, format: 'board' });
    for (const [key] of FILTERS) if (controls[key].value) query.set(key, controls[key].value);
    if (params.get('obligation_id')) query.set('obligation_id', params.get('obligation_id'));
    if (!body.querySelector('.cov-card')) body.replaceChildren(loading('Lendo as cláusulas…'));
    try { const board = await ctx.api(`covenants?${query}`); if (mine === seq) draw(board); }
    catch (error) { if (mine === seq) body.replaceChildren(errorState({ title: 'Não foi possível ler os covenants', error, onRetry: load })); }
  }
  for (const [key, control] of Object.entries(controls)) control.addEventListener('change', () => {
    const url = new URL(location.href);
    control.value ? url.searchParams.set(key, control.value) : url.searchParams.delete(key);
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    if (key === 'legal_entity_id') focusOn(control.value);
    load();
  });
  const root = el('div', { class: 'stack cov-view' }, [origin?.node, el('div', { class: 'cov-filters' }, FILTERS.map(([key, label]) => field({ label, control: controls[key] }))), body].filter(Boolean));
  // Do painel da cláusula sai-se para completar saldos na Carteira: a volta reabre o painel. Quem veio de um cenário volta a ele.
  keepReturnPoint(ctx, root, () => (returnPoint(ctx) || !/[?&]painel=(?:covenant|obrigacao)(?::|%3A)/.test(location.search) ? null : { at: 'da cláusula', back: 'Voltar à cláusula', entity: null }));
  await load();
  if (params.get('id') && !params.has('painel')) openRecord(ctx, `covenant:${params.get('id')}`);
  return root;
}
