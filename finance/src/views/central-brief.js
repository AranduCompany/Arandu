// Situação da Central (ARA-51): quatro leituras com consequência no topo e, ao lado da fila, o que vence, o que mudou e onde a
// dívida pesa. Os números vêm de lib/finance/central-brief.mjs; aqui só se desenha e se leva a pessoa até a evidência.
import { recordAttrs } from '../../../lib/finance/record-links.mjs';
import { cutoffToday, el, formatDate, icon, moneyIn, plural, textSpan } from '../core.js';
import { linkButton, mutedText, skeleton } from '../ui.js';
import { CHANGE_DAYS, CHANGE_NATURE, COMMITMENT_DAYS, cdiRows, changesSince, debtSnapshot, recentChanges, upcomingCommitments } from '../../../lib/finance/central-brief.mjs';
import { materialEventSummary } from '../../../lib/finance/material-event-summary.mjs';
import { leftCountLine, leftCountTexts } from '../../../lib/finance/maturity-only.mjs';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { openOperation } from './context-panel.js';
import { outsideDebtNote } from './shared/group-level.js';

const SHOWN = 5;
const small = (text) => mutedText(text, 'span');
const share = (bps) => (Number.isInteger(bps) ? `${(bps / 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : '—');
const rate = (v) => `${String(v).replace(/(\.\d{2})\d*$/, '$1').replace('.', ',')}%`;
const dayMonth = (on) => { const [d, , m] = formatDate(on).split(' '); return [d, m]; };

/** Cada célula é um caminho: link para a evidência ou botão que filtra a própria tela. */
function cell({ label, values, note, href, onClick, testid, tone = null }) {
  const body = [el('span', { class: 'brief-label', text: label }), el('span', { class: 'brief-values' }, values.map((v) => el('strong', { text: v }))), note ? el('span', { class: 'brief-note', text: note }) : null].filter(Boolean);
  const attrs = { class: `brief-cell${tone ? ` tone-${tone}` : ''}`, 'data-testid': testid };
  return href ? el('a', { ...attrs, href }, body) : el('button', { ...attrs, type: 'button', onclick: onClick }, body);
}

export function centralBrief({ structure, briefing, investigations, twin, comparison, asOf }) {
  return { asOf, debt: debtSnapshot(structure), commitments: upcomingCommitments(structure, asOf),
    changes: recentChanges({ briefing, investigations, exposures: twin ? twin.exposures ?? [] : null, comparison, diRows: cdiRows(twin), asOf }), structure };
}

const CHANGE_TEXT = {
  event: (g) => { const s = materialEventSummary(g.first.metadata); return g.count === 1 && s?.rate ? `CDI anualizado foi de ${rate(s.rate.before)} para ${rate(s.rate.after)}` : plural(g.count, 'mudança material do CDI', 'mudanças materiais do CDI'); },
  proposal: (g) => plural(g.count, 'proposta nova espera decisão', 'propostas novas esperam decisão'),
  result: (g) => plural(g.count, 'missão concluída', 'missões concluídas'),
  investigation: (g) => plural(g.count, 'investigação atualizada', 'investigações atualizadas'),
  balance: (g) => plural(g.count, 'saldo registrado', 'saldos registrados'),
  entered: (g) => plural(g.count, 'operação nova', 'operações novas'),
  left: (g) => plural(g.count, 'operação saiu da dívida ativa', 'operações saíram da dívida ativa'),
  revised: (g) => plural(g.count, 'operação com cadastro, contrato ou cronograma alterado', 'operações com cadastro, contrato ou cronograma alterado'),
  moved: (g) => plural(g.count, 'saldo mudou', 'saldos mudaram'),
  lost: (g) => plural(g.count, 'operação ficou sem saldo válido', 'operações ficaram sem saldo válido'),
  confirmed: (g) => plural(g.count, 'saldo registrado ou confirmado', 'saldos registrados ou confirmados'),
  documented: (g) => plural(g.count, 'operação ganhou contrato ou cronograma', 'operações ganharam contrato ou cronograma'),
  payment: (g) => (g.reversed ? `${plural(g.count - g.reversed, 'pagamento lançado', 'pagamentos lançados')} e ${plural(g.reversed, 'estorno', 'estornos')}` : plural(g.count, 'pagamento lançado', 'pagamentos lançados')),
  covenant: (g) => plural(g.count, 'covenant medido ou revisado', 'covenants medidos ou revisados')
};

export function briefStrip(ctx, brief, { entity, decide, decideHere, decideUnread = false, mine = 0, showGroup, showChanges }) {
  const twin = (tab) => ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(entity)}#${tab}`);
  const { debt, commitments: c, changes } = brief;
  const totals = c.totals.filter((t) => t.any);
  const first = c.items.find((i) => !['covenant', 'start'].includes(i.kind));
  const latest = changes.groups[0];
  return el('section', { class: 'brief', 'aria-label': 'Situação' }, [
    cell({ label: 'Dívida registrada', testid: 'brief-debt', href: twin('estrutura'),
      values: !debt ? ['Não lida'] : debt.currencies.length ? debt.currencies.slice(0, 3).map((x) => moneyIn(x.outstanding, x.currency)) : ['Sem saldo'],
      note: !debt ? 'A estrutura da dívida não pôde ser lida agora' : debt.with_balance === null ? null : `Saldo em ${debt.with_balance} de ${plural(debt.operations - debt.not_started, 'operação', 'operações')}${debt.not_started ? `; ${debt.not_started} ainda não ${debt.not_started === 1 ? 'começou' : 'começaram'}` : ''}` }),
    cell({ label: `Principal em ${COMMITMENT_DAYS} dias`, testid: 'brief-principal', href: twin('vencimentos'),
      values: c.status === 'available' ? (totals.length ? totals.map((t) => moneyIn(t.amount, t.currency)) : [c.left.length ? 'Não dá para dizer' : 'Nenhum declarado']) : ['Não calculado'],
      note: c.status === 'available' ? [first ? `Próximo em ${formatDate(first.on)}` : null, ...leftCountTexts(c.left, c.unscheduled)].filter(Boolean).join(' · ') || 'Só principal, sem juros' : 'O cronograma não pôde ser lido nesta data' }),
    cell({ label: 'Esperam decisão', testid: 'brief-decisions', onClick: () => showGroup('decide'), tone: decide ? 'warning' : null,
      values: [decide ? String(decide) : decideUnread ? 'Não lido' : 'Nenhuma'], note: [...(decide ? [mine ? `Você pode decidir ${mine}` : null, decideHere === decide ? 'Todas nesta entidade' : `${decideHere} nesta entidade`] : []), decideUnread ? 'As aprovações não puderam ser lidas agora' : decide ? null : 'Nada parado por aprovação'].filter(Boolean).join(' · ') }),
    cell({ label: `Mudou em ${CHANGE_DAYS} dias`, testid: 'brief-changes', onClick: showChanges,
      values: [changes.total ? plural(changes.total, 'registro', 'registros') : 'Nada registrado'], note: latest ? CHANGE_TEXT[latest.kind](latest) : changes.unread.length ? `Sem leitura de ${changes.unread.join(' e ')}` : 'Só conta o que foi registrado' })
  ]);
}

