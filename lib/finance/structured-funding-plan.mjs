import { simulateStructuredCredit } from './structured-credit.mjs';
// Datas mensais declaradas, sem ajuste de feriado. Projeção do cenário, não obrigação contratada.
export function projectStructuredFunding(input, { firstDueDate, leadTimeDays } = {}) {
  const schedule = simulateStructuredCredit(input);
  if (!schedule.ok) return schedule;
  if (typeof firstDueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(firstDueDate)) return { ok: false, reason: 'Informe a primeira data mensal no formato AAAA-MM-DD.' };
  const date = new Date(firstDueDate + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== firstDueDate || date.getUTCDate() > 28 || date.getUTCFullYear() < 1900 || date.getUTCFullYear() > 2200) return { ok: false, reason: 'Use data válida, dia de 1 a 28 e ano de 1900 a 2200; não são ajustados finais de mês ou feriados.' };
  if (!Number.isInteger(leadTimeDays) || leadTimeDays < 0 || leadTimeDays > 365) return { ok: false, reason: 'Antecedência deve ser inteira, de zero a 365 dias corridos.' };
  const rows = schedule.rows.map(row => {
    const due = new Date(date); due.setUTCMonth(date.getUTCMonth() + row.period - 1);
    const start = new Date(due); start.setUTCDate(start.getUTCDate() - leadTimeDays);
    return { period: row.period, due_date: due.toISOString().slice(0, 10), amount: row.payment, currency: 'BRL', negotiation_start: start.toISOString().slice(0, 10), source: 'simulated_scenario', classification: 'projection' };
  });
  return { ok: true, rows, total: schedule.totals.payments, assumptions: ['calendário projetado exclusivamente das entradas do cenário; não é obrigação contratada ou caixa realizado', 'datas mensais e antecedência em dias corridos declaradas pelo usuário; sem ajuste de feriados', 'antecedência não é promessa de financiamento nem dispara solicitação a instituições'] };
}
