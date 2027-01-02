// Componentes da interface financeira.
//
// Pequenos, sem framework, todos acessíveis por teclado. Cada um devolve um nó
// pronto; nenhum injeta HTML a partir de dado.

import { el, icon, initials, fieldValue, enumLabel, textSpan } from './core.js';
import { moneyCanonical, moneyInput, moneyProblem, moneyShown, rateInput } from '../../lib/finance/money-input.mjs';

export function button(label, { variant = 'secondary', iconName = null, type = 'button', size = null, onClick = null, attrs = {} } = {}) {
  const node = el('button', { type, class: `btn btn-${variant}${size ? ` btn-${size}` : ''}`, ...attrs },
    [iconName ? icon(iconName) : null, el('span', { class: 'btn-label', text: label })]);
  if (onClick) onAction(node, onClick);
  return node;
}
// Ação assíncrona em andamento: o botão fica ocupado (aria-busy) e novos
// cliques são ignorados até ela terminar. Antes, clicar duas vezes em
// "Ativar", "Aposentar" ou "Processar prazos" mandava duas gravações. O
// `disabled` continua com o handler, que pode querer mantê-lo depois.
function onAction(node, handler) {
  let pending = false;
  node.addEventListener('click', (event) => {
    if (pending) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    const result = handler(event);
    if (!result || typeof result.then !== 'function') return;
    pending = true;
    node.setAttribute('aria-busy', 'true');
    Promise.resolve(result).finally(() => { pending = false; node.removeAttribute('aria-busy'); });
  });
}
// Envio de formulário em andamento: novo Enter ou clique em "Gravar" é
// ignorado até a gravação terminar (antes, cada envio criava outra versão,
// aditivo ou marco). Os botões de envio ficam com aria-busy.
export function onSubmit(form, handler) {
  let pending = false;
  form.addEventListener('submit', (event) => {
    if (pending) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    const result = handler(event);
    if (!result || typeof result.then !== 'function') return;
    pending = true;
    const buttons = [...form.querySelectorAll('button[type=submit], button:not([type])')];
    form.setAttribute('aria-busy', 'true');
    for (const node of buttons) node.setAttribute('aria-busy', 'true');
    Promise.resolve(result).finally(() => {
      pending = false;
      form.removeAttribute('aria-busy');
      for (const node of buttons) node.removeAttribute('aria-busy');
    });
  });
}
export function linkButton(label, href, { variant = 'secondary', iconName = null, size = null, attrs = {} } = {}) {
  return el('a', { href, class: `btn btn-${variant}${size ? ` btn-${size}` : ''}`, ...attrs },
    [iconName ? icon(iconName) : null, el('span', { class: 'btn-label', text: label })]);
}
export function iconButton(name, label, { onClick = null, attrs = {} } = {}) {
  const node = el('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, ...attrs }, icon(name, { size: 18 }));
  if (onClick) onAction(node, onClick);
  return node;
}

/** Estado sempre com texto; a cor apenas reforça. */
export function pill(meta, { size = null } = {}) {
  const info = meta || { label: '—', tone: 'neutral' };
  return el('span', { class: `pill pill-${info.tone || 'neutral'}${size ? ` pill-${size}` : ''}` },
    [info.icon ? icon(info.icon, { size: 12 }) : el('span', { class: 'pill-dot', 'aria-hidden': 'true' }), textSpan(info.label)]);
}
export function tag(text, tone = 'neutral') { return el('span', { class: `tag tag-${tone}`, text }); }

export function avatar(name, { size = 'md', tone = null } = {}) {
  const hue = [...String(name || '')].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 6;
  return el('span', { class: `avatar avatar-${size} avatar-h${tone ?? hue}`, 'aria-hidden': 'true', text: initials(name) });
}
export function person(name, detail = null) {
  return el('span', { class: 'person' }, [avatar(name, { size: 'sm' }), el('span', { class: 'person-text' },
    [el('span', { class: 'person-name', text: name || '—' }), detail ? el('span', { class: 'person-detail', text: detail }) : null])]);
}

export function card({ title = null, subtitle = null, actions = null, id = null, className = '', body = [], headingLevel = 2, flush = false } = {}) {
  const heading = title ? el(`h${headingLevel}`, { class: 'card-title', text: title }) : null;
  const head = title || actions ? el('div', { class: 'card-head' }, [
    el('div', { class: 'card-head-text' }, [heading, subtitle ? el('p', { class: 'card-subtitle', text: subtitle }) : null]),
    actions ? el('div', { class: 'card-actions' }, actions) : null
  ]) : null;
  return el('section', { class: `card${flush ? ' card-flush' : ''} ${className}`.trim(), id }, [head, el('div', { class: 'card-body' }, body)]);
}

/** Cabeçalho de cartão recolhível: título, contexto à direita e o sinal de abrir. Vai dentro de <details class="card card-disclosure">. */
export function disclosureHead(title, detail = '') {
  return el('summary', { class: 'card-disclosure-head' }, [el('span', { class: 'card-title', text: title }), detail ? el('span', { class: 'card-disclosure-detail', text: detail }) : null, icon('chevronDown', { size: 16 })]);
}

export function emptyState({ title, text = null, action = null, iconName = 'inbox', compact = false }) {
  return el('div', { class: `empty${compact ? ' empty-compact' : ''}` }, [
    el('span', { class: 'empty-icon' }, icon(iconName, { size: 20 })),
    el('p', { class: 'empty-title', text: title }),
    text ? el('p', { class: 'empty-text', text }) : null,
    action ? el('div', { class: 'empty-action' }, action) : null
  ]);
}
// Sessão expirada no meio de uma escrita: a pessoa entra em outra aba e repete
// aqui, sem perder o que preencheu (o cookie de sessão vale para as duas abas).
export const SESSION_EXPIRED_WRITE = 'Sua sessão expirou e nada foi registrado. Entre de novo em outra aba e repita aqui: o que você preencheu continua nesta tela.';
function loginLink(label = 'Entrar em outra aba') {
  // Mesma regra da página de login: só páginas do produto, com query restrita (o id do registro aberto).
  const here = `${location.pathname}${location.search}`;
  const next = /^\/(?:provider|finance)\/[a-z-]+\.html(?:\?[A-Za-z0-9_.~%=&-]{1,300})?$/.test(here) ? `?next=${encodeURIComponent(here)}` : '';
  return el('a', { class: 'btn btn-secondary btn-sm', href: `/login.html${next}`, target: '_blank', rel: 'noopener' }, el('span', { class: 'btn-label', text: label }));
}

/** Ação para erro de sessão expirada (401): entrar em outra aba sem perder a tela. */
export function sessionLink(error) {
  return error?.status === 401 ? loginLink() : null;
}

// Falha de rede ou de carregamento de módulo (sem status HTTP) não expõe a
// mensagem técnica do navegador nem a URL do arquivo.
const MODULE_FAILURE = /dynamically imported module|module script failed|loading (?:dynamically imported )?module/i;
const TRANSPORT_FAILURE = /failed to fetch|networkerror|load failed/i;
/** Parte da página (módulo) que não carregou: o navegador guarda a falha, então só recarregar resolve. */
export const moduleLoadFailed = (error) => !error?.status && MODULE_FAILURE.test(error?.message || '');
export function readableError(error) {
  const message = error?.message || (error ? String(error) : '');
  if (moduleLoadFailed(error)) return 'Uma parte da página não carregou (conexão instável ou nova versão publicada). Recarregue a página para continuar.';
  if (!error?.status && (error instanceof TypeError || TRANSPORT_FAILURE.test(message))) return 'A conexão falhou antes de concluir. Verifique a rede e tente novamente.';
  return message;
}
export function errorState({ title = 'Não foi possível carregar', error = null, onRetry = null }) {
  // 429: o botão só volta depois da espera pedida pelo servidor (Retry-After
  // ou 60 s); clicar antes só gastaria a cota de novo.
  const retry = moduleLoadFailed(error) ? button('Recarregar a página', { iconName: 'refresh', onClick: () => location.reload() })
    : onRetry ? button('Tentar novamente', { iconName: 'refresh', onClick: onRetry }) : null;
  const wait = error?.status === 429 && retry ? el('p', { class: 'muted small', role: 'status' }) : null;
  if (wait) {
    let left = Math.max(1, Number(error.retryAfter) || 60);
    retry.disabled = true;
    const tick = () => {
      if (!retry.isConnected && left < Math.max(1, Number(error.retryAfter) || 60)) { clearInterval(timer); return; }
      if (left <= 0) { clearInterval(timer); retry.disabled = false; wait.textContent = 'Pode tentar de novo.'; return; }
      wait.textContent = `Disponível em ${left} s.`;
      left -= 1;
    };
    const timer = setInterval(tick, 1000);
    tick();
  }
  return el('div', { class: 'empty empty-error', role: 'alert' }, [
    el('span', { class: 'empty-icon' }, icon('alert', { size: 20 })),
    el('p', { class: 'empty-title', text: title }),
    error ? el('p', { class: 'empty-text', text: readableError(error) }) : null,
    retry || error?.status === 401 ? el('div', { class: 'empty-action' }, [error?.status === 401 ? loginLink('Entrar de novo') : null, retry]) : null,
    wait
  ]);
}
export function skeleton(lines = 3) {
  return el('div', { class: 'skeleton-block', 'aria-hidden': 'true' }, Array.from({ length: lines }, (_, index) =>
    el('span', { class: 'skeleton-line', style: `width:${[92, 78, 64, 85, 70][index % 5]}%` })));
}
export function loading(label = 'Carregando…') {
  return el('div', { class: 'loading-state', role: 'status' }, [skeleton(4), el('span', { class: 'sr-only', text: label })]);
}

/** Lista de definição com ausências explícitas ("Não informado"). */
export function definitionList(fields, values, { showMissing = false, columns = 2, ...money } = {}) {
  const list = el('dl', { class: `deflist deflist-${columns}` });
  for (const field of fields) {
    const formatted = fieldValue(field, values?.[field.key], money);
    if (formatted === null && !showMissing) continue;
    list.append(el('div', { class: 'deflist-row' }, [
      el('dt', { text: field.label.replace(/\s*\((?:R\$|%)\)$/, '') }),
      el('dd', { class: formatted === null ? 'missing' : '', text: formatted ?? 'Não informado' })
    ]));
  }
  return list;
}

// ------------------------------------------------------------------- abas
/**
 * Abas ARIA com seta esquerda/direita, Home/End e âncora no endereço, para
 * que recarregar ou voltar no histórico mantenha a aba aberta.
 */
export function tabs(items, { label, initial = null, onChange = null } = {}) {
  const list = el('div', { class: 'tabs', role: 'tablist', 'aria-label': label });
  const panels = el('div', { class: 'tab-panels' });
  const buttons = [];
  const built = new Map();
  // Em tela estreita a lista rola na horizontal: a aba ativa precisa estar à vista, também ao abrir por link.
  const reveal = () => {
    const active = buttons.find((tab) => tab.getAttribute('aria-selected') === 'true');
    const scroller = list.parentElement;
    if (!active || !scroller || scroller.scrollWidth <= scroller.clientWidth) return;
    const box = scroller.getBoundingClientRect(), tab = active.getBoundingClientRect();
    if (tab.left < box.left || tab.right > box.right) scroller.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2;
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(reveal).observe(list);
  const select = (id, { focus = false, push = true } = {}) => {
    const item = items.find((entry) => entry.id === id) || items[0];
    for (const tab of buttons) {
      const active = tab.dataset.tab === item.id;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    }
    for (const panel of panels.children) panel.hidden = panel.dataset.tab !== item.id;
    reveal();
    if (!built.has(item.id)) {
      const panel = [...panels.children].find((node) => node.dataset.tab === item.id);
      built.set(item.id, true);
      // Conteúdo assíncrono (dados ou módulo da aba carregado sob demanda):
      // falha vira erro com nova tentativa, nunca aba vazia ou presa em erro.
      const build = () => {
        const content = item.render();
        if (!(content instanceof Promise)) { panel.replaceChildren(content); return; }
        panel.replaceChildren(loading());
        content.then((node) => panel.replaceChildren(node)).catch((error) => panel.replaceChildren(errorState({ error, onRetry: build })));
      };
      build();
    }
    // Sem `push` o endereço fica como está, a não ser que aponte para outra aba deste conjunto: a releitura voltaria para ela.
    if ((push || items.some((entry) => `#${entry.id}` === location.hash)) && location.hash !== `#${item.id}`) history.replaceState(null, '', `${location.pathname}${location.search}#${item.id}`);
    onChange?.(item.id);
  };
  for (const item of items) {
    const tab = el('button', { type: 'button', role: 'tab', id: `tab-${item.id}`, class: 'tab', 'aria-controls': `panel-${item.id}`, dataset: { tab: item.id } },
      [textSpan(item.label), item.count !== undefined && item.count !== null ? el('span', { class: 'tab-count', text: String(item.count) }) : null]);
    tab.addEventListener('click', () => select(item.id));
    tab.addEventListener('keydown', (event) => {
      const index = buttons.indexOf(tab);
      let next = null;
      if (event.key === 'ArrowRight') next = buttons[(index + 1) % buttons.length];
      if (event.key === 'ArrowLeft') next = buttons[(index - 1 + buttons.length) % buttons.length];
      if (event.key === 'Home') next = buttons[0];
      if (event.key === 'End') next = buttons[buttons.length - 1];
      if (next) { event.preventDefault(); select(next.dataset.tab, { focus: true }); }
    });
    buttons.push(tab);
    list.append(tab);
    panels.append(el('div', { role: 'tabpanel', id: `panel-${item.id}`, class: 'tab-panel', 'aria-labelledby': `tab-${item.id}`, tabindex: '0', dataset: { tab: item.id }, hidden: true }));
  }
  const wanted = (location.hash || '').slice(1);
  const start = items.some((item) => item.id === wanted) ? wanted : (initial || items[0].id);
  queueMicrotask(() => select(start, { push: false }));
  window.addEventListener('hashchange', () => {
    const id = location.hash.slice(1);
    if (items.some((item) => item.id === id)) select(id, { push: false });
  });
  return { node: el('div', { class: 'tabset' }, [el('div', { class: 'tabs-scroll' }, list), panels]), select };
}

// ---------------------------------------------------------- toast e status
let alertRegion = null;
let toastRegion = null;
export function toast(text, tone = 'success', { action = null } = {}) {
  // Erro vai para uma região assertiva (role=alert); o resto, polida.
  const error = tone === 'error';
  if (!toastRegion) {
    alertRegion = el('div', { class: 'toast-list', role: 'alert', 'aria-live': 'assertive' });
    toastRegion = el('div', { class: 'toast-list', role: 'status', 'aria-live': 'polite' });
    document.body.append(el('div', { class: 'toast-region' }, [alertRegion, toastRegion]));
  }
  const iconName = error ? 'alert' : tone === 'info' ? 'info' : 'checkCircle';
  const node = el('div', { class: `toast toast-${tone}` }, [icon(iconName), el('span', { class: 'toast-text', text })]);
  if (action) node.append(action);
  else if (text === SESSION_EXPIRED_WRITE) { action = loginLink(); node.append(action); }
  const close = iconButton('x', 'Fechar aviso', { onClick: () => node.remove() });
  node.append(close);
  (error ? alertRegion : toastRegion).append(node);
  // Aviso com ação (ex.: "Recarregar") fica até ser fechado; os demais saem
  // sozinhos, mas não enquanto o ponteiro ou o foco estão neles.
  if (!action) {
    let timers = [];
    const schedule = () => {
      timers = [setTimeout(() => node.classList.add('toast-leave'), error ? 9000 : 4200), setTimeout(() => node.remove(), error ? 9400 : 4600)];
    };
    const hold = () => { timers.forEach(clearTimeout); node.classList.remove('toast-leave'); };
    node.addEventListener('mouseenter', hold);
    node.addEventListener('focusin', hold);
    node.addEventListener('mouseleave', schedule);
    node.addEventListener('focusout', (event) => { if (!node.contains(event.relatedTarget)) schedule(); });
    schedule();
  }
  return node;
}

/** Indicador de salvamento com estados explícitos e texto sempre presente. */
export function saveIndicator(initial = 'idle', text = '') {
  const node = el('span', { class: 'save-indicator', role: 'status', 'aria-live': 'polite' });
  const set = (state, label) => {
    node.dataset.state = state;
    const iconName = { saving: 'refresh', saved: 'checkCircle', error: 'alert', conflict: 'alert', dirty: 'edit', idle: 'clock', offline: 'alert' }[state] || 'clock';
    node.replaceChildren(icon(iconName, { size: 14 }), textSpan(label));
  };
  set(initial, text);
  return { node, set };
}

// ------------------------------------------------------------- diálogos
let dialogSeq = 0;
/** `mayClose` (opcional) decide se X, Esc, clique fora ou `dialog.dismiss()` podem fechar. */
function baseDialog({ title, description = null, className = '', mayClose = null }) {
  // A pergunta de descarte abre por cima de outro diálogo: cada um com o próprio título.
  const titleId = document.getElementById('dialog-title') ? `dialog-title-${++dialogSeq}` : 'dialog-title';
  const dialog = el('dialog', { class: `dialog ${className}`.trim(), 'aria-labelledby': titleId });
  const heading = el('h2', { id: titleId, class: 'dialog-title', text: title });
  let asking = false;
  dialog.dismiss = async () => {
    if (asking) return;
    asking = true;
    try { if (mayClose && !(await mayClose())) return; } finally { asking = false; }
    dialog.close('cancel');
  };
  if (mayClose) dialog.addEventListener('cancel', (event) => { event.preventDefault(); dialog.dismiss(); });
  const close = iconButton('x', 'Fechar', { onClick: dialog.dismiss });
  dialog.append(el('div', { class: 'dialog-head' }, [heading, close]));
  if (description) dialog.append(el('p', { class: 'dialog-description', text: description }));
  document.body.append(dialog);
  dialog.addEventListener('close', () => setTimeout(() => dialog.remove(), 0));
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.dismiss(); });
  return dialog;
}