function commitmentsBlock(ctx, brief, entity) {
  const { commitments: c, structure } = brief;
  const operations = new Map((structure?.structure?.operations ?? []).map((o) => [o.facility_id, o]));
  const total = c.totals.filter((t) => t.any).map((t) => moneyIn(t.amount, t.currency)).join(' e ');
  const lead = c.status === 'unavailable' ? 'Os compromissos não puderam ser lidos agora. Isso não indica que não existam.'
    : c.status === 'no_schedule' ? c.reason ?? 'O cronograma não pôde ser lido nesta data.'
      : total ? `${total} de principal até ${formatDate(c.until)}. Juros não entram.` : c.left.length ? `Não dá para dizer quanto vence até ${formatDate(c.until)}.` : `Nenhum principal declarado até ${formatDate(c.until)}.`;
  const row = (i) => {
    const [d, m] = dayMonth(i.on);
    const o = i.facility_id ? operations.get(i.facility_id) : null;
    const title = o ? el('button', { type: 'button', class: 'row-open', 'aria-haspopup': 'dialog', text: i.title, onclick: () => openOperation(ctx, o, structure) })
      : i.kind === 'covenant' ? el('a', { href: ctx.href(`/finance/covenants.html${i.contract_id ? `?${new URLSearchParams({ contract_id: i.contract_id, contrato: i.contract_id })}` : ''}`), ...recordAttrs('obrigacao', i.obligation_id), text: i.title }) : textSpan(i.title);
    return el('li', { class: 'agenda-row', 'data-kind': i.kind }, [
      el('time', { class: 'agenda-date', datetime: i.on }, [el('strong', { text: d }), textSpan(m)]),
      el('div', { class: 'agenda-main' }, [title, small(i.kind === 'covenant' ? `Covenant · ${String(i.state ?? '').toLowerCase() || 'prazo'}` : i.kind === 'maturity' ? 'Vencimento final, sem cronograma' : i.kind === 'start' ? 'Início da operação' : 'Parcela de principal')]),
      i.amount ? el('strong', { class: 'agenda-amount', text: moneyIn(i.amount, i.currency) }) : null
    ].filter(Boolean));
  };
  const rest = c.items.length - SHOWN + c.hidden;
  return block('Próximos compromissos', 'agenda', [
    mutedText(lead), c.items.length ? el('ul', { class: 'agenda', role: 'list' }, c.items.slice(0, SHOWN).map(row)) : null,
    c.unscheduled ? mutedText(`${plural(c.unscheduled, 'operação está', 'operações estão')} sem cronograma e só vence${c.unscheduled === 1 ? '' : 'm'} depois dessa data. Parcela antes disso não aparece aqui.`) : null,
    c.left.length ? mutedText(`Fora da conta: ${leftCountLine(c.left)}. O que vence ${c.left.length === 1 && c.left[0].operations === 1 ? 'dela' : 'delas'} não aparece aqui.`) : null,
    ctx.can?.('edit_profile') && c.left.some((row) => ['stale', 'no_balance'].includes(row.kind)) ? linkButton('Atualizar saldos', ctx.href(portfolioHref(entity, 'atualizar-saldos')), { size: 'sm' }) : null
  ], linkButton(rest > 0 ? `Mais ${rest} no calendário` : 'Abrir calendário', ctx.href(`/finance/calendar.html?entidade=${encodeURIComponent(entity)}`), { size: 'sm', variant: 'ghost' }));
}

