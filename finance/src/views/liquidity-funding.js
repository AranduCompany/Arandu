// Propostas recebidas dentro do plano de liquidez (ARA-51): escolha no formulário e leitura do resultado. As contas vêm do servidor,
// com o mesmo motor do plano sem proposta. A ordem é a das solicitações; a tela não destaca nem sugere proposta.
import { el, formatDate, icon, plural, textSpan } from '../core.js';
import { button, card, errorState, field, loading, mutedText } from '../ui.js';
import { basisTag } from './economic-blocks.js';
import { askHref } from './shared/ask-institutions.js';
import { COMMENT_ROLES } from './shared/tasks.js';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';
import { plansNotAlike, proposalDateChecks } from '../../../lib/finance/proposal-plan-checks.mjs';
import { marginText } from '../../../lib/finance/liquidity-stress.mjs';

const MAX = 3;
const soft = (text) => mutedText(text, 'span');
const warning = (lines) => el('div', { class: 'callout callout-warning compact liq-checks', role: 'note' }, [icon('alert', { size: 14 }), el('ul', {}, lines.map((text) => el('li', { text })))]);
/** Um mês depois do corte, no mesmo dia: valor inicial do campo, visível e editável. */
const monthLater = (asOf) => { const [y, m, d] = asOf.split('-').map(Number); return new Date(Date.UTC(y, m, Math.min(d, 28))).toISOString().slice(0, 10); };
/** Último dia aceito antes do vencimento: quitar no vencimento ou depois dele pagaria a dívida duas vezes. */
const beforeMaturity = (matures) => { const d = new Date(`${matures}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); if (d.getUTCDate() > 28) d.setUTCDate(28); return d.toISOString().slice(0, 10); };

/**
 * @param {{ load: ()=>Promise<object>, asOf: ()=>string, lastDay: ()=>string, study?: {ids:string[],received_on:string,facility_id:string,amount:string}|null }} options
 */
export function fundingStudy(ctx, { load, asOf, lastDay, study = null }) {
  const chosen = new Set(study?.ids ?? []);
  const list = el('div', { class: 'liq-offers' });
  const on = el('input', { class: 'input', type: 'date', name: 'received_on', value: study?.received_on || monthLater(asOf()) });
  const settles = el('select', { class: 'input', name: 'settles' }, el('option', { value: '', text: 'Nenhuma: é dívida nova' }));
  const amount = el('input', { class: 'input', name: 'settlement', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: 'Ex.: 400.000,00', value: study?.amount ?? '' });
  const amountField = field({ label: 'Valor para quitar (R$)', control: amount });
  const balance = el('span', { class: 'field-hint' });
  // Uma hipótese explícita, em um clique; o saldo nunca entra no campo sozinho.
  const useBalance = button('Usar o saldo registrado', { size: 'sm', onClick: () => {
    amount.value = Number(settled().outstanding).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    sync();
    amount.form?.requestSubmit();
  } });
  amountField.append(balance, useBalance);
  const late = el('p', { class: 'callout callout-warning compact', role: 'status', hidden: true });
  // Validade e prazo de contratação declarados pela instituição, conferidos enquanto a pessoa escolhe a data.
  const dates = el('div', { role: 'status', hidden: true });
  const settlesField = field({ label: 'Quita uma operação atual?', control: settles });
  // A solicitação de refinanciamento diz qual dívida ela troca; quitar continua sendo escolha da pessoa, com o valor do banco.
  const swap = el('div', { class: 'liq-swap', role: 'note', hidden: true });
  const terms = el('div', { class: 'liq-offer-terms', hidden: true }, [field({ label: 'Crédito entra em', control: on, hint: 'As parcelas vencem neste dia de cada mês (1 a 28).' }), dates, settlesField, swap, late, amountField]);
  let operations = [], offers = [], read = false, wanted = study?.facility_id ?? '', dated = Boolean(study?.received_on);

  const settled = () => operations.find((row) => row.facility_id === settles.value) ?? null;
  // Contrato assinado tem data de início; ela vale como sugestão enquanto a pessoa não escolher outra.
  const signedOn = () => offers.find((row) => chosen.has(row.id) && row.contracted && Number(row.contracted.starts_on.slice(8)) <= 28 && row.contracted.starts_on <= lastDay())?.contracted.starts_on ?? null;
  const sync = () => {
    terms.hidden = !chosen.size;
    on.min = asOf();
    on.max = lastDay();
    const full = chosen.size >= MAX;
    for (const box of list.querySelectorAll('input[type=checkbox]')) box.disabled = box.dataset.blocked === 'true' || full && !box.checked;
    const conflicts = offers.filter((row) => chosen.has(row.id)).flatMap((row) => proposalDateChecks({ validUntil: row.valid_until, contractingDays: row.contracting_days }, { receivedOn: on.value, asOf: asOf() }).map((check) => `${row.provider}: ${check.text}`));
    dates.hidden = !conflicts.length;
    dates.replaceChildren(...(conflicts.length ? [warning(conflicts)] : []));
    const operation = settled(), replaced = operation ? null : replaces();
    swap.hidden = !replaced;
    swap.replaceChildren(...(replaced ? [mutedText(`A solicitação é para substituir ${replaced.name}.`), button('Quitar com este crédito', { size: 'sm', attrs: { 'aria-label': `Quitar ${replaced.name} com este crédito` }, onClick: () => settle(replaced.facility_id) })] : []));
    amountField.hidden = !settles.value;
    useBalance.hidden = !operation || operation.outstanding === null || Boolean(amount.value.trim());
    balance.textContent = operation ? `${operation.outstanding === null ? 'Sem saldo registrado.' : `Saldo registrado em ${formatDate(operation.balance_as_of)}: ${brl(operation.outstanding)}.`} O valor de quitação vem do banco, com juros até a data e multa.` : '';
    late.hidden = !operation?.maturity_on || !on.value || on.value < operation.maturity_on;
    if (!late.hidden) late.textContent = `${operation.name} vence em ${formatDate(operation.maturity_on)}. Para quitar com o crédito novo, ele precisa entrar antes: no vencimento ou depois, a mesma dívida seria paga duas vezes.`;
  };
  /** A primeira operação que as propostas marcadas nasceram para trocar e que ainda está na carteira. */
  const replaces = () => { const ids = offers.filter((row) => chosen.has(row.id)).flatMap((row) => (row.replaces ?? []).map((item) => item.facility_id)); return operations.find((row) => ids.includes(row.facility_id)) ?? null; };
  /** Escolhe a operação a quitar e leva ao valor, que só o banco sabe. */
  function settle(facilityId) {
    if (!operations.some((row) => row.facility_id === facilityId)) return false;
    settles.value = facilityId;
    suggestDate(); sync();
    terms.closest('details')?.setAttribute('open', '');
    amount.focus();
    return true;
  }
  /** Data que a pessoa ainda não escolheu acompanha a operação a quitar: antes do vencimento dela. */
  const suggestDate = () => {
    const matures = settled()?.maturity_on;
    if (dated) return;
    const signed = signedOn();
    if (signed) { on.value = signed; return; }
    const first = monthLater(asOf()), before = matures ? beforeMaturity(matures) : first;
    on.value = before < first && before > asOf() ? before : first;
  };
  settles.addEventListener('change', () => { suggestDate(); sync(); });
  on.addEventListener('input', () => { dated = true; sync(); });
  amount.addEventListener('input', sync);

  function offer(row) {
    const blocked = Boolean(row.problem);
    const box = el('input', { type: 'checkbox', name: 'proposta', value: row.id, checked: chosen.has(row.id) && !blocked, dataset: { blocked: String(blocked) } });
    if (blocked) chosen.delete(row.id);
    box.addEventListener('change', () => { if (box.checked) chosen.add(row.id); else chosen.delete(row.id); suggestDate(); sync(); });
    return el('label', { class: `liq-offer${blocked ? ' is-blocked' : ''}` }, [box, el('span', { class: 'liq-offer-text' }, [
      el('span', { class: 'liq-offer-name' }, [el('strong', { text: row.provider }), row.amount ? el('span', { class: 'num', text: brl(row.amount) }) : null].filter(Boolean)),
      row.contracted ? soft(row.contracted.text) : null, row.terms_text ? soft(row.terms_text) : null, blocked ? soft(row.problem) : null, row.recorded_by_company ? soft('Registrada pela empresa') : null].filter(Boolean))]);
  }

  let opening = null;
  /** Uma leitura só; quem precisa da lista pronta espera a mesma. */
  const open = () => (opening ??= readOffers());
  async function readOffers() {
    read = true;
    list.replaceChildren(loading('Lendo as propostas recebidas…'));
    try {
      const answer = await load();
      operations = answer.operations;
      offers = answer.proposals;
      if (!answer.proposals.length) { list.replaceChildren(mutedText('Nenhuma proposta de crédito em solicitação aberta desta empresa.'), el('a', { href: ctx.href('/finance/rfqs.html'), text: 'Ver as solicitações' })); chosen.clear(); sync(); return; }
      const groups = Map.groupBy ? Map.groupBy(answer.proposals, (row) => row.rfq_id) : answer.proposals.reduce((map, row) => map.set(row.rfq_id, [...(map.get(row.rfq_id) ?? []), row]), new Map());
      const known = new Set(answer.proposals.map((row) => row.id));
      const gone = [...chosen].filter((id) => !known.has(id));
      for (const id of gone) chosen.delete(id);
      list.replaceChildren(...[...groups.values()].map((rows) => el('fieldset', { class: 'liq-offer-group' }, [el('legend', { text: rows[0].rfq_title }), ...rows.map(offer),
          ...(COMMENT_ROLES.includes(ctx.viewer?.role) && rows.some((row) => row.can_ask) ? [el('a', { class: 'small', href: ctx.href(askHref(rows[0].rfq_id)), text: 'Pedir às instituições o que falta', 'aria-label': `Pedir às instituições o que falta em ${rows[0].rfq_title}` })] : [])])),
        ...(gone.length ? [mutedText(`${plural(gone.length, 'proposta marcada saiu', 'propostas marcadas saíram')} do estudo: a solicitação não está aberta para esta empresa.`)] : []),
        ...(answer.truncated ? [mutedText('Só as solicitações mais recentes aparecem aqui.')] : []));
      settles.append(...operations.map((row) => el('option', { value: row.facility_id, text: row.name })));
      if (operations.some((row) => row.facility_id === wanted)) settles.value = wanted;
      settlesField.hidden = !operations.length;
      suggestDate();
      sync();
    } catch (error) { read = false; opening = null; list.replaceChildren(errorState({ title: 'Não foi possível ler as propostas', error, onRetry: open })); }
  }
  sync();
  return {
    node: el('div', { class: 'liq-study' }, [mutedText(`Escolha até ${MAX} para ver o caixa com cada uma, ao lado do plano sem proposta.`), list, terms]),
    open, count: () => chosen.size,
    /** Marca a proposta que virou este contrato. `false` quando ele não veio de proposta registrada aqui ou ela não dá para calcular. */
    async signed(contractId) {
      await open();
      const row = offers.find((item) => item.contracted?.contract_id === contractId && !item.problem), box = row && list.querySelector(`input[value="${row.id}"]`);
      if (!box) return false;
      // Com o limite de propostas marcadas, esta ocupa o lugar das outras: é ela que a pessoa pediu para ver.
      if (chosen.size >= MAX) { chosen.clear(); for (const other of list.querySelectorAll('input:checked')) other.checked = false; }
      if (!chosen.has(row.id)) { box.disabled = false; box.checked = true; chosen.add(row.id); }
      suggestDate(); sync();
      return true;
    },
    sync, settled, settle, focusAmount: () => amount.focus(),
    read: () => (chosen.size ? { ids: [...chosen], received_on: on.value, facility_id: settles.value || (read ? '' : wanted), amount: amount.value } : null)
  };
}

/** O caixa com cada proposta, lado a lado com o plano sem proposta. `onSettle` leva à quitação da operação que a solicitação troca. */
export function fundingCard(ctx, plan, { onSettle = null } = {}) {
  const { funding } = plan;
  if (!funding) return null;
  // A proposta que quita a operação sem juros calculados tem saldo mesmo quando o plano de hoje não tem.
  const seen = [plan.base, ...funding.proposals.map((row) => row.outcome)].filter(Boolean), computed = seen.length > 0, margins = seen.some((outcome) => outcome.margin);
  const partial = (row) => (row.fees === null ? 'sem as tarifas' : null);
  const cell = (label, main, note = null, tone = '') => el('td', { class: `num ${tone}`.trim(), 'data-label': label }, [textSpan(main), note ? el('span', { class: 'cell-sub muted small', text: note }) : null].filter(Boolean));
  const worse = (stressed, pick) => (stressed ? `com ${plan.stressed.label}, ${brl(pick(stressed))}` : null);
  const low = (outcome, note = null, stressed = null) => (outcome ? [brl(outcome.lowest.balance), [[`em ${displayPeriod(outcome.lowest.month)}`, note].filter(Boolean).join(', '), worse(stressed, (view) => view.lowest.balance)].filter(Boolean).join('; '), outcome.first_negative_month ? 'is-negative' : outcome.below_minimum ? 'is-short' : ''] : ['—']);
  const columns = ['Plano', 'Crédito', 'Parcelas da proposta', ...(computed ? ['Menor saldo', 'Saldo no fim', ...(margins ? ['Folga das entradas'] : [])] : ['Dívida no período'])];
  const margin = (outcome) => { const text = marginText(outcome.margin, plan.minimum_cash); return cell('Folga das entradas', text.main, text.note, ['short', 'before_inflow'].includes(outcome.margin.state) ? 'is-negative' : ''); };
  const unknown = (total) => [cell('Menor saldo', 'Não calculado', total === null ? null : `dívida conhecida de ${brl(total)}`), cell('Saldo no fim', '—'), ...(margins ? [cell('Folga das entradas', '—')] : [])];
  const outcomeCells = (outcome, total, note = null, stressed = null) => (computed ? !outcome ? unknown(total) : [cell('Menor saldo', ...low(outcome, note, stressed)), cell('Saldo no fim', brl(outcome.closing), [note, worse(stressed, (view) => view.closing)].filter(Boolean).join('; ') || null, Number(outcome.closing) < 0 ? 'is-negative' : ''), ...(outcome.margin ? [margin(outcome)] : margins ? [cell('Folga das entradas', '—')] : [])] : [cell('Dívida no período', total === null ? '—' : brl(total))]);
  const rows = [
    el('tr', {}, [el('td', { class: 'cell-primary', 'data-label': 'Plano', text: 'Sem proposta' }), cell('Crédito', '—'), cell('Parcelas da proposta', '—'), ...outcomeCells(plan.base, plan.known_total, null, plan.stressed)]),
    ...funding.proposals.map((row) => el('tr', {}, [
      el('td', { class: 'cell-primary', 'data-label': 'Plano' }, [el('a', { href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(row.rfq_id)}#comparacao`), text: row.label }), el('span', { class: 'cell-sub muted small', text: row.terms_text })]),
      cell('Crédito', brl(row.gross), row.fees === null ? 'tarifas não informadas' : Number(row.fees) ? `menos ${brl(row.fees)} de tarifas` : null),
      cell('Parcelas da proposta', brl(row.payments_in_period), Number(row.payments_after_period) ? `mais ${brl(row.payments_after_period)} depois de ${displayPeriod(plan.months.at(-1).month)}` : `até ${formatDate(row.last_payment_on)}`),
      ...outcomeCells(row.outcome, row.known_total, partial(row), row.stressed)]))
  ];
  const checks = [...funding.proposals.flatMap((row) => (row.checks ?? []).map((check) => `${row.label}: ${check.text}`)), ...(funding.settles?.reading?.covers === false ? [`${funding.settles.operation}: ${funding.settles.reading.text}`] : [])];
  const replaced = funding.proposals.flatMap((row) => row.checks ?? []).find((check) => check.code === 'replaced_still_counted');
  const assumptions = [...new Set(funding.proposals.flatMap((row) => row.assumptions))];
  const notes = [
    funding.settles ? `Em ${formatDate(funding.received_on)}, ${brl(funding.settles.amount)} quitam ${funding.settles.operation}; as parcelas dela depois dessa data saem do plano.` : null,
    funding.settles?.interest_note ?? null,
    funding.settles?.reading?.covers ? funding.settles.reading.text : null,
    funding.proposals.length > 1 && plansNotAlike(funding.proposals) ? 'As propostas têm valores ou prazos diferentes: saldo maior no fim do período não quer dizer custo menor.' : null,
    funding.rates_text ? `Índices usados: ${funding.rates_text.replace(/\.$/, '')}.` : null,
    assumptions.length ? `Hipóteses: ${assumptions.join('; ')}.` : null,
    'Efeito no caixa, não uma indicação: garantias, custo total e condições estão na comparação de cada solicitação.'
  ].filter(Boolean);
  return card({ className: 'liq-card', headingLevel: 2, title: funding.proposals.length === 1 ? 'O caixa com a proposta' : 'O caixa com cada proposta',
    subtitle: `Crédito em ${formatDate(funding.received_on)} · cada linha supõe contratar só aquela proposta`, actions: basisTag('simulated'),
    body: [
      funding.proposals.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact liq-table liq-offers-table', 'aria-label': 'Caixa com cada proposta' }, [
        el('thead', {}, el('tr', {}, columns.map((label, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: label })))), el('tbody', {}, rows)])) : null,
      funding.refused.length ? el('div', { class: 'liq-missing', role: 'note' }, [el('strong', { text: `${plural(funding.refused.length, 'proposta ficou', 'propostas ficaram')} sem cálculo:` }), el('ul', {}, funding.refused.map((row) => el('li', { text: `${row.label}: ${row.reason_text}` })))]) : null,
      checks.length ? warning(checks) : null,
      replaced && onSettle ? el('div', { class: 'liq-swap' }, button(`Informar a quitação de ${replaced.operation}`, { size: 'sm', onClick: () => onSettle(replaced.facility_id) })) : null,
      ...notes.map((note) => mutedText(note))
    ].filter(Boolean) });
}