/** `cancelLabel`: quando dado, recebe o foco no lugar da confirmação (a saída segura de uma pergunta que descarta algo). */
/** `dismissed`: a resposta de quem fecha sem escolher (Esc), quando ela não é a mesma do botão de recusa. */
export function confirmDialog({ title, description = null, body = null, confirmLabel = 'Confirmar', tone = 'primary', cancelLabel = null, dismissed = false }) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const dialog = baseDialog({ title, description });
    if (body) dialog.append(el('div', { class: 'dialog-body' }, body));
    // A resposta vale no clique. Esperar o evento `close`, que chega depois, deixava quem perguntou surdo a um Esc logo em seguida.
    let settled = false;
    const settle = () => { if (settled) return; settled = true; opener?.focus?.(); resolve(dialog.returnValue === 'ok' ? true : dialog.returnValue === 'cancel' ? false : dismissed); };
    const answer = (value) => { dialog.close(value); settle(); };
    const ok = button(confirmLabel, { variant: tone, onClick: () => answer('ok') });
    const cancel = button(cancelLabel ?? 'Cancelar', { variant: 'ghost', onClick: () => answer('cancel') });
    dialog.append(el('div', { class: 'dialog-actions' }, [cancel, ok]));
    dialog.addEventListener('close', settle);
    dialog.showModal();
    (cancelLabel ? cancel : ok).focus();
  });
}
/** A mesma pergunta em todo formulário que fecharia com dados não gravados. */
export const discardDialog = ({ title = 'Descartar o que foi preenchido?', description = 'O que você preencheu e ainda não gravou será perdido.' } = {}) =>
  confirmDialog({ title, description, confirmLabel: 'Descartar', cancelLabel: 'Continuar preenchendo', tone: 'danger' });