function changesBlock(ctx, brief, entity, { showGroup, showFollow }) {
  const { changes } = brief;
  const at = encodeURIComponent(entity);
  const go = { event: () => showFollow('cdi'), proposal: () => showGroup('decide'), result: () => showFollow('resultados') };
  const href = { investigation: `/finance/investigations.html?entidade=${at}`, balance: `/finance/twin.html?entidade=${at}#estrutura` };
  // As mudanças da dívida abrem a comparação do Twin no mesmo período, com o antes e o depois de cada uma.
  const compared = `/finance/twin.html?${new URLSearchParams({ entidade: entity, ...(brief.asOf < cutoffToday() ? { corte: brief.asOf } : {}), desde: changesSince(brief.asOf) })}#mudancas`;
  const detail = (g) => (g.names ? `${g.names.slice(0, 2).join(', ')}${g.names.length > 2 ? ` e mais ${g.names.length - 2}` : ''}` : [g.name?.replace(/\.$/, ''), `${g.count > 1 ? 'último em ' : ''}${formatDate(g.at)}`].filter(Boolean).join(' · '));
  const row = (g) => el('li', { 'data-kind': g.kind }, [
    go[g.kind] ? el('button', { type: 'button', class: 'row-open', text: CHANGE_TEXT[g.kind](g), onclick: go[g.kind] }) : el('a', { class: 'row-open', href: ctx.href(href[g.kind] ?? compared), text: CHANGE_TEXT[g.kind](g) }),
    small(`${CHANGE_NATURE[g.kind]} · ${detail(g)}`)
  ]);
  return fold('O que mudou', 'mudancas', [
    changes.groups.length ? el('ul', { class: 'changes', role: 'list' }, changes.groups.map(row)) : mutedText(`Nada registrado nos últimos ${CHANGE_DAYS} dias.`),
    changes.monitor_on === false ? mutedText('O monitor do CDI está pausado: a mudança da taxa não gera alerta.') : null,
    changes.unread.length ? mutedText(`Não foi possível ler: ${changes.unread.join(' e ')}.`) : null,
    linkButton('Comparar com a última análise', ctx.href(`/finance/twin.html?entidade=${at}#mudancas`), { size: 'sm', variant: 'ghost' })
  ]);
}

