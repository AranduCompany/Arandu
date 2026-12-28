// Aba "O que mudou" da Visão do Digital Twin (ARA-44): os registros em dois momentos, lado a lado. A diferença e as parcelas
// chegam prontas do servidor (economic-twin/changes); aqui se escolhe o momento anterior e se leva a pessoa até cada registro.
import { parseRecordRef, recordAttrs } from '../../../lib/finance/record-links.mjs';
import { investigationHref, missionHref } from '../../../lib/finance/mission-state.mjs';
import { changesHeadline, CHANGE_KIND, COMPOSITION_NOTE, compositionGap, compositionRows, compositionStill, covenantLines, startsEmpty, coverageChanges, debtGap, debtParts, debtSide, INSTALLMENT_NOTE, installmentLines, installmentNotes, installmentRows, operationLines, signedAmount, unreadText } from '../../../lib/finance/twin-changes-copy.mjs';
import { el, formatDate, formatDateTime, plural, textSpan } from '../core.js';
import { table } from './economic-structure.js';
import { card, emptyState, errorState, field, linkButton, loading, mutedText, tag } from '../ui.js';

const DAY = 86400000;
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const lastMonthEnd = (day) => shift(`${day.slice(0, 7)}-01`, -1);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function debtCard(comparison) {
  if (!comparison.debt.length) return null;
  const moved = comparison.debt.some((row) => debtParts(row).length);
  return card({ title: 'Dívida registrada', subtitle: moved ? 'Do total anterior ao atual, por moeda. As parcelas somam a diferença.' : null, className: 'twin-changes-debt', body: el('div', { class: 'twin-changes-list', 'data-testid': 'changes-debt' }, comparison.debt.map((row) => {
    const parts = debtParts(row), gap = debtGap(row), still = !parts.length, both = row.known_before && row.known_after;
    return el('section', { 'aria-label': `Dívida em ${row.currency}`, 'data-currency': row.currency }, [
      el('p', { class: 'twin-changes-total' }, still ? [el('strong', { text: debtSide(row, 'after') }), mutedText(row.known_after ? 'Igual nos dois momentos.' : `Em ${row.currency}, nos dois momentos.`, 'span')]
        : [el('span', { class: 'muted', text: debtSide(row, 'before') }), el('span', { 'aria-hidden': 'true', class: 'muted', text: '→' }), el('span', { class: 'sr-only', text: 'para' }), el('strong', { text: debtSide(row, 'after') }), both ? tag(Number(row.delta) === 0 ? 'Mesmo total' : signedAmount(row.delta, row.currency), 'neutral') : null].filter(Boolean)),
      still ? null : el('dl', { class: 'twin-changes-parts' }, parts.map((part) => el('div', { 'data-part': part.key }, [
        el('dt', {}, [textSpan(part.label), mutedText(`${plural(part.count, 'operação', 'operações')}. ${part.note}`, 'span')]), el('dd', { class: 'num', text: signedAmount(part.value, row.currency) })]))),
      gap ? mutedText(gap) : null
    ].filter(Boolean));
  })) });
}

/** Participações nos dois momentos, por moeda: só as divisões que mudaram viram tabela. */
function compositionCard({ composition }) {
  if (!composition?.currencies.length) return null;
  const many = composition.currencies.length > 1;
  return card({ title: 'Composição da dívida', subtitle: COMPOSITION_NOTE, body: el('div', { class: 'twin-changes-list', 'data-testid': 'changes-composition' }, composition.currencies.map((row) => {
    const still = compositionStill(row.dimensions), gap = compositionGap(row);
    return el('section', { 'aria-label': `Composição em ${row.currency}`, 'data-currency': row.currency }, [
      many ? el('h3', { text: row.currency }) : null,
      ...row.dimensions.filter((d) => d.changed).flatMap((d) => [el(many ? 'h4' : 'h3', { text: `Por ${d.label.toLowerCase()}` }), table(`${d.label} em ${row.currency}, antes e agora`, [
        { label: 'Divisão', cell: (r) => el('strong', { text: r.group }) }, { label: 'Antes', num: true, cell: (r) => r.before }, { label: 'Agora', num: true, cell: (r) => r.after }, { label: 'Diferença', num: true, cell: (r) => r.change }
      ], compositionRows(d, row.currency))]),
      still ? mutedText(still) : null, gap ? mutedText(gap) : null
    ].filter(Boolean));
  })) });
}

