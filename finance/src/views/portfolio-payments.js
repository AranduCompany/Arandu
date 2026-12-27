// Pagamentos de uma operação: lançar o que saiu, conferir o que outra pessoa lançou e estornar o que entrou errado. O servidor
// guarda cada lançamento sem alteração: corrigir é estornar e lançar de novo.
import { el, formatDate, icon, moneyIn, plural, textSpan, todayIso } from '../core.js';
import { button, formDrawer, loading, mutedText, tag } from '../ui.js';
import { memberName } from './shared/people.js';
import { definitionList } from './context-panel.js';
import { informedTotal, PAYMENT_FIELDS, PAYMENT_SOURCES } from '../../../lib/finance/payment-ledger.mjs';

const SHOWN = 4;
const STATE = { verified: ['Conferido', 'success'], unverified: ['Sem conferência', 'warning'], rejected: ['Recusado', 'neutral'], reversed: ['Estornado', 'neutral'] };
const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const today = todayIso;
const monthName = (month, size = 'long') => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('pt-BR', { month: size, year: 'numeric', timeZone: 'UTC' });
const months = () => { const now = new Date(); return Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7)); };
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Formulário de lançamento. `operations` lista as operações possíveis (uma só dispensa a escolha); `installment` é a parcela
 * vencida que ele cobre e já vem preenchida. `payoff` é a quitação sem lançamento: data e principal vêm sugeridos pelo saldo.
 */
export function paymentForm(ctx, { operations, installment = null, payoff = null, onSaved, onUncertain = onSaved }) {
  const single = operations.length === 1 ? operations[0] : null;
  const month = installment?.month ?? payoff?.on.slice(0, 7) ?? today().slice(0, 7);
  const list = months();
  const currency = (id = single?.facility_id) => operations.find((o) => o.facility_id === id).currency;
  const heading = el('h3'), total = el('output', { class: 'pay-total' });
  const dialog = formDrawer(single ? `Registrar pagamento de ${single.operation}` : 'Registrar pagamento',
    installment ? `Parcela de ${monthName(installment.month)}: ${moneyIn(installment.principal, single.currency)} de principal no cronograma. Informe o que de fato saiu. Outra pessoa confere depois.`
      : payoff ? `Quitação em ${formatDate(payoff.on)}. O saldo em ${formatDate(payoff.opening_on)} era de ${moneyIn(payoff.opening, single.currency)}. Data e principal vêm daí: confira no comprovante e informe também juros e encargos. Outra pessoa confere depois.` : 'Informe o que de fato saiu. Outra pessoa confere depois.', [
      ...(single ? [] : [['facility_id', 'Operação', operations.map((o) => [o.facility_id, `${o.operation} · ${o.currency}`]), { required: true, wide: true, name: 'facility_id' }]]),
      ['competence', 'Competência', [...(list.includes(month) ? [] : [month]), ...list].map((m) => [m, capital(monthName(m, 'short'))]), { required: true, value: month }],
      ['paid_on', 'Data do pagamento', 'date', { required: true, max: today(), value: installment?.due_on ?? payoff?.on ?? today() }],
      el('div', { class: 'pay-amounts span-2' }, [heading, mutedText('Deixe vazio o que a fonte não informa. Vazio fica como não informado, não como zero.')]),
      ...PAYMENT_FIELDS.map(([key, label]) => [key, label, 'money', { name: key, max: 999999999999, decimals: 2, ...(key === 'principal_amount' && (installment ?? payoff) ? { value: (installment ?? payoff).principal } : {}) }]),
      total,
      ['source_type', 'De onde veio o dado', Object.entries(PAYMENT_SOURCES).map(([key, label]) => [key, label]), { value: 'bank_statement', wide: true }],
      ['source_reference', 'Referência da fonte', 'text', { required: true, minlength: 3, wide: true, placeholder: 'Extrato de novembro, linha 14' }],
      ['evidence_reference', 'Comprovante', 'text', { required: true, minlength: 3, wide: true, placeholder: 'Número ou nome do comprovante' }]
    ], async (values) => {
      const { competence, facility_id = single?.facility_id, ...rest } = values;
      const amounts = PAYMENT_FIELDS.map(([key]) => rest[key]);
      if (amounts.every((amount) => amount === null)) throw Object.assign(new Error('Informe ao menos um valor pago: principal, juros, correção, tarifas ou encargos.'), { status: 400 });
      await ctx.send('facility-payments', { ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== null)), facility_id, competence: `${competence}-01`,
        currency: currency(facility_id), ...(installment?.due_on && installment.month === competence ? { schedule_due_on: installment.due_on } : {}) });
      await onSaved?.();
    }, 'Pagamento registrado. Falta outra pessoa conferir.', { onUncertain, grid: 'pay-form' });
  const inputs = PAYMENT_FIELDS.map(([key]) => dialog.querySelector(`[name="${key}"]`));
  const refresh = () => {
    const code = currency(dialog.querySelector('[name="facility_id"]')?.value);
    heading.textContent = `Valores pagos em ${code}`;
    // Valor incompleto ou fora do formato ainda não soma; o próprio campo avisa.
    const ready = inputs.every((input) => input.validity.valid);
    const sum = ready ? informedTotal(inputs.map((input) => input.value)) : null;
    total.replaceChildren(textSpan('Total informado'), el('strong', { text: sum === null ? 'Nenhum valor' : moneyIn(sum, code) }));
  };
  dialog.addEventListener('input', refresh);
  refresh();
  return dialog;
}

