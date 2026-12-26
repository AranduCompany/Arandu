// Células de resultado de um plano de caixa, iguais nos quadros que comparam a dívida de hoje com um estudo (ARA-51): menor saldo,
// saldo no fim e folga das entradas; sem saldo calculado, só o que a dívida leva no período.
import { el, textSpan } from '../core.js';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';
import { marginText } from '../../../lib/finance/liquidity-stress.mjs';

/** Valor com o rótulo da coluna, que no celular vira o nome da linha. */
export const outcomeCell = (label, main, note = null, tone = '') => el('td', { class: `num ${tone}`.trim(), 'data-label': label }, [textSpan(main), note ? el('span', { class: 'cell-sub muted small', text: note }) : null].filter(Boolean));
export const outcomeColumns = (plan) => (plan.base ? ['Menor saldo', 'Saldo no fim', ...(plan.base.margin ? ['Folga das entradas'] : [])] : ['Dívida no período']);
/** @param {object} plan resultado de `liquidityPlan`; `note` acompanha o saldo no fim */
export function outcomeCells(plan, { outcome, stressed = null, total = null, note = null }) {
  if (!plan.base) return [outcomeCell('Dívida no período', total === null ? '—' : brl(total))];
  const shock = plan.stressed?.label ?? null, margin = outcome.margin ? marginText(outcome.margin, plan.minimum_cash) : null;
  return [
    outcomeCell('Menor saldo', brl(outcome.lowest.balance), [`em ${displayPeriod(outcome.lowest.month)}`, stressed ? `com ${shock}, ${brl(stressed.lowest.balance)}` : null].filter(Boolean).join('; '), outcome.first_negative_month ? 'is-negative' : outcome.below_minimum ? 'is-short' : ''),
    outcomeCell('Saldo no fim', brl(outcome.closing), [stressed ? `com ${shock}, ${brl(stressed.closing)}` : null, note].filter(Boolean).join('; ') || null, Number(outcome.closing) < 0 ? 'is-negative' : ''),
    ...(margin ? [outcomeCell('Folga das entradas', margin.main, margin.note, ['short', 'before_inflow'].includes(outcome.margin.state) ? 'is-negative' : '')] : [])
  ];
}
