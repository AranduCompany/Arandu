// Cronograma de amortização de crédito (PRICE, SAC e pagamento único).
//
// Fonte única dos fluxos de uma operação de crédito com taxa fixa ou taxas efetivas por período fornecidas pelo chamador.
//
// Duas representações com papéis distintos:
//
// 1. Saldo matemático de referência: aritmética de ponto fixo em BigInt, com 30
//    casas decimais, em unidades de centavo × 10^30. A taxa é convertida de forma
//    exata: usa o decimal do próprio valor recebido, sem arredondamento (até 28 casas em
//    percentual; mais que isso é recusado). O saldo devedor é a forma fechada
//    do valor presente das parcelas remanescentes (PRICE: A·(1 − v^m)/i, com
//    v = 1/(1 + i) e m = parcelas restantes; SAC: principal·m/n; pagamento único:
//    principal·(1 + i)^k). Não há recursão, portanto o erro não se acumula.
//
// 2. Valores apresentados em centavos (meio para cima), sem acúmulo de juros arredondados:
//      - PRICE e SAC: juros do período k = arredondamento do saldo MATEMÁTICO do início
//        do período × i. A parcela (PRICE) ou a amortização (SAC) regular é arredondada
//        uma vez e fica constante em todos os períodos, exceto na última, que quita o
//        saldo apresentado e absorve o resíduo acumulado. O saldo apresentado é o
//        anterior menos a amortização, então o desvio em relação ao matemático cresce no
//        máximo 1 centavo por período, e não se acumula de forma composta;
//      - pagamento único: saldo apresentado = arredondamento da dívida matemática
//        (principal × (1 + i)^k); juros do período = diferença entre saldos apresentados
//        consecutivos (capitalizados); a parcela única no vencimento é a dívida arredondada;
//      - parcela = amortização + juros; o saldo final é zero por construção.
//
// Verificações antes de qualquer número ser apresentado:
//   - reconciliação linha a linha (saldo final = saldo inicial + juros − parcela);
//   - amortizações somam o principal e o saldo termina em zero;
//   - o saldo apresentado de cada período PRICE/SAC está a no máximo 1 centavo por
//     período do saldo matemático (período k: ≤ k centavos);
//   - o total apresentado difere do total matemático em no máximo 1 centavo por
//     parcela;
//   - não há quitação antecipada por arredondamento, nem parcela intermediária
//     zerada, nem amortização inicial nula no SAC, nem valor acima de 2^53−1 centavos.
//     Qualquer violação recusa a operação com motivo.
//
// Convenção: o cronograma reproduz o cálculo matemático com arredondamento em
// centavos. Não reproduz, em geral, as convenções contratuais específicas de cada
// instituição (base de dias, feriados, data de corte, tarifas de registro, IOF).
// Essas convenções não são assumidas aqui.
//
// Não calcula indexadores diretamente: aceita taxas efetivas por período já compostas pelo chamador.
// Carência de principal com juros pagos é opcional; não cobre amortização customizada nem conversão de moeda.
//
// Não é CET. Tarifas entram no custo total informado, não nas parcelas.

export const SCHEDULE_SYSTEMS = Object.freeze(['price', 'sac', 'bullet']);
export const SCHEDULE_MAX_TERM_MONTHS = 600;
export const SCHEDULE_MAX_AMOUNT = 1e12;
export const SCHEDULE_MAX_RATE_PCT = 1000;
// Escala interna da taxa: até 28 casas decimais em percentual, sem arredondamento.
export const SCHEDULE_RATE_MAX_DECIMALS = 28;

const SYSTEM_LABEL = Object.freeze({
  price: 'PRICE (parcelas praticamente constantes)',
  sac: 'SAC (amortizações praticamente constantes)',
  bullet: 'pagamento único no vencimento'
});

const SYSTEM_FORMULA = Object.freeze({
  price: 'parcela = principal × i / (1 − (1 + i)^−n), arredondada em centavos e constante, exceto a última, que absorve o resíduo; saldo matemático = parcela × (1 − (1 + i)^−m) / i, com m parcelas restantes; juros = arredondamento do saldo matemático do início do período × i; saldo apresentado = saldo anterior − amortização',
  sac: 'amortização = principal / n, arredondada em centavos e constante, exceto a última, que absorve o resíduo; saldo matemático = principal × m / n, com m parcelas restantes; juros = arredondamento do saldo matemático do início do período × i; saldo apresentado = saldo anterior − amortização',
  bullet: 'juros capitalizados mensalmente: dívida = principal × (1 + i)^k; dívida apresentada = arredondamento da dívida matemática; pagamento único = dívida no vencimento'
});

