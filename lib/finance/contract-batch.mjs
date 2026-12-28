import { contractTermsFromOperation } from './decided-contract-terms.mjs';
import { AMORTIZATION, DI_CONVENTIONS, IPCA_CONVENTIONS, IPCA_NEGATIVE_POLICIES, MONTHLY_SCHEDULE } from './contract-terms.mjs';
import { nationalBankHolidaysBetween } from './brazil-bank-holidays.mjs';
import { BATCH_INDEXERS } from './intent-actions.mjs';

// Contratos de várias operações em CDI e IPCA de uma vez (ARA-34). A carteira que veio de planilha não traz os termos que o cálculo do
// índice exige, e registrar um a um segura a posição inteira. Aqui só se monta o que será gravado: o que a operação já informa vem dela, o
// resto é declarado pela pessoa. Percentual, spread, convenção, feriados, defasagem, regra de inflação negativa, amortização, calendário
// de pagamento e aviso prévio que faltam são recusados, nunca presumidos.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CALENDAR_LIMIT = 2000;
const blank = (value) => value === undefined || value === null || String(value).trim() === '';
/** Taxa do contrato: até quatro casas, a mesma precisão que a leitura do CDI aceita. */
const rate = (value, max) => { const n = Number(value); return Number.isFinite(n) && n >= 0 && n <= max && Math.abs(n * 1e4 - Math.round(n * 1e4)) < 1e-6 ? n : null; };

export const CALENDARS = Object.freeze({ national: 'Feriados bancários nacionais da vigência', none: 'Nenhum feriado' });
/** Quando o contrato paga. O cálculo só lê o mensal; o outro é registrado sem virar mensal. */
export const PAYMENTS = Object.freeze({ monthly: 'Todo mês, sem carência, no fim do período', other: 'De outro jeito' });
/** Tarifas do contrato em CDI. "Nenhuma" é declaração da pessoa e entra como tarifa de valor zero, a forma que o cálculo reconhece; o resto fica como falta. */
export const FEES = Object.freeze({ none: 'Nenhuma tarifa', other: 'Há tarifas, ou não sei agora' });
const NO_FEE = Object.freeze([Object.freeze({ service: 'Sem tarifa', unit: 'one_off', amount: 0 })]);
export const LAGS = Object.freeze({ 0: 'IPCA do próprio mês', 1: 'IPCA do mês anterior', 2: 'IPCA de dois meses antes' });
/** O que é igual para todos os contratos de cada índice, além do aviso prévio. */
export const SHARED_TERMS = Object.freeze({ cdi: ['convention', 'calendar', 'di_payments', 'di_fees'], ipca: ['ipca_convention', 'ipca_lag_months', 'ipca_negative_policy', 'payments'] });
export { BATCH_INDEXERS };
/** Índices presentes, na ordem da tela, e como se fala deles: "CDI", "IPCA" ou "CDI e IPCA". */
export const batchIndexers = (rows) => BATCH_INDEXERS.filter((key) => rows.some((row) => row.indexer === key));
export const indexersText = (keys) => (keys.length ? keys : BATCH_INDEXERS).map((key) => key.toUpperCase()).join(' e ');

/**
 * Operações ativas em CDI ou IPCA sem contrato. `existing` conta contratos da mesma instituição e empresa que nenhuma operação usa: um deles pode
 * ser o desta, e vincular é melhor que registrar outro.
 */
export function operationsWithoutContract(facilities, contracts = []) {
  const used = new Set(facilities.map((row) => row.contract_id).filter(Boolean));
  return facilities.filter((row) => row.status === 'active' && BATCH_INDEXERS.includes(row.indexer) && !row.contract_id && row.provider_id)
    .map((row) => ({ facility: row, existing: contracts.filter((c) => c.provider_id === row.provider_id && (c.legal_entity_id ?? null) === (row.legal_entity_id ?? null) && c.product === 'credit' && !used.has(c.id)).length }))
    .sort((a, b) => a.existing - b.existing || String(a.facility.name).localeCompare(String(b.facility.name), 'pt-BR'));
}

