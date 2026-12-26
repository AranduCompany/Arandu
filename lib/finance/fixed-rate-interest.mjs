// Juros das operações prefixadas (ARA-51): taxa, saldo e cronograma de principal do cadastro, com a contagem de dias que a pessoa declara.
//
// Pura, em centavos inteiros. O contrato prefixado não tem campo para a convenção de cálculo, e convenção não se presume: sem a escolha
// da pessoa não há juros. O que a conta afirma:
//   * a taxa do cadastro é efetiva ao ano; o fator de cada intervalo é (1 + taxa) elevado a dias/base, sem ponto flutuante;
//   * os juros correm da data de corte, como no motor de CDI, sobre o saldo que ainda falta, e são pagos junto com cada parcela de principal;
//   * dia útil usa os feriados bancários nacionais;
//   * o cronograma precisa fechar com o saldo. Se sobrar saldo sem data, a operação fica fora, com o motivo.
// Tarifa, tributo, multa e correção monetária não entram.
import { nationalBankHolidaysBetween } from './brazil-bank-holidays.mjs';

export const FIXED_INTEREST_METHODOLOGY = 'fixed-rate-interest-v1';
export const FIXED_BASES = Object.freeze({
  thirty_360: Object.freeze({ days: 360, count: 'thirty', text: 'meses de 30 dias, base 360' }),
  business_252: Object.freeze({ days: 252, count: 'business', text: 'dias úteis, base 252' }),
  calendar_360: Object.freeze({ days: 360, count: 'calendar', text: 'dias corridos, base 360' }),
  calendar_365: Object.freeze({ days: 365, count: 'calendar', text: 'dias corridos, base 365' })
});
/** Opções de tela, no par valor e rótulo. */
export const FIXED_BASIS_OPTIONS = Object.freeze(Object.entries(FIXED_BASES).map(([key, { text }]) => [key, text.charAt(0).toUpperCase() + text.slice(1)]));
export const fixedBasis = (key) => (typeof key === 'string' && Object.hasOwn(FIXED_BASES, key) ? FIXED_BASES[key] : null);

const DAY = 86400000;
const S = 10n ** 18n;
const RATE = /^(\d{1,3})(?:\.(\d{1,6}))?$/;

/** Taxa anual em milionésimos de ponto percentual, acima de zero e até 100%; null quando não serve. */
export function rateUnits(value) {
  const match = RATE.exec(String(value ?? '').trim());
  if (!match) return null;
  const units = BigInt(match[1]) * 1000000n + BigInt((match[2] ?? '').padEnd(6, '0'));
  return units > 0n && units <= 100000000n ? units : null;
}

/** Raiz diária de (1 + taxa), com 18 casas, por comparação inteira. */
function dailyFactor(units, base) {
  const denominator = 100000000n, n = BigInt(base), target = (denominator + units) * S ** n;
  let low = S, high = 2n * S;
  while (low + 1n < high) {
    const middle = (low + high) / 2n;
    if (middle ** n * denominator <= target) low = middle; else high = middle;
  }
  return low;
}
function power(factor, days) {
  let result = S;
  for (let base = factor, left = days; left > 0; left = Math.floor(left / 2)) {
    if (left % 2) result = (result * base + S / 2n) / S;
    base = (base * base + S / 2n) / S;
  }
  return result;
}

/** Dias que contam entre duas datas: a primeira entra e a última não. */
export function countedDays(from, to, basis) {
  const [start, end] = [Date.parse(`${from}T00:00:00Z`), Date.parse(`${to}T00:00:00Z`)];
  if (!(start <= end)) return null;
  if (basis.count === 'calendar') return Math.round((end - start) / DAY);
  if (basis.count === 'thirty') {
    // Todo mês tem 30 dias: de um dia ao mesmo dia do mês seguinte são sempre 30.
    const at = (day) => Number(day.slice(0, 4)) * 360 + Number(day.slice(5, 7)) * 30 + Math.min(Number(day.slice(8)), 30);
    return at(to) - at(from);
  }
  const closed = new Set(nationalBankHolidaysBetween(from, to));
  let days = 0;
  for (let at = start; at < end; at += DAY) {
    const weekday = new Date(at).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !closed.has(new Date(at).toISOString().slice(0, 10))) days += 1;
  }
  return days;
}

/**
 * Juros de uma operação em cada data do cronograma.
 * @param {{asOf:string, basis:string, ratePctYear:string|number, balanceCents:bigint, flows:{due_on:string,principal_cents:number|bigint}[]}} input
 */
export function fixedRateFlows({ asOf, basis: key, ratePctYear, balanceCents, flows }) {
  const basis = fixedBasis(key), units = rateUnits(ratePctYear);
  if (!basis) return { ok: false, reason: 'basis_not_declared' };
  if (units === null) return { ok: false, reason: 'rate_missing' };
  if (!flows.length || flows.reduce((sum, flow) => sum + BigInt(flow.principal_cents), 0n) !== balanceCents) return { ok: false, reason: 'schedule_not_closed' };
  const daily = dailyFactor(units, basis.days), rows = [];
  let left = balanceCents, since = asOf;
  for (const flow of flows) {
    const days = countedDays(since, flow.due_on, basis);
    if (days === null) return { ok: false, reason: 'dates_out_of_order' };
    const principal = BigInt(flow.principal_cents);
    rows.push({ due_on: flow.due_on, principal, interest: (left * (power(daily, days) - S) + S / 2n) / S });
    left -= principal;
    since = flow.due_on;
  }
  return { ok: true, flows: rows };
}

