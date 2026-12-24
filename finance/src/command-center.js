// Busca e ações do espaço (Ctrl/⌘+K): páginas, ações, registros e o que foi aberto há pouco. Carregada na primeira
// abertura; o atalho e o botão ficam no shell (installCommandCenter), então nenhuma rota baixa isto ao abrir.
import { el, icon, productLabel, RFQ_STATUS, formatDate } from './core.js';
import { GROUPS, KIND_LABELS, RECENT_KEY, commandItemsFor, commandList, matchRank, pushRecent, readRecent } from '../../lib/finance/workspace-search.mjs';
import { MISSION_STATE } from '../../lib/finance/mission-state.mjs';
import { stateLabel } from '../../lib/finance/economic-investigation-copy.mjs';
import { SEARCH_RECORDS, recordRef, refFromHref } from '../../lib/finance/record-links.mjs';
import { openRecordPanel, readableDetail } from './shell.js';

const KIND_ICONS = { rfq: 'file', proposal: 'inbox', provider: 'building', contract: 'briefcase', task: 'tasks', implementation: 'tasks', covenant: 'calendar', performance: 'scale', spend: 'layers',
  facility: 'layers', entity: 'building', investigation: 'file', mission: 'flag', document: 'file', page: 'arrowRight', action: 'plus' };
const GROUP_LABEL = Object.fromEntries(GROUPS);
const FACILITY_STATUS = { prospective: 'Prevista', matured: 'Encerrada', cancelled: 'Cancelada' };

