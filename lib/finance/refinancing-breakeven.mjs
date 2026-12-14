// Taxa de equilíbrio do refinanciamento (ARA-51): a taxa mensal da alternativa em que a comparação NOMINAL
// (pagamentos mantendo × pagamentos substituindo, com custos à vista) fica igual. Determinística:
// bisseção em 48 passos sobre o motor existente `compareStructuredRefinancing`, sem outro motor de juros.
// Resultado depende das condições escritas pela pessoa (prazo, sistema, custos, liquidação); não é oferta,
// não é previsão e não diz se a alternativa é boa. Igualdade nominal ignora o valor do dinheiro no tempo
// (use o valor presente declarado para isso).
import { compareStructuredRefinancing } from './structured-refinancing.mjs';

export const REFINANCING_BREAKEVEN_METHODOLOGY = 'refinancing-breakeven-v1';
const MAX_RATE = 30;

export function refinancingBreakEven(originalInput, options) {
  const run = (rate) => compareStructuredRefinancing(originalInput, { ...options, replacement: { ...options.replacement, monthlyRatePct: rate } });
  const diff = (r) => Number(r.nominal_difference);
  const low = run(0);
  if (!low.ok) return { ok: false, reason: 'engine_rejected', detail: low.reason };
  const high = run(MAX_RATE);
  if (!high.ok) return { ok: false, reason: 'engine_rejected', detail: high.reason };
  const base = { ok: true, methodology: REFINANCING_BREAKEVEN_METHODOLOGY, nature: 'simulated', comparison: 'nominal', rate_search_range_pct: { from: '0', to: String(MAX_RATE) } };
  if (diff(low) < 0) return { ...base, status: 'alternative_costs_more_even_at_zero_rate', break_even_monthly_pct: null,
    note: 'Mesmo com taxa zero, os pagamentos da alternativa (com custos à vista e prazo informados) superam os de manter; não há taxa de equilíbrio.' };
  if (diff(high) > 0) return { ...base, status: 'not_bracketed', break_even_monthly_pct: null, note: `A alternativa continua pagando menos até ${MAX_RATE}% ao mês; sem taxa de equilíbrio na faixa pesquisada.` };
  let lo = 0, hi = MAX_RATE;
  for (let i = 0; i < 48; i += 1) {
    const mid = (lo + hi) / 2;
    const r = run(mid);
    if (!r.ok) return { ok: false, reason: 'engine_rejected', detail: r.reason };
    if (diff(r) >= 0) lo = mid; else hi = mid;
  }
  const rate = ((lo + hi) / 2).toFixed(4);
  return { ...base, status: 'found', break_even_monthly_pct: rate,
    note: 'Taxa mensal da alternativa em que os pagamentos nominais igualam os de manter a operação, dadas as condições informadas; abaixo dela a alternativa paga menos em termos nominais. Não considera o valor do dinheiro no tempo nem decide a troca.' };
}