/** Fator de um intervalo com 18 casas: (1 + taxa) elevado aos dias que contam sobre a base; null quando a taxa ou a data não serve. */
export function fixedRateFactor({ from, to, basis: key, ratePctYear }) {
  const basis = fixedBasis(key), units = rateUnits(ratePctYear), days = basis && countedDays(from, to, basis);
  return units === null || days === null ? null : power(dailyFactor(units, basis.days), days);
}

/**
 * Principal de cada parcela de um cronograma novo, nas datas dadas. Price: a mesma parcela em todas as datas, com os dias de cada
 * intervalo; SAC: o mesmo principal; pagamento único: tudo na última data. O resíduo de centavos fica na última parcela.
 * `from` é o vencimento anterior à primeira data: a parcela fixa do contrato é a de meses cheios, mesmo que o estudo comece no meio de um.
 * @param {{from:string, basis:string, ratePctYear:string|number, balanceCents:bigint, dates:string[], system:'price'|'sac'|'bullet'}} input
 */
export function fixedPrincipalFlows({ from, basis: key, ratePctYear, balanceCents, dates, system }) {
  if (system === 'bullet') return [{ due_on: dates.at(-1), principal_cents: balanceCents }];
  const count = BigInt(dates.length);
  if (system === 'sac') return dates.map((due, i) => ({ due_on: due, principal_cents: i === dates.length - 1 ? balanceCents - (balanceCents / count) * (count - 1n) : balanceCents / count }));
  const basis = fixedBasis(key), units = rateUnits(ratePctYear);
  if (system !== 'price' || !basis || units === null) return null;
  const daily = dailyFactor(units, basis.days), factors = dates.map((due, i) => power(daily, countedDays(i ? dates[i - 1] : from, due, basis)));
  let discount = S, sum = 0n;
  for (const factor of factors) { discount = (discount * S + factor / 2n) / factor; sum += discount; }
  const installment = (balanceCents * S + sum / 2n) / sum;
  let left = balanceCents;
  return dates.map((due, i) => {
    const interest = (left * (factors[i] - S) + S / 2n) / S, principal = i === dates.length - 1 ? left : installment - interest;
    left -= principal;
    return { due_on: due, principal_cents: principal };
  });
}

/**
 * Canal das prefixadas para o plano: as operações em reais com taxa e cronograma que fecha. Sem a base declarada, elas são
 * listadas e nada é calculado.
 * @param {{asOf:string, basis?:string|null, active:{id:string,name:string,currency:string,indexer:string,rate_pct_year:string|number|null}[], declared:object[], covered?:string[]}} input
 *   `covered`: operações que outro motor já calcula
 */
export function fixedRateChannel({ asOf, basis = null, active, declared, covered = [] }) {
  const items = new Map(declared.map((item) => [item.facility_id, item])), taken = new Set(covered);
  const operations = [], flows = {}, periods = new Map();
  for (const facility of active) {
    const item = items.get(facility.id);
    if (facility.indexer !== 'pre' || facility.currency !== 'BRL' || taken.has(facility.id) || rateUnits(facility.rate_pct_year) === null) continue;
    if (item?.status !== 'available' || item.currency !== 'BRL' || !item.cashflows.length) continue;
    const balanceCents = BigInt(Math.round(item.outstanding * 100));
    if (item.cashflows.reduce((sum, flow) => sum + BigInt(flow.principal_cents), 0n) !== balanceCents) continue;
    const row = { facility_id: facility.id, operation: facility.name || 'Operação sem nome', rate_pct_year: String(facility.rate_pct_year) };
    if (basis !== null) {
      const run = fixedRateFlows({ asOf, basis, ratePctYear: facility.rate_pct_year, balanceCents, flows: item.cashflows });
      if (!run.ok) continue;
      flows[facility.id] = run.flows;
      for (const flow of run.flows) {
        const period = periods.get(flow.due_on) ?? { period_end: flow.due_on, principal_cents: 0n, interest_cents: 0n };
        period.principal_cents += flow.principal;
        period.interest_cents += flow.interest;
        periods.set(flow.due_on, period);
      }
    }
    operations.push(row);
  }
  return { basis, status: !operations.length ? 'none' : basis === null ? 'basis_not_declared' : 'calculated', operations, facility_ids: Object.keys(flows), flows, periods: [...periods.values()].sort((a, b) => a.period_end.localeCompare(b.period_end)) };
}

/** A pessoa disse esta contagem? Vale o nome da opção ou a base escrita como base ("252 dias", "base 360", "30/360"), não um número solto. */
export function basisStated(key, texts) {
  const basis = fixedBasis(key);
  if (!basis) return false;
  const thirty = /\b30\s*\/\s*360\b|\b(?:mes|mês|meses)\s+de\s+30\s+dias\b/, own = new RegExp(`(?:\\bbase(?:\\s+de)?\\s+|\\/\\s*)${basis.days}\\b(?![.,]\\d)|\\b${basis.days}\\s+dias\\b`);
  return texts.some((text) => text.includes(key) || (basis.count === 'thirty' ? thirty.test(text) : own.test(text) && !(basis.days === 360 && thirty.test(text))));
}

const rate = (value) => `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 6 })}% ao ano`;
/** "Frota (18,5% ao ano), Máquinas (16% ao ano)" */
export const fixedOperationsText = (operations, shown = 3) => {
  const list = operations.slice(0, shown).map((row) => `${row.operation} (${rate(row.rate_pct_year)})`).join(', ');
  return operations.length > shown ? `${list} e mais ${operations.length - shown}` : list;
};
/** Como os juros foram calculados, em uma frase. */
export const fixedInterestText = ({ basis, operations }) => `Juros de ${fixedOperationsText(operations)} pela taxa do cadastro, efetiva ao ano, em ${fixedBasis(basis).text}: correm da data de corte e são pagos com cada parcela de principal.`;
