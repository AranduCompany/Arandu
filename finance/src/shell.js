/* global __ARANDU_DEMO__ */
// Estrutura do espaço de trabalho: barra lateral, barra superior, navegação
// móvel, busca (Ctrl/Cmd+K), central de notificações e faixa da demonstração.

import { el, icon, notHere, timeAgo, RFQ_STATUS, CONTRACT_STATUS, daysUntil, relativeDays, formatDate, textSpan, textStrong, productLabel } from './core.js';
import { avatar, iconButton, button, toast, confirmDialog, toastError } from './ui.js';
import { areasFor, navItems, locate, homePath, mobileTabs } from '../../lib/finance/navigation.mjs';
import { renewalNotice } from '../../lib/finance/notice-state.mjs';

// Monograma do Arandu: "A" em traço com a barra em petróleo (mesmo desenho do
// favicon e do site público). SVG em linha, sem asset externo.
const SVG_NS = 'http://www.w3.org/2000/svg';
export function brandMark() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('class', 'brand-mark');
  svg.setAttribute('aria-hidden', 'true');
  const shape = (tag, attrs) => { const node = document.createElementNS(SVG_NS, tag); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); svg.append(node); };
  shape('rect', { width: '32', height: '32', rx: '7', class: 'brand-mark-bg' });
  shape('path', { d: 'M9.5 23 16 9.5 22.5 23', class: 'brand-mark-a' });
  shape('path', { d: 'M12.2 18.4h7.6', class: 'brand-mark-bar' });
  return svg;
}

// Menu em cinco áreas por objetivo (fonte única em lib/finance/navigation.mjs,
// também usada pela casca estática). Nenhuma rota muda; deep links continuam.
const COLLAPSED_KEY = 'arandu-nav-collapsed';

export function navFor(audience, mode = 'real') { return navItems(audience, mode); }

function activeKey(ctx) { return locate(ctx.audience, ctx.view, ctx.mode)?.key; }

function collapsedAreas() {
  try { return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]')); } catch { return new Set(); }
}
function rememberCollapsed(set) {
  try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...set])); } catch { /* segue sem memória */ }
}

export function renderSidebar(ctx, counts = {}) {
  const aside = document.querySelector('.sidebar');
  if (!aside) return;
  const current = activeKey(ctx);
  const currentArea = locate(ctx.audience, ctx.view, ctx.mode)?.area;
  const collapsed = collapsedAreas();
  const nav = el('nav', { class: 'side-nav', 'aria-label': 'Navegacao do portal' });
  for (const area of areasFor(ctx.audience, ctx.mode)) {
    const items = area.items.filter((entry) => !entry.mobileOnly);
    if (!items.length) continue;
    const pending = items.reduce((sum, item) => sum + (Number(counts[item.key]) || 0), 0);
    // A área da página atual nunca fica recolhida: a pessoa sempre vê onde está.
    // A memória guarda o que a pessoa inverteu: área secundária começa recolhida, as demais abertas.
    const open = area.key === currentArea || (collapsed.has(area.key) ? Boolean(area.secondary) : !area.secondary);
    const listId = `nav-area-${area.key}`;
    const list = el('ul', { role: 'list', id: listId, hidden: !open });
    for (const item of items) {
      const count = counts[item.key];
      list.append(el('li', {}, el('a', { href: ctx.href(item.path), class: 'side-link', 'aria-current': item.key === current ? 'page' : null }, [
        icon(item.icon, { size: 16 }), el('span', { class: 'side-label', text: item.label }),
        count ? el('span', { class: 'side-count', 'aria-label': `${count} pendentes`, text: String(count) }) : null
      ])));
    }
    const section = el('div', { class: 'side-area', dataset: { area: area.key } });
    if (ctx.audience === 'provider') {
      section.append(list);
    } else {
      const toggle = el('button', { type: 'button', class: 'side-area-toggle', 'aria-expanded': String(open), 'aria-controls': listId, title: area.hint }, [
        el('span', { class: 'side-area-label', text: area.label }),
        !open && pending ? el('span', { class: 'side-count', 'aria-label': `${pending} pendentes nesta área`, text: String(pending) }) : null,
        icon('chevronDown', { size: 14 })
      ]);
      toggle.addEventListener('click', () => {
        const next = collapsedAreas();
        if (next.has(area.key)) next.delete(area.key); else next.add(area.key);
        rememberCollapsed(next);
        renderSidebar(ctx, counts);
        aside.querySelector(`[data-area="${area.key}"] .side-area-toggle`)?.focus();
      });
      section.append(toggle, list);
    }
    nav.append(section);
  }
  const brand = el('a', { class: 'brand', href: ctx.href(homePath(ctx.audience, ctx.mode)) }, [
    brandMark(),
    el('span', { class: 'brand-text' }, [el('span', { class: 'brand-name', text: 'Arandu' }), el('span', { class: 'brand-sub', text: ctx.audience === 'provider' ? 'Portal da instituição' : 'Inteligência econômica' })])
  ]);
  const workspace = ctx.organization ? el('div', { class: 'workspace-switch' }, [
    el('span', { class: 'workspace-avatar', 'aria-hidden': 'true', text: (ctx.organization.legal_name || '?').slice(0, 1) }),
    el('span', { class: 'workspace-text' }, [
      el('span', { class: 'workspace-name', text: ctx.organization.legal_name }),
      el('span', { class: 'workspace-kind', text: ctx.audience === 'provider' ? 'Espaço da instituição' : 'Espaço da empresa' })
    ])
  ]) : null;
  if (workspace && ctx.organizations?.length > 1) {
    const select = el('select', { class: 'workspace-select', 'aria-label': 'Organização ativa' });
    for (const organization of ctx.organizations) select.add(new Option(organization.legal_name, organization.id));
    select.value = ctx.organization.id;
    select.addEventListener('change', () => {
      try { sessionStorage.setItem('arandu-finance-org', select.value); } catch { /* segue sem memória */ }
      location.reload();
    });
    workspace.append(select);
  }
  const foot = el('div', { class: 'side-foot' }, [
    el('a', { class: 'side-minor', href: ctx.href('/finance/boundaries.html') }, [icon('shield', { size: 16 }), textSpan('Limites do produto')]),
    ctx.viewer ? el('div', { class: 'side-user' }, [avatar(ctx.viewer.name || 'Você', { size: 'sm' }), el('span', { class: 'side-user-text' }, [
      el('span', { class: 'side-user-name', text: ctx.viewer.name || 'Sua conta' }),
      el('span', { class: 'side-user-role', text: ctx.viewer.title || ctx.viewer.roleLabel || '' })
    ])]) : null
  ]);
  aside.replaceChildren(...[brand, workspace, nav, foot].filter(Boolean));
}