const SYSTEM_ASSUMPTIONS = Object.freeze([
  'taxa pré-fixada, mensal, capitalizada mensalmente',
  'saldos matemáticos calculados em forma fechada, sem acúmulo de arredondamento',
  'sem carência',
  'sem tributos',
  'arredondamento em centavos, meio para cima; o resíduo de arredondamento fica na última parcela (PRICE) ou na última amortização (SAC)'
]);

const ROUNDING_NOTICE = 'Cálculo matemático com precisão de 30 casas decimais; valores apresentados em centavos, arredondados meio para cima. Em PRICE e SAC, cada saldo apresentado está a no máximo 1 centavo por período do saldo matemático, e o total a no máximo 1 centavo por parcela. O resíduo de arredondamento fica na última parcela (PRICE) ou na última amortização (SAC). Não reproduz, em geral, as convenções contratuais específicas de cada instituição.';

// Aritmética de ponto fixo: 1 unidade = 10^-30.
const SCALE = 10n ** 30n;
const HALF = SCALE / 2n;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/** Validação das entradas. Devolve valores normalizados ou o motivo. Ausência nunca vira zero. */
export function validateScheduleInput(input = {}) {
  const system = String(input.system ?? '').trim().toLowerCase();
  if (!SCHEDULE_SYSTEMS.includes(system)) {
    return { ok: false, reason: `Sistema de amortização não suportado: ${String(input.system ?? 'ausente')}. Suportados: PRICE, SAC e pagamento único.` };
  }
  const principal = typeof input.principal === 'number' ? input.principal : (typeof input.principal === 'string' && input.principal.trim() ? Number(input.principal) : NaN);
  if (!Number.isFinite(principal) || principal <= 0 || principal > SCHEDULE_MAX_AMOUNT) {
    return { ok: false, reason: 'Principal inválido: informe um valor maior que zero e até R$ 1 trilhão.' };
  }
  const principalCents = Math.round(principal * 100);
  if (principalCents / 100 !== principal) {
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
  // Taxa sem arredondamento: usa o decimal exato do valor recebido. Não há aproximação de erro
  // (o erro de uma taxa arredondada cresce de forma composta com o prazo). Recusa só se o valor
  // não couber na escala interna.
  if (exactRateFixed(rate) === null) {
    return { ok: false, reason: `Taxa mensal com mais de ${SCHEDULE_RATE_MAX_DECIMALS} casas decimais: não representável com exatidão. Informe a taxa com no máximo ${SCHEDULE_RATE_MAX_DECIMALS} casas.` };
  }
  const feesRaw = input.feesAmount === undefined || input.feesAmount === null ? 0 : input.feesAmount;
  const fees = typeof feesRaw === 'number' ? feesRaw : (typeof feesRaw === 'string' && feesRaw.trim() ? Number(feesRaw) : NaN);
  if (!Number.isFinite(fees) || fees < 0 || fees > SCHEDULE_MAX_AMOUNT) {
    return { ok: false, reason: 'Tarifas inválidas: informe um valor igual ou maior que zero.' };
  }
  const feesCents = Math.round(fees * 100);
  if (feesCents / 100 !== fees) {
    return { ok: false, reason: 'Tarifas com mais de 2 casas decimais: use centavos.' };
  }
  return {
    ok: true,
    value: {
      system,
      principalCents,
      monthlyRatePct: rate,
      termMonths: term,
      feesCents
    }
  };
}

/**
 * Taxa mensal (percentual) como fração em ponto fixo (i × 10^30), a partir do decimal exato do número
 * recebido, que é sua representação mais curta. Devolve null se não couber na escala.
 */
function exactRateFixed(monthlyRatePct) {
  const m = /^(\d+)(?:\.(\d+))?(?:e-(\d+))?$/.exec(String(monthlyRatePct));
  if (!m) return null;
  const fraction = m[2] || '';
  const exponent = m[3] ? Number(m[3]) : 0;
  const scale = fraction.length + exponent; // taxa em % = digits × 10^(−scale)
  const digits = BigInt(m[1] + fraction);
  // i = taxa / 100; i × 10^30 = digits × 10^(28 − scale).
  const shift = SCHEDULE_RATE_MAX_DECIMALS - scale;
  if (shift >= 0) return digits * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  return digits % divisor === 0n ? digits / divisor : null;
}

/** Centavos exatos (BigInt) em texto com duas casas, para comparação. */
function centsText(cents) {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  return `${negative && abs !== 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/**
 * Reais em Number somente se a formatação com duas casas reproduz exatamente os centavos.
 * Caso contrário devolve null: o valor não pode ser apresentado com a precisão exigida.
 */
export function presentable(cents) {
  const value = Number(cents) / 100;
  return value.toFixed(2) === centsText(cents) ? value : null;
}

/** Multiplicação em ponto fixo (truncada). */
const mulFixed = (a, b) => (a * b) / SCALE;

/** Arredondamento meio para cima de um valor não negativo em ponto fixo, para centavos. */
const roundToCents = (fixed) => (fixed + HALF) / SCALE;

const refuse = (reason) => ({ ok: false, reason });

/**
 * Gera o cronograma de um crédito pré-fixado.
 *
 * @param {{system:string, principal:number, monthlyRatePct:number, termMonths:number, feesAmount?:number}} input
 * @returns {{ok:true, system:string, label:string, formula:string, assumptions:string[], rounding:string,
 *   rows:Array<{period:number, opening_balance:number, interest:number, interest_paid:number,
 *   amortization:number, installment:number, closing_balance:number, capitalized:boolean}>,
 *   totals:{principal:number, interest:number, installments:number, fees:number, total_cost:number},
 *   first_installment:number, last_installment:number, residue:number, tolerance:number} | {ok:false, reason:string}}
 */
export function buildAmortizationSchedule(input = {}) {
  const checked = validateScheduleInput(input);
  if (!checked.ok) return checked;
  const { system, principalCents, monthlyRatePct, termMonths: n, feesCents } = checked.value;
  if (input.grace !== undefined) return buildPrincipalGraceSchedule(input, checked.value);
  // Uma taxa efetiva por período, já composta por convenção explícita pelo
  // chamador. A aritmética, reconciliação e limites continuam neste motor.
  let periodRates = null;
  if (input.periodRatesPct !== undefined) {
    if (!Array.isArray(input.periodRatesPct) || input.periodRatesPct.length !== n) return refuse('Informe uma taxa efetiva para cada período.');
    periodRates = [];
    for (const rate of input.periodRatesPct) {
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > SCHEDULE_MAX_RATE_PCT || exactRateFixed(rate) === null) return refuse('Taxa efetiva de período inválida ou não representável.');
      periodRates.push(exactRateFixed(rate));
    }
  }
  const N = BigInt(n);
  const P = BigInt(principalCents);
  const Pfp = P * SCALE; // principal em centavos × 10^30
  const I = exactRateFixed(monthlyRatePct); // i × 10^30, exato
  const Q = SCALE + I;
  const assumptions = [...SYSTEM_ASSUMPTIONS];

  // Saldo matemático de referência após k períodos (k = 0..n), em centavos × 10^30.
  // Pagamento único: dívida capitalizada. PRICE/SAC: saldo devedor em forma fechada.
  const exact = new Array(n + 1);
  let exactTotalFp; // total matemático a pagar, mesma escala
  let regularCents = 0n; // PRICE: parcela constante; SAC: amortização constante (centavos)

  if (periodRates) {
    assumptions.splice(0, 2, 'taxas efetivas fornecidas para cada período; resultado condicionado à trajetória informada', 'saldos matemáticos em ponto fixo, sem juros monetários arredondados acumulados');
    if (system === 'bullet') {
      exact[0] = Pfp;
      for (let k = 1; k <= n; k += 1) exact[k] = mulFixed(exact[k - 1], SCALE + periodRates[k - 1]);
      exactTotalFp = exact[n];
    } else if (system === 'sac') {
      for (let k = 0; k <= n; k += 1) exact[k] = Pfp * BigInt(n - k) / N;
      regularCents = roundToCents(Pfp / N);
      exactTotalFp = Pfp;
      for (let k = 1; k <= n; k += 1) exactTotalFp += mulFixed(exact[k - 1], periodRates[k - 1]);
    } else {
      // Desconto de cada parcela pelo produto das taxas futuras. A relação
      // reversa calcula a anuidade remanescente sem perder precisão por subtração.
      const annuity = new Array(n + 1);
      annuity[n] = 0n;
      for (let k = n - 1; k >= 0; k -= 1) annuity[k] = (SCALE + annuity[k + 1]) * SCALE / (SCALE + periodRates[k]);
      if (annuity[0] === 0n) return refuse('Taxas não permitem calcular a parcela.');
      const payment = Pfp * SCALE / annuity[0];
      for (let k = 0; k <= n; k += 1) exact[k] = payment * annuity[k] / SCALE;
      exactTotalFp = payment * N;
      regularCents = roundToCents(payment);
    }
  } else if (system === 'bullet') {
    let growth = SCALE; // (1 + i)^k
    for (let k = 0; k <= n; k += 1) {
      exact[k] = (Pfp * growth) / SCALE;
      growth = mulFixed(growth, Q);
    }
    exactTotalFp = exact[n];
  } else if (system === 'sac' || I === 0n) {
    for (let k = 0; k <= n; k += 1) exact[k] = (Pfp * BigInt(n - k)) / N;
    regularCents = roundToCents(Pfp / N);
    // Total do SAC = principal + juros de cada período sobre o saldo matemático do início.
    exactTotalFp = Pfp;
    if (I !== 0n) for (let k = 1; k <= n; k += 1) exactTotalFp += (exact[k - 1] * I) / SCALE;
  } else {
    // PRICE: A = P·i / (1 − v^n); saldo após k períodos = A·(1 − v^(n−k)) / i.
    const v = (SCALE * SCALE) / Q;
    const vp = new Array(n + 1);
    vp[0] = SCALE;
    for (let m = 1; m <= n; m += 1) vp[m] = mulFixed(vp[m - 1], v);
    const payment = (Pfp * I) / (SCALE - vp[n]); // A em centavos × 10^30
    for (let k = 0; k <= n; k += 1) exact[k] = (payment * (SCALE - vp[n - k])) / I;
    exactTotalFp = payment * N;
    regularCents = roundToCents(payment);
  }

  const rows = [];
  let sumInterest = 0n;
  let sumInterestPaid = 0n;
  let sumInstallments = 0n;
  let sumAmort = 0n;

  if (system === 'bullet') {
    // Pagamento único: saldos apresentados são a dívida arredondada; juros são as diferenças.
    const dueCents = roundToCents(exact[n]);
    let closingPrev = P;
    for (let k = 1; k <= n; k += 1) {
      const last = k === n;
      let closing;
      let interest;
      let installment;
      let amortization;
      let interestPaid;
      if (last) {
        closing = 0n;
        installment = dueCents;
        interest = installment - closingPrev;
        amortization = P;
        interestPaid = installment - P;
      } else {
        closing = roundToCents(exact[k]);
        interest = closing - closingPrev;
        installment = 0n;
        amortization = 0n;
        interestPaid = 0n;
      }
      if (interest < 0n) return refuse('Cronograma não reconciliou: juros negativos. Nenhum valor foi apresentado.');
      if (installment > MAX_SAFE || closing > MAX_SAFE) {
        return refuse('Estimativa não calculável: valores acima do limite de representação em centavos (R$ 90 trilhões). Cronograma não apresentado.');
      }
      sumInterest += interest;
      sumInterestPaid += interestPaid;
      sumInstallments += installment;
      sumAmort += amortization;
      rows.push({ period: k, opening_balance: closingPrev, interest, interest_paid: interestPaid, amortization, installment, closing_balance: closing, capitalized: !last });
      closingPrev = closing;
    }
  } else {
    // PRICE e SAC: parcela (PRICE) ou amortização (SAC) regular constante em centavos.
    // Juros = saldo matemático do início × i, arredondado. O último período quita o saldo.
    // Como o saldo apresentado não usa juros já arredondados para calcular o seguinte, o
    // desvio em relação ao matemático cresce no máximo 1 centavo por período (verificado abaixo).
    let opening = P;
    for (let k = 1; k <= n; k += 1) {
      const last = k === n;
      const rateForPeriod = periodRates ? periodRates[k - 1] : I;
      const interest = rateForPeriod === 0n ? 0n : roundToCents((exact[k - 1] * rateForPeriod) / SCALE);
      let amortization;
      if (last) amortization = opening; // resíduo acumulado cai no último período
      else if (system === 'price') amortization = regularCents - interest;
      else amortization = regularCents;
      if (amortization < 0n) {
        return refuse('Estimativa não calculável: juros arredondados superam a parcela regular em centavos. Cronograma não apresentado.');
      }
      if (!last && system === 'sac' && amortization === 0n) {
        return refuse(`Estimativa não calculável: no SAC, com o principal de R$ ${(principalCents / 100).toFixed(2)} em ${n} meses, a amortização mensal fica zerada em centavos. Aumente o principal ou reduza o prazo.`);
      }
      const installment = amortization + interest;
      const closing = opening - amortization;
      if (!last && installment === 0n) {
        return refuse(`Estimativa não calculável: no período ${k} a parcela ficaria zerada em centavos. Aumente o principal ou reduza o prazo.`);
      }
      if (!last && closing <= 0n) {
        return refuse(`Estimativa não calculável: o arredondamento em centavos quitaria a operação no período ${k}, antes do prazo de ${n} meses. Revise o principal ou o prazo.`);
      }
      // Limite do desvio: no máximo 1 centavo por período, em relação ao saldo matemático.
      const drift = closing * SCALE - exact[k];
      const driftAbs = drift < 0n ? -drift : drift;
      if (driftAbs > BigInt(k) * SCALE) {
        return refuse('Cronograma não reconciliou: o saldo apresentado se afastou do matemático além do limite de 1 centavo por período. Nenhum valor foi apresentado.');
      }
      if (installment > MAX_SAFE || closing > MAX_SAFE || opening > MAX_SAFE) {
        return refuse('Estimativa não calculável: valores acima do limite de representação em centavos (R$ 90 trilhões). Cronograma não apresentado.');
      }
      sumInterest += interest;
      sumInterestPaid += interest;
      sumInstallments += installment;
      sumAmort += amortization;
      rows.push({ period: k, opening_balance: opening, interest, interest_paid: interest, amortization, installment, closing_balance: closing, capitalized: false });
      opening = closing;
    }
    if (opening !== 0n) return refuse('Cronograma não reconciliou: o saldo não zerou no vencimento. Nenhum valor foi apresentado.');
  }

  // Reconciliação em centavos inteiros: linha a linha e no agregado.
  const rowsOk = rows.every((row) => row.closing_balance === row.opening_balance + row.interest - row.installment);
  if (!rowsOk) return refuse('Cronograma não reconciliou: saldo, juros e parcela divergem em alguma linha. Nenhum valor foi apresentado.');
  if (sumAmort !== P) return refuse('Cronograma não reconciliou: amortizações não somam o principal. Nenhum valor foi apresentado.');
  if (sumInterestPaid !== sumInterest) return refuse('Cronograma não reconciliou: juros pagos e juros apurados divergem. Nenhum valor foi apresentado.');
  if (sumInstallments !== P + sumInterestPaid) return refuse('Cronograma não reconciliou: parcelas e principal divergem. Nenhum valor foi apresentado.');

  // Conferência contra o cálculo matemático: desvio do total ≤ 1 centavo por parcela.
  const presentedTotalFp = sumInstallments * SCALE;
  const deviation = presentedTotalFp > exactTotalFp ? presentedTotalFp - exactTotalFp : exactTotalFp - presentedTotalFp;
  if (deviation > (N + 1n) * SCALE) {
    return refuse('Estimativa não calculável: o total apresentado divergiu do cálculo matemático além da tolerância de 1 centavo por parcela. Nenhum valor foi apresentado.');
  }

  // Resíduo: PRICE, diferença entre a última e a primeira parcela; SAC, entre a última e a primeira amortização.
  // Pagamento único não tem parcela regular.
  const payingRows = rows.filter((row) => row.installment > 0n);
  const firstRow = payingRows[0];
  const lastRow = payingRows[payingRows.length - 1];
  let residueCents = 0n;
  if (system === 'price' && payingRows.length > 1) residueCents = lastRow.installment - firstRow.installment;
  if (system === 'sac' && payingRows.length > 1) residueCents = lastRow.amortization - firstRow.amortization;

  const totalCostCents = sumInstallments + BigInt(feesCents);
  if (totalCostCents > MAX_SAFE) {
    return refuse('Estimativa não calculável: custo total acima do limite de representação em centavos. Cronograma não apresentado.');
  }
  // Todo valor apresentado precisa reproduzir os centavos exatos. Se algum não reproduzir,
  // o cronograma inteiro é recusado: nenhum valor arredondado silenciosamente.
  const presentedCents = [P, sumInterest, sumInstallments, BigInt(feesCents), totalCostCents, firstRow.installment, lastRow.installment, residueCents, N + 1n];
  for (const row of rows) {
    presentedCents.push(row.opening_balance, row.interest, row.interest_paid, row.amortization, row.installment, row.closing_balance);
  }
  if (presentedCents.some((cents) => presentable(cents) === null)) {
    return refuse('Estimativa não apresentável: um valor do cronograma excede a precisão de centavos exatos em reais. Nenhum valor foi apresentado.');
  }
  const toReais = (cents) => presentable(cents);
  return {
    ok: true,
    system,
    label: SYSTEM_LABEL[system],
    formula: periodRates ? 'Taxas efetivas por período; PRICE usa desconto das parcelas pela trajetória informada, SAC amortiza o principal regularmente e pagamento único capitaliza até o vencimento.' : SYSTEM_FORMULA[system],
    assumptions,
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
      principal: toReais(P),
      interest: toReais(sumInterest),
      installments: toReais(sumInstallments),
      fees: toReais(BigInt(feesCents)),
      total_cost: toReais(totalCostCents)
    },
    first_installment: toReais(firstRow.installment),
    last_installment: toReais(lastRow.installment),
    residue: toReais(residueCents),
    // Tolerância admitida entre o total apresentado e o matemático, em reais: 1 centavo por parcela.
    tolerance: toReais(N + 1n)
  };
}

/** Carência de principal: juros pagos mensalmente; prazo total inclui a carência. */
function buildPrincipalGraceSchedule(input, validated) {
  const grace = input.grace;
  if (!grace || typeof grace !== 'object' || Array.isArray(grace) || grace.type !== 'principal_interest_paid') {
    return refuse('Modalidade de carência não suportada: informe principal_interest_paid.');
  }
  const g = grace.months;
  const { system, principalCents, monthlyRatePct, termMonths: n } = validated;
  if (!Number.isInteger(g) || g < 1 || g >= n) return refuse('Carência inválida: informe meses inteiros entre 1 e o prazo total menos um.');
  if (system === 'bullet') return refuse('Carência com juros pagos não é suportada para pagamento único.');
  if (input.periodRatesPct !== undefined) return refuse('Carência com taxas variáveis ou indexadas ainda não é suportada.');
  const { grace: ignored, ...remaining } = input;
  const schedule = buildAmortizationSchedule({ ...remaining, termMonths: n - g });
  if (!schedule.ok) return schedule;
  const principal = BigInt(principalCents);
  const interest = roundToCents(principal * exactRateFixed(monthlyRatePct));
  const showInterest = presentable(interest);
  // O erro de cada fluxo de carência é no máximo meio centavo. Somado ao
  // limite já verificado da suboperação, cabe em n + 1 centavos.
  const exactGraceInterest = principal * exactRateFixed(monthlyRatePct);
  const graceError = interest * SCALE >= exactGraceInterest ? interest * SCALE - exactGraceInterest : exactGraceInterest - interest * SCALE;
  if (graceError * 2n > SCALE) return refuse('Cronograma não reconciliou: arredondamento da carência inválido.');
  const cents = (number) => BigInt(number.toFixed(2).replace('.', ''));
  if (graceError * BigInt(g) + cents(schedule.tolerance) * SCALE > (BigInt(n) + 1n) * SCALE) return refuse('Cronograma não reconciliou: tolerância total excedida.');
  const interestTotal = cents(schedule.totals.interest) + interest * BigInt(g);
  const installmentsTotal = cents(schedule.totals.installments) + interest * BigInt(g);
  const costTotal = cents(schedule.totals.total_cost) + interest * BigInt(g);
  if ([interest, interestTotal, installmentsTotal, costTotal].some(value => value > MAX_SAFE || presentable(value) === null)) {
    return refuse('Estimativa não apresentável: valores da carência excedem o limite de centavos exatos.');
  }
  const opening = presentable(principal);
  const rows = Array.from({ length: g }, (_, index) => ({
    period: index + 1, opening_balance: opening, interest: showInterest,
    interest_paid: showInterest, amortization: 0, installment: showInterest,
    closing_balance: opening, capitalized: false
  }));
  rows.push(...schedule.rows.map(row => ({ ...row, period: row.period + g })));
  return {
    ...schedule,
    formula: `Carência: juros pagos = principal × taxa mensal efetiva, arredondados em centavos. Após a carência: ${schedule.formula}`,
    assumptions: schedule.assumptions.map(item => item === 'sem carência' ? `carência de principal por ${g} meses com pagamento de juros; prazo total de ${n} meses` : item),
    rows,
    totals: { ...schedule.totals, interest: presentable(interestTotal), installments: presentable(installmentsTotal), total_cost: presentable(costTotal) },
    first_installment: showInterest,
    tolerance: presentable(BigInt(n) + 1n),
    grace: { type: grace.type, months: g, amortization_months: n - g }
  };
}

/** Valor presente das parcelas do cronograma, à taxa mensal informada.
 * Cada fluxo é descontado e arredondado em centavos, meio para cima; tarifas
 * são assumidas à vista (período zero). Não representa liquidação antecipada.
 */
export function presentValueSchedule(input = {}, discountRatePct) {
  const schedule = buildAmortizationSchedule(input);
  if (!schedule.ok) return schedule;
  return presentValuePayments(schedule.rows.map(row => row.installment), schedule.totals.fees, discountRatePct);
}

/** Desconta pagamentos mensais consecutivos a partir do mês 1, com custo inicial no mês zero. */
export function presentValuePayments(payments, initialCost, discountRatePct) {
  const validMoney = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && Number(value.toFixed(2)) === value && value <= Number.MAX_SAFE_INTEGER / 100;
  if (!Array.isArray(payments) || payments.length > SCHEDULE_MAX_TERM_MONTHS || !validMoney(initialCost) || Array.from(payments).some(value => !validMoney(value))) return refuse('Informe fluxos de pagamento válidos em centavos.');
  const rate = typeof discountRatePct === 'string' && discountRatePct.trim() ? Number(discountRatePct) : discountRatePct;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > SCHEDULE_MAX_RATE_PCT || exactRateFixed(rate) === null) return refuse('Informe taxa mensal de desconto entre 0% e 1000%, representável com exatidão.');
  const discount = exactRateFixed(rate);
  const toCents = (value) => BigInt(value.toFixed(2).replace('.', ''));
  const gcd = (a, b) => b === 0n ? a : gcd(b, a % b);
  const divisor = gcd(SCALE, SCALE + discount);
  const numeratorStep = SCALE / divisor, denominatorStep = (SCALE + discount) / divisor;
  let numerator = 1n, denominator = 1n;
  let total = toCents(initialCost);
  const rows = [];
  for (const [index, payment] of payments.entries()) {
    numerator *= numeratorStep;
    denominator *= denominatorStep;
    const cents = toCents(payment);
    const value = (2n * cents * numerator + denominator) / (2n * denominator);
    const shown = presentable(value);
    if (shown === null) return refuse('Valor presente não pode ser apresentado com centavos exatos.');
    total += value;
    if (total > MAX_SAFE) return refuse('Valor presente excede o limite de centavos.');
    rows.push({ period: index + 1, cash_flow: payment, present_value: shown });
  }
  const shownTotal = presentable(total);
  if (shownTotal === null) return refuse('Valor presente total não pode ser apresentado com centavos exatos.');
  return { ok: true, rows, fees_at_start: initialCost, total: shownTotal, discount_rate_month_pct: rate };
}
