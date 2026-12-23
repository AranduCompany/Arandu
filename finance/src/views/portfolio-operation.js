// Painel da operação na Carteira: tudo o que está registrado sobre ela e o que dá para fazer, sem sair da lista.
import { el, formatDate, plural, textSpan, enumLabel, relativeDays, daysUntil } from '../core.js';
import { button, drawer, linkButton, mutedText, tag, toast, toastError } from '../ui.js';
import { FACILITY_KINDS, GUARANTEE_KINDS } from '../../../lib/finance/portfolio.mjs';
import { SCHEDULE_COVERAGE } from '../../../lib/finance/schedule-import-fields.mjs';
import { alternativesHref } from '../../../lib/finance/debt-links.mjs';
import { contractHref } from '../../../lib/finance/resolution-queue.mjs';
import { contextPanel, definitionList } from './context-panel.js';
import { graphContextCard } from './graph-context.js';
import { entityName } from './entities.js';
import { SOURCES, amount, rateText } from './portfolio-shared.js';

const PAYMENTS_SHOWN = 3;
const SNAPSHOTS_SHOWN = 6;
const list = (rows) => el('ul', { class: 'context-amounts', role: 'list' }, rows.map(([what, value, note]) => el('li', {}, [textSpan(what), el('strong', { text: value }), note ? mutedText(note, 'span') : null].filter(Boolean))));