const reasonForm = (ctx, { title, intro, label, path, body, done, onSaved }) => formDrawer(title, intro, [['reason', label, 'textarea', { required: true, minlength: 3, maxlength: 200 }]],
  async ({ reason }) => { await ctx.send(path, { ...body, reason }); await onSaved?.(); }, done, { onUncertain: onSaved });

function paymentRow(ctx, row, { onSaved }) {
  const who = (id) => (id && id === ctx.viewer?.id ? 'Você' : memberName(ctx.members, id));
  const [label, tone] = STATE[row.state] ?? ['Situação não informada', 'neutral'];
  const known = PAYMENT_FIELDS.filter(([key]) => row.amounts[key] !== null);
  const missing = PAYMENT_FIELDS.filter(([key]) => row.amounts[key] === null).map(([, name]) => name.toLowerCase());
  // Conferir e estornar são de quem gere a equipe; quem lançou não confere o próprio lançamento. O banco repete as duas regras.
  const manager = ctx.can('create_rfq');
  const mine = row.recorded_by === ctx.viewer?.id;
  const what = `${moneyIn(row.informed_total, row.currency)}, pago em ${formatDate(row.paid_on)}`;
  const verify = (status) => reasonForm(ctx, status === 'verified'
    ? { title: 'Conferir pagamento', intro: `${what}. Confirme só depois de comparar com o comprovante.`, label: 'Com o que você comparou', path: 'facility-payments/verify', body: { payment_id: row.id, status }, done: 'Pagamento conferido.', onSaved }
    : { title: 'Recusar lançamento', intro: `${what}. O lançamento continua no histórico e deixa de contar nos custos.`, label: 'Por que o lançamento não vale', path: 'facility-payments/verify', body: { payment_id: row.id, status }, done: 'Lançamento recusado.', onSaved });
  const actions = [
    manager && row.state === 'unverified' && !mine ? button('Conferir', { size: 'sm', variant: 'primary', onClick: () => verify('verified') }) : null,
    manager && row.state === 'unverified' && !mine ? button('Recusar', { size: 'sm', onClick: () => verify('rejected') }) : null,
    manager && ['verified', 'unverified'].includes(row.state) ? button('Estornar', { size: 'sm', variant: 'ghost', onClick: () => reasonForm(ctx, { title: 'Estornar pagamento', path: 'facility-payments/reverse', body: { payment_id: row.id }, label: 'Motivo do estorno',
      intro: `${what}. O estorno anula o lançamento nos cálculos e os dois ficam no histórico. Não movimenta dinheiro.`, done: 'Pagamento estornado.', onSaved }) }) : null
  ].filter(Boolean);
  return el('li', {}, el('details', { class: 'pay-row', 'data-state': row.state }, [
    el('summary', {}, [el('span', { class: 'pay-day', text: formatDate(row.paid_on) }), el('strong', { text: moneyIn(row.informed_total, row.currency) }), tag(label, tone)]),
    el('div', { class: 'pay-body' }, [
      definitionList([...known.map(([key, name]) => [name, moneyIn(row.amounts[key], row.currency)]), ['Competência', capital(monthName(row.competence.slice(0, 7)))],
        ['Fonte', `${PAYMENT_SOURCES[row.source_type] ?? 'Não informada'}: ${row.source_reference.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (day) => formatDate(day))}`],
        ['Comprovante', row.evidence_reference.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (day) => formatDate(day))], ['Lançado por', `${who(row.recorded_by)}, em ${formatDate(row.recorded_at)}`],
        row.verified_by ? [row.state === 'rejected' ? 'Recusado por' : 'Conferido por', `${who(row.verified_by)}, em ${formatDate(row.verified_at)}: ${row.verification_reason}`] : null,
        row.reversal ? ['Estornado por', `${who(row.reversal.recorded_by)}, em ${formatDate(row.reversal.recorded_at)}: ${row.reversal.reason}`] : null]),
      missing.length ? mutedText(`Não informados pela fonte: ${LIST.format(missing)}.`) : null,
      row.state === 'unverified' && (mine || !manager) ? mutedText(mine ? 'Você lançou este pagamento. Outra pessoa da gestão confere.' : 'Espera a conferência de alguém da gestão.') : null,
      actions.length ? el('div', { class: 'context-links' }, actions) : null
    ].filter(Boolean))
  ]));
}