function exposureBlock(ctx, brief, entity) {
  const { debt } = brief;
  const bar = (item) => el('li', { class: 'share-row' }, [el('span', { class: 'share-label', text: item.label }), el('span', { class: 'share-value num', text: share(item.share_bps) }),
    el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(1, (item.share_bps ?? 0) / 100)}%` }))]);
  const currency = (c) => el('div', { class: 'exposure' }, [
    el('p', { class: 'exposure-head' }, [el('strong', { text: moneyIn(c.outstanding, c.currency) }), small(plural(c.operations, 'operação', 'operações'))]),
    c.indexers.length ? el('ul', { class: 'share-list', role: 'list', 'aria-label': `Saldo em ${c.currency} por indexador` }, c.indexers.map(bar)) : null,
    c.top_institution ? el('p', { class: 'exposure-note' }, [small(c.institutions > 1 ? 'Maior instituição: ' : 'Única instituição: '), textSpan(c.top_institution.label), c.institutions > 1 ? small(` · ${share(c.top_institution.share_bps)}`) : null].filter(Boolean)) : null
  ].filter(Boolean));
  return fold('Onde a dívida pesa', 'exposicao', [
    !debt ? mutedText('A estrutura da dívida não pôde ser lida agora.') : debt.currencies.length ? null : mutedText('Nenhuma operação com saldo registrado.'), ...(debt?.currencies ?? []).map(currency), outsideDebtNote(ctx, debt),
    linkButton('Ver estrutura', ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(entity)}#estrutura`), { size: 'sm', variant: 'ghost' })
  ]);
}

const block = (title, key, children, action = null) => el('section', { class: 'rail-block', 'data-testid': `rail-${key}`, 'aria-labelledby': `rail-${key}` }, [
  el('div', { class: 'rail-head' }, [el('h2', { id: `rail-${key}`, text: title }), action].filter(Boolean)), ...children.filter(Boolean)]);

// No celular a faixa de situação já resume estes dois blocos: eles começam fechados e abrem a um toque.
const narrow = () => window.matchMedia('(max-width: 599px)').matches;
const fold = (title, key, children) => el('details', { class: 'rail-block', 'data-testid': `rail-${key}`, open: !narrow() }, [
  el('summary', { class: 'rail-head' }, [el('h2', { text: title }), icon('chevronDown', { size: 16 })]), el('div', { class: 'rail-body' }, children.filter(Boolean))]);

/** Coluna ao lado da fila: um painel só, separado por linhas. */
export const briefRail = (ctx, brief, options) => el('aside', { class: 'eco-rail', 'aria-label': 'Contexto da entidade' }, [
  commitmentsBlock(ctx, brief, options.entity), options.events, changesBlock(ctx, brief, options.entity, options), exposureBlock(ctx, brief, options.entity)]);

/** Mesmo lugar e quase a mesma altura do conteúdo: a fila não anda quando os dados chegam. */
export const briefPlaceholder = () => el('div', { class: 'brief is-loading', 'aria-hidden': 'true' }, Array.from({ length: 4 }, () => el('div', { class: 'brief-cell' }, skeleton(2))));
export const railPlaceholder = () => el('div', { class: 'eco-rail is-loading', 'aria-hidden': 'true' }, Array.from({ length: 3 }, () => el('div', { class: 'rail-block' }, skeleton(4))));