/** `run(fn)` devolve um acionador que carrega os formulários da Carteira e chama `fn` com eles. */
export function openPortfolioOperation(ctx, { row, entities, result, manage, run }) {
  const { facility, last, snapshots } = row;
  const money = (value, digits = 2) => amount(value, facility.currency, digits);
  const schedule = (result.debt_schedule?.items ?? []).find((item) => item.facility_id === facility.id);
  const payments = schedule?.status === 'available' ? schedule.cashflows : [];
  const guarantees = result.guarantees.filter((item) => item.facility_id === facility.id && item.status === 'active');
  const days = facility.maturity_on ? daysUntil(facility.maturity_on) : null;
  let panel = null;
  const then = (action) => () => { panel.close(); action(); };
  const form = (fn) => then(run(fn));
  const confirm = async () => {
    try { await ctx.send('facilities/confirm', { facility_id: facility.id }); panel.close(); toast('Dado confirmado como atual.'); ctx.reload(); } catch (error) { toastError(error); }
  };
  const canRefinance = ctx.can('create_rfq') && row.active;
  const balance = manage ? button('Registrar saldo', { variant: row.no_balance ? 'primary' : 'secondary', onClick: form((m) => m.balanceForm(ctx, facility)) }) : null;
  const verify = manage ? button('Confirmar dado', { variant: row.review && !row.no_balance ? 'primary' : 'secondary', onClick: confirm }) : null;
  const edit = manage ? button('Editar', { onClick: form((m) => m.facilityForm(ctx, entities, facility)) }) : null;
  const status = [row.no_balance ? tag('Sem saldo registrado', 'warning') : null, row.review ? tag('Dado a confirmar', 'warning') : null, row.maturing ? tag(`Vence ${relativeDays(facility.maturity_on)}`, days <= 90 ? 'warning' : 'neutral') : null].filter(Boolean);
  panel = contextPanel({
    title: facility.name, subtitle: [facility.provider_name, FACILITY_KINDS[facility.kind]].filter(Boolean).join(' · '),
    status: status.length ? el('div', { class: 'context-status' }, status) : null,
    sections: [
      { title: 'Registro', body: [definitionList([
        ['Saldo devedor', row.outstanding === null ? 'Sem saldo registrado' : `${money(row.outstanding)} em ${formatDate(last.as_of)}`],
        row.used !== null ? ['Uso do limite', `${money(row.used)} em ${formatDate(last.as_of)}`] : null,
        facility.approved_limit !== null && facility.approved_limit !== undefined ? ['Limite aprovado', money(facility.approved_limit)] : null,
        facility.principal_amount !== null && facility.principal_amount !== undefined ? ['Principal contratado', money(facility.principal_amount)] : null,
        ['Taxa', rateText(facility) ?? 'Não informada'], ['Amortização', facility.amortization ? enumLabel(facility.amortization) : 'Não informada'],
        entities.rows.length ? ['Entidade', entityName(entities, facility.legal_entity_id)] : null,
        ['Vencimento final', facility.maturity_on ? formatDate(facility.maturity_on) : 'Não informado'],
        ['Origem do cadastro', SOURCES[facility.source] ?? 'Não informada'], facility.source_reference ? ['Referência', facility.source_reference.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => formatDate(day))] : null,
        ['Confirmado', facility.verified_at ? formatDate(facility.verified_at) : 'Ainda não']
      ]), el('div', { class: 'context-links' }, [
        facility.contract_id ? linkButton('Abrir contrato', ctx.href(contractHref(facility.contract_id)), { size: 'sm', variant: 'ghost' }) : null,
        facility.provider_id ? linkButton('Ver instituição', ctx.href(`/finance/providers.html?provider_id=${encodeURIComponent(facility.provider_id)}`), { size: 'sm', variant: 'ghost' }) : null,
        button('Relações', { size: 'sm', variant: 'ghost', onClick: () => drawer({ title: facility.name, body: graphContextCard(ctx, { type: 'facility', id: facility.id }) }) })
      ].filter(Boolean))] },
      row.active ? { title: 'Próximas parcelas de principal', body: [
        payments.length ? list(payments.slice(0, PAYMENTS_SHOWN).map((item) => [formatDate(item.due_on), money(item.principal)])) : mutedText((schedule?.reasons ?? []).map((code) => SCHEDULE_COVERAGE[code]).filter(Boolean).join(' ') || 'Nenhuma parcela futura registrada.'),
        payments.length > PAYMENTS_SHOWN ? mutedText(`Mais ${plural(payments.length - PAYMENTS_SHOWN, 'parcela', 'parcelas')} até ${formatDate(payments.at(-1).due_on)}.`) : null,
        manage ? el('div', { class: 'context-links' }, [button(payments.length ? 'Atualizar cronograma' : 'Registrar cronograma', { size: 'sm', variant: 'ghost', onClick: form((m) => m.scheduleForm(ctx, entities, result.facilities, facility)) })]) : null] } : null,
      snapshots.length > 1 ? { title: 'Histórico de saldo', body: [list(snapshots.slice(0, SNAPSHOTS_SHOWN).map((item) => [formatDate(item.as_of), item.outstanding_amount === null || item.outstanding_amount === undefined ? `${money(item.used_limit_amount)} de uso` : money(item.outstanding_amount), SOURCES[item.source]])),
        snapshots.length > SNAPSHOTS_SHOWN ? mutedText(`Mais ${plural(snapshots.length - SNAPSHOTS_SHOWN, 'fotografia anterior', 'fotografias anteriores')}.`) : null] } : null,
      guarantees.length ? { title: 'Garantias desta operação', body: [list(guarantees.map((item) => [item.description, item.committed_amount === null || item.committed_amount === undefined ? 'Sem valor' : amount(item.committed_amount, item.currency), GUARANTEE_KINDS[item.kind]]))] } : null,
      canRefinance ? { title: 'Avaliar mudança', body: [el('div', { class: 'context-links' }, [
        linkButton('Preparar refinanciamento', ctx.href(`/finance/new-rfq.html?refinance=${encodeURIComponent(facility.id)}`), { size: 'sm', variant: 'ghost' }),
        facility.indexer === 'cdi' && facility.currency === 'BRL' && facility.legal_entity_id ? linkButton('Comparar estruturas', ctx.href(alternativesHref({ facility_id: facility.id, legal_entity_id: facility.legal_entity_id })), { size: 'sm', variant: 'ghost' }) : null
      ].filter(Boolean))] } : null
    ],
    actions: [row.review && !row.no_balance ? verify : balance, row.review && !row.no_balance ? balance : verify, edit]
  });
  return panel;
}
