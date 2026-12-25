// Parcelas de principal a partir das condições do contrato, para a pessoa conferir antes de gravar (ARA-34).
// Só reparte um principal informado: não estima juros, não ajusta dia útil e não grava nada. A divisão e o
// arredondamento são os do motor de amortização; a última parcela absorve os centavos que sobram.
import { buildAmortizationSchedule } from './amortization.mjs';
import { declaredDebtSchedule } from './debt-intelligence.mjs';

export const FILL_SYSTEMS = Object.freeze({ sac: 'Principal igual em todas as parcelas (SAC)', price: 'Prestação fixa (Price)', bullet: 'Tudo em uma parcela, no vencimento' });
export const FILL_PERIODS = Object.freeze([[1, 'Mensal'], [3, 'Trimestral'], [6, 'Semestral'], [12, 'Anual']]);
export const FILL_MAX = 600;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isDay = (day) => DAY.test(day ?? '') && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;

/** `n` meses depois, no mesmo dia; mês mais curto fica no último dia dele. Sempre a partir da primeira data, para o dia 31 não virar 28. */
function monthsAfter(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Quantas parcelas cabem da primeira data até o vencimento da operação, inclusive. null sem as duas datas ou fora do limite. */
export function installmentsUntil(first, maturity, every = 1) {
  if (!isDay(first) || !isDay(maturity) || maturity < first) return null;
  let count = 1;
  while (count <= FILL_MAX && monthsAfter(first, count * every) <= maturity) count += 1;
  return count <= FILL_MAX ? count : null;
}

/** Na Price, o principal de cada parcela depende da taxa: com indexador variável ele muda a cada leitura e não se escreve antes. */
export const fillSystemsFor = (indexer) => Object.keys(FILL_SYSTEMS).filter((key) => key !== 'price' || !indexer || indexer === 'pre');

/**
 * @param {{system:string, total:string|number, first:string, count?:number, every?:number, monthlyRate?:string|number}} input
 * @returns {{ok:true, items:{due_on:string, principal_amount:number}[]}|{ok:false, reason:string}}
 */
export function fillSchedule({ system, total, first, count = 1, every = 1, monthlyRate = '' } = {}) {
  if (!Object.hasOwn(FILL_SYSTEMS, system)) return { ok: false, reason: 'Escolha como o principal é pago, como está no contrato.' };
  const principal = String(total ?? '').trim() === '' ? NaN : Number(total);
  if (!Number.isFinite(principal) || principal <= 0) return { ok: false, reason: 'Informe o principal a distribuir.' };
  if (!isDay(first)) return { ok: false, reason: system === 'bullet' ? 'Informe a data do vencimento.' : 'Informe a data da primeira parcela.' };
  if (system === 'bullet') return Math.round(principal * 100) / 100 === principal ? { ok: true, items: [{ due_on: first, principal_amount: principal }] } : { ok: false, reason: 'Principal com mais de 2 casas decimais: use centavos.' };
  if (!Number.isInteger(count) || count < 1 || count > FILL_MAX) return { ok: false, reason: `Informe de 1 a ${FILL_MAX} parcelas.` };
  if (!FILL_PERIODS.some(([months]) => months === every) || (system === 'price' && every !== 1)) return { ok: false, reason: 'Periodicidade não aceita.' };
  if (system === 'price' && (String(monthlyRate ?? '').trim() === '' || !(Number(monthlyRate) > 0))) return { ok: false, reason: 'Na prestação fixa, informe a taxa mensal do contrato: ela divide cada prestação entre principal e juros.' };
  const plan = buildAmortizationSchedule({ system, principal, monthlyRatePct: system === 'price' ? Number(monthlyRate) : 0, termMonths: count });
  if (!plan.ok) return { ok: false, reason: plan.reason };
  return { ok: true, items: plan.rows.map((row, i) => ({ due_on: monthsAfter(first, i * every), principal_amount: row.amortization })) };
}

/**
 * Como as parcelas digitadas ficam contra o saldo, pela mesma regra que o calendário usa depois de gravadas.
 * `left_cents`: saldo menos parcelas futuras (negativo quando passam); null quando o saldo não pode ser comparado.
 */
export function scheduleCheck(items, { balance = null, today } = {}) {
  const cents = (value) => Math.round(Number(value) * 100);
  const repeated = items.map((item) => item.due_on).find((day, i, all) => all.indexOf(day) !== i) ?? null;
  const [read] = declaredDebtSchedule({ today, facilities: [{ id: 'f', status: 'active', schedule_version: 1 }], balances: balance ? [{ ...balance, facility_id: 'f' }] : [],
    repayments: items.map((item) => ({ ...item, facility_id: 'f', schedule_version: 1 })) }).items;
  const future = items.filter((item) => item.due_on >= today).reduce((sum, item) => sum + cents(item.principal_amount), 0);
  return { count: items.length, total_cents: items.reduce((sum, item) => sum + cents(item.principal_amount), 0), future_cents: future, past: items.filter((item) => item.due_on < today).length,
    repeated, reasons: items.length ? read.reasons : [], left_cents: read.outstanding === null ? null : cents(read.outstanding) - future };
}
