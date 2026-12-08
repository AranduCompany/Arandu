// Estimativa de liquidação integral imediatamente após o pagamento de um período.
// Não representa o valor oficial de quitação ou regra legal/contratual de desconto.
import { buildAmortizationSchedule, presentable } from './amortization.mjs';

export function estimateEarlySettlement(input, { afterPeriod, settlementFee } = {}) {
  const schedule = buildAmortizationSchedule(input);
  if (!schedule.ok) return schedule;
  if (schedule.system === 'bullet') return { ok: false, reason: 'Liquidação de pagamento único com juros capitalizados não é suportada.' };
  if (!Number.isInteger(afterPeriod) || afterPeriod < 0 || afterPeriod > schedule.rows.length) return { ok: false, reason: 'Informe um período de referência válido entre zero e o vencimento.' };
  if (typeof settlementFee !== 'number' || !Number.isFinite(settlementFee) || settlementFee < 0 || settlementFee > 1e12 || Math.round(settlementFee * 100) / 100 !== settlementFee) return { ok: false, reason: 'Informe o custo conhecido de liquidação em reais e centavos; use zero quando não houver.' };
  const cents = value => BigInt(value.toFixed(2).replace('.', ''));
  const balance = afterPeriod === 0 ? cents(schedule.totals.principal) : cents(schedule.rows[afterPeriod - 1].closing_balance);
  const fee = cents(settlementFee);
  if (balance === 0n && fee !== 0n) return { ok: false, reason: 'Não há saldo a liquidar no vencimento; custo de liquidação não aplicável.' };
  const settlement = balance + fee;
  const remaining = schedule.rows.slice(afterPeriod).reduce((sum, row) => sum + cents(row.installment), 0n);
  const difference = remaining - settlement;
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if ([settlement, remaining, difference < 0n ? -difference : difference].some(v => v > max || presentable(v) === null)) return { ok: false, reason: 'Valores excedem o limite de representação em centavos.' };
  return { ok: true, after_period: afterPeriod, principal_balance: presentable(balance), accrued_interest: 0, settlement_fee: settlementFee, settlement_total: presentable(settlement), remaining_installments: presentable(remaining), nominal_difference: presentable(difference), assumptions: ['referência imediatamente após o pagamento do período; não inclui juros transcorridos entre datas', 'sem desconto ou multa além do custo informado', 'diferença nominal, sem valor do dinheiro no tempo', 'estimativa não substitui o saldo de quitação da instituição'] };
}
