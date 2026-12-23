// Efeito de cada proposta na dívida com cada instituição. Lê a carteira só ao abrir; a conta é a de
// lib/finance/counterparty-effect.mjs. Mostra fatos na ordem das propostas, sem destacar nem sugerir nenhuma.
import { el, moneyIn, plural, textSpan } from '../../core.js';
import { errorState, field, loading, mutedText } from '../../ui.js';
import { counterpartyEffect } from '../../../../lib/finance/counterparty-effect.mjs';

const percent = (bps) => (bps === null ? '—' : `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const soft = (text) => mutedText(text, 'span');

function row(item, currency) {
  const bar = (label, bps, tone) => el('span', { class: `cpe-bar ${tone}` }, [soft(label), el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${(bps ?? 0) / 100}%` })), el('strong', { text: percent(bps) })]);
  const cell = (label, value, note = null) => el('div', { class: 'cpx-cell' }, [el('span', { class: 'cpx-label', text: label }), el('span', { class: 'cpx-value', text: value }), note ? soft(note) : null].filter(Boolean));
  const today = item.before !== null ? moneyIn(item.before, currency) : item.without_balance ? 'Sem saldo registrado' : 'Nenhuma registrada';
  return el('li', { class: 'cpe-row', 'data-testid': 'exposure-effect-row' }, [
    el('strong', { class: 'cpe-name', text: item.name }), cell('Dívida hoje', today), cell('Valor da proposta', item.amount === null ? 'Não informado' : moneyIn(item.amount, currency)),
    cell('Dívida depois', item.after === null ? '—' : moneyIn(item.after, currency)),
    item.after === null ? el('div', { class: 'cpe-shares' }, soft('Sem o valor da proposta não há conta.'))
      : el('div', { class: 'cpe-shares' }, [bar('Hoje', item.before_bps, 'before'), bar('Depois', item.after_bps, 'after'), item.largest.name === item.name ? null : soft(`Maior participação depois: ${item.largest.name}, ${percent(item.largest.share_bps)}`)].filter(Boolean))
  ]);
}

export function exposureEffectPanel(ctx, proposals) {
  const currency = proposals[0]?.currency || 'BRL';
  const list = proposals.map((p) => ({ id: p.id, provider_id: p.provider_id ?? null, provider_name: p.provider_name || 'Instituição', amount: p.terms?.offered_amount }));
  const body = el('div', { class: 'stack cpe-body' });
  const load = async () => {
    body.replaceChildren(loading('Lendo a dívida por instituição…'));
    try {
      const board = await ctx.api(`counterparties?organization_id=${encodeURIComponent(ctx.organization.id)}`);
      const options = board.operations.filter((o) => o.currency === currency && o.outstanding !== null);
      const payoff = el('select', { name: 'quita' }, [el('option', { value: '', text: 'Nenhuma: é dívida nova' }), ...options.map((o) => el('option', { value: o.facility_id, text: `${o.operation} (${o.institution}, ${moneyIn(o.outstanding, currency)})` }))]);
      const out = el('div', { class: 'stack', 'aria-live': 'polite' });
      const draw = () => {
        const effect = counterpartyEffect({ board, currency, proposals: list, payoffId: payoff.value || null });
        out.replaceChildren(el('ul', { class: 'cpe-rows', role: 'list' }, effect.rows.map((item) => row(item, currency))), el('p', { class: 'cpx-note muted' }, [
          textSpan([effect.total_before === null ? `Nenhuma dívida em ${currency} registrada hoje.` : `Dívida registrada hoje em ${currency}: ${moneyIn(effect.total_before, currency)}.`,
            effect.without_balance ? `${plural(effect.without_balance, 'operação sem saldo fica', 'operações sem saldo ficam')} fora da conta.` : null,
            'Só principal, de todas as entidades que você pode ler. Cada linha supõe contratar apenas aquela proposta.'].filter(Boolean).join(' '))]));
      };
      payoff.addEventListener('change', draw);
      draw();
      body.replaceChildren(...[options.length ? field({ label: 'Esta contratação quita alguma operação atual?', control: payoff }) : null, out].filter(Boolean));
    } catch (error) { body.replaceChildren(errorState({ title: 'Não foi possível ler a dívida por instituição', error, onRetry: load })); }
  };
  const details = el('details', { class: 'comparison-evidence split-award-panel', id: 'exposure-effect-panel' }, [el('summary', { text: 'Concentração: quanto da dívida ficaria com cada instituição' }), body]);
  let read = false;
  details.addEventListener('toggle', () => { if (details.open && !read) { read = true; load(); } });
  return details;
}
