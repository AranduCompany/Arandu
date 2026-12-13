// Simulação com DI projetado constante ou série diária declarada e calendário informado.
// Não consulta dados de mercado nem reproduz necessariamente um contrato.
import { accumulateDi } from './di-accumulation.mjs';
import { buildAmortizationSchedule } from './amortization.mjs';

const S = 100000000n;
const fail = (reason) => ({ ok: false, reason });
const iso = /^\d{4}-\d{2}-\d{2}$/;
function date(text) {
  if (typeof text !== 'string' || !iso.test(text)) return null;
  const d = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === text ? d : null;
}
function annualDaily(value) {
  if (typeof value !== 'string' || !/^\d{1,3}(?:\.\d{1,4})?$/.test(value)) return null;
  const [whole, frac = ''] = value.split('.');
  const units = BigInt(whole) * 10000n + BigInt(frac.padEnd(4, '0'));
  if (units > 1000000n) return null; // 0 a 100% a.a.
  // Raiz 252 por comparação inteira exata. A taxa diária é arredondada a 8
  // casas, meio para cima, antes da acumulação; não usa ponto flutuante.
  const denominator = 1000000n;
  const target = (denominator + units) * S ** 252n;
  let lo = S, hi = 2n * S;
  while (lo + 1n < hi) {
    const mid = (lo + hi) / 2n;
    if (mid ** 252n * denominator <= target) lo = mid; else hi = mid;
  }
  const roundUp = (2n * lo + 1n) ** 252n * denominator <= target * 2n ** 252n;
  return lo - S + (roundUp ? 1n : 0n);
}
const text8 = (units) => `${units / S}.${String(units % S).padStart(8, '0')}`;

/** Percentual CDI e spread anual efetivo multiplicativo, base 252 dias úteis.
 * Datas mensais não ajustadas; feriados explicitamente declarados pelo usuário.
 */
export function simulateIndexedCredit(input = {}) {
  const start = date(input.startDate);
  const term = input.termMonths;
  // Projeção remanescente: primeiro período pode começar entre aniversários.
  const first = input.firstPaymentDate === undefined ? null : date(input.firstPaymentDate);
  if (input.firstPaymentDate !== undefined) {
    if (input.mode !== 'projection' || !start || !first || first <= start || first.getUTCDate() > 28)
      return fail('Primeiro vencimento inválido.');
    const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() +
      Number(start.getUTCDate() >= first.getUTCDate()), first.getUTCDate()));
    if (next.getTime() !== first.getTime()) return fail('Vencimento mensal fora do período.');
  }
  if (!start || start.getUTCFullYear() < 1900 || start.getUTCFullYear() > 2100 || (!first && start.getUTCDate() > 28)) return fail('Informe data inicial válida com dia de 1 a 28.');
  if (!Number.isInteger(term) || term < 1 || term > 120) return fail('Informe prazo inteiro de 1 a 120 meses.');
  if (typeof input.source !== 'string' || !input.source.trim() || input.source.length > 200) return fail('Informe a fonte da projeção e do calendário.');
  if (!Array.isArray(input.holidays) || input.holidays.length > 1000) return fail('Informe explicitamente os feriados do calendário.');
  const holidays = new Set();
  for (const item of input.holidays) {
    if (!date(item) || holidays.has(item)) return fail('Calendário com feriado inválido ou duplicado.');
    holidays.add(item);
  }
  const mode = input.mode ?? 'projection';
  if (!['projection', 'observed'].includes(mode)) return fail('Selecione projeção ou série histórica informada.');
  const daily = mode === 'projection' ? annualDaily(input.annualDiPct) : null;
  const observations = new Map();
  if (mode === 'observed') {
    const asOf = date(input.asOf);
    if (!asOf || asOf > new Date() || !Array.isArray(input.observations) || input.observations.length > 4000) return fail('Informe data de referência passada e a série diária observada.');
    for (const row of input.observations) {
      if (!row || !date(row.date) || row.date > input.asOf || observations.has(row.date) || typeof row.dailyRate !== 'string' || !/^0\.\d{1,8}$/.test(row.dailyRate)) return fail('Série diária inválida, duplicada ou posterior à referência.');
      observations.set(row.date, row.dailyRate);
    }
  }
  const spreadDaily = annualDaily(input.annualSpreadPct);
  if ((mode === 'projection' && daily === null) || spreadDaily === null) return fail('Informe CDI e spread anuais efetivos de 0 a 100%, com até 4 casas.');
  const dates = [start];
  const anchor = first ?? start;
  for (let k = 0; k < term; k += 1) {
    dates.push(new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + k + (first ? 0 : 1), anchor.getUTCDate())));
  }
  const factors = [];
  const periods = [];
  for (let k = 0; k < term; k += 1) {
    const rates = [];
    for (let t = dates[k].getTime(); t < dates[k + 1].getTime(); t += 86400000) {
      const d = new Date(t), day = d.getUTCDay();
      const key = d.toISOString().slice(0, 10);
      if (day !== 0 && day !== 6 && !holidays.has(key)) {
        if (mode === 'observed' && !observations.has(key)) return fail(`Falta taxa observada para ${key}; confira série e calendário.`);
        rates.push(mode === 'projection' ? text8(daily) : observations.get(key));
        observations.delete(key);
      }
    }
    const count = rates.length;
    if (!count) return fail('Período sem dia útil no calendário informado.');
    const di = accumulateDi({ dailyRates: rates, percentage: input.percentage });
    if (!di.ok) return di;
    // Spread efetivo diário capitalizado no mesmo calendário: produto de
    // fatores CDI e spread (não soma de taxas anuais).
    let spread = S * 100000000n;
    for (let j = 0; j < count; j += 1) spread = spread * (S + spreadDaily) / S;
    const spread8 = (spread + 50000000n) / 100000000n;
    const di8 = BigInt(di.factor.replace('.', ''));
    const combined = (di8 * spread8 + S / 2n) / S;
    const pctUnits = combined - S; // fator com 8 casas -> taxa percentual com 6 casas
    const pct = Number(`${pctUnits / 1000000n}.${String(pctUnits % 1000000n).padStart(6, '0')}`);
    factors.push(pct);
    periods.push({ start: dates[k].toISOString().slice(0, 10), end: dates[k + 1].toISOString().slice(0, 10), businessDays: count, diFactor: di.factor, spreadFactor: text8(spread8), combinedFactor: text8(combined) });
  }
  if (mode === 'observed' && observations.size) return fail('A série contém datas fora dos dias úteis do período informado.');
  const schedule = buildAmortizationSchedule({ system: input.system, principal: input.principal, monthlyRatePct: 0, termMonths: term, feesAmount: input.feesAmount, periodRatesPct: factors });
  if (!schedule.ok) return schedule;
  return { ok: true, schedule, periods, mode, asOf: mode === 'observed' ? input.asOf : null, dailyDi: daily === null ? null : text8(daily), dailySpread: text8(spreadDaily), basis: mode === 'projection' ? 'projeção declarada, não garantida e não contratual' : 'série histórica declarada pelo usuário, não verificada e não contratual', source: input.source.trim(), holidays: [...holidays].sort(), annualDiPct: input.annualDiPct, annualSpreadPct: input.annualSpreadPct, percentage: input.percentage };
}
