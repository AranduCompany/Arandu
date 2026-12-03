// Cronograma de amortização de crédito pré-fixado (PRICE, SAC e pagamento único).
//
// Fonte única dos fluxos de uma operação de crédito com taxa prefixada. Não
// usa ponto flutuante para valores monetários: principal, juros, parcelas e
// saldos são inteiros em centavos. A taxa é aplicada sobre o saldo devedor
// do período anterior, arredondada em centavos (meio para cima), como faz a
// maior parte dos contratos. Os juros de cada período saem do saldo exato, e
// só os valores apresentados são arredondados: o erro cresce no máximo meio
// centavo por período. O resíduo de arredondamento sempre cai no último período,
// e o saldo apresentado fecha em zero por construção.
//
// Não cobre: indexados (CDI, IPCA, Selic, TR), carência, amortização
// customizada e conversão de moeda. Esses casos são recusados com motivo, nunca
// calculados por suposição.
//
// Não é CET. Tarifas entram no custo total informado, não nas parcelas.

export const SCHEDULE_SYSTEMS = Object.freeze(['price', 'sac', 'bullet']);
export const SCHEDULE_MAX_TERM_MONTHS = 600;
export const SCHEDULE_MAX_AMOUNT = 1e12;
export const SCHEDULE_MAX_RATE_PCT = 1000;

const SYSTEM_LABEL = Object.freeze({
  price: 'PRICE (parcelas constantes)',
  sac: 'SAC (amortizações constantes)',
  bullet: 'pagamento único no vencimento'
});

const SYSTEM_FORMULA = Object.freeze({
  price: 'parcela = principal × i / (1 − (1 + i)^−n), em centavos; juros = saldo anterior × i; resíduo na última parcela',
  sac: 'amortização = principal / n, em centavos; juros = saldo anterior × i; resíduo na última amortização',
  bullet: 'juros capitalizados mensalmente sobre o saldo; pagamento único = principal + juros acumulados no vencimento'
});

const SYSTEM_ASSUMPTIONS = Object.freeze([
  'taxa pré-fixada, mensal, capitalizada mensalmente',
  'juros de cada período calculados sobre o saldo devedor do período anterior, em centavos',
  'sem carência',
  'sem tributos'
]);

const ROUNDING_NOTICE = 'Valores em centavos, arredondados meio para cima a cada período; o resíduo é absorvido pelo último período.';

/** Arredondamento meio para cima de um inteiro não negativo de centavos. */
const roundCents = (value) => Math.round(value);

/**
 * Valida as entradas e devolve os valores em centavos, ou o motivo da recusa.
 * Ausência nunca vira zero: o campo obrigatório precisa vir informado.
 */
export function validateScheduleInput(input = {}) {
  const system = String(input.system ?? '').trim().toLowerCase();
  if (!SCHEDULE_SYSTEMS.includes(system)) {
    return { ok: false, reason: `Sistema de amortização não suportado: ${String(input.system ?? 'ausente')}. Suportados: PRICE, SAC e pagamento único.` };
  }
  const principal = typeof input.principal === 'number' ? input.principal : (typeof input.principal === 'string' && input.principal.trim() ? Number(input.principal) : NaN);
  if (!Number.isFinite(principal) || principal <= 0 || principal > SCHEDULE_MAX_AMOUNT) {
    return { ok: false, reason: 'Principal inválido: informe um valor maior que zero e até R$ 1 trilhão.' };
  }
  const principalCents = principal * 100;
  if (Math.abs(principalCents - Math.round(principalCents)) > 1e-6) {
    return { ok: false, reason: 'Principal com mais de 2 casas decimais: use centavos.' };
  }
  const rate = typeof input.monthlyRatePct === 'number' ? input.monthlyRatePct : (typeof input.monthlyRatePct === 'string' && input.monthlyRatePct.trim() ? Number(input.monthlyRatePct) : NaN);
  if (!Number.isFinite(rate) || rate < 0 || rate > SCHEDULE_MAX_RATE_PCT) {
    return { ok: false, reason: `Taxa mensal inválida: informe um percentual de 0 a ${SCHEDULE_MAX_RATE_PCT}.` };
  }
  const term = input.termMonths;
  if (!Number.isInteger(term) || term < 1 || term > SCHEDULE_MAX_TERM_MONTHS) {
    return { ok: false, reason: `Prazo inválido: informe um número inteiro de meses de 1 a ${SCHEDULE_MAX_TERM_MONTHS}.` };
  }
  const feesRaw = input.feesAmount === undefined || input.feesAmount === null ? 0 : input.feesAmount;
  const fees = typeof feesRaw === 'number' ? feesRaw : (typeof feesRaw === 'string' && feesRaw.trim() ? Number(feesRaw) : NaN);
  if (!Number.isFinite(fees) || fees < 0 || fees > SCHEDULE_MAX_AMOUNT) {
    return { ok: false, reason: 'Tarifas inválidas: informe um valor igual ou maior que zero.' };
  }
  const feesCents = fees * 100;
  if (Math.abs(feesCents - Math.round(feesCents)) > 1e-6) {
    return { ok: false, reason: 'Tarifas com mais de 2 casas decimais: use centavos.' };
  }
  return {
    ok: true,
    value: {
      system,
      principalCents: Math.round(principalCents),
      monthlyRate: rate / 100,
      termMonths: term,
      feesCents: Math.round(feesCents)
    }
  };
}

/** Parcela PRICE exata (em centavos, real) para saldo P, taxa i e n períodos. */
function priceInstallmentCents(principalCents, i, n) {
  if (i === 0) return principalCents / n;
  return (principalCents * i) / -Math.expm1(-n * Math.log1p(i));
}

