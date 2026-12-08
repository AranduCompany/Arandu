import { simulateStructuredCredit } from './structured-credit.mjs';
import { presentable, presentValuePayments } from './amortization.mjs';
const cents = value => BigInt(value.toFixed(2).replace('.', ''));
export function compareStructuredRefinancing(originalInput, { afterPeriod, settlementFee, ownFunds = 0, replacement, discountRatePct } = {}) {
  const original = simulateStructuredCredit(originalInput);
  if (!original.ok) return original;
  if (!Number.isInteger(afterPeriod) || afterPeriod < 0 || afterPeriod >= original.rows.length) return { ok: false, reason: 'Escolha referência após um pagamento e antes do vencimento (zero para início).' };
  if (typeof settlementFee !== 'number' || !Number.isFinite(settlementFee) || settlementFee < 0 || settlementFee > 1e12 || Math.round(settlementFee * 100) / 100 !== settlementFee) return { ok: false, reason: 'Informe custo conhecido de liquidação em centavos, inclusive zero.' };
  const balance = afterPeriod === 0 ? original.totals.initial_debt : original.rows[afterPeriod - 1].closing_balance;
  if (balance <= 0) return { ok: false, reason: 'Não há dívida pendente nessa referência.' };
  const payoffCents = cents(balance) + cents(settlementFee);
  const payoff = presentable(payoffCents);
  if (payoff === null || payoffCents > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, reason: 'Liquidação excede o limite de centavos.' };
  if (typeof ownFunds !== 'number' || !Number.isFinite(ownFunds) || ownFunds < 0 ||
      ownFunds >= payoff || Number(ownFunds.toFixed(2)) !== ownFunds) {
    return { ok: false, reason: 'O aporte próprio deve ser em centavos, de zero até menos que a liquidação estimada.' };
  }
  const contribution = cents(ownFunds);
  const financed = presentable(payoffCents - contribution);
  if (financed === null) return { ok: false, reason: 'Valor a refinanciar excede a precisão em centavos.' };
  const alternative = simulateStructuredCredit({ ...replacement, principal: financed });
  if (!alternative.ok) return alternative;
  const keeping = original.rows.slice(afterPeriod).reduce((sum, row) => sum + cents(row.payment), 0n);
  const upfrontCents = cents(alternative.totals.upfront_costs) + contribution;
  const upfront = presentable(upfrontCents);
  if (upfront === null) return { ok: false, reason: 'Desembolso inicial excede a precisão em centavos.' };
  const replacing = cents(alternative.totals.payments) + upfrontCents;
  const difference = keeping - replacing;
  if ([keeping, replacing, difference].some(value => value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER) || presentable(value) === null)) return { ok: false, reason: 'Comparação excede o limite de centavos.' };
  let presentValue;
  if (discountRatePct !== undefined) {
    const current = presentValuePayments(original.rows.slice(afterPeriod).map(row => row.payment), 0, discountRatePct);
    if (!current.ok) return current;
    const proposed = presentValuePayments(alternative.rows.map(row => row.payment), upfront, discountRatePct);
    if (!proposed.ok) return proposed;
    const savings = presentable(cents(current.total) - cents(proposed.total));
    if (savings === null) return { ok: false, reason: 'Diferença de valor presente excede a precisão em centavos.' };
    presentValue = { monthly_discount_rate_pct: current.discount_rate_month_pct, keeping: current.total, replacement: proposed.total, difference: savings };
  }
  return { ok: true, after_period: afterPeriod, estimated_payoff: payoff, own_funds: ownFunds, new_principal: financed, replacement_upfront: upfront, keeping_payments: presentable(keeping), replacement_payments_and_upfront: presentable(replacing), nominal_difference: presentable(difference), replacement_schedule: alternative, ...(presentValue ? { present_value: presentValue } : {}),
    assumptions: ['referência imediatamente após o pagamento; sem juros transcorridos entre datas', 'saldo inclui juros já capitalizados; custo de liquidação informado, sem multas presumidas', 'nova liberação e aporte próprio liquidam saldo e custo conhecido; aporte e custos à vista compõem o desembolso no período zero', 'comparação nominal: prazos podem diferir; não considera valor do dinheiro no tempo ou acesso garantido a crédito', 'hipótese de encerramento de todos os custos futuros da dívida original; não representa confirmação contratual', 'cenário original preservado; nenhuma RFQ ou contratação é criada'] };
}
