/* global __ARANDU_DEMO__ */
// Lista operacional de solicitações e assistente de criação.

import { desiredFromQuery, negotiationInCourse, refinancingContract, refinancingPrefill } from './refinancing-intake.js';
import { PRODUCTS, PRODUCT_IDS, checkAcquiringShares } from '../../../lib/finance/product-fields.mjs';
import { groupOnlyDemand, passportPrefill, SOURCE_LABELS } from '../../../lib/finance/passport.mjs';
import { negotiationNextStep, answeredText, offersOf, ACTOR_LABEL } from '../../../lib/finance/negotiation-next-step.mjs';
import { el, icon, fold, daysUntil, relativeDays, formatDate, formatDateTime, productLabel, demandHeadline, RFQ_STATUS, fieldValue, todayIso, textSpan, textStrong, textItem, plural } from '../core.js';
import { pill, linkButton, button, emptyState, errorState, person, progress, field, catalogControl, formValues, saveIndicator, toast, confirmDialog, tag, onSubmit, toastError } from '../ui.js';
import { entitiesFailed, loadEntities, entityContextSelect, inContext, entityName, entityField } from './entities.js';
import { filterToolbar, revealActiveChip } from './shared/filters.js';
import { deadlineNote } from './shared/deadline-note.js';
import { borrowerLine, hiddenBorrower, hiddenBorrowerText } from '../../../lib/finance/borrower-name.mjs';
import { tabMemory } from './tab-memory.js';

// Próximo passo e de quem é a vez: regra única (lib/finance/negotiation-board.mjs),
// a mesma do cartão "Próximo passo" da solicitação.
const ACTOR_TONE = { company: 'accent', institution: 'neutral', approver: 'warning', none: 'neutral' };

// Leitura paginada (contrato 9.1 v1.3: GET rfqs?paged=1). Situação, produto e
// entidades com suas unidades vão ao servidor; o cursor só vale para o mesmo recorte e é
// descartado a cada mudança de filtro. Nada aqui infere total global: a tela
// diz quantas foram carregadas e se há mais neste filtro.
const PAGE = 25;
const CONTEXT_KEYS = ['proposals', 'recorded_proposals', 'unconfirmed_proposals', 'invites', 'invites_count', 'owner_name', 'pending_approval', 'decision_id'];