export function renderMobileNav(ctx, counts = {}) {
  document.querySelector('.mobile-tabbar')?.remove();
  const current = activeKey(ctx);
  const items = navFor(ctx.audience, ctx.mode);
  const bar = el('nav', { class: 'mobile-tabbar', 'aria-label': 'Navegação principal' });
  for (const key of mobileTabs(ctx.audience, ctx.mode)) {
    const item = items.find((entry) => entry.key === key);
    const count = counts[key];
    bar.append(el('a', { href: ctx.href(item.path), class: 'tab-item', 'aria-current': key === current ? 'page' : null }, [
      el('span', { class: 'tab-icon' }, [icon(item.icon, { size: 20 }), count ? el('span', { class: 'tab-badge', text: String(count) }) : null]),
      el('span', { class: 'tab-label', text: item.short || item.label })
    ]));
  }
  const more = el('button', { type: 'button', class: 'tab-item', 'aria-haspopup': 'dialog' }, [el('span', { class: 'tab-icon' }, icon('menu', { size: 20 })), el('span', { class: 'tab-label', text: 'Mais' })]);
  more.addEventListener('click', () => openMoreSheet(ctx, counts));
  bar.append(more);
  document.body.append(bar);
}

function openMoreSheet(ctx, counts) {
  const sheet = el('dialog', { class: 'sheet', 'aria-label': 'Todas as seções' });
  const body = el('div', { class: 'sheet-body' });
  for (const area of areasFor(ctx.audience, ctx.mode)) {
    const headingId = `sheet-area-${area.key}`;
    const list = el('ul', { role: 'list', class: 'sheet-list', 'aria-labelledby': headingId });
    for (const item of area.items) {
      list.append(el('li', {}, el('a', { href: ctx.href(item.path), class: 'sheet-link', 'aria-current': item.key === activeKey(ctx) ? 'page' : null }, [icon(item.icon, { size: 18 }), textSpan(item.label),
        counts[item.key] ? el('span', { class: 'side-count', text: String(counts[item.key]) }) : null])));
    }
    body.append(el('p', { class: 'sheet-heading', id: headingId, text: area.label }), list);
  }
  body.append(el('ul', { role: 'list', class: 'sheet-list' }, el('li', {}, el('a', { href: ctx.href('/finance/boundaries.html'), class: 'sheet-link' }, [icon('shield', { size: 18 }), textSpan('Limites do produto')]))));
  sheet.append(el('div', { class: 'sheet-head' }, [el('span', { class: 'sheet-title', text: ctx.organization?.legal_name || 'Arandu' }), iconButton('x', 'Fechar', { onClick: () => sheet.close() })]), body);
  sheet.addEventListener('close', () => sheet.remove());
  sheet.addEventListener('click', (event) => { if (event.target === sheet) sheet.close(); });
  document.body.append(sheet);
  sheet.showModal();
}