const spreadOf = (input, errors, missing) => {
  if (blank(input.spread_pct_year)) { errors.spread_pct_year = missing; return null; }
  const spread = rate(input.spread_pct_year, 100);
  if (spread === null) errors.spread_pct_year = 'Use um spread de 0 a 100, com até quatro casas.';
  return spread;
};

function amortizationOf(facility, input, errors, notes) {
  if (!AMORTIZATION.includes(input.amortization)) errors.amortization = 'Escolha a amortização que está no contrato.';
  else if (!blank(facility.amortization) && facility.amortization !== input.amortization) notes.push('Amortização diferente da que está na operação: enquanto as duas não baterem, a posição não calcula esta operação.');
}

/** Termos do CDI: percentual, spread e amortização de cada contrato; convenção, feriados, pagamento e tarifas de todos. */
function diTerms(facility, input, shared, { starts, ends }, errors, notes) {
  const percentage = blank(input.di_percentage) ? null : rate(input.di_percentage, 1000);
  if (blank(input.di_percentage)) errors.di_percentage = 'Informe o percentual: 100 em "CDI + spread", 110 em "110% do CDI".';
  else if (!percentage) errors.di_percentage = 'Use um percentual maior que zero e até 1000, com até quatro casas.';
  const spread = spreadOf(input, errors, 'Informe o spread, ou 0 quando o contrato só tem o percentual do CDI.');
  if (!DI_CONVENTIONS.includes(shared.convention)) errors.convention = 'Escolha a convenção que está nos contratos.';
  if (!Object.hasOwn(CALENDARS, shared.calendar ?? '')) errors.calendar = 'Escolha os feriados que os contratos usam.';
  let calendar = null;
  if (!errors.calendar && !errors.starts_on && !errors.ends_on) {
    const days = shared.calendar === 'national' ? nationalBankHolidaysBetween(starts, ends) : [];
    calendar = days.join(',') || 'nenhum';
    if (calendar.length > CALENDAR_LIMIT) errors.ends_on = 'Vigência longa demais para listar os feriados aqui. Registre este contrato pela operação.';
  }
  amortizationOf(facility, input, errors, notes);
  if (!Object.hasOwn(PAYMENTS, shared.di_payments ?? '')) errors.di_payments = 'Escolha quando os contratos pagam.';
  if (!Object.hasOwn(FEES, shared.di_fees ?? '')) errors.di_fees = 'Escolha se os contratos têm tarifas.';
  const without = [input.amortization === 'customizada' ? 'amortização PRICE, SAC ou Bullet' : null, shared.di_payments === 'other' ? 'pagamento mensal' : null, shared.di_fees === 'other' ? 'as tarifas nos termos' : null].filter(Boolean);
  if (without.length) notes.push(`Sem ${without.join(', ').replace(/, ([^,]*)$/, ' e $1')}, a posição lê o saldo e os juros, mas não monta as parcelas desta operação.`);
  return { spread_pct_year: spread, di_percentage: percentage, di_convention: shared.convention, di_calendar: calendar, amortization: input.amortization,
    ...(shared.di_payments === 'monthly' ? { payment_schedule: MONTHLY_SCHEDULE } : {}), ...(shared.di_fees === 'none' ? { fees: NO_FEE.map((fee) => ({ ...fee })) } : {}) };
}

/** Termos do IPCA: spread e amortização de cada contrato; correção, defasagem, inflação negativa e pagamento de todos. */
function ipcaTerms(facility, input, shared, errors, notes) {
  const spread = spreadOf(input, errors, 'Informe o spread: 6,5 em "IPCA + 6,5% a.a.", ou 0 quando o contrato só corrige pelo IPCA.');
  amortizationOf(facility, input, errors, notes);
  if (!IPCA_CONVENTIONS.includes(shared.ipca_convention)) errors.ipca_convention = 'Escolha a convenção que está nos contratos.';
  if (blank(shared.ipca_lag_months) || !Object.hasOwn(LAGS, String(shared.ipca_lag_months))) errors.ipca_lag_months = 'Escolha de qual mês é o IPCA que corrige a parcela.';
  if (!IPCA_NEGATIVE_POLICIES.includes(shared.ipca_negative_policy)) errors.ipca_negative_policy = 'Escolha o que os contratos fazem num mês de IPCA negativo.';
  if (!Object.hasOwn(PAYMENTS, shared.payments ?? '')) errors.payments = 'Escolha quando os contratos pagam.';
  if (input.amortization === 'customizada') notes.push('Com amortização própria do contrato, a posição ainda não calcula esta operação.');
  if (shared.payments === 'other') notes.push('Sem pagamento mensal, a posição ainda não calcula esta operação.');
  return { spread_pct_year: spread, amortization: input.amortization, ipca_convention: shared.ipca_convention, ipca_lag_months: Number(shared.ipca_lag_months), ipca_negative_policy: shared.ipca_negative_policy,
    ...(shared.payments === 'monthly' ? { payment_schedule: MONTHLY_SCHEDULE } : {}) };
}