// Texto já confirmado, por registro, enquanto a página está aberta: se o envio falhar, a próxima tentativa começa com ele.
const sentTexts = new Map();
/** Pede um texto (ex.: motivo de rejeição) com validação inline. Texto escrito não some ao fechar: pergunta antes. `keep`: o registro a que o texto se refere. */
export function promptDialog({ title, description = null, label, minLength = 0, maxLength = 2000, confirmLabel = 'Confirmar', tone = 'primary', placeholder = '', keep = null }) {
  return new Promise((resolve) => {
    const initial = sentTexts.get(keep) ?? '';
    const opener = document.activeElement;
    const dialog = baseDialog({ title, description, mayClose: async () => {
      if ([initial, ''].includes(input.value.trim())) return true;
      const discard = await discardDialog();
      if (discard) sentTexts.delete(keep);
      return discard;
    } });
    const form = el('form', { method: 'dialog', class: 'dialog-body', novalidate: true });
    const input = el('textarea', { id: 'dialog-input', rows: '4', maxlength: String(maxLength), placeholder, text: initial, 'aria-describedby': 'dialog-error' });
    const error = el('p', { id: 'dialog-error', class: 'field-error', hidden: true });
    form.append(el('label', { class: 'field' }, [el('span', { class: 'field-label', text: label }), input]), error);
    const ok = button(confirmLabel, { variant: tone, type: 'submit' });
    const cancel = button('Cancelar', { variant: 'ghost', onClick: dialog.dismiss });
    form.append(el('div', { class: 'dialog-actions' }, [cancel, ok]));
    let value = null;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (input.value.trim().length < minLength) {
        error.textContent = `Escreva pelo menos ${minLength} caracteres para quem vai ler.`;
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      value = input.value.trim();
      if (keep) sentTexts.set(keep, value);
      dialog.close('ok');
    });
    dialog.append(form);
    dialog.addEventListener('close', () => { opener?.focus?.(); resolve(dialog.returnValue === 'ok' ? value : null); });
    dialog.showModal();
    input.focus();
  });
}

