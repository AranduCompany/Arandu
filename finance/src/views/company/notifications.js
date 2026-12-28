// Notificações do usuário.
// Extraído de company.js (v7.0): uma capability por módulo e rota.

import { el, daysUntil } from '../../core.js';
import { button, linkButton, emptyState, errorState, loading, toast, toastError } from '../../ui.js';
import { currentNotice, noticePriority, notificationItem } from '../../shell.js';

// Todo aviso que a página mostra tem um tipo para filtrar.
const TYPES = [['approval', 'Aprovações'], ['economic_mission', 'Missões econômicas'], ['policy_exception', 'Exceções à política'], ['proposal', 'Propostas'], ['mention', 'Menções e comentários'],
  ['renewal_due', 'Renovações'], ['deadline', 'Prazos'], ['task', 'Tarefas']];
const ofType = (row, type) => !type || row.event_type.startsWith(type) || (type === 'mention' && row.event_type === 'comment');

export async function notifications(ctx) {
  ctx.header({ title: 'Notificações', subtitle: 'Aprovações, propostas, menções, prazos e renovações — o que é prioritário vem primeiro.',
    actions: [linkButton('Preferências', ctx.href('/finance/settings.html#notificacoes'), { iconName: 'settings' })] });
  const box = el('div', { class: 'card card-flush' }, loading());
  const markAll = button('Marcar todas como lidas', { size: 'sm', iconName: 'check' });
  const filter = el('select', { class: 'input', 'aria-label': 'Filtrar por tipo' });
  filter.add(new Option('Todos os tipos', ''));
  for (const [value, label] of TYPES) filter.add(new Option(label, value));
  let rows = [], older = false;
  const next = button('Ver avisos mais antigos', { size: 'sm', onClick: () => more() });
  const draw = () => {
    const visible = rows.filter((row) => ofType(row, filter.value)).map((row) => currentNotice(ctx, row));
    const groups = new Map();
    for (const row of visible) {
      const key = daysUntil(row.created_at) === 0 ? 'Hoje' : daysUntil(row.created_at) === -1 ? 'Ontem' : daysUntil(row.created_at) >= -7 ? 'Nesta semana' : 'Anteriores';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    box.replaceChildren();
    for (const [label, items] of groups) box.append(el('section', { class: 'notice-group' }, [el('h2', { class: 'notice-group-title', text: label }), el('div', { class: 'notification-list' }, [...items].sort((a, b) => noticePriority(a) - noticePriority(b)).map((row) => notificationItem(ctx, row)))]));
    if (!visible.length) box.append(filter.value && rows.length ? emptyState({ title: older ? 'Nenhum aviso deste tipo entre os mais recentes' : 'Nenhum aviso deste tipo', text: older ? 'Pode haver algum entre os mais antigos.' : 'Escolha outro tipo para ver os demais.', iconName: 'bell' }) : emptyState({ title: 'Nenhuma notificação', text: 'Você será avisado sobre aprovações, propostas, menções, prazos e renovações.', iconName: 'bell' }));
    // O servidor manda uma página por vez: sem este botão, a lista terminava calada.
    if (older && rows.length <= 1000) box.append(el('div', { class: 'form-actions pad' }, next));
    markAll.disabled = !rows.some((row) => !row.read_at);
  };
  const load = async () => {
    try { const page = await ctx.api(`notifications?organization_id=${ctx.orgId}`); rows = page.rows || []; older = Boolean(page.has_more); draw(); }
    catch (error) { box.replaceChildren(errorState({ error, onRetry: load })); }
  };
  const more = async () => {
    next.disabled = true;
    try {
      const page = await ctx.api(`notifications?organization_id=${ctx.orgId}&offset=${rows.length}`), known = new Set(rows.map((row) => row.id));
      // Aviso novo no meio empurra a página: o que já está na lista não se repete.
      rows = [...rows, ...(page.rows || []).filter((row) => !known.has(row.id))];
      older = Boolean(page.has_more);
      draw();
    } catch (error) { toastError(error); }
    next.disabled = false;
  };
  filter.addEventListener('change', draw);
  markAll.addEventListener('click', async () => {
    try { await ctx.send('notifications', { organization_id: ctx.organization.id }, 'PATCH'); toast('Todas marcadas como lidas.'); await load(); ctx.refreshBell?.(); }
    catch (error) { toastError(error); }
  });
  load();
  return el('div', { class: 'stack' }, [el('div', { class: 'toolbar' }, [filter, el('span', { class: 'spacer' }), markAll]), box]);
}

// ---------------------------------------------------------- configurações