/**
 * Um contrato a partir da operação, do que a pessoa informou nela e do que declarou para todos os do mesmo índice.
 * @param {object} facility
 * @param {{ di_percentage?:any, spread_pct_year?:any, amortization?:string, starts_on?:any, ends_on?:any, notice?:any }} input
 * @param {{ notice?:any, convention?:string, calendar?:string, di_payments?:string, di_fees?:string, ipca_convention?:string, ipca_lag_months?:any, ipca_negative_policy?:string, payments?:string }} shared
 * @returns {{ errors: Record<string,string>, notes: string[], material: object|null, completes: object }} erro por campo; `material` só quando não há nenhum.
 *   `completes`: campos em branco na operação que o contrato informa.
 */
export function contractFromOperation(facility, input, shared) {
  const errors = {}, notes = [];
  const starts = String(input.starts_on ?? ''), ends = String(input.ends_on ?? '');
  if (!DAY.test(starts)) errors.starts_on = 'Informe o início.';
  if (!DAY.test(ends)) errors.ends_on = 'Informe o fim.';
  else if (!errors.starts_on && ends < starts) errors.ends_on = 'O fim não pode anteceder o início.';
  const written = blank(input.notice) ? shared.notice : input.notice, notice = blank(written) ? NaN : Number(written);
  if (!Number.isInteger(notice) || notice < 0 || notice > 3650) errors.notice = blank(written) ? 'Informe o aviso prévio aqui ou o de todos.' : 'Use dias inteiros, de 0 a 3650.';
  const declared = facility.indexer === 'ipca' ? ipcaTerms(facility, input, shared, errors, notes) : diTerms(facility, input, shared, { starts, ends }, errors, notes);
  if (!errors.spread_pct_year && !blank(facility.spread_pct_year) && Number(facility.spread_pct_year) !== declared.spread_pct_year) notes.unshift('Spread diferente do que está na operação: enquanto os dois não baterem, a posição não calcula esta operação.');
  if (Object.keys(errors).length) return { errors, notes, material: null, completes: {} };
  // A conta das parcelas lê as datas da operação. O que está em branco nela recebe o que a pessoa copiou deste contrato; o que já tem valor não muda.
  const completes = Object.fromEntries([['starts_on', starts], ['maturity_on', ends], ['amortization', declared.amortization]].filter(([key]) => blank(facility[key])));
  const from = completes.starts_on ?? facility.starts_on, until = completes.maturity_on ?? facility.maturity_on;
  if (from.slice(8, 10) !== until.slice(8, 10)) notes.push('Início e vencimento em dias diferentes do mês: a posição não monta as parcelas só pelo contrato. Confira as datas.');
  else if (Number(from.slice(8, 10)) > 28) notes.push('Parcelas depois do dia 28 do mês: a conta das parcelas ainda não cobre esse dia. As datas são registradas como estão.');
  const terms = Object.fromEntries(contractTermsFromOperation('credit', facility).map(({ key, value }) => [key, value]));
  return { errors, notes, completes, material: {
    product: 'credit', provider_id: facility.provider_id, legal_entity_id: facility.legal_entity_id ?? null, title: String(facility.name).trim(),
    starts_on: starts, ends_on: ends, renewal_notice_days: notice, auto_renew: false, parent_contract_id: null,
    terms: { ...terms, indexer: facility.indexer, ...declared }
  } };
}
