// Produtos financeiros: o catálogo de campos (product-fields.mjs, reexportado aqui) mais as estimativas próprias do Arandu.
// Tela que só precisa dos campos importa product-fields.mjs e não carrega o motor de amortização.
import { buildAmortizationSchedule, SCHEDULE_SYSTEMS } from './amortization.mjs';
import { PERCENT_MAX, SHARE_HARD_LIMIT, SHARE_TOLERANCE } from './product-fields.mjs';
import { indexName } from './proposal-rate.mjs';

export * from './product-fields.mjs';

// Do not let JS coercion turn missing rates, booleans or arrays into money.
// Estimates also consume historical records that may bypass normalization.
function calculationNumber(raw, fallback = NaN) {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return NaN;
  const value = Number(raw);
  return Number.isFinite(value) ? value : NaN;
}

function within(value, min, max, integer = false) {
  return Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value));
}

/**
 * Pós-fixado depende de uma curva futura do indexador. Projetar exigiria arbitrar uma hipótese de CDI/IPCA, e essa hipótese viraria o
 * resultado. É o primeiro motivo dito: preencher o que falta não tornaria a proposta calculável. Nulo quando a taxa não é indexada.
 */
export function indexedRateReason(terms) {
  const index = terms?.index;
  return index && index !== 'pre' ? `Estimativa não calculável: taxa indexada a ${indexName(index)} depende de projeção do indexador, que o Arandu não arbitra.` : null;
}

/**
 * Estimativa de custo total de crédito.
 *
 * O Arandu nunca inventa CET. Quando o provedor informa `cet_year`, ele é
 * exibido como dado declarado. Esta função é outra coisa: uma projeção própria,
 * que só existe quando TODOS os insumos existem e a matemática é aplicável.
 *
 * Nunca devolve número sem dizer como chegou nele, e nunca devolve número
 * quando a fórmula não vale para o caso. Em vez de `null` mudo, devolve o
 * motivo — a interface mostra o motivo no lugar do valor.
 *
 * @returns {{estimate: true, ...} | {estimate: false, reason: string}}
 */
export function estimateCreditTotalCost(proposal) {
  const indexed = indexedRateReason(proposal);
  if (indexed) return { estimate: false, reason: indexed };
  const amount = calculationNumber(proposal?.offered_amount);
  const rate = calculationNumber(proposal?.interest_rate_month);
  const term = calculationNumber(proposal?.term_months);
  const fees = calculationNumber(proposal?.fees_amount, 0);
  const missing = [];
  if (!within(amount, Number.MIN_VALUE, 1e12)) missing.push('valor ofertado válido');
  if (!within(rate, 0, PERCENT_MAX)) missing.push('taxa mensal válida');
  if (!within(term, 1, 600, true)) missing.push('prazo válido');
  if (!within(fees, 0, 1e12)) missing.push('tarifas válidas');
  if (missing.length) {
    return { estimate: false, reason: `Estimativa não calculável: falta ${missing.join(', ')}.` };
  }
  // Customizada depende de tabela própria da instituição: não há fórmula a aplicar.
  const amortization = proposal?.amortization || 'price';
  if (!SCHEDULE_SYSTEMS.includes(amortization)) {
    return {
      estimate: false,
      reason: `Estimativa não calculável: a amortização ${String(amortization).toUpperCase()} depende de tabela própria da instituição. O Arandu calcula PRICE, SAC e pagamento único.`
    };
  }
  const grace = calculationNumber(proposal?.grace_months, 0);
  if (!within(grace, 0, 120, true)) {
    return { estimate: false, reason: 'Estimativa não calculável: carência inválida.' };
  }
  if (grace > 0) {
    return {
      estimate: false,
      reason: 'Estimativa não calculável: há carência, e o tratamento dos juros no período de carência varia por contrato.'
    };
  }
  // O cronograma é a fonte única: parcelas, juros e custo total saem dele, em centavos.
  const schedule = buildAmortizationSchedule({
    system: amortization,
    principal: amount,
    monthlyRatePct: rate,
    termMonths: term,
    feesAmount: fees
  });
  if (!schedule.ok) {
    return { estimate: false, reason: `Estimativa não calculável: ${schedule.reason.replace(/\.$/, '')}.` };
  }
  const cet = calculationNumber(proposal?.cet_year);
  return {
    estimate: true,
    declared_cet_year: within(cet, 0, PERCENT_MAX) ? cet : null,
    basis: 'estimativa calculada pelo Arandu a partir do cronograma; não é CET e não substitui o custo informado pelo provedor.',
    formula: schedule.formula,
    inputs: { offered_amount: amount, interest_rate_month: rate, term_months: term, fees_amount: fees, amortization },
    assumptions: [...schedule.assumptions, `sistema de amortização: ${schedule.label}`],
    unit: 'BRL',
    system: amortization,
    installment: schedule.first_installment,
    last_installment: schedule.last_installment,
    total_interest: schedule.totals.interest,
    residue: schedule.residue,
    total_cost: schedule.totals.total_cost,
    schedule_rounding: schedule.rounding
  };
}