/**
 * Gera o cronograma de um crédito pré-fixado.
 *
 * @param {{system:string, principal:number, monthlyRatePct:number, termMonths:number, feesAmount?:number}} input
 * @returns {{ok:true, system:string, label:string, formula:string, assumptions:string[], rounding:string,
 *   rows:Array<{period:number, opening_balance:number, interest:number, amortization:number,
 *   installment:number, closing_balance:number, capitalized:boolean}>,
 *   totals:{principal:number, interest:number, installments:number, fees:number, total_cost:number},
 *   first_installment:number, last_installment:number, residue:number} | {ok:false, reason:string}}
 */
export function buildAmortizationSchedule(input = {}) {
  const checked = validateScheduleInput(input);
  if (!checked.ok) return checked;
  const { system, principalCents, monthlyRate: i, termMonths: n, feesCents } = checked.value;

  const rows = [];
  // Dois saldos. O exato, sem arredondamento, é a base dos juros: assim o erro
  // não se compõe período a período. O apresentado é a soma dos valores em
  // centavos mostrados ao cliente, e é ele que fecha em zero.
  let exactBalance = principalCents;
  let balance = principalCents;
  // Parcela regular: PRICE tem parcela constante; SAC tem amortização constante.
  const exactPriceCents = system === 'price' ? priceInstallmentCents(principalCents, i, n) : 0;
  const regularPriceCents = Math.round(exactPriceCents);
  const regularAmortCents = system === 'sac' ? Math.floor(principalCents / n) : null;

  for (let period = 1; period <= n; period += 1) {
    // Saldo devedor do período: principal (+ juros capitalizados, no pagamento único).
    const opening = balance;
    const interest = roundCents(exactBalance * i);
    const last = period === n;
    let row;
    if (system === 'bullet') {
      if (last) {
        // Vencimento: paga principal e todos os juros acumulados de uma vez.
        row = { amortization: principalCents, interest_paid: opening + interest - principalCents, installment: opening + interest, closing: 0, capitalized: false };
      } else {
        // Antes do vencimento nada é pago: os juros entram no saldo devedor.
        row = { amortization: 0, interest_paid: 0, installment: 0, closing: opening + interest, capitalized: true };
      }
    } else {
      let amortization;
      if (last) {
        // O último período quita exatamente o saldo, absorvendo o resíduo.
        amortization = opening;
      } else if (system === 'price') {
        amortization = Math.max(0, regularPriceCents - interest);
      } else {
        amortization = regularAmortCents;
      }
      if (amortization > opening) amortization = opening;
      row = { amortization, interest_paid: interest, installment: amortization + interest, closing: opening - amortization, capitalized: false };
    }
    rows.push({
      period,
      opening_balance: opening,
      interest,
      interest_paid: row.interest_paid,
      amortization: row.amortization,
      installment: row.installment,
      closing_balance: row.closing,
      capitalized: row.capitalized
    });
    if (system === 'bullet') exactBalance *= 1 + i;
    else if (system === 'price') exactBalance = exactBalance * (1 + i) - exactPriceCents;
    else exactBalance -= principalCents / n;
    balance = row.closing;
  }

  // Reconciliação, em centavos inteiros: o saldo termina em zero; cada linha
  // satisfaz saldo final = saldo inicial + juros − parcela; amortizações somam o
  // principal; parcelas são principal mais juros pagos.
  const sumAmort = rows.reduce((acc, row) => acc + row.amortization, 0);
  const sumInterest = rows.reduce((acc, row) => acc + row.interest, 0);
  const sumInterestPaid = rows.reduce((acc, row) => acc + row.interest_paid, 0);
  const sumInstallments = rows.reduce((acc, row) => acc + row.installment, 0);
  const rowsBalance = rows.every((row) => row.closing_balance === row.opening_balance + row.interest - row.installment);
  if (sumAmort !== principalCents || balance !== 0 || sumInterestPaid !== sumInterest || sumInstallments !== principalCents + sumInterestPaid || !rowsBalance) {
    return { ok: false, reason: 'Cronograma não reconciliou: saldo, amortizações e parcelas divergem. Nenhum valor foi apresentado.' };
  }

  const payingRows = rows.filter((row) => row.installment > 0);
  const lastRow = payingRows[payingRows.length - 1];
  const regularRow = payingRows[0];
  // Resíduo: diferença da última parcela (PRICE) ou amortização (SAC) em relação à regular.
  let residueCents = 0;
  if (system === 'price' && payingRows.length > 1) residueCents = lastRow.installment - regularRow.installment;
  if (system === 'sac' && payingRows.length > 1) residueCents = lastRow.amortization - regularRow.amortization;

  const toReais = (cents) => cents / 100;
  return {
    ok: true,
    system,
    label: SYSTEM_LABEL[system],
    formula: SYSTEM_FORMULA[system],
    assumptions: [...SYSTEM_ASSUMPTIONS],
    rounding: ROUNDING_NOTICE,
    rows: rows.map((row) => ({
      period: row.period,
      opening_balance: toReais(row.opening_balance),
      interest: toReais(row.interest),
      interest_paid: toReais(row.interest_paid),
      amortization: toReais(row.amortization),
      installment: toReais(row.installment),
      closing_balance: toReais(row.closing_balance),
      capitalized: row.capitalized
    })),
    totals: {
      principal: toReais(principalCents),
      interest: toReais(sumInterest),
      installments: toReais(sumInstallments),
      fees: toReais(feesCents),
      total_cost: toReais(sumInstallments + feesCents)
    },
    first_installment: toReais(regularRow.installment),
    last_installment: toReais(lastRow.installment),
    residue: toReais(residueCents)
  };
}
