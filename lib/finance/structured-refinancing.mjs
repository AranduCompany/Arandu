import { simulateStructuredCredit } from './structured-credit.mjs';
import { presentable } from './amortization.mjs';
const cents = value => BigInt(value.toFixed(2).replace('.', ''));
export function compareStructuredRefinancing(originalInput, { afterPeriod, settlementFee, replacement } = {}) {
  const original = simulateStructuredCredit(originalInput);
  if (!original.ok) return original;
  if (!Number.isInteger(afterPeriod) || afterPeriod < 0 || afterPeriod >= original.rows.length) return { ok: false, reason: 'Escolha referência após um pagamento e antes do vencimento (zero para início).' };
  if (typeof settlementFee !== 'number' || !Number.isFinite(settlementFee) || settlementFee < 0 || settlementFee > 1e12 || Math.round(settlementFee * 100) / 100 !== settlementFee) return { ok: false, reason: 'Informe custo conhecido de liquidação em centavos, inclusive zero.' };
  const balance = afterPeriod === 0 ? original.totals.initial_debt : original.rows[afterPeriod - 1].closing_balance;
  if (balance <= 0) return { ok: false, reason: 'Não há dívida pendente nessa referência.' };
  const payoffCents = cents(balance) + cents(settlementFee);
  const payoff = presentable(payoffCents);
  if (payoff === null || payoffCents > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, reason: 'Liquidação excede o limite de centavos.' };
  const alternative = simulateStructuredCredit({ ...replacement, principal: payoff });
  if (!alternative.ok) return alternative;
  const keeping = original.rows.slice(afterPeriod).reduce((sum, row) => sum + cents(row.payment), 0n);
  const replacing = cents(alternative.totals.payments) + cents(alternative.totals.upfront_costs);
  const difference = keeping - replacing;
  if ([keeping, replacing, difference].some(value => value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER) || presentable(value) === null)) return { ok: false, reason: 'Comparação excede o limite de centavos.' };
  return { ok: true, after_period: afterPeriod, estimated_payoff: payoff, keeping_payments: presentable(keeping), replacement_payments_and_upfront: presentable(replacing), nominal_difference: presentable(difference), replacement_schedule: alternative,
    assumptions: ['referência imediatamente após o pagamento; sem juros transcorridos entre datas', 'saldo inclui juros já capitalizados; custo de liquidação informado, sem multas presumidas', 'nova liberação é integralmente usada para liquidar saldo e custo conhecido; custos à vista são pagos pela empresa', 'comparação nominal: prazos podem diferir; não considera valor do dinheiro no tempo ou acesso garantido a crédito', 'hipótese de encerramento de todos os custos futuros da dívida original; não representa confirmação contratual', 'cenário original preservado; nenhuma RFQ ou contratação é criada'] };
}