export async function rfqList(ctx) {
  const entities = await loadEntities(ctx);
  // A visão geral já traz as solicitações mais recentes com convites, respostas e
  // responsável. É contexto de exibição, não a lista: linha fora dela não ganha
  // respostas ou próximo passo inventados.
  const context = new Map((ctx.data.rfqs || []).map((rfq) => [rfq.id, rfq]));
  const sandbox = __ARANDU_DEMO__ && ctx.mode === 'demo';
  ctx.header({
    title: 'Solicitações', subtitle: 'Todas as concorrências de crédito e adquirência da empresa.',
    actions: ctx.can('create_rfq') ? [linkButton('Nova solicitação', ctx.href('/finance/new-rfq.html'), { variant: 'primary', iconName: 'plus' })] : []
  });
  const root = el('div', { class: 'list-page' });
  const params = new URLSearchParams(location.search);
  const search = el('input', { type: 'search', class: 'input', placeholder: 'Buscar por título…', value: params.get('q') || '', 'aria-label': 'Buscar solicitação por título' });
  const status = el('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar por status' });
  const statuses = [['', 'Todas'], ['draft', 'Rascunho'], ['open', 'Abertas'], ['collecting', 'Em coleta'], ['comparing', 'Em avaliação'], ['decided', 'Decididas'], ['contracted', 'Contratadas']];
  let activeStatus = statuses.some(([value]) => value === params.get('status')) ? params.get('status') : '';
  for (const [value, label] of statuses) {
    const chip = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(value === activeStatus), dataset: { status: value } }, [textSpan(label)]);
    chip.addEventListener('click', () => { if (activeStatus === value) return; activeStatus = value; for (const node of status.children) node.setAttribute('aria-pressed', String(node.dataset.status === value)); reload(); });
    status.append(chip);
  }
  const product = el('select', { class: 'input', 'aria-label': 'Filtrar por produto' });
  product.add(new Option('Todos os produtos', ''));
  for (const id of PRODUCT_IDS) product.add(new Option(productLabel(id, { short: true }), id));
  product.value = PRODUCT_IDS.includes(params.get('product')) ? params.get('product') : '';
  const owner = el('select', { class: 'input', 'aria-label': 'Filtrar por responsável' });
  owner.add(new Option('Qualquer responsável', ''));
  const knownOwners = new Map([...(ctx.members || []).map((m) => [m.user_id, m.display_name]), ...[...context.values()].map((rfq) => [rfq.owner_id, rfq.owner_name])].filter(([id]) => id));
  for (const [id, name] of knownOwners) owner.add(new Option(name || 'Membro', id));
  owner.value = knownOwners.has(params.get('owner')) ? params.get('owner') : '';
  const sort = el('select', { class: 'input', 'aria-label': 'Ordenar solicitações' });
  for (const [value, label] of [['deadline', 'Prazo mais próximo'], ['recent', 'Mais recentes'], ['responses', 'Mais respostas']]) sort.add(new Option(label, value));
  sort.value = ['recent', 'responses'].includes(params.get('sort')) ? params.get('sort') : 'deadline';
  const today = todayIso();
  const actor = el('select', { class: 'input', 'aria-label': 'Filtrar por de quem é a vez' });
  actor.add(new Option('De quem é a vez: todos', ''));
  for (const key of ['company', 'institution', 'approver']) actor.add(new Option(`Aguardando: ${ACTOR_LABEL[key]}`, key));
  actor.value = ['company', 'institution', 'approver'].includes(params.get('vez')) ? params.get('vez') : '';
  const entitySelect = entityContextSelect(entities, { label: 'Filtrar por entidade' });
  const count = el('span', { class: 'result-count', role: 'status', 'aria-live': 'polite' });
  const localNote = el('p', { class: 'muted small', hidden: true });
  const clear = button('Limpar filtros', { variant: 'ghost', size: 'sm', onClick: () => {
    // Todo critério volta ao padrão. Se algum deles ia ao servidor (situação,
    // produto, entidade ou ordem), o recorte muda e a leitura recomeça sem cursor.
    const serverChanged = Boolean(activeStatus || product.value || entityValue() || sort.value !== 'deadline');
    search.value = ''; product.value = ''; owner.value = ''; actor.value = ''; activeStatus = ''; sort.value = 'deadline';
    for (const node of status.children) node.setAttribute('aria-pressed', String(node.dataset.status === ''));
    if (entitySelect && entitySelect.value) { entitySelect.value = ''; entitySelect.dispatchEvent(new Event('change')); return; }
    if (serverChanged) reload(); else draw();
  } });

  const table = el('table', { class: 'data-table rfq-table' });
  table.append(el('thead', {}, el('tr', {}, ['Solicitação', 'Status', 'Responsável', 'Prazo', 'Respostas', 'Próxima ação'].map((label) => el('th', { scope: 'col', text: label })))));
  const body = el('tbody');
  table.append(body);
  const empty = el('div', { hidden: true });
  const coverage = el('div', { class: 'callout callout-warning', hidden: true });
  const more = button('Carregar mais solicitações', { iconName: 'chevronDown', onClick: () => load({ append: true }) });
  more.hidden = true;
  const tableCard = el('div', { class: 'table-card', 'aria-busy': 'true' }, [table, empty]);

  // Estado da leitura: linhas carregadas, cursor do recorte atual e geração
  // (resposta de um recorte antigo nunca entra na lista nova).
  let loaded = [];
  let nextCursor = null;
  let generation = 0;
  let firstFailure = null;

  const entityValue = () => entitySelect?.value || '';
  function serverQuery(cursor) {
    const q = new URLSearchParams({ organization_id: ctx.organization.id, paged: '1', limit: String(PAGE), context: '1', order: sort.value === 'deadline' ? 'deadline_asc' : 'created_desc' });
    if (activeStatus) q.set('status', activeStatus);
    if (product.value) q.set('product', product.value);
    // O servidor inclui descendentes autorizados e vincula o cursor à árvore.
    if (entityValue() && entityValue() !== 'all') { q.set('legal_entity_id', entityValue()); if (entityValue() !== 'group') q.set('include_children', '1'); }
    if (cursor) q.set('cursor', cursor);
    return `rfqs?${q}`;
  }
  async function fetchPage(cursor) {
    if (sandbox) return { rows: [...context.values()], page: { has_more: false, next_cursor: null } };
    const data = await ctx.api(serverQuery(cursor));
    const page = data?.page;
    if (!Array.isArray(data?.rows) || !page || typeof page.has_more !== 'boolean' || (page.has_more && !page.next_cursor) || data.rows.length > PAGE) {
      const error = new Error('A lista de solicitações não veio completa. Atualize para tentar de novo.');
      error.status = 502;
      throw error;
    }
    return data;
  }
  function reload() { loaded = []; nextCursor = null; load({ append: false }); }
  async function load({ append }) {
    const mine = ++generation;
    if (append && !nextCursor) return;
    more.disabled = true;
    tableCard.setAttribute('aria-busy', 'true');
    if (!append) { firstFailure = null; coverage.hidden = true; }
    try {
      const data = await fetchPage(append ? nextCursor : null);
      if (mine !== generation) return;
      const known = new Set(loaded.map((rfq) => rfq.id));
      const fresh = data.rows.filter((rfq) => rfq && !known.has(rfq.id)).map((rfq) => {
        const extra = Array.isArray(rfq.invites) && Array.isArray(rfq.proposals) ? rfq : context.get(rfq.id);
        return extra ? { ...rfq, ...Object.fromEntries(CONTEXT_KEYS.filter((key) => key in extra).map((key) => [key, extra[key]])), contextLoaded: true } : { ...rfq, contextLoaded: false };
      });
      loaded = append ? [...loaded, ...fresh] : fresh;
      nextCursor = data.page.has_more ? data.page.next_cursor : null;
      coverage.hidden = true;
    } catch (error) {
      if (mine !== generation) return;
      if (!append) { loaded = []; nextCursor = null; firstFailure = error; }
      else {
        // As já exibidas continuam; a cobertura fica declarada como incompleta.
        coverage.hidden = false;
        coverage.replaceChildren(el('p', { role: 'alert', text: `${error.message || 'Não foi possível carregar mais solicitações.'} As ${loaded.length} já exibidas continuam; a lista deste filtro está incompleta.` }));
      }
    } finally {
      if (mine === generation) { more.disabled = false; tableCard.removeAttribute('aria-busy'); draw(); }
    }
  }

  // Linha e próximo passo memorizados por objeto carregado: "Carregar mais" e
  // filtros reaproveitam o que já foi montado em vez de reconstruir a tabela
  // inteira a cada página (230 linhas custavam ~1.150 construções no WebKit).
  // Recarregar cria objetos novos, então nada antigo é reaproveitado.
  const rowCache = new WeakMap();
  const stepCache = new WeakMap();
  const stepOf = (rfq) => { if (!rfq.contextLoaded) return null; if (!stepCache.has(rfq)) stepCache.set(rfq, negotiationNextStep(rfq, today)); return stepCache.get(rfq); };
  function draw() {
    const term = fold(search.value.trim());
    const visible = loaded.filter((rfq) => (!activeStatus || rfq.status === activeStatus)
      && (!product.value || rfq.product === product.value) && (!owner.value || rfq.owner_id === owner.value)
      && (!term || fold(`${rfq.title} ${rfq.description || ''}`).includes(term))
      && (!entitySelect || inContext(entities, rfq, entitySelect.value))
      && (!actor.value || stepOf(rfq)?.actor === actor.value));
    const responses = (rfq) => offersOf(rfq).answered;
    visible.sort((a, b) => sort.value === 'recent' ? String(b.created_at).localeCompare(String(a.created_at))
      : sort.value === 'responses' ? responses(b) - responses(a)
        : String(['open', 'collecting', 'comparing', 'draft'].includes(a.status) ? a.response_deadline || '9999' : 'z').localeCompare(String(['open', 'collecting', 'comparing', 'draft'].includes(b.status) ? b.response_deadline || '9999' : 'z')));
    const rows = [];
    for (const rfq of visible) {
      if (rowCache.has(rfq)) { rows.push(rowCache.get(rfq)); continue; }
      const days = daysUntil(rfq.response_deadline);
      const live = ['open', 'collecting'].includes(rfq.status);
      const { institutions: invited, recorded } = offersOf(rfq);
      const step = stepOf(rfq);
      const tr = el('tr', { class: 'row-link', dataset: { entity: 'rfq', id: rfq.id } }, [
        el('td', { 'data-label': 'Solicitação', class: 'cell-primary' }, [
          el('a', { class: 'row-title stretched', href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(rfq.id)}`), text: rfq.title }),
          el('span', { class: 'row-sub', text: `${productLabel(rfq.product, { short: true })} · ${demandHeadline(rfq)} · rev. ${rfq.revision || 1}${entities.rows.length ? ` · ${entityName(entities, rfq.legal_entity_id)}` : ''}` })
        ]),
        el('td', { 'data-label': 'Status' }, pill(RFQ_STATUS[rfq.status], { size: 'sm' })),
        el('td', { 'data-label': 'Responsável' }, person(rfq.owner_name || knownOwners.get(rfq.owner_id) || 'Membro')),
        el('td', { 'data-label': 'Prazo', class: live && days !== null && days <= 2 ? 'urgent' : '' }, rfq.response_deadline
          ? el('span', { class: 'date-cell' }, [textSpan(formatDate(rfq.response_deadline, { withYear: 'auto' })), live ? el('span', { class: 'date-rel', text: relativeDays(rfq.response_deadline) }) : null])
          : el('span', { class: 'muted', text: 'sem prazo' })),
        el('td', { 'data-label': 'Respostas' }, !rfq.contextLoaded ? el('span', { class: 'muted', text: 'Abra para ver convites e respostas' })
          : invited || responses(rfq) ? progress(responses(rfq), Math.max(invited, responses(rfq)), { label: recorded ? answeredText(rfq) : `${responses(rfq)} de ${invited} instituições responderam` }) : el('span', { class: 'muted', text: 'sem convites' })),
        el('td', { 'data-label': 'Próxima ação', class: 'next-action' }, el('div', { class: 'next-action-line' }, step ? [
          el('span', { class: 'next-action-text' }, [textSpan(step.text), step.detail ? el('span', { class: 'row-sub', text: step.detail }) : null]),
          step.actor !== 'none' ? tag(ACTOR_LABEL[step.actor], ACTOR_TONE[step.actor]) : null, icon('chevronRight', { size: 14 })]
          : [el('span', { class: 'next-action-text' }, textSpan('Abra a solicitação para ver o próximo passo')), icon('chevronRight', { size: 14 })]))
      ]);
      rowCache.set(rfq, tr);
      rows.push(tr);
    }
    body.replaceChildren(...rows);
    const unscoped = !activeStatus && !product.value && !owner.value && !actor.value && !search.value.trim() && !entityValue();
    localNote.hidden = true;
    if (firstFailure) {
      count.textContent = '';
      table.hidden = true;
      empty.hidden = false;
      empty.replaceChildren(errorState({ title: 'Não foi possível carregar as solicitações', error: firstFailure, onRetry: reload }));
    } else if (!loaded.length && !nextCursor && unscoped) {
      count.textContent = '';
      table.hidden = true;
      empty.hidden = false;
      empty.replaceChildren(emptyState({ title: 'Nenhuma solicitação ainda', text: 'Estruture uma necessidade de crédito ou de adquirência; o Arandu organiza convites, propostas, comparação e aprovação.', iconName: 'file',
        action: ctx.can('create_rfq') ? linkButton('Criar a primeira solicitação', ctx.href('/finance/new-rfq.html'), { variant: 'primary', iconName: 'plus' }) : null }));
    } else {
      const complete = !nextCursor;
      count.textContent = `${visible.length} de ${loaded.length} ${loaded.length === 1 ? 'carregada' : 'carregadas'}${complete ? ' · todas deste filtro' : ' · há mais neste filtro'}`;
      // Busca, responsável, "de quem é a vez" e "mais respostas" não vão ao
      // servidor: com mais páginas, valem só para o que já foi carregado.
      const local = [search.value.trim() && 'busca', owner.value && 'responsável', actor.value && 'de quem é a vez', sort.value === 'responses' && 'ordem por respostas'].filter(Boolean);
      localNote.hidden = complete || !local.length;
      localNote.textContent = localNote.hidden ? '' : `${local.join(', ').replace(/^./, (c) => c.toUpperCase())}: aplicado só às ${loaded.length} carregadas, não a todas as solicitações. Carregue mais para ampliar.`;
      table.hidden = !visible.length;
      empty.hidden = Boolean(visible.length);
      empty.replaceChildren(emptyState({ title: complete ? 'Nenhuma solicitação com esses filtros' : 'Nenhuma das carregadas atende a esses filtros',
        text: complete ? 'Ajuste a busca ou limpe os filtros para ver tudo.' : 'Há mais solicitações neste recorte: carregue mais ou ajuste os filtros.', iconName: 'search', action: clear }));
    }
    more.hidden = !nextCursor || Boolean(firstFailure);
    const next = new URLSearchParams();
    if (search.value.trim()) next.set('q', search.value.trim());
    if (activeStatus) next.set('status', activeStatus);
    if (product.value) next.set('product', product.value);
    if (owner.value) next.set('owner', owner.value);
    if (sort.value !== 'deadline') next.set('sort', sort.value);
    if (actor.value) next.set('vez', actor.value);
    history.replaceState(null, '', `${location.pathname}${next.toString() ? `?${next}` : ''}${location.hash}`);
  }
  for (const control of [search, owner, actor].filter(Boolean)) control.addEventListener(control === search ? 'input' : 'change', draw);
  product.addEventListener('change', reload);
  sort.addEventListener('change', reload);
  entitySelect?.addEventListener('change', reload);
  root.append(
    filterToolbar({ search, controls: [entitySelect, product, owner, actor, sort], count }).node,
    el('div', { class: 'toolbar-chips' }, status),
    localNote,
    tableCard,
    coverage,
    el('div', { class: 'task-more' }, more)
  );
  await load({ append: false });
  revealActiveChip(status);
  return root;
}

// ------------------------------------------------------------- assistente
const NEED_KEYS = {
  credit: ['amount', 'purpose', 'term_months', 'grace_months'],
  acquiring: ['monthly_volume', 'average_ticket', 'share_debit', 'share_credit_cash', 'share_credit_installment', 'share_pix', 'average_installments']
};
const HINTS = {
  amount: 'Valor total da operação que a empresa quer contratar.',
  purpose: 'Ajuda a instituição a escolher o produto certo.',
  term_months: 'Prazo total, incluindo a carência.',
  grace_months: 'Meses iniciais sem pagar principal. Deixe em branco se não precisar.',
  monthly_volume: 'Soma mensal das vendas em cartão, em reais.',
  share_debit: 'As quatro fatias (débito, crédito à vista, parcelado e PIX) devem somar 100%.',
  current_acquirer: 'Não é enviado como avaliação — só contexto para a instituição.',
  collateral: 'Garantias que a empresa pode oferecer. Evite dados pessoais.'
};
const STEPS = ['Produto', 'Necessidade', 'Condições', 'Revisão'];

function passportHint(item) {
  const from = item.inherited ? 'Do perfil do grupo' : 'Do perfil financeiro';
  const origin = SOURCE_LABELS[item.source] || item.source;
  const when = item.updated_at ? `, atualizado em ${formatDate(item.updated_at)}` : '';
  if (item.freshness === 'stale') return `${from} (${origin}${when}). Desatualizado desde ${formatDate(item.due_on)}: confirme o valor antes de enviar.`;
  if (item.freshness === 'review_due') return `${from} (${origin}${when}). Revisão vence em ${formatDate(item.due_on)}.`;
  return `${from} (${origin}${when}). Revise; alterar aqui não muda o perfil.`;
}

async function loadRefinancing(ctx, facilityId, desired) {
  try {
    const result = await ctx.api(`portfolio?organization_id=${ctx.orgId}`);
    const facility = (result.facilities || []).find((row) => row.id === facilityId && row.status === 'active');
    if (!facility) return null;
    const snapshot = (result.balances || []).filter((row) => row.facility_id === facility.id && row.outstanding_amount !== null && row.outstanding_amount !== undefined)
      .sort((a, b) => String(b.as_of).localeCompare(String(a.as_of)))[0];
    const contract = refinancingContract(facility, ctx.data.contracts);
    // Só contrato já em renegociação pode ter processo aberto. Sem leitura, o servidor confere de novo ao criar.
    const inCourse = contract?.status === 'renewing' ? await ctx.api(`contract-negotiations?contract_id=${encodeURIComponent(contract.id)}`).then((out) => negotiationInCourse(out.processes), () => null) : null;
    return { ...refinancingPrefill({ facility, outstanding: snapshot?.outstanding_amount ?? null, asOf: snapshot?.as_of ?? null, desired }), contract, inCourse, entityId: (contract ?? facility).legal_entity_id ?? '', foreign: snapshot?.outstanding_amount && facility.currency !== 'BRL' ? facility.currency : null };
  } catch (error) { return { failed: error }; }
}

const inCourseNote = (ctx, { id, title = null }) => el('p', { class: 'callout callout-warning', role: 'status' }, [icon('alert'), el('span', {}, [
  `O contrato desta operação já tem uma solicitação em andamento${title ? `: ${title}` : ', e ela não foi alterada'}. Continue por ela em vez de criar outra. `, el('a', { href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(id)}`), text: 'Abrir a solicitação' })])]);