/** Parcelas de principal a vencer: o que cada momento previa, nos mesmos prazos, e de qual operação vem a diferença. */
function installmentsCard(ctx, { installments }) {
  if (!installments?.currencies.length) return null;
  const many = installments.currencies.length > 1;
  return card({ title: 'Parcelas a vencer', subtitle: INSTALLMENT_NOTE, body: el('div', { class: 'twin-changes-list', 'data-testid': 'changes-installments' }, installments.currencies.map((row) => {
    const { lines, more } = installmentLines(row);
    return el('section', { 'aria-label': `Parcelas a vencer em ${row.currency}`, 'data-currency': row.currency }, [
      many ? el('h3', { text: row.currency }) : null,
      row.changed ? table(`Parcelas a vencer em ${row.currency}, antes e agora`, [
        { label: 'Prazo', cell: (r) => el('strong', { text: r.period }) }, { label: 'Antes', num: true, cell: (r) => r.before }, { label: 'Agora', num: true, cell: (r) => r.after }, { label: 'Diferença', num: true, cell: (r) => r.change }
      ], installmentRows(row)) : null,
      row.changed && lines.length ? el('ul', { class: 'twin-changes-lines', role: 'list' }, lines.map((line) => el('li', {}, [el('a', { class: 'row-open', href: ctx.href(`/finance/portfolio.html#facility-${line.facility_id}`), ...recordAttrs('operacao', line.facility_id), text: line.operation }), textSpan(`: ${line.text}`)]))) : null,
      more ? mutedText(more) : null, ...installmentNotes(row).map((text) => mutedText(text))
    ].filter(Boolean));
  })) });
}

/** Lacunas resolvidas e novas entre os dois momentos, com o caminho para o que ainda falta. */
function coverageCard(ctx, { composition }, scope) {
  const rows = coverageChanges(composition?.coverage ?? []);
  if (!rows.length) return null;
  return card({ title: 'Cobertura dos dados', subtitle: 'Operações ativas com cada dado, nos dois momentos.', body: el('div', { class: 'stack' }, [
    el('ul', { class: 'twin-changes-list', role: 'list', 'data-testid': 'changes-coverage' }, rows.map((row) => el('li', { 'data-item': row.id }, [
      el('div', { class: 'twin-changes-head' }, [el('strong', { text: row.label }), tag(row.counts, row.complete ? 'success' : 'neutral')]),
      el('ul', { class: 'twin-changes-lines', role: 'list' }, row.lines.map((text) => el('li', { text })))]))),
    rows.every((row) => row.complete) ? null : linkButton('Resolver o que falta', ctx.href(`/finance/data-quality.html?entidade=${encodeURIComponent(scope ?? 'grupo')}`), { size: 'sm', variant: 'ghost' })
  ].filter(Boolean)) });
}

function operationRow(ctx, o, group) {
  const [label, tone] = CHANGE_KIND[o.kind];
  return el('li', { 'data-kind': o.kind }, [
    el('div', { class: 'twin-changes-head' }, [
      el('a', { class: 'row-open', href: ctx.href(`/finance/portfolio.html#facility-${o.facility_id}`), ...recordAttrs('operacao', o.facility_id), text: o.operation }),
      label ? tag(label, tone) : null, group ? mutedText(o.entity, 'span') : null].filter(Boolean)),
    el('ul', { class: 'twin-changes-lines', role: 'list' }, operationLines(o).map((text) => el('li', { text })))
  ]);
}

/** De onde a comparação parte, com o caminho até a análise ou a missão. */
function referenceText(ctx, r) {
  if (r.kind === 'day') return [textSpan(`Desde o fim do dia ${formatDate(r.day)}.`)];
  const found = r.mission ?? r.investigation, mission = r.kind === 'mission';
  const link = found && el('a', mission ? { href: ctx.href(missionHref(found)), ...recordAttrs('missao', found.id), text: found.objective } : { href: ctx.href(investigationHref(found)), ...recordAttrs('investigacao', found.id), text: found.title });
  const lead = mission ? `Desde a ${r.decided ? 'decisão' : 'proposta'} da missão ` : r.kind === 'investigation' ? 'Desde a última etapa da investigação ' : 'Desde a última análise, ';
  return [textSpan(link ? lead : lead.replace(/,? $/, '')), link, textSpan(`, em ${formatDateTime(r.at)}.`)].filter(Boolean);
}