/** O servidor devolve estado e datas em forma técnica; a busca mostra texto de gente. */
export function readableDetail(detail) {
  const text = String(detail || '').trim();
  const status = RFQ_STATUS[text] || CONTRACT_STATUS[text];
  if (status) return status.label;
  return text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (iso) => formatDate(iso));
}

export function renderTopbar(ctx) {
  const bar = document.querySelector('.topbar');
  if (!bar) return {};
  const mobileBrand = el('a', { class: 'topbar-brand', href: ctx.href(homePath(ctx.audience, ctx.mode)), 'aria-label': `${ctx.organization?.legal_name || 'Arandu'}: início` },
    [brandMark(), el('span', { class: 'topbar-org', text: ctx.organization?.legal_name || 'Arandu' })]);
  const actions = el('div', { class: 'topbar-actions' });
  // No celular a faixa da demonstração rola para fora da tela: este selo fica sempre visível.
  if ((__ARANDU_DEMO__ && ctx.mode === 'demo')) actions.append(el('span', { class: 'demo-chip', title: 'Ambiente demonstrativo. Dados fictícios.' }, [icon('info', { size: 12 }), textSpan('Demo · dados fictícios')]));
  // Ambiente de demonstração com banco próprio: o produto real, com empresa fictícia.
  // A troca de persona volta à entrada por persona: o servidor abre nova sessão no
  // MESMO workspace do visitante (POST /api/auth/demo-login), nunca no navegador.
  else if (ctx.environment === 'demo') actions.append(el('span', { class: 'demo-chip env-chip', id: 'environment-chip', title: 'Ambiente de demonstração: produto real, empresa e instituições fictícias.' }, [icon('info', { size: 12 }), el('span', { class: 'env-long', text: 'Ambiente de demonstração' }), el('span', { class: 'env-short', text: 'Demo' })]),
    el('a', { class: 'btn btn-ghost btn-sm env-switch', id: 'persona-switch', href: '/login.html#demonstracao', 'aria-label': 'Trocar persona da demonstração' }, [icon('users', { size: 14 }), el('span', { class: 'env-long', text: 'Trocar persona' })]));
  // Staging/Pilot: o mesmo produto num banco de validação; ninguém confunde com o oficial.
  else if (ctx.environment === 'staging') actions.append(el('span', { class: 'demo-chip env-chip', id: 'environment-chip', title: 'Ambiente de validação: mesmo produto, banco separado do oficial.' }, [icon('info', { size: 12 }), el('span', { class: 'env-long', text: 'Ambiente de validação' }), el('span', { class: 'env-short', text: 'Validação' })]));
  let searchButton = null;
  if (ctx.audience === 'company' && ctx.organization) {
    // O nome falado repete o que está escrito: quem usa comando de voz diz o que vê.
    const shortcut = navigator.platform?.includes('Mac') ? '⌘K' : 'Ctrl K';
    searchButton = el('button', { type: 'button', id: 'command-trigger', class: 'search-trigger', 'aria-keyshortcuts': 'Control+K Meta+K', 'aria-label': `Buscar ${shortcut}` }, [
      icon('search'), el('span', { class: 'search-trigger-text', text: 'Buscar' }), el('kbd', { class: 'kbd', 'aria-hidden': 'true', text: shortcut })
    ]);
    actions.append(searchButton);
    // Copilot: o sandbox legado (/demo, sem backend) não tem o recurso.
    if (!(__ARANDU_DEMO__ && ctx.mode === 'demo')) {
      const copilot = el('button', { type: 'button', id: 'copilot-trigger', class: 'btn btn-ghost btn-sm copilot-trigger', 'aria-label': 'Abrir o Copilot financeiro' }, [icon('sparkles', { size: 16 }), el('span', { class: 'copilot-trigger-text', text: 'Copilot' })]);
      copilot.addEventListener('click', () => import('./views/copilot.js').then((m) => m.openCopilot(ctx)));
      actions.append(copilot);
    }
  }
  const bell = ctx.organization ? el('button', { type: 'button', id: 'notification-trigger', class: 'icon-btn bell', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': 'Notificações' },
    [icon('bell', { size: 18 }), el('span', { class: 'bell-badge', hidden: true })]) : null;
  if (bell) actions.append(bell);
  if (ctx.viewer) {
    const account = el('div', { class: 'account' });
    const trigger = el('button', { type: 'button', class: 'account-trigger', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': `Conta de ${ctx.viewer.name || 'usuário'}` }, avatar(ctx.viewer.name || 'Você', { size: 'sm' }));
    const panel = el('div', { class: 'account-menu', hidden: true }, [
      el('p', { class: 'account-name', text: ctx.viewer.name || 'Sua conta' }),
      el('p', { class: 'account-detail', text: [ctx.viewer.title, ctx.organization?.legal_name].filter(Boolean).join(' · ') }),
      ctx.audience === 'company' ? el('a', { class: 'menu-item', href: ctx.href('/finance/settings.html') }, [icon('settings'), textSpan('Configurações')]) : null,
      (__ARANDU_DEMO__ && ctx.mode === 'demo')
        ? el('a', { class: 'menu-item', href: '/demo/index.html' }, [icon('swap'), textSpan('Sair da demonstração')])
        : el('button', { type: 'button', class: 'menu-item', id: 'logout' }, [icon('logout'), textSpan('Sair')])
    ]);
    trigger.addEventListener('click', () => { panel.hidden = !panel.hidden; trigger.setAttribute('aria-expanded', String(!panel.hidden)); });
    document.addEventListener('click', (event) => { if (!account.contains(event.target)) { panel.hidden = true; trigger.setAttribute('aria-expanded', 'false'); } });
    panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { panel.hidden = true; trigger.focus(); } });
    panel.querySelector('#logout')?.addEventListener('click', async () => {
      // Sair encerra a sessão em todos os dispositivos (escopo global no Auth).
      // Sem confirmação do servidor (503 auth_logout_unconfirmed ou rede),
      // a tela de login diz isso em vez de tratar a saída como concluída.
      let confirmed = false;
      try { confirmed = (await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })).ok; } catch { confirmed = false; }
      // Dados da aba ligados à conta (convite pendente, organização lembrada)
      // não sobrevivem à saída: outra pessoa na mesma aba começa do zero.
      try { for (const key of ['arandu.pending-invite', 'arandu-convite-equipe', 'arandu-finance-org', 'arandu-recentes', 'arandu-plano-caixa', 'arandu-alternativas', 'arandu-cenarios', 'arandu-clausula', 'arandu-qualidade', 'arandu-solicitacao', 'arandu-volta']) sessionStorage.removeItem(key); } catch { /* sem armazenamento */ }
      location.assign(confirmed ? '/login.html' : '/login.html?saida=nao-confirmada');
    });
    account.append(trigger, panel);
    actions.append(account);
  }
  bar.replaceChildren(mobileBrand, el('div', { class: 'topbar-crumbs', id: 'breadcrumbs' }), actions);
  return { searchButton, bell };
}