/**
 * Custo mensal estimado de adquirência.
 *
 * Soma o custo variável de cada fatia declarada pela empresa com o custo fixo
 * do provedor. **Antecipação fica deliberadamente de fora**: calculá-la exigiria
 * o volume efetivamente antecipado e o prazo médio, que a empresa não declara
 * nesta fase — embutir uma hipótese aqui mudaria a ordem das propostas sem que
 * ninguém visse a hipótese.
 *
 * @returns {{estimate: true, ...} | {estimate: false, reason: string}}
 */
export function estimateAcquiringMonthlyCost(demand, proposal) {
  const volume = calculationNumber(demand?.monthly_volume);
  if (!within(volume, Number.MIN_VALUE, 1e12)) {
    return { estimate: false, reason: 'Estimativa não calculável: falta o faturamento mensal em cartões.' };
  }
  const slices = [
    { key: 'debit', label: 'débito', share: demand?.share_debit, rate: proposal?.mdr_debit },
    { key: 'credit_cash', label: 'crédito à vista', share: demand?.share_credit_cash, rate: proposal?.mdr_credit_cash },
    { key: 'credit_installment', label: 'parcelado', share: demand?.share_credit_installment, rate: proposal?.mdr_credit_installment },
    { key: 'pix', label: 'PIX', share: demand?.share_pix, rate: proposal?.pix_fee }
  ];
  let variable = 0;
  let declaredShare = 0;
  const shares = {};
  const rates = {};
  for (const slice of slices) {
    if (slice.share === null || slice.share === undefined) continue;
    const share = calculationNumber(slice.share);
    if (!within(share, 0, 100)) {
      return { estimate: false, reason: `Estimativa não calculável: fatia de ${slice.label} inválida.` };
    }
    if (share === 0) continue;
    const rate = calculationNumber(slice.rate);
    if (!within(rate, 0, 100)) {
      return { estimate: false, reason: `Estimativa não calculável: a empresa declarou ${share}% em ${slice.label}, mas a proposta não informou a taxa correspondente.` };
    }
    shares[slice.key] = share;
    rates[slice.key] = rate;
    declaredShare += share;
    variable += volume * (share / 100) * (rate / 100);
  }
  if (!declaredShare) {
    return { estimate: false, reason: 'Estimativa não calculável: o perfil de recebimentos não declara nenhuma fatia.' };
  }
  if (declaredShare > 100 + SHARE_HARD_LIMIT) {
    return { estimate: false, reason: 'Estimativa não calculável: o mix de recebimentos excede 100% além da tolerância permitida.' };
  }
  const terminals = calculationNumber(demand?.terminals, 0);
  const terminalRent = calculationNumber(proposal?.terminal_rent, 0);
  const gateway = calculationNumber(proposal?.gateway_cost, 0);
  if (!within(terminals, 0, 100000, true) || !within(terminalRent, 0, 1e6) || !within(gateway, 0, 1e6)) {
    return { estimate: false, reason: 'Estimativa não calculável: custo fixo (terminais ou gateway) com valor inválido.' };
  }
  const fixed = terminals * terminalRent + gateway;
  return {
    estimate: true,
    basis: 'estimativa calculada pelo Arandu com o perfil declarado pela empresa; não inclui antecipação nem tributos.',
    formula: 'custo = Σ(volume × fatia% × taxa%) + terminais × aluguel + gateway',
    inputs: { monthly_volume: volume, shares, rates, terminals, terminal_rent: terminalRent, gateway_cost: gateway },
    assumptions: [
      'perfil de recebimentos informado pela empresa',
      'sem antecipação (exigiria volume antecipado e prazo médio)',
      'sem tributos'
    ],
    // Quando as fatias não somam 100%, a estimativa cobre só o que foi
    // declarado. O número sozinho enganaria; a cobertura vai junto.
    declared_share: Math.round(declaredShare * 100) / 100,
    covers_full_volume: Math.abs(declaredShare - 100) <= SHARE_TOLERANCE,
    unit: 'BRL/mês',
    variable_cost: Math.round(variable * 100) / 100,
    fixed_cost: Math.round(fixed * 100) / 100,
    total_cost: Math.round((variable + fixed) * 100) / 100
  };
}
