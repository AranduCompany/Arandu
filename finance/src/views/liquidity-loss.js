// Perda de uma instituição dentro do plano de liquidez (ARA-51): escolha no formulário e leitura do resultado. A lista vem da dívida
// por instituição; as contas, do servidor, com o motor do plano atual. A ordem é a do saldo: descreve concentração, não avalia ninguém.
import { el, formatDate, plural, textSpan } from '../core.js';
import { card, errorState, field, loading, mutedText } from '../ui.js';
import { basisTag } from './economic-blocks.js';
import { recordLink } from './context-panel.js';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';
import { LINE_LOSS_MAX, institutionKey, lossDate } from '../../../lib/finance/line-loss.mjs';
import { lossReading, planMonths } from '../../../lib/finance/liquidity-plan.mjs';
import { marginText } from '../../../lib/finance/liquidity-stress.mjs';

const soft = (text) => mutedText(text, 'span');
const percent = (bps) => `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

/**
 * @param {{ load: ()=>Promise<object>, asOf: ()=>string, horizon: ()=>number, loss?: {institutions:string[],month:string}|null }} options
 */
export function lossStudy(ctx, { load, asOf, horizon, loss = null }) {
  const chosen = new Map((loss?.institutions ?? []).map((name) => [institutionKey(name), name]));
  const list = el('div', { class: 'liq-offers' });
  const month = el('select', { class: 'input', name: 'loss_month' });
  const terms = el('div', { class: 'liq-offer-terms', hidden: true }, field({ label: 'Quando', control: month, hint: 'Vale no fim do mês: a parcela dele ainda é paga.' }));
  let opening = null;

  const sync = () => {
    const kept = month.value || loss?.month || '';
    // O mês do corte só vale se ainda não terminou.
    const months = planMonths(asOf(), horizon()).filter((value) => lossDate(value) > asOf());
    month.replaceChildren(...months.map((value) => el('option', { value, text: displayPeriod(value) })));
    month.value = months.includes(kept) ? kept : months[1] ?? months[0] ?? '';
    terms.hidden = !chosen.size;
    const full = chosen.size >= LINE_LOSS_MAX;
    for (const box of list.querySelectorAll('input[type=checkbox]')) box.disabled = full && !box.checked;
  };

  function option(row) {
    const key = institutionKey(row.name);
    const box = el('input', { type: 'checkbox', name: 'instituicao', value: row.name, checked: chosen.has(key) });
    box.addEventListener('change', () => { if (box.checked) chosen.set(key, row.name); else chosen.delete(key); sync(); });
    const meta = [plural(row.operations, 'operação', 'operações'), row.share_bps === null ? null : `${percent(row.share_bps)} da dívida em reais`, row.without_balance ? `${row.without_balance} sem saldo` : null].filter(Boolean).join(' · ');
    return el('label', { class: 'liq-offer' }, [box, el('span', { class: 'liq-offer-text' }, [
      el('span', { class: 'liq-offer-name' }, [el('strong', { text: row.name }), row.outstanding === null ? null : el('span', { class: 'num', text: brl(row.outstanding) })].filter(Boolean)), soft(meta)])]);
  }

  const open = () => (opening ??= read());
  async function read() {
    list.replaceChildren(loading('Lendo a dívida por instituição…'));
    try {
      const board = await load();
      const rows = (board.by_currency.find((view) => view.currency === 'BRL')?.institutions ?? []).filter((row) => row.provider_id);
      const known = new Set(rows.map((row) => institutionKey(row.name)));
      const gone = [...chosen.keys()].filter((key) => !known.has(key));
      const left = gone.map((key) => chosen.get(key));
      for (const key of gone) chosen.delete(key);
      list.replaceChildren(...(rows.length ? rows.map(option) : [mutedText('Nenhuma dívida em reais com instituição informada nesta empresa.')]),
        ...(left.length ? [mutedText(`${left.join(', ')} não ${left.length === 1 ? 'tem' : 'têm'} mais dívida em reais aqui e ${left.length === 1 ? 'saiu' : 'saíram'} do estudo.`)] : []));
      sync();
      return rows;
    } catch (error) { opening = null; list.replaceChildren(errorState({ title: 'Não foi possível ler as instituições', error, onRetry: open })); return []; }
  }
  sync();
  return {
    node: el('div', { class: 'liq-study' }, [mutedText(`E se um banco não mantiver a dívida? Escolha até ${LINE_LOSS_MAX}; cada um é visto em separado.`), list, terms]),
    open, sync, count: () => chosen.size,
    /** Instituição vinda de outra tela, pelo identificador: marcada depois de lida a lista desta empresa. */
    async choose(providerId) {
      const row = (await open()).find((item) => item.provider_id === providerId);
      if (!row) return false;
      const box = [...list.querySelectorAll('input[type=checkbox]')].find((item) => item.value === row.name);
      if (box && !box.checked) { box.checked = true; box.dispatchEvent(new Event('change')); }
      return true;
    },
    read: () => (chosen.size ? { institutions: [...chosen.values()], month: month.value } : null)
  };
}

/** O caixa sem cada instituição, ao lado do plano com a dívida mantida. */
export function lossCard(ctx, plan) {
  const { loss } = plan;
  if (!loss) return null;
  const computed = Boolean(plan.base), when = displayPeriod(loss.month), swaps = loss.proposals ?? [], refused = loss.proposals_refused ?? [];
  const cell = (label, main, note = null, tone = '') => el('td', { class: `num ${tone}`.trim(), 'data-label': label }, [textSpan(main), note ? el('span', { class: 'cell-sub muted small', text: note }) : null].filter(Boolean));
  const shock = plan.stressed?.label ?? null;
  const margin = (outcome) => { const text = marginText(outcome.margin, plan.minimum_cash); return cell('Folga das entradas', text.main, text.note, ['short', 'before_inflow'].includes(outcome.margin.state) ? 'is-negative' : ''); };
  const cells = (outcome, stressed, total, note = null) => (computed ? [
    cell('Menor saldo', brl(outcome.lowest.balance), [`em ${displayPeriod(outcome.lowest.month)}`, stressed ? `com ${shock}, ${brl(stressed.lowest.balance)}` : null].filter(Boolean).join('; '), outcome.first_negative_month ? 'is-negative' : outcome.below_minimum ? 'is-short' : ''),
    cell('Saldo no fim', brl(outcome.closing), [stressed ? `com ${shock}, ${brl(stressed.closing)}` : null, note].filter(Boolean).join('; ') || null, Number(outcome.closing) < 0 ? 'is-negative' : ''),
    ...(outcome.margin ? [margin(outcome)] : [])
  ] : [cell('Dívida no período', total === null ? '—' : brl(total))]);
  // Operação já quitada na data não deve nada; as demais fora da conta diminuem o valor cobrado e precisam aparecer ao lado dele.
  const left = (row) => row.skipped.filter((item) => item.reason !== 'nothing_left').length;
  const columns = ['Cenário', 'Cobrado de uma vez', ...(computed ? ['Menor saldo', 'Saldo no fim', ...(plan.base.margin ? ['Folga das entradas'] : [])] : ['Dívida no período'])];
  const rows = [
    el('tr', {}, [el('td', { class: 'cell-primary', 'data-label': 'Cenário', text: 'Dívida mantida' }), cell('Cobrado de uma vez', '—'), ...cells(plan.base, plan.stressed, plan.known_total)]),
    ...loss.institutions.map((row) => el('tr', {}, [
      el('td', { class: 'cell-primary', 'data-label': 'Cenário' }, [textSpan('Sem '), recordLink(ctx, 'instituicao', row.provider_id, row.institution)]),
      cell('Cobrado de uma vez', brl(row.called), `${plural(row.operations.length, 'operação', 'operações')}${left(row) ? `; ${left(row)} fora da conta` : ''}`), ...cells(row.outcome, row.stressed, row.known_total)])),
    ...swaps.map((row) => el('tr', {}, [
      el('td', { class: 'cell-primary', 'data-label': 'Cenário' }, [textSpan('Com '), el('a', { href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(row.rfq_id)}#comparacao`), text: row.label }), textSpan(' no lugar'), el('span', { class: 'cell-sub muted small', text: `crédito de ${brl(row.gross)}${row.fees === null ? ', tarifas não informadas' : Number(row.fees) ? `, menos ${brl(row.fees)} de tarifas` : ''}` })]),
      // Operação que o próprio crédito quita antes não é cobrada de novo.
      cell('Cobrado de uma vez', brl(row.called), row.called === loss.institutions[0].called ? null : 'o resto foi quitado antes'),
      // O fim do período não é o fim da proposta: o que ainda vence dela fica ao lado do saldo.
      ...cells(row.outcome, row.stressed, row.known_total, Number(row.payments_after_period) ? `depois vencem ${brl(row.payments_after_period)} da proposta` : null)]))
  ];
  const refinance = (item) => (ctx.can('create_rfq') ? el('a', { href: ctx.href(`/finance/new-rfq.html?refinance=${encodeURIComponent(item.facility_id)}`), 'aria-label': `Preparar refinanciamento de ${item.operation}`, text: 'Preparar refinanciamento' }) : null);
  const operations = loss.institutions.map((row) => el('section', { class: 'liq-loss-group' }, [
    loss.institutions.length > 1 ? el('h4', { text: row.institution }) : null,
    el('ul', { class: 'liq-loss-ops', role: 'list' }, [
      ...row.operations.map((item) => el('li', {}, [recordLink(ctx, 'operacao', item.facility_id, item.operation), el('span', { class: 'num', text: brl(item.amount) }), refinance(item)].filter(Boolean))),
      ...row.skipped.map((item) => el('li', {}, [recordLink(ctx, 'operacao', item.facility_id, item.operation), soft(`Fora da conta: ${item.reason_text}`)]))])
  ].filter(Boolean)));
  const limits = loss.institutions.filter((row) => row.unused_limit?.amount && Number(row.unused_limit.amount) > 0)
    .map((row) => `Com ${row.institution} também se perdem ${brl(row.unused_limit.amount)} de limite contratado e não usado${row.unused_limit.unknown ? ' (há linha sem limite ou uso registrado)' : ''}. Limite não é caixa.`);
  const reading = lossReading(plan);
  return card({ className: 'liq-card', headingLevel: 3, title: loss.institutions.length === 1 ? `O caixa sem ${loss.institutions[0].institution}` : 'O caixa sem cada instituição',
    subtitle: `Cobrança em ${formatDate(loss.on)}${loss.institutions.length > 1 ? ' · cada linha supõe perder só aquela' : ''}${swaps.length ? ` · crédito em ${formatDate(loss.received_on)}, uma proposta por linha` : ''}`, actions: basisTag('simulated'),
    body: [
      reading.length ? el('div', { class: 'liq-missing', role: 'note' }, reading.length === 1 ? textSpan(reading[0]) : el('ul', {}, reading.map((text) => el('li', { text })))) : null,
      loss.institutions.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact liq-table liq-offers-table', 'aria-label': 'Caixa sem cada instituição' }, [
        el('thead', {}, el('tr', {}, columns.map((label, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: label })))), el('tbody', {}, rows)])) : null,
      refused.length ? el('div', { class: 'liq-missing', role: 'note' }, [el('strong', { text: 'Sem conta no lugar da instituição:' }), el('ul', {}, refused.map((row) => el('li', { text: `${row.label}: ${row.reason_text}` })))]) : null,
      loss.refused.length ? el('div', { class: 'liq-missing', role: 'note' }, el('ul', {}, loss.refused.map((row) => el('li', { text: `${row.institution}: ${row.reason_text}` })))) : null,
      operations.length ? el('details', { class: 'eco-details' }, [el('summary', { text: `Operações cobradas em ${when}` }), ...operations]) : null,
      ...limits.map((text) => mutedText(text)),
      loss.institutions.length ? mutedText(`Hipótese: a instituição cobra o principal que falta e não há crédito novo no lugar${swaps.length ? ', a não ser nas linhas com proposta' : ''}. Juros desde a última parcela, multa e encargos ficam fora. Se ela pode cobrar antes do prazo depende do contrato.${swaps.length ? `${loss.received_on > loss.on ? ' O crédito entra depois da cobrança: até lá, o caixa paga sozinho.' : ''}${plan.stressed && swaps.some((row) => !row.stressed) ? ` Há proposta sem conta com ${shock}.` : ''} Mostra o efeito no caixa, não uma indicação de proposta.` : ''}`) : null,
      loss.institutions.length + loss.refused.length === 1 && loss.institutions.length && !plan.funding && computed ? mutedText('Para ver se uma proposta recebida cobre a cobrança, marque-a em “Propostas recebidas” e calcule de novo.') : null,
      loss.institutions.length && plan.coverage.interest_declared ? mutedText('Os outros juros por mês que você declarou continuam os mesmos.') : null
    ].filter(Boolean) });
}
