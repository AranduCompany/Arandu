// Conferência de vários pagamentos lançados por outra pessoa. A lista vem por fonte, que é o que a pessoa abre para comparar; nada vem
// marcado. As regras estão em payment-review.mjs; cada pagamento é conferido pela mesma rota do painel da operação, um a um.
import { el, formatDate, moneyIn, plural, textSpan } from '../core.js';
import { button, emptyState, errorState, field, linkButton, loading, mutedText, onSubmit } from '../ui.js';
import { wholeMoney } from '../../../lib/finance/display-text.mjs';
import { totalsToSend } from '../../../lib/finance/payment-batch.mjs';
import { PAYMENT_FIELDS, PAYMENT_SOURCES } from '../../../lib/finance/payment-ledger.mjs';
import { recordPage } from '../../../lib/finance/record-links.mjs';
import { batchDrawer, batchRunner, definite, notSent, stopsBatch } from './batch-common.js';
import { entityName } from './entities.js';
import { alertBox, showError } from './import-common.js';
import { memberName, missingReviewer } from './shared/people.js';
import { otherReviewers } from '../../../lib/finance/team-invite.mjs';

const RESULT = { refused: 'Não conferido', unknown: 'O servidor não confirmou', waiting: 'Ainda não enviado' };
const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' }), ANY = new Intl.ListFormat('pt-BR', { type: 'disjunction' });
const monthName = (month) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** Quem da gestão pode conferir o que esta pessoa lançou. Sem ninguém, o caminho é ter mais uma pessoa na equipe. */
export function reviewersText(ctx) {
  const others = otherReviewers(ctx.members, ctx.viewer?.id);
  if (!others?.length) return others ? 'Ainda não há outra pessoa da gestão na equipe para conferir.' : '';
  const names = others.slice(0, 3).map((row) => memberName(ctx.members, row.user_id));
  return `Quem pode conferir: ${ANY.format(names)}${others.length > 3 ? ` e mais ${others.length - 3}` : ''}.`;
}

