// Calendário financeiro (ARA-51): a régua mostra quanto principal vence em cada mês e serve de seletor; a agenda lista o que
// tem data, com o registro abrindo ao lado. Conteúdo e somas vêm de economic-twin/calendar e lib/finance/financial-calendar.mjs.
import { el, formatDate, icon, moneyIn, plural, textSpan } from '../core.js';
import { button, card, errorState, field, linkButton, loading, mutedText, tag } from '../ui.js';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { economicEntitySelect, entitiesGate, loadEntities } from './entities.js';
import { outsideDebtNote } from './shared/group-level.js';
import { unreadNote } from './shared/unread-note.js';
import { CALENDAR_KINDS, KIND_TEXT, calendarIcs, calendarLeft, monthRuler, principalTotals } from '../../../lib/finance/financial-calendar.mjs';
import { leftCountLine, leftKind } from '../../../lib/finance/maturity-only.mjs';

const GROUP = 'grupo';
const PERIODS = [[3, '3 meses'], [6, '6 meses'], [12, '12 meses'], [24, '24 meses']];
const SHOWN = 12;
const soft = (text) => mutedText(text, 'span');
const at = (month) => new Date(`${month}-01T12:00:00Z`);
const monthName = (month) => at(month).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthShort = (month) => at(month).toLocaleDateString('pt-BR', { month: 'short', timeZone: 'UTC' }).replace('.', '');
const weekday = (on) => new Date(`${on}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
/** Em que dias caem os prazos recolhidos. */
const span = (rows) => { const [first, last] = [rows[0], rows.at(-1)].map((i) => Number(i.on.slice(8))); return first === last ? `dia ${first}` : `dias ${first} a ${last}`; };
const money = (rows) => rows.map((t) => moneyIn(t.amount, t.currency)).join(' e ');
const percent = (bps) => `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%`;
// Rótulo curto da barra; o valor inteiro está no nome do botão e no cabeçalho do mês.
const compact = (amount) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumSignificantDigits: 3 }).format(Number(amount));

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const link = el('a', { href: url, download: name });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Régua: um botão por mês. A barra compara meses da mesma moeda; o texto do botão diz tudo que a barra mostra. */
function ruler(calendar, items, { currency, month, onPick }) {
  const rows = monthRuler(calendar, items);
  const amount = (row) => Number(row.totals.find((t) => t.currency === currency)?.amount ?? 0);
  const top = Math.max(...rows.map(amount), 0);
  return el('div', { class: 'cal-ruler', role: 'group', 'aria-label': 'Escolher o mês', 'data-months': String(rows.length) }, rows.map((row, index) => {
    const value = amount(row);
    const own = row.totals.find((t) => t.currency === currency);
    const label = `${monthName(row.month)}: ${own ? `${moneyIn(own.amount, currency)} de principal` : 'sem principal registrado'}, ${plural(row.count, 'item', 'itens')}`;
    return el('button', { type: 'button', class: 'cal-month', 'data-month': row.month, 'aria-pressed': String(month === row.month), 'aria-label': label, disabled: row.count ? null : 'disabled', onclick: () => onPick(row.month) }, [
      el('span', { class: 'cal-value', text: own ? compact(own.amount) : '' }),
      el('span', { class: 'cal-track' }, el('span', { class: 'cal-bar', style: `height:${top && value ? Math.max(3, (value / top) * 100) : 0}%` })),
      el('span', { class: 'cal-name', text: monthShort(row.month) }), el('span', { class: 'cal-year', text: index === 0 || row.month.endsWith('-01') ? row.month.slice(0, 4) : '' }),
      el('span', { class: 'cal-count', text: row.count ? String(row.count) : '' })
    ]);
  }));
}

function itemRow(ctx, item) {
  const record = item.record ? { 'data-record': item.record, 'aria-haspopup': 'dialog' } : {};
  return el('li', { class: 'agenda-row cal-row', 'data-kind': item.kind }, [
    el('time', { class: 'agenda-date', datetime: item.on }, [el('strong', { text: item.on.slice(8) }), textSpan(item.overdue ? monthShort(item.on.slice(0, 7)) : weekday(item.on))]),
    el('div', { class: 'agenda-main' }, [el('a', { href: ctx.href(item.href), ...record, text: item.title }),
      soft([KIND_TEXT[item.kind], item.entity, item.note, item.overdue ? `desde ${formatDate(item.on)}` : null].filter(Boolean).join(' · '))]),
    item.amount ? el('strong', { class: 'agenda-amount', text: moneyIn(item.amount, item.currency) }) : null
  ].filter(Boolean));
}

function rowsOf(ctx, items) {
  let shown = SHOWN;
  const list = el('ul', { class: 'agenda', role: 'list' });
  const more = button('', { size: 'sm', variant: 'ghost', onClick: () => { shown = items.length; draw(); } });
  function draw() {
    list.replaceChildren(...items.slice(0, shown).map((i) => itemRow(ctx, i)));
    more.hidden = items.length <= shown;
    if (!more.hidden) more.querySelector('.btn-label').textContent = `Ver mais ${items.length - shown}`;
  }
  draw();
  return [list, more];
}

/** Um mês. Compromissos da empresa primeiro; prazos da equipe ficam a um clique quando dividem o mês com eles. */
function group(ctx, title, items, { tone = null, total = true } = {}) {
  const team = items.filter((i) => i.group === 'work');
  const main = team.length > 2 && team.length < items.length ? items.filter((i) => i.group !== 'work') : items;
  const totals = total ? money(principalTotals(items)) : '';
  return el('section', { class: 'cal-group', 'aria-label': title }, [
    el('div', { class: 'cal-group-head' }, [el('h3', {}, tone ? [tag(title, tone)] : [textSpan(title)]), soft([plural(items.length, 'item', 'itens'), totals ? `${totals} de principal` : null].filter(Boolean).join(' · '))]), ...rowsOf(ctx, main),
    main === items ? null : el('details', { class: 'cal-team' }, [el('summary', {}, [icon('chevronRight', { size: 14 }), textSpan(plural(team.length, 'prazo da equipe', 'prazos da equipe')), soft(span(team))]), ...rowsOf(ctx, team)])
  ].filter(Boolean));
}

/** Ao lado da agenda: o tamanho do período, onde ele se concentra e o que não coube nele. */
function sidePanel(ctx, calendar, entity) {
  const live = calendar.items.filter((i) => !i.overdue);
  const totals = principalTotals(live);
  const rows = monthRuler(calendar);
  const peak = (currency) => rows.map((r) => ({ month: r.month, ...(r.totals.find((t) => t.currency === currency) ?? { share_bps: null, amount: null }) })).filter((r) => r.share_bps !== null).sort((a, b) => b.share_bps - a.share_bps)[0];
  const undated = Object.entries(calendar.undated), left = calendarLeft(calendar), partial = leftCountLine(left, calendar.unscheduled?.length ?? 0);
  const block = (title, children) => el('section', { class: 'rail-block' }, [el('div', { class: 'rail-head' }, el('h2', { text: title })), ...children.filter(Boolean)]);
  return el('aside', { class: 'eco-rail cal-side', 'aria-label': 'Resumo do período' }, [
    block('Principal no período', [
      ...totals.map((t) => { const p = peak(t.currency); return el('p', { class: 'cal-total' }, [el('strong', { text: moneyIn(t.amount, t.currency) }), p ? soft(p.share_bps === 10000 ? `Tudo em ${monthName(p.month)}` : `Maior mês: ${monthName(p.month)}, ${percent(p.share_bps)}`) : null].filter(Boolean)); }),
      partial && (totals.length || !left.length) ? mutedText(`Total parcial: ${partial}.`) : null,
      totals.length ? mutedText('Só principal registrado. Juros dependem de cenário.') : mutedText(calendar.unread.includes('dívida') ? 'A dívida não pôde ser lida agora.' : left.length ? `Não dá para dizer quanto vence no período: ${partial}.` : 'Nenhum principal registrado no período.'),
      entity ? linkButton('Simular o saldo de caixa', ctx.href(`/finance/economic-impact.html?entidade=${encodeURIComponent(entity)}&cenario=liquidity`), { size: 'sm', variant: 'secondary' }) : null
    ]),
    calendar.unscheduled?.length ? block('Sem cronograma', [
      mutedText('Só o vencimento final é conhecido. Parcela que vença antes dele não está no calendário.'),
      calendar.unscheduled.length > 1 && ctx.can('edit_profile') ? linkButton('Registrar todos de uma vez', ctx.href(portfolioHref(entity, 'registrar-cronogramas')), { size: 'sm' }) : null,
      el('ul', { class: 'cal-outside', role: 'list' }, calendar.unscheduled.slice(0, 6).map((o) => el('li', {}, [
        el('a', { href: ctx.href(`/finance/portfolio.html#facility-${o.facility_id}`), 'data-record': o.record, 'aria-haspopup': 'dialog', text: o.operation }),
        soft(`${moneyIn(o.amount, o.currency)}, vence em ${formatDate(o.maturity_on)}`),
        ctx.can('edit_profile') ? linkButton('Registrar cronograma', ctx.href(`/finance/portfolio.html?acao=registrar-cronograma#facility-${o.facility_id}`), { size: 'sm', variant: 'secondary', attrs: { 'aria-label': `Registrar cronograma: ${o.operation}` } }) : null
      ].filter(Boolean)))),
      calendar.unscheduled.length > 6 ? mutedText(`E mais ${plural(calendar.unscheduled.length - 6, 'operação', 'operações')}.`) : null
    ]) : null,
    calendar.outside.length || undated.length ? block('Fora do calendário', [
      calendar.outside.length ? el('ul', { class: 'cal-outside', role: 'list' }, calendar.outside.slice(0, 6).map((o) => el('li', {}, [
        o.record ? el('a', { href: ctx.href(`/finance/portfolio.html#facility-${o.record.split(':')[1]}`), 'data-record': o.record, 'aria-haspopup': 'dialog', text: o.operation }) : textSpan(o.operation),
        soft([o.amount ? moneyIn(o.amount, o.currency) : null, o.reason].filter(Boolean).join(': '))]))) : null,
      calendar.outside.length > 6 ? mutedText(`E mais ${plural(calendar.outside.length - 6, 'operação', 'operações')}.`) : null,
      ctx.can('edit_profile') && calendar.outside.some((o) => leftKind(o.reason) === 'stale') ? linkButton('Atualizar saldos', ctx.href(portfolioHref(entity, 'atualizar-saldos')), { size: 'sm' }) : null,
      undated.length ? mutedText(`Sem data registrada: ${undated.map(([kind, n]) => `${KIND_TEXT[kind].toLowerCase()} (${n})`).join(', ')}.`) : null
    ]) : null
  ].filter(Boolean));
}