// ----------------------------------------------------------- faixa demo
export function renderDemoBanner(ctx) {
  if (!(__ARANDU_DEMO__ && ctx.mode === 'demo')) return;
  document.querySelector('.demo-banner')?.remove();
  const persona = ctx.persona;
  const banner = el('div', { class: 'demo-banner', role: 'region', 'aria-label': 'Ambiente demonstrativo' });
  const text = el('p', { class: 'demo-text' }, [
    icon('info', { size: 16 }), textStrong('Ambiente demonstrativo'),
    el('span', { class: 'demo-sub', text: 'Dados fictícios. Nenhuma operação financeira real será executada.' })
  ]);
  const group = el('div', { class: 'persona-switch', role: 'radiogroup', 'aria-label': 'Visualizar como' });
  group.append(el('span', { class: 'persona-label', 'aria-hidden': 'true', text: 'Visualizar como:' }));
  for (const [key, label] of [['buyer', 'Comprador'], ['approver', 'Aprovador'], ['provider', 'Provedor'], ['admin', 'Admin']]) {
    const selected = persona?.key === key;
    const option = el('button', { type: 'button', role: 'radio', class: 'persona-option', 'aria-checked': String(selected), dataset: { persona: key }, text: label });
    option.addEventListener('click', () => {
      for (const node of group.querySelectorAll('.persona-option')) node.setAttribute('aria-checked', String(node === option));
      ctx.switchPersona(key);
    });
    option.addEventListener('keydown', (event) => {
      const options = [...group.querySelectorAll('.persona-option')];
      const index = options.indexOf(option);
      if (['ArrowRight', 'ArrowDown'].includes(event.key)) { event.preventDefault(); options[(index + 1) % options.length].focus(); }
      if (['ArrowLeft', 'ArrowUp'].includes(event.key)) { event.preventDefault(); options[(index - 1 + options.length) % options.length].focus(); }
    });
    option.tabIndex = selected ? 0 : -1;
    group.append(option);
  }
  const who = el('span', { class: 'persona-who', text: persona ? `${persona.name} · ${persona.title}` : '' });
  const reset = el('button', { type: 'button', class: 'demo-reset', id: 'demo-reset' }, [icon('refresh', { size: 14 }), textSpan('Restaurar demonstração')]);
  reset.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Restaurar a demonstração?',
      description: 'Tudo o que você criou ou alterou nesta demonstração será apagado deste navegador e o conjunto fictício inicial voltará. Nenhum dado real é afetado.',
      confirmLabel: 'Restaurar dados iniciais', tone: 'danger'
    });
    if (!ok) return;
    ctx.transport.reset();
    toast('Demonstração restaurada ao estado inicial.');
    setTimeout(() => location.assign(ctx.href(homePath(persona?.audience, ctx.mode))), 400);
  });
  banner.append(text, el('div', { class: 'demo-controls' }, [group, who, reset]));
  document.body.prepend(banner);
  // Barras fixas abaixo da faixa usam a altura real dela (muda ao quebrar linha).
  const measure = () => document.documentElement.style.setProperty('--banner-h', `${banner.offsetHeight}px`);
  measure();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(banner);
}