/**
 * Painel lateral para contexto (aprovação, cadastro) sem perder a página.
 * Formulário preenchido não some num clique errado: fechar por X, Esc, clique fora ou `dialog.dismiss()` pergunta antes,
 * quando algum campo de um `<form>` do painel mudou e ainda está nele. Quem grava usa `dialog.close()`, que não pergunta.
 * Formulário que só consulta ou simula leva `data-draft="false"` e fica fora dessa conta.
 * `confirmClose` troca essa regra por outra e devolve se o painel pode fechar.
 */
let drawerSeq = 0;
function unsavedForms(dialog) {
  const before = new WeakMap(), touched = new Set();
  const read = (control) => (['checkbox', 'radio'].includes(control.type) ? control.checked : control.type === 'file' ? control.files.length : control.value);
  const control = ({ target }) => (target.matches?.('input,select,textarea') && target.closest('form:not([data-draft="false"])') ? target : null);
  // O valor de antes é o de quando a pessoa chega ao campo: preenchimento feito pela tela não conta como dela.
  const enter = (event) => { const node = control(event); if (node && !before.has(node)) before.set(node, read(node)); };
  const change = (event) => { const node = control(event); if (node) touched.add(node); };
  for (const type of ['focusin', 'pointerdown']) dialog.addEventListener(type, enter);
  for (const type of ['input', 'change']) dialog.addEventListener(type, change);
  return () => [...touched].some((node) => dialog.contains(node) && (!before.has(node) || before.get(node) !== read(node)));
}
export function drawer({ title, subtitle = null, body, footer = null, onClose = null, className = '', confirmClose = null }) {
  const opener = document.activeElement;
  // Painéis podem se empilhar (formulário sobre o relacionamento): id único por painel.
  const titleId = document.getElementById('drawer-title') ? `drawer-title-${++drawerSeq}` : 'drawer-title';
  const dialog = el('dialog', { class: `drawer ${className}`.trim(), 'aria-labelledby': titleId });
  const unsaved = unsavedForms(dialog);
  const mayClose = confirmClose ?? (() => !unsaved() || discardDialog());
  let asking = false;
  const dismiss = async () => {
    if (asking) return;
    asking = true;
    try { if (!(await mayClose())) return; } finally { asking = false; }
    dialog.close();
  };
  dialog.dismiss = dismiss;
  dialog.append(el('div', { class: 'drawer-head' }, [
    el('div', {}, [el('h2', { id: titleId, class: 'drawer-title', text: title }), subtitle ? el('p', { class: 'drawer-subtitle', text: subtitle }) : null]),
    iconButton('x', 'Fechar painel', { onClick: dismiss })
  ]));
  dialog.append(el('div', { class: 'drawer-body' }, body));
  if (footer) dialog.append(el('div', { class: 'drawer-foot' }, footer));
  // O seletor de arquivo cancelado também dispara `cancel`, e ele sobe até aqui.
  dialog.addEventListener('cancel', (event) => { if (event.target === dialog) { event.preventDefault(); dismiss(); } });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dismiss(); });
  dialog.addEventListener('close', () => {
    onClose?.();
    // O aviso de fechamento chega numa tarefa à parte: se o passo seguinte já levou o foco a outro ponto, ele fica lá.
    const active = document.activeElement;
    if (!active || active === document.body || dialog.contains(active)) opener?.focus?.();
    setTimeout(() => dialog.remove(), 0);
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

// ------------------------------------------------------------ formulários
/**
 * Campo de dinheiro. No campo numérico do navegador, "400.000" vira 400 e "1.500.000" vira 1,5, sem erro. Aqui a pessoa
 * escreve como quiser ("400.000", "400.000,00", "400000,50") e `control.value` devolve sempre o valor já lido ("400000.5"):
 * nenhuma tela relê o texto por conta própria. Valor posto pelo código também é canônico.
 * `readout`: 'money' mostra em reais; 'amount' mostra só o número, para moeda que a tela não conhece.
 */
export const moneyControl = ({ readout = 'amount', ...options } = {}) => typedControl({ ...options, readout, read: moneyInput, example: '1.500.000,00' });
/** Taxa ou percentual: em navegador em inglês, o campo numérico joga fora a vírgula e "1,45" vira 145. */
export const rateControl = (options = {}) => typedControl({ ...options, read: rateInput, example: '1,45' });
function typedControl({ value = null, min = 0, max = null, decimals = null, readout = null, read, example, ...attrs }) {
  const control = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', ...attrs, dataset: { typed: '', ...(readout ? { readout } : {}) } });
  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const typed = () => native.get.call(control);
  const check = () => control.setCustomValidity(moneyProblem(typed(), { min, max, decimals, read, example }) ?? '');
  Object.defineProperty(control, 'value', { configurable: true, get: () => moneyCanonical(typed(), read), set: (next) => { native.set.call(control, moneyShown(next)); check(); } });
  control.addEventListener('input', check);
  if (value !== null && value !== undefined) control.value = value;
  return control;
}
/** Campos de um formulário, com valores e taxas já lidos. Valor ilegível fica de fora, como no campo numérico do navegador. */
export function formValues(form) {
  const values = Object.fromEntries(new FormData(form));
  for (const control of form.querySelectorAll('[data-typed][name]')) if (Object.hasOwn(values, control.name)) values[control.name] = Number.isFinite(Number(control.value)) ? control.value : '';
  return values;
}
/** Marca os valores e taxas que não servem e leva ao primeiro. Devolve true quando há algum. */
export function moneyBlocked(form) {
  const bad = [...form.querySelectorAll('[data-typed]')].filter((control) => control.value !== '' && !control.checkValidity());
  for (const control of bad) control.closest('.field')?.setError?.(control.validationMessage);
  bad[0]?.focus();
  return bad.length > 0;
}
/**
 * O que falta ou não serve é dito no próprio campo, com o foco no primeiro; o aviso some quando a pessoa mexe nele.
 * `checks`: [controle, há problema, o que fazer]. Devolve se algo impede o envio. Controle fora de um campo rotulado avisa pelo balão.
 */
export function fieldsBlocked(checks) {
  const bad = checks.filter(([, problem]) => problem);
  for (const [control, problem, text] of checks) {
    const wrap = control.closest('.field');
    if (!wrap?.setError) { if (problem) toast(text, 'error'); continue; }
    if (problem || control.getAttribute('aria-invalid')) wrap.setError(problem ? text : '');
    if (problem) for (const type of ['input', 'change']) control.addEventListener(type, () => wrap.setError(''), { once: true });
  }
  const first = bad[0]?.[0];
  (first?.matches('input,select,textarea') ? first : first?.querySelector('input,select,textarea'))?.focus();
  return bad.length > 0;
}
let fieldSeq = 0;
/**
 * Campo rotulado com dica e erro associados por `aria-describedby`.
 * `control` pode ser qualquer input/select/textarea já criado.
 */
export function field({ label, control, hint = null, required = false, optionalLabel = false, className = '' }) {
  const id = control.id || `f${++fieldSeq}`;
  control.id = id;
  const hintNode = hint ? el('span', { class: 'field-hint', id: `${id}-hint`, text: hint }) : null;
  const error = el('span', { class: 'field-error', id: `${id}-error`, hidden: true });
  // Valor monetário digitado sem separador ("5000000") é lido por extenso logo abaixo:
  // erro de casa decimal aparece antes de salvar ou enviar.
  const readout = control.dataset?.readout ? el('span', { class: 'field-readout', id: `${id}-readout` }) : null;
  if (readout) {
    const read = () => (control.dataset.readout === 'money' ? fieldValue({ type: 'money' }, control.value) : Number(control.value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }));
    const update = () => { const text = control.value !== '' && control.validity.valid ? read() : null; readout.textContent = text ? `= ${text}` : ''; };
    control.addEventListener('input', update);
    control.addEventListener('change', update);
    // Valor restaurado por código (rascunho recuperado) avisa com este evento, que não marca o formulário como alterado.
    control.addEventListener('field:sync', update);
    queueMicrotask(update);
  }
  control.setAttribute('aria-describedby', [hintNode ? `${id}-hint` : null, readout ? `${id}-readout` : null, `${id}-error`].filter(Boolean).join(' '));
  if (required) control.required = true;
  const wrap = el('div', { class: `field ${className}`.trim() }, [
    el('label', { class: 'field-label', for: id }, [label, required ? el('span', { class: 'req', 'aria-hidden': 'true', text: ' *' }) : null,
      optionalLabel ? el('span', { class: 'optional', text: ' (opcional)' }) : null]),
    control, readout, hintNode, error
  ]);
  // Valor que não dá para ler é dito ao sair do campo, e o aviso some quando o valor passa a servir.
  if (control.dataset?.typed !== undefined) {
    control.addEventListener('change', () => wrap.setError(control.value === '' ? '' : control.validationMessage));
    control.addEventListener('input', () => { if (control.validity.valid && !error.hidden) wrap.setError(''); });
  }
  wrap.setError = (text) => {
    error.textContent = text || '';
    error.hidden = !text;
    if (text) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid');
  };
  return wrap;
}

/** Opções de um seletor. Lista no lugar do texto é um grupo de opções, com o nome no lugar do valor. */
export const optionNodes = (options, chosen) => options.map(([value, text]) => (Array.isArray(text) ? el('optgroup', { label: value }, optionNodes(text, chosen))
  : el('option', { value, text, selected: chosen !== undefined && value === chosen })));

/**
 * Formulário declarativo em painel. `specs`: [chave, rótulo, tipo | [[valor, texto]], atributos].
 * `submit(valores)` recebe números como Number (vazio = null), caixas como boolean e
 * texto vazio como null; o erro do servidor aparece no próprio formulário.
 * O atributo `hint` é a dica fixa do campo; `note(valor)` escreve abaixo dele o que a escolha implica.
 */
/** `specs` lista os campos; um elemento pronto entre eles entra como está. `grid` põe os campos em duas colunas, com `wide` ocupando a linha. */
/** `submit` pode devolver `{ keep: true }`, para o formulário continuar aberto, ou `{ done }`, o aviso que vale no lugar do padrão. */
export function formDrawer(title, intro, specs, submit, done = 'Registro preservado.', { onUncertain = null, grid = null } = {}) {
  const values = {};
  const read = [];
  const form = el('form', { class: grid ? `field-grid ${grid}` : 'stack' }, [intro ? el('p', { class: 'muted small span-2', text: intro }) : null, ...specs.map((spec) => {
    if (spec instanceof Node) return spec;
    const [key, label, kind = 'text', { wide = false, note = null, hint = null, ...attrs } = {}] = spec;
    const control = kind === 'money' ? moneyControl(attrs) : kind === 'rate' ? rateControl(attrs) : Array.isArray(kind) ? el('select', { name: attrs.name ?? null }, optionNodes(kind, attrs.value))
      : el(kind === 'textarea' ? 'textarea' : 'input', { type: kind === 'textarea' ? null : kind, maxlength: kind === 'text' ? 200 : kind === 'textarea' ? 1000 : null, ...(kind === 'number' ? { min: 0, step: '.01' } : {}), ...attrs });
    if (kind === 'textarea' && attrs.value) control.value = attrs.value;
    read.push(() => { values[key] = kind === 'checkbox' ? control.checked : control.value === '' ? null : ['number', 'money', 'rate'].includes(kind) ? Number(control.value) : control.value; });
    const node = field({ label, control, hint, required: Boolean(attrs.required) });
    if (wide) node.classList.add('span-2');
    if (note) {
      const line = el('span', { class: 'field-hint', role: 'status', id: `${control.id}-note` });
      control.setAttribute('aria-describedby', `${control.getAttribute('aria-describedby')} ${line.id}`);
      const say = () => { line.textContent = note(control.value) || ''; };
      control.addEventListener('change', say); say(); node.append(line);
    }
    return node;
  })]);
  const errors = el('p', { class: 'callout callout-error span-2', role: 'alert', hidden: true });
  const save = button('Registrar', { variant: 'primary', type: 'submit', attrs: grid ? { class: 'btn btn-primary span-2' } : {} });
  form.append(errors, save);
  const dialog = drawer({ title, body: form });
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); save.disabled = true; errors.hidden = true;
    read.forEach((fn) => fn());
    try {
      const result = await submit(values);
      save.disabled = false;
      if (result?.keep) return;
      dialog.close(); toast(result?.done ?? done);
    }
    catch (e) {
      errors.replaceChildren(e.message, ...(sessionLink(e) ? [' ', sessionLink(e)] : [])); errors.hidden = false;
      // Sem resposta ou 5xx: o registro pode ter sido gravado e estes formulários
      // não têm chave idempotente. Repetir às cegas duplicaria; a pessoa confere
      // a lista primeiro (o que digitou continua visível aqui até fechar). Quando
      // o servidor reconhece o registro repetido, enviar de novo é seguro.
      if (!e.repeatable && (!e.status || e.status >= 500)) {
        save.querySelector('.btn-label').textContent = 'Confira antes de repetir';
        if (onUncertain) errors.append(' ', button('Fechar e conferir a lista', { size: 'sm', iconName: 'refresh', onClick: () => { dialog.close(); onUncertain(); } }));
      } else save.disabled = false;
    }
  });
  return dialog;
}