/** @param {{ facilities: object[] }} options operações do recorte aberto na carteira. */
export function openPaymentReview(ctx, entities, { facilities }) {
  const byId = new Map(facilities.map((row) => [row.id, row]));
  const area = el('div', { class: 'stack import-area', 'aria-live': 'polite' });
  const flags = { dirty: false, wrote: false, saving: false };
  let items = [], own = 0, scheduleRead = true;

  // ------------------------------------------------------------ conferir
  const reason = el('input', { maxlength: '1000', placeholder: 'Ex.: extratos de dezembro dos quatro bancos' });
  const said = field({ label: 'Com o que você comparou', control: reason, required: true, hint: 'Fica registrado em cada pagamento marcado.' });
  const error = alertBox(), list = el('div', { class: 'stack' }), sum = el('p', { class: 'small', 'aria-live': 'polite', 'data-testid': 'payment-review-total' });
  const form = el('form', { class: 'stack', id: 'payment-review-form', novalidate: true });
  const marked = () => items.filter((item) => item.state !== 'done' && item.include.checked);
  const ownText = () => (own ? `${plural(own, 'pagamento lançado por você fica', 'pagamentos lançados por você ficam')} com outra pessoa. ${reviewersText(ctx)}` : null);
  const nobody = () => (own ? missingReviewer(ctx, 'Para conferir, é preciso outro administrador ou gestor financeiro.') : null);
  function drawSum() {
    const chosen = marked(), totals = totalsToSend(chosen.map((item) => ({ facility: { currency: item.currency }, total: item.total })));
    sum.replaceChildren(...(chosen.length ? [textSpan(`${plural(chosen.length, 'pagamento marcado', 'pagamentos marcados')}: `), el('strong', { text: LIST.format(totals.map((one) => moneyIn(one.total, one.currency))) }), textSpan('.')] : [textSpan('Nenhum pagamento marcado.')]));
  }

  function row(item) {
    const { facility } = item, known = PAYMENT_FIELDS.filter(([key]) => item.amounts[key] !== null);
    item.include = el('input', { type: 'checkbox', onchange: () => { flags.dirty = true; error.hidden = true; drawSum(); } });
    return el('li', { class: 'review-row', dataset: { payment: item.id } }, [
      el('label', { class: 'check-row' }, [item.include, el('span', {}, [el('strong', { text: facility.name }),
        el('span', { class: 'row-sub', text: [`${capital(monthName(item.competence.slice(0, 7)))}, pago em ${formatDate(item.paid_on)}`, item.line ? `linha ${item.line}` : null].filter(Boolean).join(' · ') }),
        el('span', { class: 'row-sub', text: [facility.provider_name, entities.rows.length > 1 ? entityName(entities, facility.legal_entity_id) : null].filter(Boolean).join(' · ') }),
        item.evidence ? el('span', { class: 'row-sub', text: `Comprovante: ${item.evidence}` }) : null,
        ...item.notes.map((note) => el('span', { class: `row-sub${note.tone === 'warn' ? ' warn-text' : ''}`, text: wholeMoney(note.text) }))].filter(Boolean))]),
      el('div', { class: 'review-amounts' }, [el('strong', { text: moneyIn(item.total, item.currency) }), ...known.map(([key, label]) => el('span', { class: 'row-sub', text: `${label}: ${moneyIn(item.amounts[key], item.currency)}` })),
        el('a', { class: 'small', href: ctx.href(recordPage('operacao', facility.id)), text: 'Não confere', 'aria-label': `Não confere: abrir ${facility.name} para recusar` })])]);
  }
  function stepList(groups) {
    list.replaceChildren(...groups.map((group) => el('section', { class: 'review-group' }, [
      el('h3', { class: 'card-title', text: `${PAYMENT_SOURCES[group.source_type] ?? 'Fonte não informada'}: ${group.reference}` }),
      mutedText(`Lançado por ${memberName(ctx.members, group.recorded_by)}, em ${formatDate(group.recorded_at)}.`),
      el('ul', { class: 'review-rows', role: 'list' }, group.items.map(row))])));
    error.hidden = true; drawSum();
    form.replaceChildren(...[mutedText('Abra o comprovante e marque só o que confere com ele. O que não confere se recusa na própria operação, com o motivo.'),
      scheduleRead ? null : mutedText('O cronograma não pôde ser lido agora: a comparação com as parcelas não aparece.'),
      list, ownText() ? mutedText(ownText()) : null, nobody(), sum, said, error,
      el('div', { class: 'form-actions' }, [button('Conferir os marcados', { variant: 'primary', type: 'submit', iconName: 'check' })])].filter(Boolean));
    area.replaceChildren(form);
  }
  said.addEventListener('input', () => { said.setError(''); flags.dirty = true; });
  onSubmit(form, (event) => {
    event.preventDefault();
    const chosen = marked(), text = reason.value.trim();
    if (!chosen.length) return showError(error, 'Marque ao menos um pagamento.');
    const problem = text.length < 3 ? 'Diga com o que você comparou.' : /[<>]/.test(text) ? 'Tire os sinais < e >.' : '';
    said.setError(problem);
    if (problem) { reason.focus(); return undefined; }
    return run(chosen);
  });

  // --------------------------------------------------------------- gravar
  const waiting = () => ctx.api(`facility-payments/unverified?organization_id=${encodeURIComponent(ctx.organization.id)}`);
  /** Resposta que não chegou: se o pagamento já saiu da lista do servidor, a conferência entrou. */
  async function saveOne(item, send) {
    let checking = false;
    try {
      if (item.sent) {
        checking = true;
        const left = (await waiting()).groups.flatMap((group) => group.rows);
        if (!left.some((one) => one.id === item.id)) { Object.assign(item, { state: 'done', reason: null }); flags.wrote = true; return null; }
        checking = false;
      }
      item.sent = true;
      await send('facility-payments/verify', { payment_id: item.id, status: 'verified', reason: reason.value.trim() });
      Object.assign(item, { state: 'done', reason: null }); flags.wrote = true;
      return null;
    } catch (cause) {
      if (checking) item.state = 'unknown';
      else if (notSent(cause)) Object.assign(item, { state: 'waiting', sent: false });
      else if (definite(cause)) Object.assign(item, { state: 'refused', sent: false, reason: cause.message });
      else item.state = 'unknown';
      return stopsBatch(cause);
    }
  }
  const words = { done: (n) => `${plural(n, 'pagamento conferido', 'pagamentos conferidos')}.`, none: 'Nenhum pagamento conferido ainda.', state: RESULT, complete: 'A conferência ficou registrada no seu nome.' };
  const run = batchRunner({ ctx, area, flags, saveOne, onFix: () => load(), words, next: (chosen) => (items.length > chosen.length
    ? button(`Conferir ${plural(items.length - chosen.length, 'restante', 'restantes')}`, { variant: 'primary', onClick: () => load() })
    : linkButton('Ver contra o cronograma', ctx.href('/finance/spend.html#cronograma'), { variant: 'primary' })) });

  // ----------------------------------------------------------------- ler
  async function load() {
    area.replaceChildren(loading('Procurando pagamentos sem conferência…'));
    try {
      const read = await waiting();
      const groups = read.groups.map((group) => ({ ...group, items: group.rows.filter((one) => byId.has(one.facility_id)).map((one) => ({ ...one, facility: byId.get(one.facility_id),
        label: `${byId.get(one.facility_id).name}, ${monthName(one.competence.slice(0, 7))}`, state: null, sent: false, reason: null })) })).filter((group) => group.items.length);
      items = groups.flatMap((group) => group.items); own = read.own.filter((one) => byId.has(one.facility_id)).length; scheduleRead = read.schedule_read;
      if (items.length) stepList(groups);
      else area.replaceChildren(emptyState({ compact: true, title: 'Nenhum pagamento espera a sua conferência', text: ownText() ?? 'O que já foi lançado está conferido, recusado ou estornado.' }), ...[nobody()].filter(Boolean));
    } catch (cause) { area.replaceChildren(errorState({ title: 'Não foi possível ler os pagamentos', error: cause, onRetry: load })); }
  }
  load();
  return batchDrawer({ ctx, area, flags, title: 'Conferir pagamentos', subtitle: 'Lançados por outra pessoa e ainda sem conferência.', unsaved: 'Os pagamentos marcados ainda não foram conferidos.' });
}