// ------------------------------------------------------------------ busca
export function installCommandCenter(ctx, trigger) {
  if (!trigger || typeof HTMLDialogElement === 'undefined') return;
  let center = null;
  // Uma importação por página. Se o módulo falhar, o navegador guarda a falha:
  // o aviso pede para recarregar em vez de prometer uma nova tentativa no lugar.
  const open = () => (center ||= import('./command-center.js').then((m) => m.createCommandCenter(ctx, trigger)))
    .then((c) => c.open())
    .catch(() => toast('A busca não carregou (conexão instável ou nova versão publicada). Recarregue a página para usar a busca.', 'error', { action: button('Recarregar', { size: 'sm', onClick: () => location.reload() }) }));
  trigger.addEventListener('click', open);
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); open(); }
  });
}

// ----------------------------------------------------- painel de registro
const recordPanels = (ctx) => typeof HTMLDialogElement !== 'undefined' && ctx.audience === 'company' && !(__ARANDU_DEMO__ && ctx.mode === 'demo');
/** Abre o registro ao lado da tela; sem registro, sem suporte ou se o módulo não carregar, segue para a página. */
export function openRecordPanel(ctx, ref, fallback) {
  if (!ref || !recordPanels(ctx)) return fallback?.();
  return import('./views/record-panel.js').then((m) => m.openRecord(ctx, ref)).catch(() => fallback?.());
}
/** Clique simples em `a[data-record]` abre o painel; Ctrl/⌘, Shift e botão do meio seguem o link. `?painel=` reabre. */
export function installRecordPanels(ctx) {
  if (!recordPanels(ctx)) return;
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[data-record]');
    if (!link) return;
    event.preventDefault();
    openRecordPanel(ctx, link.dataset.record, () => location.assign(link.href));
  });
  const asked = new URLSearchParams(location.search).get('painel');
  if (asked) openRecordPanel(ctx, asked);
}

// ------------------------------------------------------ notificações
export const NOTIFICATION_META = Object.freeze({
  approval_requested: { label: 'Aprovação', icon: 'checkCircle', priority: 0, tone: 'warning' },
  economic_mission_proposed: { label: 'Missão econômica', icon: 'scale', priority: 0, tone: 'warning' },
  economic_mission_decided: { label: 'Missão econômica', icon: 'checkCircle', priority: 2, tone: 'info' },
  economic_mission_closed: { label: 'Missão econômica', icon: 'flag', priority: 3, tone: 'neutral' },
  policy_exception_requested: { label: 'Exceção', icon: 'alert', priority: 0, tone: 'warning' },
  policy_exception_decided: { label: 'Exceção', icon: 'checkCircle', priority: 2, tone: 'info' },
  mention: { label: 'Menção', icon: 'at', priority: 1, tone: 'accent' },
  invite_received: { label: 'Convite', icon: 'send', priority: 1, tone: 'accent' },
  approval_changes_requested: { label: 'Aprovação', icon: 'edit', priority: 1, tone: 'warning' },
  approval_rejected: { label: 'Aprovação', icon: 'x', priority: 1, tone: 'danger' },
  proposal_received: { label: 'Proposta', icon: 'inbox', priority: 2, tone: 'info' },
  proposal_revised: { label: 'Proposta', icon: 'repeat', priority: 2, tone: 'info' },
  deadline: { label: 'Prazo', icon: 'clock', priority: 2, tone: 'warning' },
  renewal_due: { label: 'Renovação', icon: 'calendar', priority: 2, tone: 'warning' },
  approval_approved: { label: 'Aprovação', icon: 'checkCircle', priority: 3, tone: 'success' },
  comment: { label: 'Comentário', icon: 'message', priority: 3, tone: 'neutral' },
  rfq_revised: { label: 'Revisão', icon: 'repeat', priority: 3, tone: 'neutral' },
  task_assigned: { label: 'Tarefa', icon: 'tasks', priority: 3, tone: 'neutral' }
});

