// Painel da operação na Carteira: tudo o que está registrado sobre ela e o que dá para fazer, sem sair da lista.
import { el, formatDate, plural, textSpan, enumLabel, relativeDays, daysUntil, todayIso } from '../core.js';
import { button, confirmDialog, drawer, linkButton, mutedText, tag, toast, toastError } from '../ui.js';
import { FACILITY_KINDS, GUARANTEE_KINDS } from '../../../lib/finance/portfolio.mjs';
import { SCHEDULE_COVERAGE } from '../../../lib/finance/schedule-import-fields.mjs';
import { alternativesHref, hasAlternatives } from '../../../lib/finance/debt-links.mjs';
import { operationRows } from '../../../lib/finance/portfolio-view.mjs';
import { contextPanel, definitionList, lazySection, recordButton, recordLink, recordRows } from './context-panel.js';
import { currentPeriods, obligationState } from './record/covenant-shared.js';
import { graphContextCard } from './graph-context.js';
import { paymentsSection } from './portfolio-payments.js';
import { operationReconciliation } from './balance-reconciliation.js';
import { settlementSection } from './shared/settlement.js';
import { entityName, loadEntities } from './entities.js';
import { SOURCES, amount, rateText } from './portfolio-shared.js';
import { REACH_TITLE, covenantLink, reachText } from '../../../lib/finance/covenant-reach.mjs';
import { covenantOverdue, covenantSituation } from '../../../lib/finance/covenant-panel-copy.mjs';
import { measuredBefore } from '../../../lib/finance/debt-since-measurement.mjs';
import { replacementText } from '../../../lib/finance/operation-endings-copy.mjs';
import { leftoverLabel, leftoverText } from '../../../lib/finance/operation-leftovers-copy.mjs';

const PAYMENTS_SHOWN = 3;
const SNAPSHOTS_SHOWN = 6;
const list = (rows) => el('ul', { class: 'context-amounts', role: 'list' }, rows.map(([what, value, note]) => el('li', {}, [textSpan(what), el('strong', { text: value }), note ? mutedText(note, 'span') : null].filter(Boolean))));

/** Painel sobre a Carteira, com o que ela já leu. `run(fn)` devolve um acionador que carrega os formulários e chama `fn` com eles. */
export function openPortfolioOperation(ctx, options) {
  const panel = contextPanel(operationView(ctx, { ...options, close: () => panel.close() }));
  return panel;
}

/** Painel de registro, aberto de qualquer tela: lê a carteira e mostra a mesma operação, com as mesmas ações. */
export async function readRecord(ctx, { id }, panel) {
  const [entities, result] = await Promise.all([loadEntities(ctx), ctx.api(`portfolio?organization_id=${ctx.orgId}&horizon_months=12`)]);
  const row = operationRows({ facilities: result.facilities, balances: result.balances, windows: result.views.refinancing_windows, reviewDue: result.views.review_due, leftovers: result.leftovers, today: todayIso() }).find((item) => item.id === id);
  if (!row) throw Object.assign(new Error('Operação não encontrada.'), { code: 'record_not_found' });
  const run = (fn) => () => import('./portfolio-forms.js').then(fn).catch(toastError);
  return operationView(ctx, { row, entities, result, manage: ctx.can('edit_profile'), run, close: panel.close, onSaved: panel.saved });
}

/** Cláusulas que contam esta dívida sem estar no contrato dela. Só aparece quando há alguma, ou quando não deu para ler. */
const wideCovenants = (ctx, facility) => lazySection(REACH_TITLE.scope, { testid: 'operation-wide-covenants',
  read: () => ctx.api(`economic-twin/structure?${new URLSearchParams({ organization_id: ctx.orgId ?? ctx.organization.id, ...(facility.legal_entity_id ? { legal_entity_id: facility.legal_entity_id } : {}) })}`),
  render: ({ covenants }) => {
    if (covenants?.status !== 'available') throw new Error('covenants_unread');
    const items = covenants.items.filter((item) => covenantLink(item, facility) === 'scope');
    return items.length ? recordRows(items.map((item) => [recordLink(ctx, 'obrigacao', item.obligation_id, item.title), tag(...covenantSituation(item)), [reachText(item), measuredBefore(item, facility) ? `Medido em ${formatDate(item.last_measurement.period_end)}, antes de esta dívida começar` : null, covenantOverdue(item, formatDate)].filter(Boolean).join('. ')])) : null;
  } });