/** Seção do painel da operação. `onSaved` relê o painel que a contém; sem ele, só a seção é relida. */
export function paymentsSection(ctx, facility, { onSaved = null } = {}) {
  const node = el('section', { class: 'context-section', 'data-testid': 'record-payments' });
  const head = (...more) => el('div', { class: 'pay-head' }, [el('h3', { text: 'Pagamentos' }), ...more.filter(Boolean)]);
  const load = async () => {
    node.replaceChildren(head(), loading('Lendo os pagamentos…'));
    let data;
    try { data = await ctx.api(`facility-payments?facility_id=${encodeURIComponent(facility.id)}`); } catch {
      node.replaceChildren(head(), el('p', { class: 'context-unread' }, [mutedText('Não foi possível ler os pagamentos agora. ', 'span'), button('Tentar de novo', { size: 'sm', variant: 'ghost', onClick: load })]));
      return;
    }
    const done = onSaved ?? load;
    const operation = { facility_id: facility.id, operation: facility.name, currency: facility.currency };
    const register = ctx.can('edit_profile') ? (installment = null) => paymentForm(ctx, { operations: [operation], installment, onSaved: done }) : null;
    const rows = el('ul', { class: 'pay-rows', role: 'list' });
    const draw = (all) => rows.replaceChildren(...(all ? data.rows : data.rows.slice(0, SHOWN)).map((row) => paymentRow(ctx, row, { onSaved: done })));
    draw(false);
    const more = data.rows.length > SHOWN ? button(`Ver mais ${data.rows.length - SHOWN}`, { size: 'sm', variant: 'ghost', onClick: () => { draw(true); more.remove(); } }) : null;
    node.replaceChildren(...[
      head(data.counts.unverified ? tag(`${data.counts.unverified} sem conferência`, 'warning') : null,
        register && (data.facility.active || facility.status === 'matured') ? button('Registrar pagamento', { size: 'sm', iconName: 'plus', onClick: () => register() }) : null),
      data.open?.length ? el('ul', { class: 'pay-open', role: 'list', 'aria-label': 'Parcelas vencidas sem pagamento lançado' }, data.open.slice(0, 3).map((item) => el('li', {}, [icon('alert', { size: 14 }),
        el('span', {}, [el('strong', { text: capital(monthName(item.month)) }), textSpan(`: parcela de ${moneyIn(item.principal, facility.currency)} vencida, sem pagamento lançado.`)]),
        register ? button('Registrar', { size: 'sm', onClick: () => register(item), attrs: { 'aria-label': `Registrar pagamento de ${monthName(item.month)}` } }) : null].filter(Boolean)))) : null,
      data.open?.length > 3 ? mutedText(`Mais ${plural(data.open.length - 3, 'parcela vencida', 'parcelas vencidas')} sem lançamento.`) : null,
      data.open === null ? mutedText('O cronograma não pôde ser lido agora: parcelas sem lançamento não aparecem aqui.') : null,
      data.rows.length ? rows : mutedText('Nenhum pagamento lançado. Isso não é custo zero.'), more
    ].filter(Boolean));
  };
  load();
  return { node };
}