const contractOf = (ctx, row) => (row.object_type === 'contract' ? (ctx.data?.contracts || []).find((item) => item.id === row.object_id) ?? null : null);
/** O aviso como ele vale hoje: o de renovação lê o contrato que já está na tela. */
export const currentNotice = (ctx, row) => renewalNotice(row, contractOf(ctx, row), { date: formatDate, days: daysUntil, relative: relativeDays });
// Decisão que já terminou não disputa o topo com as que ainda esperam.
export const noticePriority = (row) => (row.settled ? 8 : NOTIFICATION_META[row.event_type]?.priority ?? 9);
const proposalRfq = (ctx, id) => (ctx.data?.rfqs || []).find((rfq) => (rfq.proposals || []).some((proposal) => proposal.id === id));
/** Do que o aviso trata, pelo nome que a pessoa conhece. O texto gravado é genérico; o nome sai do que ela já pode ler nesta sessão. */
export function notificationSubject(ctx, row) {
  if (row.subject) return row.subject;
  if (row.object_type === 'rfq') return (ctx.data?.rfqs || []).find((rfq) => rfq.id === row.object_id)?.title || null;
  if (row.object_type === 'proposal') {
    const rfq = proposalRfq(ctx, row.object_id);
    return rfq ? `${rfq.proposals.find((proposal) => proposal.id === row.object_id).provider_name} · ${rfq.title}` : null;
  }
  return row.object_type === 'contract' ? contractName(ctx, row) : null;
}
function contractName(ctx, row) {
  const contract = contractOf(ctx, row);
  return contract ? [contract.provider_name, contract.title || productLabel(contract.product, { short: true })].filter(Boolean).join(' · ') || null : null;
}
// Com o nome à vista, "Abra o processo para ver os detalhes" não informa nada: o aviso inteiro já é o link.
const usefulBody = (body) => String(body || '').split(/(?<=\.)\s+/).filter((sentence) => !/^(Abra |Há uma atualização no processo|Há um comentário para revisar)/.test(sentence)).join(' ');
export function notificationHref(ctx, row) {
  if (ctx.audience === 'provider') {
    if (row.object_type === 'invite') return ctx.href('/provider/index.html#convites');
    if (row.object_type === 'rfq') return ctx.href(`/provider/rfqs.html#rfq-${row.object_id}`);
    return ctx.href('/provider/index.html');
  }
  if (row.href?.startsWith('/finance/')) return ctx.href(row.href);
  const id = encodeURIComponent(row.object_id);
  if (row.object_type === 'rfq') {
    const tab = { approval_requested: 'aprovacoes', approval_approved: 'decisao', approval_rejected: 'aprovacoes', approval_changes_requested: 'aprovacoes',
      policy_exception_requested: 'aprovacoes', policy_exception_decided: 'aprovacoes', mention: 'atividade', comment: 'atividade', proposal_received: 'propostas', proposal_revised: 'propostas' }[row.event_type];
    return ctx.href(`/finance/rfq.html?id=${id}${tab ? `#${tab}` : ''}`);
  }
  if (row.object_type === 'proposal') {
    const rfq = proposalRfq(ctx, row.object_id);
    return rfq ? ctx.href(`/finance/rfq.html?id=${encodeURIComponent(rfq.id)}#${['mention', 'comment'].includes(row.event_type) ? 'atividade' : 'propostas'}`) : ctx.href('/finance/proposals.html');
  }
  if (row.object_type === 'contract') return ctx.href(`/finance/contracts.html?abrir=contrato#contract-${id}`);
  if (row.object_type === 'task') return ctx.href(`/finance/tasks.html#task-${id}`);
  if (row.object_type === 'economic_mission') return ctx.href(`/finance/missions.html?missao=${id}`);
  return ctx.href('/finance/notifications.html');
}

function noticeBody(ctx, row) {
  const subject = notificationSubject(ctx, row);
  // O texto gravado pedia uma decisão que já não espera ninguém: o aviso diz como ela terminou.
  const asked = ['approval_requested', 'economic_mission_proposed'].includes(row.event_type) ? 'Não espera mais decisão.' : 'Já resolvido.';
  // Aviso de prazo: o registro de que ele trata, com o contrato e a data, no lugar do texto igual para todos.
  const due = row.due_on ? [contractName(ctx, row), `${row.due_label || 'Prazo'}: ${formatDate(row.due_on)}, ${relativeDays(row.due_on)}`].filter(Boolean).join(' · ') : null;
  // Vários avisos da mesma solicitação têm o mesmo título: a instituição e a versão, ou o começo do comentário, dizem qual é qual.
  const provider = row.proposal_id && (ctx.data?.rfqs || []).flatMap((rfq) => rfq.proposals || []).find((proposal) => proposal.id === row.proposal_id)?.provider_name;
  const which = row.excerpt ? `“${row.excerpt}”` : provider ? [provider, row.proposal_version && `versão ${row.proposal_version}`].filter(Boolean).join(' · ') : null;
  const body = row.settled ? [`${asked} ${row.settled}.`, due && contractName(ctx, row)].filter(Boolean).join(' ') : due ?? which ?? (subject ? usefulBody(row.body) : row.body);
  return [subject && el('span', { class: 'notice-subject', text: subject }), body && el('span', { class: 'notice-body', text: body })].filter(Boolean);
}
export function notificationItem(ctx, row, { onOpen = null } = {}) {
  const known = NOTIFICATION_META[row.event_type] || { label: 'Aviso', icon: 'bell', tone: 'neutral' };
  const meta = row.settled ? { ...known, icon: 'checkCircle', tone: 'neutral' } : known;
  const link = el('a', { class: `notice${row.read_at ? '' : ' unread'}`, href: notificationHref(ctx, row), dataset: { id: row.id } }, [
    el('span', { class: `notice-icon tone-${meta.tone}` }, icon(meta.icon, { size: 16 })),
    el('span', { class: 'notice-text' }, [
      el('span', { class: 'notice-title' }, [row.read_at ? null : el('span', { class: 'sr-only', text: 'Não lida: ' }), row.title]),
      ...noticeBody(ctx, row),
      el('span', { class: 'notice-meta', text: `${meta.label} · ${timeAgo(row.created_at)}` })
    ]),
    row.read_at ? null : el('span', { class: 'unread-dot', 'aria-hidden': 'true' })
  ]);
  link.addEventListener('click', (event) => {
    if (row.read_at) return;
    event.preventDefault();
    const destination = link.href;
    ctx.send('notifications', { organization_id: ctx.organization.id, ids: [row.id] }, 'PATCH')
      .catch(() => {}).finally(() => { onOpen?.(); location.assign(destination); });
  });
  return link;
}

export function installNotificationCenter(ctx, bell) {
  if (!bell) return;
  const badge = bell.querySelector('.bell-badge');
  const panel = el('div', { class: 'notification-panel', id: 'notification-center', role: 'dialog', 'aria-label': 'Notificações', hidden: true });
  const list = el('div', { class: 'notification-list', 'aria-live': 'polite' });
  const filter = el('div', { class: 'segmented', role: 'group', 'aria-label': 'Filtrar notificações' });
  let onlyUnread = true;
  const unreadButton = el('button', { type: 'button', class: 'segment', 'aria-pressed': 'true', text: 'Não lidas' });
  const allButton = el('button', { type: 'button', class: 'segment', 'aria-pressed': 'false', text: 'Todas' });
  filter.append(unreadButton, allButton);
  const markAll = button('Marcar todas como lidas', { variant: 'ghost', size: 'sm', iconName: 'check' });
  let rows = [];
  const draw = () => {
    list.replaceChildren();
    const visible = rows.filter((row) => !onlyUnread || !row.read_at).map((row) => currentNotice(ctx, row))
      .sort((a, b) => (a.read_at ? 1 : 0) - (b.read_at ? 1 : 0)
        || noticePriority(a) - noticePriority(b)
        || String(b.created_at).localeCompare(String(a.created_at)));
    for (const row of visible.slice(0, 12)) list.append(notificationItem(ctx, row));
    if (!visible.length) list.append(el('div', { class: 'notification-empty' }, [icon('checkCircle', { size: 20 }), el('p', { text: onlyUnread ? 'Nada novo. Você está em dia.' : 'Nenhuma notificação por enquanto.' })]));
    const unread = rows.filter((row) => !row.read_at).length;
    badge.hidden = !unread;
    badge.textContent = unread > 9 ? '9+' : String(unread);
    bell.setAttribute('aria-label', unread ? `Notificações, ${unread} não lidas` : 'Notificações');
    markAll.disabled = !unread;
  };
  const refresh = async () => {
    try {
      const result = await ctx.api(`notifications?organization_id=${ctx.orgId}`);
      rows = result.rows || [];
      draw();
    } catch (error) {
      list.replaceChildren(el('p', { class: 'muted pad', text: `Não foi possível carregar notificações: ${error.message}` }));
      // Sino sem número diria "nada novo". Com avisos já lidos antes, o número anterior continua.
      if (!rows.length && !notHere(error) && ![403, 404].includes(error.status)) {
        badge.hidden = false;
        badge.textContent = '!';
        bell.setAttribute('aria-label', 'Notificações: não carregaram agora');
      }
    }
  };
  unreadButton.addEventListener('click', () => { onlyUnread = true; unreadButton.setAttribute('aria-pressed', 'true'); allButton.setAttribute('aria-pressed', 'false'); draw(); });
  allButton.addEventListener('click', () => { onlyUnread = false; allButton.setAttribute('aria-pressed', 'true'); unreadButton.setAttribute('aria-pressed', 'false'); draw(); });
  markAll.addEventListener('click', async () => {
    markAll.disabled = true;
    try {
      await ctx.send('notifications', { organization_id: ctx.organization.id }, 'PATCH');
      rows = rows.map((row) => ({ ...row, read_at: row.read_at || new Date().toISOString() }));
      draw();
      toast('Notificações marcadas como lidas.');
    } catch (error) { toastError(error); markAll.disabled = false; }
  });
  panel.append(
    el('div', { class: 'notification-head' }, [el('h2', { class: 'notification-title', text: 'Notificações' }), filter]),
    list,
    el('div', { class: 'notification-foot' }, [markAll,
      el('a', { class: 'btn btn-ghost btn-sm', href: ctx.href(ctx.audience === 'provider' ? '/provider/index.html' : '/finance/notifications.html') }, [textSpan('Ver todas')]),
      ctx.audience === 'company' ? el('a', { class: 'btn btn-ghost btn-sm', href: ctx.href('/finance/settings.html#notificacoes') }, [icon('settings'), textSpan('Preferências')]) : null])
  );
  const close = () => { panel.hidden = true; bell.setAttribute('aria-expanded', 'false'); };
  bell.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    bell.setAttribute('aria-expanded', String(open));
    if (open) { refresh(); panel.querySelector('.segment')?.focus(); }
  });
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { close(); bell.focus(); } });
  document.addEventListener('click', (event) => { if (!panel.hidden && !panel.contains(event.target) && !bell.contains(event.target)) close(); });
  bell.parentElement.append(panel);
  refresh();
  return { refresh };
}