/** Controle para um campo do catálogo de produtos. */
export function catalogControl(spec, value = null) {
  let control;
  if (spec.type === 'enum') {
    control = el('select', { name: spec.key });
    control.add(new Option('Selecione…', ''));
    for (const option of spec.options) control.add(new Option(spec.labels?.[option] ?? enumLabel(option), option));
  } else if (spec.type === 'bool') {
    control = el('select', { name: spec.key });
    for (const [optionValue, text] of [['', 'Selecione…'], ['true', 'Sim'], ['false', 'Não']]) control.add(new Option(text, optionValue));
  } else if (spec.type === 'text' && (spec.max ?? 0) > 400) {
    control = el('textarea', { name: spec.key, rows: '3', maxlength: String(spec.max) });
  } else if (spec.type === 'money') {
    control = moneyControl({ name: spec.key, min: spec.min ?? null, max: spec.max ?? null, readout: 'money' });
  } else if (['percent', 'number'].includes(spec.type)) {
    control = rateControl({ name: spec.key, min: spec.min ?? null, max: spec.max ?? null });
  } else {
    const numeric = spec.type === 'int';
    control = el('input', {
      name: spec.key, type: numeric ? 'number' : spec.type === 'date' ? 'date' : 'text',
      inputmode: numeric ? 'numeric' : null, step: numeric ? '1' : null,
      min: numeric && spec.min !== undefined ? String(spec.min) : null, max: numeric && spec.max !== undefined && spec.max < 1e9 ? String(spec.max) : null,
      maxlength: spec.type === 'text' ? String(spec.max ?? 200) : null
    });
  }
  if (value !== null && value !== undefined) control.value = String(value);
  return control;
}