export async function financialCalendarPage(ctx) {
  ctx.header({ title: 'Calendário financeiro', subtitle: 'Parcelas, vencimentos, covenants, contratos e prazos da equipe na mesma linha do tempo.' });
  const entities = await loadEntities(ctx);
  const root = el('div', { class: 'stack cal-view' });
  if (!entities.available || !entities.rows.length) {
    root.append(entitiesGate(ctx, entities, { iconName: 'calendar', text: 'O calendário reúne os registros das entidades liberadas para a sua conta.' }));
    return root;
  }
  const params = new URLSearchParams(location.search);
  const scope = economicEntitySelect(entities, { name: 'entidade', group: { value: GROUP, label: 'Grupo: todas as entidades que você pode ler' } });
  const period = el('select', { class: 'input', name: 'periodo' }, PERIODS.map(([value, label]) => el('option', { value, text: label })));
  period.value = PERIODS.some(([v]) => String(v) === params.get('periodo')) ? params.get('periodo') : '12';
  let kind = CALENDAR_KINDS.some((k) => k.key === params.get('tipo')) ? params.get('tipo') : null;
  let month = /^\d{4}-\d{2}$/.test(params.get('mes') ?? '') ? params.get('mes') : null;
  let currency = null;
  let calendar = null;
  let seq = 0;
  const save = button('Levar para a agenda', { variant: 'secondary', iconName: 'download', onClick: () => download(
    calendarIcs(selection(), { stamp: new Date().toISOString(), amountText: (i) => moneyIn(i.amount, i.currency) }), `calendario-financeiro-${calendar.as_of}.ics`) });
  save.hidden = true;
  const body = el('div', { class: 'stack' }, loading('Lendo os prazos…'));
  const byKind = () => calendar.items.filter((i) => !kind || i.group === kind);
  const selection = () => byKind().filter((i) => !month || (!i.overdue && i.on.startsWith(month)));
  const remember = () => {
    const url = new URL(location.href);
    for (const [key, value] of [['tipo', kind], ['mes', month], ['periodo', period.value === '12' ? null : period.value]]) value ? url.searchParams.set(key, value) : url.searchParams.delete(key);
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  };

  function draw(focus = null) {
    const entity = scope.value === GROUP ? null : scope.value;
    const items = byKind();
    const currencies = principalTotals(calendar.items.filter((i) => !i.overdue)).map((t) => t.currency);
    currency = currencies.includes(currency) ? currency : currencies.includes('BRL') ? 'BRL' : currencies[0] ?? 'BRL';
    if (month && !calendar.months.includes(month)) month = null;
    const count = (key) => calendar.items.filter((i) => !key || i.group === key).length;
    const chips = [{ key: null, label: 'Tudo' }, ...CALENDAR_KINDS.filter((k) => count(k.key))].map((k) => el('button', { type: 'button', class: 'chip', 'data-kind': k.key ?? 'tudo', 'aria-pressed': String(kind === k.key), onclick: () => { kind = k.key; remember(); draw(`[data-kind="${k.key ?? 'tudo'}"]`); } },
      [textSpan(k.label), ' ', el('span', { class: 'chip-count', text: String(count(k.key)) })]));
    const late = month ? [] : items.filter((i) => i.overdue);
    const live = items.filter((i) => !i.overdue && (!month || i.on.startsWith(month)));
    const months = calendar.months.filter((m) => live.some((i) => i.on.startsWith(m)));
    // Sem mês escolhido: o que está atrasado, os três meses mais próximos e o resto a um clique.
    let open = month ? months.length : 3;
    const agenda = el('div', { class: 'cal-agenda' });
    const paint = () => agenda.replaceChildren(...[
      late.length ? group(ctx, 'Prazo vencido', late, { tone: 'danger', total: false }) : null,
      ...months.slice(0, open).map((m) => group(ctx, monthName(m), live.filter((i) => i.on.startsWith(m)))),
      months.length > open ? button(months.length - open === 1 ? 'Ver mais um mês' : `Ver mais ${months.length - open} meses`, { variant: 'ghost', onClick: () => { open = months.length; paint(); } }) : null,
      !late.length && !months.length ? el('p', { class: 'muted cal-empty', text: calendar.items.length ? 'Nada com data neste recorte.' : 'Nenhum prazo registrado no período. Isso não significa que não exista: só entra aqui o que foi registrado.' }) : null
    ].filter(Boolean));
    paint();
    body.replaceChildren(...[
      calendar.unread.length ? el('div', { class: 'callout callout-warning compact', role: 'status', 'data-testid': 'calendar-unread' }, [icon('alert', { size: 14 }), el('p', { text: `Não foi possível ler: ${calendar.unread.join(', ')}. O calendário está incompleto.` })]) : null,
      calendar.endings_unread ? unreadNote(calendar.endings_unread, 'endings-unread') : null,
      outsideDebtNote(ctx, calendar),
      card({ className: 'cal-card', headingLevel: 2, title: 'Meses', subtitle: currencies.length ? `Principal registrado${currencies.length > 1 ? '' : ` em ${currency}`} e número de prazos. Escolha um mês para ver só ele.` : 'Número de prazos por mês. Escolha um mês para ver só ele.', body: [
        el('div', { class: 'cal-tools' }, [el('div', { class: 'chips', role: 'group', 'aria-label': 'Tipo de prazo' }, chips),
          currencies.length > 1 ? el('div', { class: 'chips', role: 'group', 'aria-label': 'Moeda das barras' }, currencies.map((c) => el('button', { type: 'button', class: 'chip', 'data-currency': c, 'aria-pressed': String(c === currency), text: c, onclick: () => { currency = c; draw(`[data-currency="${c}"]`); } }))) : null].filter(Boolean)),
        ruler(calendar, items, { currency, month, onPick: (m) => { month = month === m ? null : m; remember(); draw(`[data-month="${m}"]`); } })
      ] }),
      el('div', { class: 'cal-layout' }, [
        el('section', { class: 'card cal-list', 'aria-label': 'Prazos' }, [month ? el('div', { class: 'cal-picked' }, [textSpan(`Só ${monthName(month)}`), button('Ver todos os meses', { size: 'sm', variant: 'ghost', onClick: () => { const was = month; month = null; remember(); draw(`[data-month="${was}"]`); } })]) : null, agenda].filter(Boolean)),
        sidePanel(ctx, calendar, entity)
      ])
    ].filter(Boolean));
    save.hidden = !calendar.items.length;
    if (focus) body.querySelector(focus)?.focus({ preventScroll: true });
  }

  async function load() {
    const mine = ++seq;
    body.replaceChildren(loading('Lendo os prazos…'));
    const query = new URLSearchParams({ organization_id: ctx.organization.id, months: period.value });
    if (scope.value !== GROUP) query.set('legal_entity_id', scope.value);
    try {
      const data = await ctx.api(`economic-twin/calendar?${query}`);
      if (mine !== seq) return;
      calendar = data; draw();
    } catch (error) {
      if (mine === seq) { save.hidden = true; body.replaceChildren(errorState({ title: 'Não foi possível montar o calendário', error, onRetry: load })); }
    }
  }
  scope.addEventListener('change', load);
  period.addEventListener('change', () => { remember(); load(); });
  root.append(el('div', { class: 'cal-filters' }, [field({ label: 'Entidade', control: scope }), field({ label: 'Período', control: period }), save]), body);
  load();
  return root;
}