function operationView(ctx, { row, entities, result, manage, run, close, onSaved = null }) {
  const { facility, last, snapshots } = row;
  const money = (value, digits = 2) => amount(value, facility.currency, digits);
  const schedule = (result.debt_schedule?.items ?? []).find((item) => item.facility_id === facility.id);
  const payments = schedule?.status === 'available' ? schedule.cashflows : [];
  const guarantees = result.guarantees.filter((item) => item.facility_id === facility.id && item.status === 'active');
  const days = facility.maturity_on ? daysUntil(facility.maturity_on) : null;
  const then = (action) => () => { close(); action(); };
  const form = (fn) => then(run(fn));
  const confirm = async () => {
    try { await ctx.send('facilities/confirm', { facility_id: facility.id }); close(); toast('Dado confirmado como atual.'); ctx.reload(); } catch (error) { toastError(error); }
  };
  const reopen = async () => {
    if (!await confirmDialog({ title: 'Reabrir a operação?', description: 'Ela volta às ativas com o último saldo registrado. Registre um saldo novo em seguida se ele mudou.', confirmLabel: 'Reabrir' })) return;
    try { await ctx.send('facilities', { organization_id: ctx.organization.id, facility_id: facility.id, status: 'active' }); close(); toast('Operação reaberta.'); ctx.reload(); } catch (error) { toastError(error); }
  };
  const canRefinance = ctx.can('create_rfq') && row.active;
  // Solicitação aberta a partir do contrato: a tela leva a ela. Outra só faz sentido depois da contratação.
  const replacing = row.active ? (result.replacements ?? []).find((item) => item.facility_id === facility.id) ?? null : null;
  const inCourse = replacing?.request && replacing.request.status !== 'contracted';
  const balance = manage ? button('Registrar saldo', { variant: row.no_balance && !row.leftover ? 'primary' : 'secondary', onClick: form((m) => m.balanceForm(ctx, facility, result)) }) : null;
  const verify = manage ? button('Confirmar dado', { variant: row.review && !row.no_balance ? 'primary' : 'secondary', onClick: confirm }) : null;
  const edit = manage ? button('Editar', { onClick: form((m) => m.facilityForm(ctx, entities, facility, null, { guarantees })) }) : null;
  const stale = row.leftover;
  const settle = manage && stale ? button('Registrar quitação', { variant: 'primary', onClick: form((m) => m.settleForm(ctx, row)) }) : null;
  const status = [stale ? tag(leftoverLabel(stale), 'warning') : null, row.begins ? tag(`Começa em ${formatDate(row.begins)}`, 'neutral') : null, row.no_balance ? tag('Sem saldo registrado', 'warning') : null, row.review ? tag('Dado a confirmar', 'warning') : null, row.maturing ? tag(`Vence ${relativeDays(facility.maturity_on)}`, days <= 90 ? 'warning' : 'neutral') : null].filter(Boolean);
  return {
    title: facility.name, subtitle: [facility.provider_name, FACILITY_KINDS[facility.kind]].filter(Boolean).join(' · '),
    status: status.length ? el('div', { class: 'context-status' }, status) : null,
    sections: [
      facility.status === 'matured' ? settlementSection(ctx, facility, { onSaved: onSaved ?? (() => { close(); ctx.reload(); }) }) : null,
      stale ? { title: 'Esta dívida ainda existe?', testid: 'operation-leftover', body: [el('p', { text: leftoverText(stale) }), el('div', { class: 'context-links' }, [
        stale.successor ? recordButton(ctx, 'operacao', stale.successor.facility_id, 'Ver a substituta') : null,
        stale.request ? linkButton('Ver solicitação', ctx.href(`/finance/rfq.html?id=${encodeURIComponent(stale.request.id)}`), { size: 'sm', variant: 'ghost' }) : null].filter(Boolean))] } : null,
      { title: 'Registro', body: [definitionList([
        ['Saldo devedor', row.outstanding === null ? row.begins ? 'Registre quando o valor for liberado' : 'Sem saldo registrado' : `${money(row.outstanding)} em ${formatDate(last.as_of)}`],
        row.used !== null ? ['Uso do limite', `${money(row.used)} em ${formatDate(last.as_of)}`] : null,
        facility.approved_limit !== null && facility.approved_limit !== undefined ? ['Limite aprovado', money(facility.approved_limit)] : null,
        facility.principal_amount !== null && facility.principal_amount !== undefined ? ['Principal contratado', money(facility.principal_amount)] : null,
        ['Taxa', rateText(facility) ?? 'Não informada'], ['Amortização', facility.amortization ? enumLabel(facility.amortization) : 'Não informada'],
        entities.rows.length ? ['Entidade', entityName(entities, facility.legal_entity_id)] : null,
        ['Vencimento final', facility.maturity_on ? formatDate(facility.maturity_on) : 'Não informado'],
        ['Origem do cadastro', SOURCES[facility.source] ?? 'Não informada'], facility.source_reference ? ['Referência', facility.source_reference.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => formatDate(day))] : null,
        ['Confirmado', facility.verified_at ? formatDate(facility.verified_at) : 'Ainda não']
      ]), el('div', { class: 'context-links' }, [
        facility.contract_id ? recordButton(ctx, 'contrato', facility.contract_id, 'Abrir contrato') : null,
        facility.provider_id ? recordButton(ctx, 'instituicao', facility.provider_id, 'Ver instituição') : null,
        button('Relações', { size: 'sm', variant: 'ghost', onClick: () => drawer({ title: facility.name, body: graphContextCard(ctx, { type: 'facility', id: facility.id }) }) })
      ].filter(Boolean))] },
      row.active ? { title: 'Próximas parcelas de principal', body: [
        payments.length ? list(payments.slice(0, PAYMENTS_SHOWN).map((item) => [formatDate(item.due_on), money(item.principal)])) : row.begins ? mutedText('As parcelas entram no calendário quando o saldo for registrado.') : mutedText((schedule?.reasons ?? []).map((code) => SCHEDULE_COVERAGE[code]).filter(Boolean).join(' ') || 'Nenhuma parcela futura registrada.'),
        payments.length > PAYMENTS_SHOWN ? mutedText(`Mais ${plural(payments.length - PAYMENTS_SHOWN, 'parcela', 'parcelas')} até ${formatDate(payments.at(-1).due_on)}.`) : null,
        manage ? el('div', { class: 'context-links' }, [button(payments.length ? 'Atualizar cronograma' : 'Registrar cronograma', { size: 'sm', variant: 'ghost', onClick: form((m) => m.scheduleForm(ctx, entities, result.facilities, facility)) })]) : null] } : null,
      paymentsSection(ctx, facility, { onSaved }),
      facility.contract_id ? lazySection('Covenants do contrato', { testid: 'record-obligations', empty: 'Nenhum covenant ou obrigação registrado no contrato desta operação.',
        read: () => ctx.api(`contract-detail?id=${encodeURIComponent(facility.contract_id)}&section=obligations`),
        render: ({ rows }) => (rows.length ? recordRows(currentPeriods(rows).map((p) => [recordLink(ctx, 'covenant', p.id, p.title), tag(...obligationState(p.facts?.status)), `Prazo ${formatDate(p.due_on)}`])) : null) }) : null,
      row.active ? wideCovenants(ctx, facility) : null,
      (row.active || facility.status === 'matured') && snapshots.length > 1 ? lazySection(row.active ? 'Do saldo anterior ao novo' : 'Do último saldo à quitação', { testid: 'record-reconciliation', empty: row.active ? 'Esta operação ainda não tem dois saldos que possam ser conferidos com os pagamentos.' : null,
        read: () => ctx.api(`balance-reconciliation?${new URLSearchParams({ organization_id: ctx.orgId ?? ctx.organization.id, facility_id: facility.id })}`), render: operationReconciliation }) : null,
      snapshots.length > 1 ? { title: 'Histórico de saldo', body: [list(snapshots.slice(0, SNAPSHOTS_SHOWN).map((item) => [formatDate(item.as_of), item.outstanding_amount === null || item.outstanding_amount === undefined ? `${money(item.used_limit_amount)} de uso` : money(item.outstanding_amount), SOURCES[item.source]])),
        snapshots.length > SNAPSHOTS_SHOWN ? mutedText(`Mais ${plural(snapshots.length - SNAPSHOTS_SHOWN, 'saldo anterior', 'saldos anteriores')}.`) : null] } : null,
      guarantees.length ? { title: 'Garantias desta operação', body: [list(guarantees.map((item) => [item.description, item.committed_amount === null || item.committed_amount === undefined ? 'Sem valor' : amount(item.committed_amount, item.currency), GUARANTEE_KINDS[item.kind]]))] } : null,
      !stale && (canRefinance || replacing) ? { title: 'Avaliar mudança', body: [replacing ? mutedText(replacementText(replacing)) : null, el('div', { class: 'context-links' }, [
        replacing?.request ? linkButton('Ver solicitação', ctx.href(`/finance/rfq.html?id=${encodeURIComponent(replacing.request.id)}`), { size: 'sm', variant: 'ghost' }) : null,
        canRefinance && !inCourse ? linkButton('Preparar refinanciamento', ctx.href(`/finance/new-rfq.html?refinance=${encodeURIComponent(facility.id)}`), { size: 'sm', variant: 'ghost' }) : null,
        canRefinance && hasAlternatives(facility) && facility.legal_entity_id ? linkButton('Comparar estruturas', ctx.href(alternativesHref({ facility_id: facility.id, legal_entity_id: facility.legal_entity_id })), { size: 'sm', variant: 'ghost' }) : null
      ].filter(Boolean))].filter(Boolean) } : null,
      manage && ['matured', 'cancelled'].includes(facility.status) ? { title: 'Encerrada por engano?', body: [el('div', { class: 'context-links' }, [button('Reabrir operação', { size: 'sm', variant: 'ghost', onClick: reopen })])] } : null,
      manage && row.active && !stale ? { title: 'Quitada ou terminada?', body: [el('div', { class: 'context-links' }, [button('Encerrar operação', { size: 'sm', variant: 'ghost', onClick: form((m) => m.settleForm(ctx, row)) })])] } : null
    ],
    // Encerrada não pede saldo nem confirmação: para corrigir, reabre-se antes.
    actions: ['matured', 'cancelled'].includes(facility.status) ? [edit] : stale ? [settle, balance, edit] : [row.review && !row.no_balance ? verify : balance, row.review && !row.no_balance ? balance : verify, edit]
  };
}