/** Linha de progresso (x de y) com texto acessível. */
export function progress(value, total, { label = null } = {}) {
  const ratio = total ? Math.max(0, Math.min(1, value / total)) : 0;
  return el('span', { class: 'progress', role: 'img', 'aria-label': label || `${value} de ${total}` },
    [el('span', { class: 'progress-bar' }, el('span', { class: 'progress-fill', style: `width:${Math.round(ratio * 100)}%` })),
      el('span', { class: 'progress-text', text: `${value}/${total}` })]);
}

export function menu(label, items, { iconName = 'more', visibleLabel = '' } = {}) {
  const wrap = el('div', { class: 'menu' });
  // Com rótulo visível o menu deixa de ser um ícone solto fácil de ignorar.
  const trigger = visibleLabel
    ? el('button', { type: 'button', class: 'btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': label, title: label }, [textSpan(visibleLabel), icon('chevronDown', { size: 16 })])
    : el('button', { type: 'button', class: 'btn btn-ghost btn-icon-only', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': label, title: label }, icon(iconName));
  const list = el('div', { class: 'menu-list', role: 'menu', hidden: true });
  const closeMenu = () => { list.hidden = true; trigger.setAttribute('aria-expanded', 'false'); };
  for (const item of items.filter(Boolean)) {
    const entry = item.href
      ? el('a', { role: 'menuitem', class: 'menu-item', href: item.href, ...item.attrs }, [icon(item.icon || 'arrowRight'), textSpan(item.label)])
      : el('button', { type: 'button', role: 'menuitem', class: `menu-item${item.danger ? ' danger' : ''}`, ...item.attrs }, [icon(item.icon || 'arrowRight'), textSpan(item.label)]);
    if (item.onClick) entry.addEventListener('click', () => { closeMenu(); item.onClick(); });
    list.append(entry);
  }
  trigger.addEventListener('click', () => {
    const open = list.hidden;
    list.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) list.querySelector('.menu-item')?.focus();
  });
  list.addEventListener('keydown', (event) => {
    const entries = [...list.querySelectorAll('.menu-item')];
    const index = entries.indexOf(document.activeElement);
    if (event.key === 'Escape') { closeMenu(); trigger.focus(); }
    if (event.key === 'ArrowDown') { event.preventDefault(); entries[(index + 1) % entries.length]?.focus(); }
    if (event.key === 'ArrowUp') { event.preventDefault(); entries[(index - 1 + entries.length) % entries.length]?.focus(); }
    if (event.key === 'Home') { event.preventDefault(); entries[0]?.focus(); }
    if (event.key === 'End') { event.preventDefault(); entries.at(-1)?.focus(); }
  });
  // Tab para fora fecha o menu: antes ele ficava aberto por cima do conteúdo.
  // Só fecha quando o foco vai para um elemento conhecido fora do menu; toque
  // em navegador que não foca botões (relatedTarget nulo) fica com o clique.
  wrap.addEventListener('focusout', (event) => { if (event.relatedTarget && !wrap.contains(event.relatedTarget)) closeMenu(); });
  document.addEventListener('click', (event) => { if (!wrap.contains(event.target)) closeMenu(); });
  wrap.append(trigger, list);
  return wrap;
}

/** Nota secundária (texto auxiliar em tom suave). Mesmo visual em toda tela. */
export function mutedText(text, tag = 'p') { return el(tag, { class: 'muted small', text }); }
/** Erro de ação em toast, sem expor mensagem técnica de rede ou de módulo. */
export function toastError(error) { return toast(readableError(error), 'error'); }