// ------------------------------------------------------- conexão
// Aviso persistente quando a rede cai: escrita já é recusada antes de sair
// (ctx.api), mas a pessoa precisa saber ANTES de preencher e enviar. Ao voltar,
// nada é recarregado sozinho (formulário em edição não se perde): a pessoa
// escolhe atualizar os dados. Só no portal real; o sandbox não depende de rede.
export function installConnectivityNotice(ctx, { onRefresh } = {}) {
  if (ctx.mode !== 'real' || installConnectivityNotice.installed) return;
  installConnectivityNotice.installed = true;
  let node = null;
  const clear = () => { node?.remove(); node = null; };
  const show = (online) => {
    clear();
    node = el('div', { class: `connectivity-notice callout compact ${online ? 'callout-info' : 'callout-warning'}`, id: 'connectivity-notice', role: 'status', 'aria-live': 'polite' }, [
      icon(online ? 'refresh' : 'alert', { size: 14 }),
      el('span', { text: online
        ? 'Conexão restabelecida. Os dados desta tela podem estar desatualizados.'
        : 'Sem conexão. Você pode continuar lendo; nada será enviado até a rede voltar.' }),
      online ? button('Atualizar dados', { size: 'sm', onClick: () => { clear(); onRefresh?.(); } }) : null,
      online ? iconButton('x', 'Fechar aviso', { onClick: clear }) : null
    ].filter(Boolean));
    document.body.append(node);
  };
  window.addEventListener('offline', () => show(false));
  window.addEventListener('online', () => show(true));
  if (!navigator.onLine) show(false);
}