function draw(ctx, data, entity) {
  const c = data.comparison, group = data.scope === 'group';
  if (!c) {
    return emptyState({ title: data.reference.unread ? 'A análise não pôde ser lida' : data.reference.kind === 'investigation' ? 'Esta investigação ainda não tem etapa concluída' : 'Nenhuma análise guardada neste recorte', iconName: 'clock', compact: true,
      text: 'Escolha outra data para comparar, ou guarde uma investigação: a próxima comparação parte dela.', action: linkButton('Abrir investigações', ctx.href('/finance/investigations.html'), { size: 'sm' }) });
  }
  const nothing = !c.operations.length && !c.covenants.length, first = startsEmpty(c);
  return el('div', { class: 'twin-section' }, [
    el('div', { class: 'twin-changes-lead', 'data-testid': 'changes-lead' }, [el('h2', { class: 'card-title', text: changesHeadline(c) }), el('p', { class: 'muted' }, referenceText(ctx, data.reference))]),
    c.unread.length ? el('p', { class: 'callout callout-warning compact', text: unreadText(c.unread) }) : null,
    first ? mutedText('Na data anterior não havia dívida registrada aqui. Por isso, não há composição, parcelas nem cobertura para comparar. Escolha uma data depois do primeiro registro para ver a evolução.') : null,
    debtCard(c),
    ...(first ? [] : [compositionCard(c), installmentsCard(ctx, c)]),
    c.operations.length ? card({ title: 'Operações que mudaram', subtitle: c.unchanged ? `${plural(c.unchanged, 'operação ativa continua', 'operações ativas continuam')} como ${c.unchanged === 1 ? 'estava' : 'estavam'}.` : null,
      body: el('ul', { class: 'twin-changes-list', role: 'list', 'data-testid': 'changes-operations' }, c.operations.map((o) => operationRow(ctx, o, group))) }) : null,
    c.covenants.length ? card({ title: 'Covenants medidos ou revisados', body: el('ul', { class: 'twin-changes-list', role: 'list', 'data-testid': 'changes-covenants' }, c.covenants.map((row) => el('li', {}, [
      el('div', { class: 'twin-changes-head' }, row.period_id ? el('a', { class: 'row-open', href: ctx.href(`/finance/covenants.html?id=${row.period_id}`), ...recordAttrs('covenant', row.period_id), text: row.title }) : textSpan(row.title)),
      el('ul', { class: 'twin-changes-lines', role: 'list' }, covenantLines(row).map((text) => el('li', { text })))]))) }) : null,
    first ? null : coverageCard(ctx, c, entity),
    nothing ? null : el('p', { class: 'muted', text: 'A comparação diz o que foi registrado e quando. Ela não explica a causa.' })
  ].filter(Boolean));
}

/** @param {{ org:string, entity:string|null, asOf:string }} scope */
export function changesPanel(ctx, { org, entity, asOf }) {
  const url = new URLSearchParams(location.search).get('desde'), record = ['investigacao', 'missao'].includes(parseRecordRef(url)?.kind) ? parseRecordRef(url) : null;
  const monthEnd = lastMonthEnd(asOf), month = shift(asOf, -30);
  const pick = el('select', { class: 'input', name: 'desde' }, [
    ...(record ? [[record.ref, record.kind === 'missao' ? 'Decisão desta missão' : 'Esta investigação']] : []), ['', 'Última análise guardada'], [monthEnd, `Fim do mês passado (${formatDate(monthEnd)})`], [month, `30 dias antes (${formatDate(month)})`], ['outra', 'Outra data']
  ].map(([value, text]) => el('option', { value, text })));
  const other = el('input', { class: 'input', type: 'date', name: 'desde_data', max: shift(asOf, -1) });
  const otherField = field({ label: 'Data anterior', control: other, hint: 'Compara com o fim deste dia.' });
  if (record) pick.value = record.ref;
  else if (url && DAY_RE.test(url) && url < asOf) { if ([monthEnd, month].includes(url)) pick.value = url; else { pick.value = 'outra'; other.value = url; } }
  const body = el('div', { class: 'twin-pane', 'aria-live': 'polite' });
  let seq = 0;
  const chosen = () => (pick.value === 'outra' ? other.value : pick.value);
  const remember = () => { const next = new URL(location.href); if (chosen()) next.searchParams.set('desde', chosen()); else next.searchParams.delete('desde'); history.replaceState(null, '', next.pathname + next.search + next.hash); };
  async function load() {
    otherField.hidden = pick.value !== 'outra';
    const mine = ++seq;
    if (pick.value === 'outra' && !(DAY_RE.test(other.value) && other.value < asOf)) { body.replaceChildren(mutedText('Escolha uma data anterior à data de corte.')); return; }
    body.replaceChildren(loading('Comparando os dois momentos…'));
    const params = new URLSearchParams({ organization_id: org, as_of: asOf });
    if (entity) params.set('legal_entity_id', entity);
    if (chosen()) params.set('since', chosen());
    try {
      const data = await ctx.api(`economic-twin/changes?${params}`);
      if (mine !== seq) return;
      // Sem análise guardada o servidor compara com 30 dias antes: o campo mostra a data usada.
      if (!chosen() && data.reference.kind === 'day') { if (data.reference.day === month) pick.value = month; else { pick.value = 'outra'; other.value = data.reference.day; otherField.hidden = false; } }
      body.replaceChildren(draw(ctx, data, entity));
    } catch (error) {
      if (mine === seq) body.replaceChildren(errorState({ title: 'Não foi possível comparar', error, onRetry: load }));
    }
  }
  pick.addEventListener('change', () => { remember(); load(); });
  other.addEventListener('change', () => { remember(); load(); });
  load();
  return el('div', { class: 'twin-section' }, [el('div', { class: 'twin-changes-scope' }, [field({ label: 'Comparar com', control: pick }), otherField]), body]);
}