export async function newRfq(ctx) {
  ctx.header({ title: 'Nova solicitação', subtitle: 'Quatro etapas. O rascunho é salvo automaticamente enquanto você preenche.',
    crumbs: [{ label: 'Solicitações', href: ctx.href('/finance/rfqs.html') }, { label: 'Nova' }] });
  if (!ctx.can('create_rfq')) {
    return emptyState({ title: 'Seu papel não cria solicitações', text: 'Aprovadores e leitores acompanham e decidem. Peça a alguém da gestão financeira para criar a solicitação.', iconName: 'lock' });
  }
  const params = new URLSearchParams(location.search);
  const source = (ctx.data.rfqs || []).find((rfq) => rfq.id === params.get('clone')) || null;
  const profile = ctx.data.profile || [];
  const root = el('div', { class: 'wizard' });
  // Refinanciamento iniciado do portfólio: dados vêm da facility canônica.
  const refinance = params.get('refinance') && !source ? await loadRefinancing(ctx, params.get('refinance'), desiredFromQuery(params)) : null;
  if (refinance?.failed) return errorState({ title: 'Não foi possível ler a operação a refinanciar', error: 'A solicitação nasce com os dados dela. Tente de novo em instantes; nada foi criado.', onRetry: () => ctx.rerender() });
  if (params.get('refinance') && !source && !refinance) root.append(el('p', { class: 'callout callout-warning', role: 'status' }, [icon('alert'), textSpan('A operação de origem não foi encontrada no portfólio desta organização. Comece uma demanda sem dados pré-preenchidos.')]));
  if (params.get('clone') && !source) root.append(el('p', { class: 'callout callout-warning' }, [icon('alert'), textSpan('A solicitação de origem não está disponível nesta organização. Comece uma nova demanda sem dados copiados.')]));

  const form = el('form', { id: 'rfq-form', class: 'wizard-form', novalidate: true });
  const stepper = el('ol', { class: 'steps stepper', 'aria-label': 'Etapas da solicitação' });
  const progressBar = el('div', { class: 'wizard-progress', role: 'progressbar', 'aria-valuemin': '1', 'aria-valuemax': '4', 'aria-label': 'Progresso' }, el('span', { class: 'wizard-progress-fill' }));
  const fieldsets = STEPS.map((label, index) => el('fieldset', { 'data-step': String(index), class: 'wizard-step' }, el('legend', { class: 'step-legend', text: `${label}` })));
  const [productStep, needStep, conditionStep, reviewStep] = fieldsets;
  const wraps = new Map();
  let current = 0;
  let highest = 0;
  // Campo da demanda → sugestão do Passport aplicada (para o snapshot da RFQ).
  const passportUsed = new Map();
  // Sugestões do Passport que a pessoa recusou ou apagou: não voltam sozinhas
  // quando a tela é redesenhada (troca de entidade ou de produto).
  const declined = new Set();

  // Etapa 1 — produto e título. Rádios nativos: teclado e leitor de tela de graça.
  form.append(...fieldsets);
  const productCards = el('div', { class: 'choice-cards', role: 'radiogroup', 'aria-label': 'Produto financeiro' });
  for (const id of PRODUCT_IDS) {
    const input = el('input', { type: 'radio', name: 'product', value: id, class: 'choice-input', id: `product-${id}` });
    productCards.append(el('label', { class: 'choice-card', for: `product-${id}` }, [
      input,
      el('span', { class: 'choice-icon' }, icon(id === 'credit' ? 'briefcase' : 'layers', { size: 20 })),
      el('span', { class: 'choice-title', text: PRODUCTS[id].label }),
      el('span', { class: 'choice-text', text: PRODUCTS[id].summary })
    ]));
  }
  const productSelect = {
    get value() { return form.elements.namedItem('product')?.value || PRODUCT_IDS[0]; },
    set value(id) { for (const input of productCards.querySelectorAll('input')) input.checked = input.value === id; },
    addEventListener: (type, handler) => productCards.addEventListener(type, handler)
  };
  // Intake por objetivo: "Contratar crédito"/"Avaliar adquirência" chegam com o produto escolhido.
  if (PRODUCT_IDS.includes(params.get('product'))) productSelect.value = params.get('product');
  const title = el('input', { name: 'title', type: 'text', maxlength: '200', autocomplete: 'off', placeholder: 'Ex.: Capital de giro — R$ 3 milhões' });
  const titleField = field({ label: 'Título da solicitação', control: title, required: true, hint: 'As instituições veem este título. Seja específico e evite dados sigilosos.' });
  const description = el('textarea', { name: 'description', rows: '3', maxlength: '4000', placeholder: 'Contexto que ajuda a instituição a ofertar melhor.' });
  const descriptionField = field({ label: 'Contexto da necessidade', control: description, optionalLabel: true });
  // Entidade do grupo em que o processo nasce (quem o enxerga depende dela).
  const entities = await loadEntities(ctx);
  if (entities.failed) return entitiesFailed(ctx);
  // A empresa vem antes do preenchimento: o perfil que sugere faturamento e garantias é o dela, nunca o do grupo.
  const entityWrap = refinance || source ? entityField(entities, { value: refinance ? refinance.entityId : source.legal_entity_id ?? '' }) : entityField(entities);
  const entitySelect = entityWrap?.querySelector('select') ?? null;
  const borrowerNote = el('div', { class: 'callout callout-info compact', role: 'status', 'data-testid': 'borrower-note', hidden: true });
  productStep.append(productCards, titleField, descriptionField, ...(entityWrap ? [entityWrap] : []), borrowerNote);
  const chosenEntity = () => entities.byId.get(entitySelect?.value) ?? null;
  const borrower = () => hiddenBorrower({ organization: ctx.organization, entity: chosenEntity(), title: title.value, description: description.value });
  function paintBorrower() {
    const hidden = borrower();
    borrowerNote.hidden = !hidden;
    if (hidden) borrowerNote.replaceChildren(icon('info', { size: 14 }), el('div', { class: 'stack-xs' }, [textSpan(`${hiddenBorrowerText(hidden)} Quem vai ofertar costuma precisar desse nome.`),
      button('Citar no contexto', { size: 'sm', variant: 'ghost', onClick: () => {
        description.value = [description.value.trim(), borrowerLine(hidden)].filter(Boolean).join(' ').slice(0, 4000);
        description.dispatchEvent(new Event('input', { bubbles: true }));
        description.focus();
      } })]));
  }
  wraps.set('title', titleField);

  entitySelect?.addEventListener('change', () => {
    for (const [key, suggestion] of passportUsed) {
      const control = form.elements.namedItem(key);
      if (control && control.value === String(suggestion.value)) control.value = '';
    }
    renderFields();
    paintBorrower();
  });
  const deadline = el('input', { name: 'response_deadline', type: 'date', min: todayIso() });
  const deadlineField = field({ label: 'Prazo de resposta das instituições', control: deadline, hint: 'Depois desta data a solicitação deixa de aparecer como aberta para resposta.' });
  wraps.set('response_deadline', deadlineField);
  if (refinance?.internal.maturity_on) deadlineField.append(deadlineNote(deadline, { name: refinance.internal.name || 'A dívida', maturityOn: refinance.internal.maturity_on }));

  function renderFields() {
    const spec = PRODUCTS[productSelect.value];
    const previous = formValues(form);
    const suggestions = new Map(passportPrefill(productSelect.value, { organization: ctx.organization, rows: profile, legalEntityId: entitySelect?.value || null }).map((item) => [item.demand_key, item]));
    passportUsed.clear();
    needStep.replaceChildren(el('legend', { class: 'step-legend', text: 'Necessidade' }), el('p', { class: 'step-intro', text: productSelect.value === 'credit' ? 'O essencial para qualquer instituição cotar crédito.' : 'O perfil de recebimentos define quanto cada taxa pesa no custo.' }));
    conditionStep.replaceChildren(el('legend', { class: 'step-legend', text: 'Condições' }), el('p', { class: 'step-intro', text: 'Detalhes que refinam a proposta. Tudo aqui é opcional, exceto o que estiver marcado.' }));
    const needKeys = new Set(NEED_KEYS[productSelect.value]);
    const needGrid = el('div', { class: 'field-grid' });
    const conditionGrid = el('div', { class: 'field-grid' });
    for (const spec2 of spec.demandFields) {
      const control = catalogControl(spec2, previous[spec2.key] ?? null);
      control.setAttribute('aria-label', spec2.label);
      // Financial Passport: preenche só campo vazio, e diz de onde veio.
      const suggestion = suggestions.get(spec2.key);
      const previousValue = previous[spec2.key];
      if (suggestion && !source && !declined.has(spec2.key) && (previousValue === undefined || previousValue === '')) control.value = String(suggestion.value);
      if (suggestion && !source && control.value === String(suggestion.value)) passportUsed.set(spec2.key, suggestion);
      const fromPassport = passportUsed.has(spec2.key);
      const wrap = field({ label: spec2.label, control, required: Boolean(spec2.required),
        hint: fromPassport ? passportHint(suggestion) : HINTS[spec2.key] || null,
        className: spec2.type === 'text' && (spec2.max ?? 0) > 400 ? 'span-2' : '' });
      if (suggestion && !source) {
        // Apagar o valor sugerido conta como recusa; digitar outro valor é conflito visível na revisão.
        control.addEventListener('input', () => { if (control.value === '') declined.add(spec2.key); });
        const toggle = fromPassport
          ? button('Não usar este dado', { variant: 'ghost', size: 'sm', attrs: { 'data-passport-decline': spec2.key }, onClick: () => { declined.add(spec2.key); control.value = ''; renderFields(); } })
          : declined.has(spec2.key) ? button(`Usar sugestão do perfil (${fieldValue(spec2, suggestion.value) ?? suggestion.value})`, { variant: 'ghost', size: 'sm', attrs: { 'data-passport-accept': spec2.key }, onClick: () => { declined.delete(spec2.key); control.value = String(suggestion.value); renderFields(); } }) : null;
        if (toggle) wrap.append(toggle);
      }
      if (fromPassport) {
        wrap.classList.add('field-passport');
        wrap.dataset.freshness = suggestion.freshness;
        wrap.querySelector('.field-label')?.append(el('span', { class: `tag tag-${suggestion.freshness === 'stale' ? 'danger' : suggestion.freshness === 'review_due' ? 'warning' : 'neutral'} passport-badge`, text: 'Perfil' }));
      }
      wraps.set(spec2.key, wrap);
      (needKeys.has(spec2.key) ? needGrid : conditionGrid).append(wrap);
    }
    conditionGrid.prepend(deadlineField);
    if (passportUsed.size) {
      const stale = [...passportUsed.values()].filter((item) => item.freshness === 'stale').length;
      needStep.append(el('p', { class: `callout ${stale ? 'callout-warning' : 'callout-info'} passport-callout`, role: 'status' }, [icon(stale ? 'alert' : 'shield'), el('span', {}, [
        `${passportUsed.size} ${passportUsed.size === 1 ? 'campo veio' : 'campos vieram'} do perfil financeiro. Revise antes de continuar: alterar aqui não muda o perfil, ${refinance?.contract ? 'e na solicitação ligada a um contrato os valores entram como informados, sem guardar de onde vieram' : 'e a solicitação guarda uma cópia do que foi usado'}.`,
        stale ? ` ${stale} ${stale === 1 ? 'está desatualizado' : 'estão desatualizados'} no perfil.` : '',
        ' ', el('a', { href: ctx.href('/finance/passport.html'), text: 'Abrir o perfil' })
      ])]));
    }
    const absent = source ? [] : groupOnlyDemand(productSelect.value, { rows: profile, legalEntityId: entitySelect?.value || null }), entity = chosenEntity();
    if (absent.length && entity) needStep.append(el('p', { class: 'callout callout-info compact', 'data-testid': 'group-only' }, [icon('info', { size: 14 }), el('span', {}, [
      `O perfil de ${entity.legal_name} não tem: ${absent.map((key) => spec.demandFields.find((item) => item.key === key)?.label ?? key).join(', ')}. O grupo tem, mas esses dados não passam de uma empresa para outra: informe os desta empresa ou deixe em branco.`,
      ...(entity.kind === 'legal_entity' ? [' ', el('a', { href: ctx.href(`/finance/passport.html?legal_entity_id=${encodeURIComponent(entity.id)}`), text: 'Abrir o perfil desta empresa' })] : [])])]));
    needStep.append(needGrid);
    if (productSelect.value === 'acquiring') needStep.append(el('p', { class: 'share-meter', id: 'share-meter', role: 'status', 'aria-live': 'polite' }));
    conditionStep.append(conditionGrid);
    updateShares();
  }
  function updateShares() {
    const meter = form.querySelector('#share-meter');
    if (!meter) return;
    const values = Object.fromEntries(['share_debit', 'share_credit_cash', 'share_credit_installment', 'share_pix'].map((key) => [key, form.elements.namedItem(key)?.value]).filter(([, value]) => value !== '' && value !== undefined).map(([key, value]) => [key, Number(value)]));
    const result = checkAcquiringShares(values);
    const total = Object.values(values).reduce((sum, value) => sum + value, 0);
    meter.dataset.state = !Object.keys(values).length ? 'idle' : result.errors.length ? 'error' : result.warnings.length ? 'warn' : 'ok';
    meter.replaceChildren(icon(meter.dataset.state === 'ok' ? 'checkCircle' : meter.dataset.state === 'idle' ? 'info' : 'alert', { size: 14 }),
      textSpan(Object.keys(values).length ? `Mix declarado: ${total.toLocaleString('pt-BR')}% de 100%` : 'Preencha as fatias do mix de recebimentos (devem somar 100%).'));
  }

  // Revisão.
  const review = el('div', { id: 'rfq-review', role: 'status', 'aria-live': 'polite' });
  reviewStep.append(el('p', { class: 'step-intro', text: 'Confira antes de criar. Nada é enviado a instituições até você convidar e abrir a solicitação.' }), review);
  function payload() {
    const entries = formValues(form);
    const product = entries.product;
    const demand = {};
    for (const spec of PRODUCTS[product].demandFields) if (entries[spec.key] !== undefined && entries[spec.key] !== '') demand[spec.key] = entries[spec.key];
    // Só o que continua preenchido: campo apagado pela pessoa sai do snapshot.
    const passport_fields = [...passportUsed.entries()].filter(([key]) => demand[key] !== undefined).map(([key, item]) => ({ demand_key: key, field_key: item.field_key }));
    return { product, title: (entries.title || '').trim(), description: (entries.description || '').trim(), response_deadline: entries.response_deadline || null, demand, passport_fields };
  }
  const submit = el('button', { type: 'submit', id: 'rfq-submit', class: 'btn btn-primary' }, [icon('check'), el('span', { class: 'btn-label', text: 'Criar solicitação' })]);
  // Prontidão da demanda: categorias verificáveis a partir do catálogo do
  // produto, das mesmas regras de validação das etapas e do Passport. Não é
  // nota, aprovação, conformidade nem análise de crédito; o servidor valida ao criar.
  function readiness(data, spec) {
    const invalid = [0, 1, 2].flatMap((step) => checkStep(step)).map((item) => item.label);
    const filled = (item) => data.demand[item.key] !== undefined;
    // O título também é obrigatório: a mesma conta do resumo ao lado.
    const needed = [['Título da solicitação', Boolean(data.title)], ...spec.demandFields.filter((item) => item.required).map((item) => [item.label, filled(item)])];
    const requiredMissing = needed.filter(([, ok]) => !ok).map(([label]) => label);
    const requiredDone = needed.length - requiredMissing.length, requiredTotal = needed.length;
    const optionalOpen = spec.demandFields.filter((item) => !item.required && NEED_KEYS[data.product].includes(item.key) && !filled(item)).map((item) => item.label);
    const label = (key) => spec.demandFields.find((entry) => entry.key === key)?.label || key;
    const confirm = [], conflicts = [];
    for (const { demand_key: key } of data.passport_fields) {
      const item = passportUsed.get(key);
      if (String(data.demand[key]) !== String(item.value)) conflicts.push(`${label(key)}: você informou ${fieldValue(spec.demandFields.find((entry) => entry.key === key), data.demand[key])}; o perfil tem ${fieldValue(spec.demandFields.find((entry) => entry.key === key), item.value)}. Vale o que você informou.`);
      else if (['stale', 'review_due'].includes(item.freshness)) confirm.push(`${label(key)} (${item.freshness === 'stale' ? 'desatualizado no perfil' : 'revisão do perfil vencendo'})`);
    }
    const declinedLabels = [...declined].filter((key) => spec.demandFields.some((entry) => entry.key === key) && !filled({ key })).map(label);
    const state = invalid.length || requiredMissing.length ? 'missing' : confirm.length ? 'confirm' : 'complete';
    return { state, invalid: [...new Set(invalid)].filter((name) => !requiredMissing.includes(name)), requiredMissing, requiredDone, requiredTotal, optionalOpen, confirm, conflicts, declined: declinedLabels };
  }
  function readinessBlock(ready) {
    const head = { missing: ['callout-danger', 'alert', 'Informação ainda necessária'], confirm: ['callout-warning', 'alert', 'Pronta para revisão, com dados a confirmar'], complete: ['callout-success', 'checkCircle', 'Informações obrigatórias completas'] }[ready.state];
    const items = [
      textItem(`Obrigatórios preenchidos: ${ready.requiredDone} de ${ready.requiredTotal}${ready.requiredMissing.length ? ` · faltam ${ready.requiredMissing.join(', ')}` : ''}.`),
      ready.invalid.length ? textItem(`Corrigir antes de criar: ${ready.invalid.join(', ')}.`) : null,
      ...ready.confirm.map((text) => textItem(`Confirmar origem: ${text}.`)),
      ...ready.conflicts.map((text) => textItem(`Divergente do perfil — ${text}`)),
      ready.declined.length ? textItem(`Sugestões do perfil não usadas: ${ready.declined.join(', ')}.`) : null,
      ready.optionalOpen.length ? textItem(`Opcionais ainda em branco (ajudam a instituição a ofertar): ${ready.optionalOpen.join(', ')}.`) : null
    ].filter(Boolean);
    return el('section', { class: `review-block readiness callout ${head[0]}`, id: 'rfq-readiness', 'data-readiness': ready.state }, [el('div', { class: 'stack-xs' }, [
      el('div', { class: 'review-head' }, [el('h3', {}, [icon(head[1], { size: 16 }), textSpan(` Prontidão da demanda: ${head[2]}`)])]),
      el('ul', { class: 'plain-list' }, items),
      el('p', { class: 'small', text: 'Prontidão de preenchimento, conferida com as regras do produto. Não é aprovação, conformidade nem análise de crédito; o servidor valida de novo ao criar.' }),
      el('p', { class: 'small', text: 'Ao criar: a solicitação nasce como rascunho da empresa, visível só para a sua equipe. Convites às instituições só saem quando você abrir a solicitação e convidar; o título e a demanda passam a ser vistos por quem aceitar o convite.' })
    ])]);
  }
  function renderReview() {
    const data = payload();
    const spec = PRODUCTS[data.product];
    review.replaceChildren();
    const ready = readiness(data, spec);
    review.append(readinessBlock(ready));
    const hidden = borrower();
    if (hidden) review.append(el('p', { class: 'callout callout-info', 'data-testid': 'borrower-review' }, [icon('info'), textSpan(`${hiddenBorrowerText(hidden)} Se ela precisa ser identificada, cite-a no contexto.`)]));
    const sections = [
      ['Produto', 0, [['Produto', spec.label], ['Título', data.title || '—'], ['Contexto', data.description || 'Não informado'], ...(entitySelect ? [['Empresa', entityName(entities, entitySelect.value || null)]] : [])]],
      ['Necessidade', 1, spec.demandFields.filter((item) => NEED_KEYS[data.product].includes(item.key)).map((item) => [item.label, fieldValue(item, data.demand[item.key]) ?? 'Não informado'])],
      ['Condições', 2, [['Prazo de resposta', data.response_deadline ? formatDate(data.response_deadline) : 'Sem prazo definido'],
        ...(refinance?.internal.maturity_on ? [['Vencimento da dívida atual', formatDate(refinance.internal.maturity_on)]] : []),
        ...spec.demandFields.filter((item) => !NEED_KEYS[data.product].includes(item.key) && data.demand[item.key] !== undefined).map((item) => [item.label, fieldValue(item, data.demand[item.key])])]]
    ];
    for (const [label, step, rows] of sections) {
      const edit = el('button', { type: 'button', class: 'link-btn', 'aria-label': `Editar ${label}` }, [icon('edit', { size: 14 }), textSpan('Editar')]);
      edit.addEventListener('click', () => show(step, { focus: true }));
      review.append(el('section', { class: 'review-block' }, [
        el('div', { class: 'review-head' }, [el('h3', { text: label }), edit]),
        el('dl', { class: 'deflist deflist-2' }, rows.map(([key, value]) => el('div', { class: 'deflist-row' }, [el('dt', { text: key }), el('dd', { class: value === 'Não informado' ? 'missing' : '', text: value })])))
      ]));
    }
    if (data.passport_fields.length) {
      review.append(el('section', { class: 'review-block passport-review' }, [
        el('div', { class: 'review-head' }, [el('h3', { text: 'Dados do perfil financeiro' })]),
        el('ul', { class: 'plain-list' }, data.passport_fields.map(({ demand_key: key }) => {
          const item = passportUsed.get(key);
          const kept = String(data.demand[key]) === String(item.value);
          return textItem(`${spec.demandFields.find((entry) => entry.key === key)?.label || key}: ${kept ? 'mantido como no perfil' : 'alterado nesta solicitação'} (${SOURCE_LABELS[item.source] || item.source}${item.updated_at ? `, ${formatDate(item.updated_at)}` : ''}${item.inherited ? ', do grupo' : ''}${item.freshness === 'stale' ? ', desatualizado' : ''}).`);
        })),
        el('p', { class: 'small muted', text: refinance?.contract ? 'Os valores ficam na solicitação como informados. Ligada a um contrato, ela não guarda a origem de cada campo; mudanças futuras no perfil não alteram este processo.' : 'A solicitação guarda estes valores como estão agora. Mudanças futuras no perfil não alteram este processo.' })
      ]));
    }
    let blocked = false;
    if (data.product === 'acquiring') {
      const shares = checkAcquiringShares(Object.fromEntries(Object.entries(data.demand).map(([key, value]) => [key, Number(value)])));
      for (const message of shares.errors) review.append(el('p', { class: 'callout callout-danger' }, [icon('alert'), textSpan(message)]));
      for (const message of shares.warnings) review.append(el('p', { class: 'callout callout-warning' }, [icon('alert'), textSpan(message)]));
      blocked = !shares.ok;
    }
    submit.disabled = blocked || ready.state === 'missing';
  }

  // Navegação entre etapas.
  const back = button('Voltar', { variant: 'ghost', iconName: 'chevronLeft', attrs: { id: 'rfq-back' } });
  const next = el('button', { type: 'button', id: 'rfq-next', class: 'btn btn-primary' }, [el('span', { class: 'btn-label', text: 'Continuar' }), icon('arrowRight')]);
  const errorSummary = el('div', { class: 'callout callout-danger', role: 'alert', hidden: true, tabindex: '-1' });
  for (const [index, label] of STEPS.entries()) {
    const item = el('li', { 'data-step': String(index), class: 'stepper-item' }, [
      el('button', { type: 'button', class: 'stepper-button', disabled: true }, [el('span', { class: 'stepper-index', text: String(index + 1) }), el('span', { class: 'stepper-label', text: label })])
    ]);
    item.querySelector('button').addEventListener('click', () => { if (index <= highest) show(index, { focus: true }); });
    stepper.append(item);
  }
  // Mesmas regras para validar ao avançar e, em silêncio, para retomar um rascunho.
  function checkStep(step, { mark = false } = {}) {
    const problems = [];
    for (const control of fieldsets[step].querySelectorAll('input, select, textarea')) {
      const wrap = control.closest('.field');
      let message = '';
      if (control.required && !String(control.value).trim()) message = 'Campo obrigatório.';
      else if (control.name === 'title' && control.value.trim().length < 3) message = 'Use pelo menos 3 caracteres.';
      else if ((control.type === 'number' || control.dataset.typed !== undefined) && control.value !== '' && !control.checkValidity()) message = control.validationMessage || 'Valor fora do permitido.';
      else if (control.name === 'response_deadline' && control.value && control.value < todayIso()) message = 'O prazo não pode estar no passado.';
      if (mark) wrap?.setError?.(message);
      if (message) problems.push({ control, label: wrap?.querySelector('.field-label')?.firstChild?.textContent || control.name, message });
    }
    return problems;
  }
  function validate(step) {
    const problems = checkStep(step, { mark: true });
    if (problems.length) {
      errorSummary.replaceChildren(icon('alert'), textSpan(`${problems.length === 1 ? 'Corrija 1 campo' : `Corrija ${problems.length} campos`} para continuar: ${problems.map((item) => item.label).join(', ')}.`));
      errorSummary.hidden = false;
      problems[0].control.focus();
      return false;
    }
    errorSummary.hidden = true;
    return true;
  }
  function show(index, { focus = false } = {}) {
    current = Math.max(0, Math.min(3, index));
    highest = Math.max(highest, current);
    fieldsets.forEach((node, position) => { node.hidden = position !== current; });
    for (const item of stepper.children) {
      const position = Number(item.dataset.step);
      item.classList.toggle('done', position < current);
      item.querySelector('button').disabled = position > highest;
      if (position === current) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
    }
    progressBar.setAttribute('aria-valuenow', String(current + 1));
    progressBar.setAttribute('aria-valuetext', `Etapa ${current + 1} de 4: ${STEPS[current]}`);
    progressBar.firstChild.style.width = `${((current + 1) / 4) * 100}%`;
    back.hidden = current === 0;
    next.hidden = current === 3;
    submit.hidden = current !== 3;
    if (current === 3) renderReview();
    if (focus) fieldsets[current].querySelector('input, select, textarea, button')?.focus();
    updateSummary();
  }
  next.addEventListener('click', () => { if (validate(current)) show(current + 1, { focus: true }); });
  back.addEventListener('click', () => show(current - 1, { focus: true }));
  productSelect.addEventListener('change', () => { renderFields(); updateSummary(); });

  // Resumo lateral.
  const summaryBody = el('div', { class: 'summary-body' });
  const indicator = saveIndicator('idle', (__ARANDU_DEMO__ && ctx.mode === 'demo') ? 'Rascunho salvo neste navegador (demonstração)' : 'Carregando rascunho…');
  const retry = button('Tentar novamente', { size: 'sm', iconName: 'refresh', attrs: { hidden: true } });
  const summary = el('aside', { class: 'wizard-summary', 'aria-label': 'Resumo da solicitação' }, [
    el('div', { class: 'summary-head' }, [el('h2', { class: 'summary-title', text: 'Resumo' }), indicator.node]),
    summaryBody, retry,
    el('p', { class: 'summary-foot' }, [icon('lock', { size: 12 }), textSpan('Só a sua empresa vê o rascunho. Instituições recebem a solicitação apenas quando convidadas.')])
  ]);
  function updateSummary() {
    const data = payload();
    const spec = PRODUCTS[data.product];
    const required = spec.demandFields.filter((item) => item.required);
    const filled = required.filter((item) => data.demand[item.key] !== undefined).length + (data.title.length >= 3 ? 1 : 0);
    summaryBody.replaceChildren(
      el('p', { class: 'summary-product' }, [icon(data.product === 'credit' ? 'briefcase' : 'layers', { size: 14 }), textSpan(spec.label)]),
      el('p', { class: 'summary-name', text: data.title || 'Sem título ainda' }),
      el('dl', { class: 'summary-list' }, spec.demandFields.filter((item) => data.demand[item.key] !== undefined).slice(0, 6).map((item) =>
        el('div', {}, [el('dt', { text: item.label }), el('dd', { text: fieldValue(item, data.demand[item.key]) })]))),
      el('p', { class: 'summary-meta', text: `${filled} de ${required.length + 1} campos obrigatórios · prazo ${data.response_deadline ? formatDate(data.response_deadline) : 'não definido'}` }),
      pendingList(data, spec)
    );
  }
  // Pendências ao vivo, em qualquer etapa: cada uma leva ao campo. Sugestões do
  // Passport aparecem como sugestões (mantidas ou alteradas), nunca como confirmação.
  function goToField(key) {
    const control = form.elements.namedItem(key);
    const step = fieldsets.findIndex((node) => node.contains(control));
    if (step < 0) return;
    highest = Math.max(highest, step);
    show(step);
    control.focus();
  }
  function pendingList(data, spec) {
    const missing = [...(data.title.length >= 3 ? [] : [['title', 'Título da solicitação']]),
      ...spec.demandFields.filter((item) => item.required && data.demand[item.key] === undefined).map((item) => [item.key, item.label])];
    const changed = data.passport_fields.filter(({ demand_key: key }) => String(data.demand[key]) !== String(passportUsed.get(key)?.value)).length;
    const kept = data.passport_fields.length - changed;
    const mobileLabel = root.querySelector?.('.wizard-summary-mobile > summary span');
    if (mobileLabel) mobileLabel.textContent = missing.length ? `Resumo · ${plural(missing.length, 'obrigatório em branco', 'obrigatórios em branco')}` : 'Resumo e salvamento';
    return el('div', { class: 'summary-pending', 'data-pending': String(missing.length) }, [
      missing.length ? el('p', { class: 'small', text: `Impede a criação: ${plural(missing.length, 'campo obrigatório', 'campos obrigatórios')} em branco.` }) : el('p', { class: 'small', text: 'Obrigatórios preenchidos. A revisão confere o restante.' }),
      missing.length ? el('ul', { class: 'plain-list small', 'aria-label': 'Campos obrigatórios em branco' }, missing.map(([key, label]) => el('li', {}, el('button', { type: 'button', class: 'link-btn', 'data-goto': key, text: label, onclick: () => goToField(key) })))) : null,
      data.passport_fields.length ? el('p', { class: 'small muted', text: `Perfil: ${plural(kept, 'sugestão mantida', 'sugestões mantidas')}${changed ? ` · ${plural(changed, 'alterada', 'alteradas')} por você` : ''}. Confira na revisão.` }) : null
    ].filter(Boolean));
  }

  // O rascunho do servidor aceita produto, título, prazo e condições. Contexto, empresa e a operação de origem ficam nesta aba.
  const extras = tabMemory('arandu-solicitacao', () => `${ctx.viewer?.id}:${ctx.organization.id}`);
  const originFacility = refinance?.internal.facility_id ?? null;
  const keepExtras = () => extras.keep({ description: description.value, entity: entitySelect?.value ?? null, origin: originFacility, revision: editorRevision });
  // Vale para o rascunho que esta aba salvou por último. Se outra aba ou outro aparelho o mudou depois, o contexto daqui pode ser de outra versão.
  const keptFor = (draft) => { const kept = extras.read(); return kept && draft && [0, 1].includes(draft.revision - kept.revision) ? kept : null; };
  // Autosave no servidor (ou no motor da demonstração).
  let editorRevision = 0;
  let dirty = false;
  let conflicted = false;
  let pending = null;
  let timer;
  let sequence = 0;
  const save = async () => {
    if (!dirty || conflicted || pending) return;
    if (!navigator.onLine) { indicator.set('offline', 'Sem conexão — salvaremos quando a rede voltar'); return; }
    const mark = sequence;
    indicator.set('saving', 'Salvando…');
    retry.hidden = true;
    const data = payload();
    pending = ctx.send('rfq-editor', { organization_id: ctx.organization.id, ...data, expected_revision: editorRevision }, 'PATCH');
    try {
      const result = await pending;
      editorRevision = result.revision;
      keepExtras();
      if (sequence === mark) { dirty = false; indicator.set('saved', `Salvo às ${new Date(result.updated_at || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`); }
      else indicator.set('dirty', 'Alterações não salvas…');
    } catch (error) {
      if (error.status === 409) {
        conflicted = true;
        indicator.set('conflict', 'Rascunho alterado em outra aba');
        showConflict();
      } else {
        indicator.set('error', 'Falha ao salvar');
        retry.hidden = false;
      }
    } finally {
      pending = null;
      if (dirty && !conflicted && retry.hidden) timer = setTimeout(save, 650);
    }
  };
  retry.addEventListener('click', () => save());
  window.addEventListener('online', () => { if (dirty) save(); });
  window.addEventListener('offline', () => indicator.set('offline', 'Sem conexão — salvaremos quando a rede voltar'));
  const conflictBox = el('div', { class: 'callout callout-warning conflict', role: 'alert', hidden: true });
  function showConflict() {
    const reload = button('Carregar a versão da outra aba', { variant: 'primary', size: 'sm', iconName: 'refresh', onClick: () => location.reload() });
    const keep = button('Manter o que está aqui', { size: 'sm', onClick: async () => {
      try {
        const { draft } = await ctx.api(`rfq-editor?organization_id=${ctx.orgId}`);
        editorRevision = draft?.revision ?? 0;
        conflicted = false;
        dirty = true;
        conflictBox.hidden = true;
        await save();
        toast('Esta versão substituiu o rascunho da outra aba.');
      } catch (error) { toastError(error); }
    } });
    conflictBox.replaceChildren(icon('alert'), el('div', {}, [
      textStrong('Este rascunho foi alterado em outra aba ou janela.'),
      el('p', { text: 'Para não apagar o trabalho feito lá, esta aba parou de salvar. Escolha qual versão continua.' }),
      el('div', { class: 'callout-actions' }, [reload, keep])
    ]));
    conflictBox.hidden = false;
  }
  form.addEventListener('input', (event) => {
    if (event.target.name?.startsWith('share_')) updateShares();
    const wrap = event.target.closest?.('.field');
    wrap?.setError?.('');
    updateSummary();
    paintBorrower();
    keepExtras();
    dirty = true;
    sequence += 1;
    if (conflicted) return;
    indicator.set('dirty', 'Alterações não salvas…');
    clearTimeout(timer);
    timer = setTimeout(save, 650);
  });

  // Montagem.
  productSelect.value = source?.product || refinance?.product || PRODUCT_IDS[0];
  renderFields();
  deadline.value = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const recovered = el('div', { class: 'callout callout-info', hidden: true, role: 'status' });
  if (source) {
    title.value = `Nova solicitação — ${source.title}`.slice(0, 200);
    description.value = source.description || '';
    for (const spec of PRODUCTS[source.product].demandFields) {
      const input = form.elements.namedItem(spec.key);
      const value = source.demand?.[spec.key];
      if (input && value !== null && value !== undefined) { input.value = String(value); input.dispatchEvent(new Event('field:sync')); }
    }
    if (source.response_deadline && source.response_deadline > todayIso()) deadline.value = source.response_deadline;
    root.append(el('p', { class: 'callout callout-info' }, [icon('info'), textSpan('Dados da demanda anterior pré-preenchidos. Revise tudo antes de criar o novo rascunho. Convites, propostas e decisões não são copiados.')]));
  }
  if (refinance) {
    title.value = refinance.title;
    description.value = refinance.description;
    for (const [key, value] of Object.entries(refinance.demand)) {
      const input = form.elements.namedItem(key);
      if (input) { input.value = String(value); input.dispatchEvent(new Event('field:sync')); }
    }
    const { contract, inCourse, internal } = refinance;
    const amount = { desired: 'O valor é o da simulação; ', outstanding_snapshot: 'O valor é o último saldo registrado; ' }[internal.amount_source] ?? (refinance.foreign ? `O saldo registrado está em ${refinance.foreign}: informe o valor desejado em reais; ` : 'Informe o valor desejado; ');
    root.append(el('p', { class: 'callout callout-info', dataset: { refinanceFacility: internal.facility_id } }, [icon('info'), textSpan(`Pré-preenchido a partir da operação “${internal.name}” do portfólio. As instituições convidadas não veem o nome da operação nem a instituição atual. ${amount}prazo, carência e garantias ficam para você definir. ${contract
      ? 'A solicitação fica ligada ao contrato desta operação, que aparece ao lado das propostas na comparação.' : 'Sem contrato de crédito vigente registrado, a solicitação não guarda a ligação com a operação.'}`)]));
    if (inCourse) root.append(inCourseNote(ctx, inCourse));
    // Quem enxerga o processo é a empresa do contrato de origem.
    if (contract && entitySelect?.value === refinance.entityId) entitySelect.disabled = true;
  }
  paintBorrower();
  ctx.api(`rfq-editor?organization_id=${ctx.orgId}`).then(({ draft }) => {
    editorRevision = draft?.revision ?? 0;
    const kept = keptFor(draft), usable = Boolean(draft?.payload && !dirty && PRODUCTS[draft.payload.product]);
    if (usable && !source && (!refinance || kept?.origin === originFacility)) {
      productSelect.value = draft.payload.product;
      if (kept && entitySelect && !entitySelect.disabled && [...entitySelect.options].some((option) => option.value === kept.entity)) entitySelect.value = kept.entity;
      // O que o rascunho não tem pode ter vindo do perfil de outra empresa: sai, e a sugestão volta pela empresa certa.
      for (const spec2 of PRODUCTS[draft.payload.product].demandFields) { const input = form.elements.namedItem(spec2.key); if (input && !Object.hasOwn(draft.payload.demand ?? {}, spec2.key)) input.value = ''; }
      renderFields();
      if (kept) description.value = kept.description ?? '';
      for (const [key, value] of Object.entries({ title: draft.payload.title, ...(draft.payload.description ? { description: draft.payload.description } : {}), response_deadline: draft.payload.response_deadline, ...draft.payload.demand })) {
        const input = form.elements.namedItem(key);
        if (input && value !== null && value !== undefined) { input.value = String(value); input.dispatchEvent(new Event('field:sync')); }
      }
      // Valor recuperado do rascunho que difere do Passport não é atribuído a ele.
      for (const [key, item] of [...passportUsed]) if (form.elements.namedItem(key)?.value !== String(item.value)) passportUsed.delete(key);
      updateShares();
      updateSummary();
      paintBorrower();
      indicator.set('saved', `Rascunho recuperado (salvo ${formatDateTime(draft.updated_at)})`);
      const discard = button('Descartar e começar do zero', { size: 'sm', variant: 'ghost', onClick: async () => {
        if (!await confirmDialog({ title: 'Descartar o rascunho?', description: 'Os campos preenchidos serão apagados. Esta ação não afeta nenhuma solicitação já criada.', confirmLabel: 'Descartar', tone: 'danger' })) return;
        try {
          await ctx.send('rfq-editor', { organization_id: ctx.organization.id, expected_revision: editorRevision }, 'DELETE');
          extras.forget();
          location.reload();
        } catch (error) { toastError(error); }
      } });
      const lost = [kept || draft.payload.description ? null : 'o contexto', !entitySelect || kept ? null : 'a empresa'].filter(Boolean);
      recovered.replaceChildren(icon('refresh'), el('div', { class: 'stack-xs' }, [el('span', {}, [`Recuperamos o rascunho que você deixou em ${formatDateTime(draft.updated_at)}.`,
        lost.length ? ` Ele não guarda ${lost.join(' nem ')} quando a aba é fechada: confira na primeira etapa.` : null,
        !refinance && kept?.origin ? ' Ele começou pelo refinanciamento de uma operação; por aqui, a solicitação não fica ligada ao contrato dela. ' : null,
        !refinance && kept?.origin ? el('a', { href: ctx.href(`/finance/new-rfq.html?refinance=${encodeURIComponent(kept.origin)}`), text: 'Retomar pela operação' }) : null].filter(Boolean)), discard]));
      recovered.hidden = false;
      // Retoma na primeira etapa ainda incompleta, não de volta ao início.
      let resume = 0;
      while (resume < 3 && !checkStep(resume).length) resume += 1;
      if (resume > 0) show(resume);
    } else {
      // Só há um rascunho por pessoa: preencher daqui troca o que estava guardado.
      if (usable) {
        recovered.replaceChildren(icon('info'), el('span', {}, [`Há um rascunho salvo, “${draft.payload.title || 'sem título'}”, de ${formatDateTime(draft.updated_at)}. O que você preencher aqui fica no lugar dele. `,
          el('a', { href: ctx.href('/finance/new-rfq.html'), text: 'Abrir aquele rascunho' })]));
        recovered.hidden = false;
      }
      indicator.set('idle', draft ? 'Rascunho anterior disponível' : 'Salvamento automático ativo');
    }
  }).catch(() => {
    indicator.set('error', 'Não foi possível carregar o rascunho');
    retry.hidden = false;
  });

  // Uma chave por intenção de criar, guardada na aba junto com o conteúdo: se
  // a criação ficar sem resposta, reenviar o mesmo conteúdo (mesmo depois de
  // recarregar) devolve a RFQ já registrada em vez de criar outra. Conteúdo
  // diferente é outra intenção e ganha chave nova. Some quando a criação é confirmada.
  const requestKeyStore = `arandu.rfq-create-key.${ctx.organization.id}`;
  const requestKey = (content) => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(requestKeyStore) || 'null'); } catch {}
    if (saved?.key && saved.content === content) return saved.key;
    if (!globalThis.crypto?.randomUUID) return null;
    const key = crypto.randomUUID();
    try { sessionStorage.setItem(requestKeyStore, JSON.stringify({ key, content })); } catch {}
    return key;
  };
  const forgetRequestKey = () => { try { sessionStorage.removeItem(requestKeyStore); } catch {} };

  onSubmit(form, async (event) => {
    event.preventDefault();
    for (const step of [0, 1, 2]) if (!validate(step)) { show(step, { focus: true }); validate(step); return; }
    if (conflicted) { toast('Resolva o conflito com a outra aba antes de criar.', 'error'); return; }
    submit.disabled = true;
    submit.querySelector('.btn-label').textContent = 'Criando…';
    try {
      clearTimeout(timer);
      if (pending) await pending.catch(() => {});
      const entityId = entitySelect?.value || null;
      const body = { organization_id: ctx.organization.id, ...payload(), ...(entityId ? { legal_entity_id: entityId } : {}), ...(refinance?.contract ? { origin_facility_id: refinance.internal.facility_id } : {}) };
      const key = requestKey(JSON.stringify(body));
      const result = await ctx.send('rfqs', { ...body, ...(key ? { request_key: key } : {}) });
      forgetRequestKey();
      if (result.in_progress) {
        // Outra pessoa abriu a renegociação enquanto esta preenchia: nada foi sobrescrito, e o texto fica na tela e no rascunho.
        const note = inCourseNote(ctx, { id: result.id });
        errorSummary.after(note);
        note.scrollIntoView({ block: 'center' });
        submit.querySelector('.btn-label').textContent = 'Criar solicitação';
        return;
      }
      extras.forget();
      if (editorRevision) await ctx.send('rfq-editor', { organization_id: ctx.organization.id, expected_revision: editorRevision }, 'DELETE').catch(() => {});
      dirty = false;
      toast(result.replayed
        ? 'Esta solicitação já tinha sido registrada no envio anterior; abrimos o registro em vez de criar outra.'
        : ['Solicitação criada como rascunho.', ...(result.warnings || [])].join(' '));
      location.assign(ctx.href(`/finance/rfq.html?id=${encodeURIComponent(result.id)}&created=1`));
    } catch (error) {
      toastError(error);
      submit.disabled = false;
      submit.querySelector('.btn-label').textContent = 'Criar solicitação';
    }
  });
  window.addEventListener('beforeunload', (event) => { if (dirty && (pending || !conflicted)) { save(); if (dirty && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) event.preventDefault(); } });

  const nav = el('div', { class: 'wizard-nav' }, [back, el('span', { class: 'spacer' }), next, submit]);
  form.append(nav);
  const mobileSummary = el('details', { class: 'wizard-summary-mobile' }, [el('summary', {}, [textSpan('Resumo e salvamento')])]);
  root.append(recovered, conflictBox, el('div', { class: 'wizard-layout' }, [
    el('div', { class: 'wizard-main card' }, [stepper, progressBar, errorSummary, form]),
    summary
  ]));
  // No celular o resumo vira um bloco recolhível acima do formulário.
  const media = window.matchMedia('(max-width: 959px)');
  const placeSummary = () => {
    if (media.matches) { if (!mobileSummary.contains(summary)) { mobileSummary.append(summary); root.querySelector('.wizard-main').before(mobileSummary); } }
    else if (mobileSummary.contains(summary)) { root.querySelector('.wizard-layout').append(summary); mobileSummary.remove(); }
    updateSummary();
  };
  media.addEventListener?.('change', placeSummary);
  queueMicrotask(placeSummary);
  show(0);
  return root;
}

export { tag };
