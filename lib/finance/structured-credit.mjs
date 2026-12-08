// Composição do motor existente. Valores monetários intermediários em centavos BigInt.
import { buildAmortizationSchedule, presentable } from './amortization.mjs';
const fail = reason => ({ ok: false, reason });
const cents = value => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e12 || Math.round(value * 100) / 100 !== value) throw Error('Valores devem ser não negativos, até R$ 1 trilhão e em centavos.');
  return BigInt(value.toFixed(2).replace('.', ''));
};
const show = value => {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER) || presentable(value) === null) throw Error('Valor excede a representação exata em centavos.');
  return presentable(value);
};

/** Prefixado mensal BRL. Custos fixos; capitalização mensal em centavos durante carência.
 * Extras após pagamento regular reduzem parcelas futuras, mantendo o vencimento.
 * No customizado, as amortizações são explícitas; extras não alteram eventos futuros.
 */
export function simulateStructuredCredit(input = {}) {
  try {
    const { principal, monthlyRatePct, termMonths: n, system, graceMonths: g = 0, costs = [], amortizations = [], extras = [] } = input;
    if (!['price', 'sac', 'custom'].includes(system)) return fail('Selecione PRICE, SAC ou amortização personalizada.');
    if (!Number.isInteger(n) || n < 1 || n > 600 || !Number.isInteger(g) || g < 0 || g >= n) return fail('Prazo total de 1 a 600 meses e carência menor que o prazo são obrigatórios.');
    if ((input.currency !== undefined && input.currency !== 'BRL') || (input.index !== undefined && input.index !== 'pre') || input.periodRatesPct !== undefined) return fail('Esta estrutura suporta apenas BRL e taxa prefixada mensal.');
    const P = cents(principal);
    if (P === 0n) return fail('Principal deve ser maior que zero.');
    const check = buildAmortizationSchedule({ principal, monthlyRatePct, termMonths: 1, system: 'bullet' });
    if (!check.ok) return check;
    if (![costs, amortizations, extras].every(a => Array.isArray(a) && a.length <= 600)) return fail('Informe listas com até 600 eventos.');
    let financed = 0n, upfront = 0n;
    const periodCosts = new Map(), ids = new Set();
    for (const cost of costs) {
      if (!cost || typeof cost.id !== 'string' || !cost.id.trim() || cost.id.length > 80 || ids.has(cost.id)) return fail('Custos exigem identificadores únicos.');
      ids.add(cost.id);
      const value = cents(cost.amount);
      if (cost.payment === 'financed') financed += value;
      else if (cost.payment === 'upfront') upfront += value;
      else if (cost.payment === 'periodic' && Number.isInteger(cost.period) && cost.period >= 1 && cost.period <= n) periodCosts.set(cost.period, (periodCosts.get(cost.period) || 0n) + value);
      else return fail('Custo deve ser financiado, à vista ou em período válido.');
    }
    if (upfront >= P) return fail('Custos à vista devem ser menores que o principal liberado.');
    const events = list => {
      const map = new Map();
      for (const event of list) {
        if (!event || !Number.isInteger(event.period) || event.period <= g || event.period > n || map.has(event.period)) throw Error('Amortizações exigem períodos únicos após a carência e até o vencimento.');
        map.set(event.period, cents(event.amount));
      }
      return map;
    };
    const custom = events(amortizations), extra = events(extras);
    if (system !== 'custom' && custom.size) return fail('Tabela de amortização só pode ser usada no sistema personalizado.');
    if (system === 'custom' && !custom.size) return fail('Informe a tabela de amortizações de principal.');
    if (P + financed > 100000000000000n) return fail('Dívida inicial acima de R$ 1 trilhão.');
    let balance = P + financed, capitalized = 0n, interestPaid = 0n, repaid = 0n, payments = 0n, totalPeriodicCosts = 0n;
    let segment = null, segmentStart = 0;
    const rows = [];
    for (let k = 1; k <= n; k++) {
      const opening = balance;
      let interest = 0n, amortization = 0n, extraordinary = extra.get(k) || 0n, installment = 0n;
      if (k <= g || system === 'custom') {
        if (balance > 0n) {
          const accrual = buildAmortizationSchedule({ principal: show(balance), monthlyRatePct, termMonths: 1, system: 'bullet' });
          if (!accrual.ok) return accrual;
          interest = cents(accrual.totals.interest);
        }
        if (k <= g) { balance += interest; capitalized += interest; }
        else { amortization = custom.get(k) || 0n; installment = interest + amortization; }
      } else if (balance > 0n) {
        if (!segment) {
          segment = buildAmortizationSchedule({ principal: show(balance), monthlyRatePct, termMonths: n - k + 1, system });
          if (!segment.ok) return segment;
          segmentStart = k;
        }
        const row = segment.rows[k - segmentStart];
        interest = cents(row.interest); amortization = cents(row.amortization); installment = cents(row.installment);
      }
      if (k > g) {
        if (amortization + extraordinary > balance) return fail(`Amortização excede o saldo no período ${k}; nenhum ajuste foi aplicado.`);
        balance -= amortization + extraordinary;
        interestPaid += interest; repaid += amortization + extraordinary;
        if (extraordinary > 0n) segment = null;
      }
      const cost = periodCosts.get(k) || 0n;
      totalPeriodicCosts += cost;
      const cash = installment + extraordinary + cost;
      payments += cash;
      if (balance !== opening + (k <= g ? interest : 0n) - amortization - extraordinary) throw Error('Saldo não reconciliado.');
      rows.push({ period: k, opening_balance: show(opening), interest: show(interest), capitalized_interest: show(k <= g ? interest : 0n), debt_repayment: show(amortization), extraordinary_repayment: show(extraordinary), costs: show(cost), payment: show(cash), closing_balance: show(balance) });
    }
    if (balance !== 0n) return fail(`Cronograma deixa saldo residual de R$ ${show(balance).toFixed(2)}; informe amortizações suficientes.`);
    if (repaid !== P + financed + capitalized || payments !== repaid + interestPaid + totalPeriodicCosts) throw Error('Fluxos agregados não reconciliados.');
    const totalInterest = interestPaid + capitalized;
    const totalCosts = upfront + financed + totalPeriodicCosts;
    if (payments + upfront - P !== totalInterest + totalCosts) throw Error('Custo e fluxo líquido não reconciliados.');
    return { ok: true, methodology: 'structured-credit-v1', currency: 'BRL', rows,
      totals: { released_principal: principal, financed_costs: show(financed), initial_debt: show(P + financed), upfront_costs: show(upfront), net_proceeds: show(P - upfront), capitalized_interest: show(capitalized), interest_paid: show(interestPaid), total_interest: show(totalInterest), debt_repaid: show(repaid), periodic_costs: show(totalPeriodicCosts), additional_costs: show(totalCosts), payments: show(payments), total_financial_cost: show(totalInterest + totalCosts) },
      cash_flows: [{ period: 0, amount: show(P - upfront) }, ...rows.map(r => ({ period: r.period, amount: r.payment === 0 ? 0 : -r.payment }))],
      assumptions: ['BRL; taxa efetiva mensal prefixada; períodos mensais abstratos', 'carência total: juros arredondados em centavos e capitalizados mensalmente', 'PRICE/SAC calculados pelo motor existente por segmentos; extraordinária após parcela reduz parcelas futuras mantendo vencimento', 'personalizada: eventos de amortização da dívida, separados de juros e custos; saldo residual é recusado', 'custos fixos informados; financiados aumentam dívida, não o valor liberado; nenhum tributo é presumido', 'amortização da dívida inclui juros capitalizados e custos financiados; estes não são contados duas vezes no custo', 'simulação temporária, sem efeito contratual; não é CET'] };
  } catch (error) { return fail(error.message); }
}