// A busca do servidor devolve, para alguns tipos, só a página da lista
// (contratos, instituições, tarefas). Cada linha traz o id do registro: com ele
// a busca abre o próprio objeto pelas rotas que já existem. Só substitui o link
// genérico; um link específico vindo do servidor é mantido.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_PAGES = { contract: '/finance/contracts.html', provider: '/finance/providers.html', task: '/finance/dashboard.html' };
export function recordHref(kind, id, href) {
  // Resultado de proposta: abre a solicitação já na aba de propostas.
  if (kind === 'proposal' && /^\/finance\/rfq\.html\?id=[^#]+$/.test(href || '')) return `${href}#propostas`;
  if (!UUID.test(String(id || ''))) return href;
  if (href === LIST_PAGES[kind] || !href) {
    if (kind === 'contract') return `/finance/contracts.html?abrir=contrato#contract-${id}`;
    if (kind === 'provider') return `/finance/providers.html?provider_id=${id}`;
    if (kind === 'task') return `/finance/tasks.html#task-${id}`;
  }
  return href;
}

/** Situação e contexto em texto; código que a tela não conhece não aparece. */
function detailOf(row) {
  const state = row.kind === 'mission' ? MISSION_STATE[row.status]?.label : row.kind === 'investigation' ? stateLabel(row.status)[0] : row.kind === 'facility' ? FACILITY_STATUS[row.status] : null;
  const base = readableDetail(row.detail);
  return [state, row.kind === 'contract' && row.provider && !row.title.includes(row.provider) ? row.provider : null, base && ['mission', 'investigation'].includes(row.kind) ? `corte em ${base}` : row.kind === 'contract' && base ? `até ${base}` : base].filter(Boolean).join(' · ');
}

// Registros que a tela já carregou: respondem na hora, antes do servidor.
function loadedRecords(ctx) {
  const data = ctx.data || {}, rows = [];
  for (const rfq of data.rfqs || []) {
    rows.push({ kind: 'rfq', id: rfq.id, title: rfq.title, detail: `${productLabel(rfq.product, { short: true })} · ${RFQ_STATUS[rfq.status]?.label || rfq.status}`, path: `/finance/rfq.html?id=${encodeURIComponent(rfq.id)}` });
    for (const proposal of rfq.proposals || []) rows.push({ kind: 'proposal', id: proposal.id, title: proposal.provider_name, detail: rfq.title, path: `/finance/rfq.html?id=${encodeURIComponent(rfq.id)}#propostas` });
  }
  for (const provider of data.providers || []) rows.push({ kind: 'provider', id: provider.id, title: provider.name, detail: provider.region || '', path: `/finance/providers.html?provider_id=${encodeURIComponent(provider.id)}` });
  for (const contract of data.contracts || []) rows.push({ kind: 'contract', id: contract.id, title: contract.title || contract.provider_name || 'Contrato', detail: `${productLabel(contract.product, { short: true })}${contract.ends_on ? ` · até ${formatDate(contract.ends_on)}` : ''}`, path: `/finance/contracts.html?abrir=contrato#contract-${contract.id}` });
  for (const task of data.tasks || []) rows.push({ kind: 'task', id: task.id, title: task.title, detail: task.due_on ? `prazo ${formatDate(task.due_on)}` : '', path: `/finance/tasks.html#task-${task.id}` });
  return rows;
}

export function createCommandCenter(ctx, trigger) {
  const dialog = el('dialog', { id: 'command-center', class: 'command-dialog', 'aria-label': 'Buscar no espaço da empresa' });
  const input = el('input', { id: 'command-query', type: 'search', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'command-results', 'aria-autocomplete': 'list',
    autocomplete: 'off', spellcheck: 'false', placeholder: 'Buscar operação, contrato, investigação ou digitar uma ação', 'aria-label': 'Buscar no espaço da empresa' });
  const results = el('div', { id: 'command-results', role: 'listbox', class: 'command-results', 'aria-label': 'Resultados' });
  const status = el('p', { class: 'command-status', role: 'status', 'aria-live': 'polite' });
  const items = commandItemsFor({ audience: ctx.audience, mode: ctx.mode, can: ctx.can });
  const loaded = loadedRecords(ctx);
  const recentRows = () => { try { return readRecent(sessionStorage.getItem(RECENT_KEY), ctx.organization?.id); } catch { return []; } };
  const remember = (row) => { try { sessionStorage.setItem(RECENT_KEY, JSON.stringify({ org: ctx.organization?.id, rows: pushRecent(recentRows(), row) })); } catch { /* segue sem memória */ } };
  let options = [];
  let active = -1;
  let timer;
  let sequence = 0;

  const setActive = (index, { scroll = true } = {}) => {
    active = options.length ? (index + options.length) % options.length : -1;
    options.forEach(({ node }, position) => node.setAttribute('aria-selected', String(position === active)));
    if (active >= 0) { input.setAttribute('aria-activedescendant', options[active].node.id); if (scroll) options[active].node.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  };
  const go = (row, newTab = false) => {
    remember(row);
    if (newTab) { window.open(ctx.href(row.path), '_blank', 'noopener'); return; }
    dialog.close();
    // Registro abre ao lado, sem trocar de tela; página e ação levam até ela.
    openRecordPanel(ctx, row.record ?? refFromHref(row.path), () => location.assign(ctx.href(row.path)));
  };
  const render = (rows, note = '') => {
    options = [];
    const groups = [];
    for (const row of rows) {
      if (groups.at(-1)?.key !== row.group) groups.push({ key: row.group, rows: [] });
      groups.at(-1).rows.push(row);
    }
    results.replaceChildren(...groups.map((group) => {
      const headingId = `command-group-${group.key}`;
      return el('div', { role: 'group', 'aria-labelledby': headingId }, [
        el('div', { id: headingId, class: 'command-group', text: GROUP_LABEL[group.key] || KIND_LABELS[group.key] || 'Outros' }),
        ...group.rows.map((row) => {
          const node = el('div', { role: 'option', id: `command-option-${options.length}`, class: 'command-option', 'aria-selected': 'false', dataset: { href: ctx.href(row.path) } }, [
            el('span', { class: 'command-icon', 'aria-hidden': 'true' }, icon(row.icon || KIND_ICONS[row.kind] || 'arrowRight', { size: 16 })),
            el('span', { class: 'command-title', text: row.title }),
            row.detail ? el('span', { class: 'command-detail', text: row.detail }) : null]);
          node.addEventListener('click', (event) => go(row, event.ctrlKey || event.metaKey));
          const position = options.length;
          node.addEventListener('mousemove', () => { if (active !== position) setActive(position, { scroll: false }); });
          options.push({ node, row });
          return node;
        })]);
    }));
    status.textContent = note || (rows.length ? (input.value.trim() ? (rows.length === 1 ? '1 resultado.' : `${rows.length} resultados.`) : '') : 'Nenhum resultado nesta organização. Tente outro termo.');
    setActive(0);
    results.scrollTop = 0;
  };
  const draw = () => {
    clearTimeout(timer);
    const term = input.value.trim();
    const current = ++sequence;
    const local = loaded.map((row) => ({ row, rank: term ? matchRank(row, term) : null })).filter(({ rank }) => rank !== null).sort((a, b) => a.rank - b.rank).slice(0, 12).map(({ row }) => row);
    const list = (records) => commandList({ term, items, recent: recentRows(), records });
    const first = list(local);
    // Com menos de 2 letras a busca é só no que já está carregado: não diz "nada nesta organização".
    if (term.length < 2) { render(first, term && !local.length ? 'Digite ao menos 2 letras para buscar em toda a organização.' : ''); return; }
    if (ctx.audience === 'provider') { render(first); return; }
    render(first, 'Buscando…');
    timer = setTimeout(async () => {
      try {
        const response = await ctx.api(`search?organization_id=${ctx.orgId}&q=${encodeURIComponent(term)}`);
        if (current !== sequence || !dialog.open) return;
        const seen = new Set();
        const records = (response.rows || []).map((row) => ({ kind: row.kind, title: row.title, detail: detailOf(row), path: recordHref(row.kind, row.id, row.href), record: recordRef(row.stored ? 'documento' : SEARCH_RECORDS[row.kind], row.id) }))
          .filter((row) => { const key = `${row.kind}:${row.title}:${row.path}`; if (seen.has(key)) return false; seen.add(key); return true; });
        const missing = (response.unavailable || []).map((kind) => GROUP_LABEL[kind]).filter(Boolean);
        const notes = [
          // O servidor limita a página; com mais, a lista não é exaustiva e diz isso.
          response.has_more ? `${records.length} resultados exibidos; há outros para este termo. Refine a busca para encontrá-los.` : '',
          missing.length ? `Não lidos agora: ${missing.join(', ')}.` : ''].filter(Boolean).join(' ');
        // A escolha feita com as setas enquanto a resposta chegava não muda de lugar.
        const kept = active > 0 ? options[active].row.path : null;
        render(list(records), notes);
        const again = kept ? options.findIndex(({ row }) => row.path === kept) : -1;
        if (again > 0) setActive(again);
      } catch {
        if (current === sequence) render(first, 'A busca completa está indisponível; mostrando resultados já carregados.');
      }
    }, 180);
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(active + 1); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActive(active - 1); }
    if (event.key === 'Enter' && active >= 0) { event.preventDefault(); go(options[active].row, event.ctrlKey || event.metaKey); }
  });
  dialog.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); dialog.close(); } });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => trigger.focus());
  const hint = (key, text) => el('span', {}, [el('kbd', { class: 'kbd', text: key }), ` ${text}`]);
  dialog.append(el('div', { class: 'command-input' }, [icon('search', { size: 18 }), input]), results, status,
    el('p', { class: 'command-foot' }, [hint('↑↓', 'escolher'), hint('Enter', 'abrir'), hint('Ctrl Enter', 'abrir em outra aba'), hint('Esc', 'fechar')]));
  document.body.append(dialog);
  const open = () => { if (dialog.open) return; input.value = ''; draw(); dialog.showModal(); input.focus(); };
  return { open };
}
