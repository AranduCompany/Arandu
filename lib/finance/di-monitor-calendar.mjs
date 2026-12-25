// Calendário do monitor do CDI (ARA-58). O monitor compara janelas de 21 dias úteis e só as aceita completas: um feriado bancário que
// falte no calendário autorizado conta como dia útil sem taxa, e nenhuma mudança é avaliada enquanto ele estiver na janela.
// Aqui só se sugere o calendário e se diz o que falta; quem autoriza é a pessoa. Puro, sem DOM.
import { nationalBankHolidaysBetween } from './brazil-bank-holidays.mjs';
import { expectedBusinessWindow } from './economic-impact-read.mjs';

export const MONITOR_WINDOW_DAYS = 21;
const WARN_AHEAD_DAYS = 30;
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const weekday = (day) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
const shown = (day) => day.split('-').reverse().join('/');

/** Feriados bancários nacionais que cobrem a janela de hoje e vão até o fim do ano que vem. */
export const monitorHolidays = (today) => nationalBankHolidaysBetween(shift(today, -60), `${Number(today.slice(0, 4)) + 1}-12-31`);

/**
 * Feriado bancário nacional em dia de semana que falta no calendário autorizado. `now`: já está na janela, o monitor não avalia.
 * `soon`: entra nos próximos 30 dias. null quando não falta nenhum.
 * @returns {{state:'now'|'soon', missing:string[]}|null}
 */
export function monitorCalendarGap({ calendar, today }) {
  const window = expectedBusinessWindow({ asOf: today, windowBusinessDays: MONITOR_WINDOW_DAYS, holidays: calendar });
  if (!window.ok) return null;
  const declared = new Set(String(calendar).split(','));
  const missing = (from, to) => nationalBankHolidaysBetween(from, to).filter((day) => weekday(day) && !declared.has(day));
  // A janela termina na última taxa publicada: o feriado de hoje só entra nela na próxima publicação.
  const now = missing(window.from, shift(today, -1));
  if (now.length) return { state: 'now', missing: now };
  const soon = missing(today, shift(today, WARN_AHEAD_DAYS));
  return soon.length ? { state: 'soon', missing: soon } : null;
}

/** A falta em uma frase, com a consequência. */
export function monitorCalendarText(gap) {
  if (!gap) return null;
  const days = gap.missing.map(shown), one = days.length === 1;
  const names = one ? days[0] : `${days.slice(0, -1).join(', ')} e ${days.at(-1)}`;
  return gap.state === 'now'
    ? `O calendário do monitor não tem ${one ? 'o feriado bancário' : 'os feriados bancários'} ${names}. Com isso, nenhuma mudança do CDI está sendo avaliada. Um administrador precisa atualizar os feriados.`
    : `O calendário do monitor não tem ${one ? 'o feriado bancário' : 'os feriados bancários'} ${names}. A partir ${one ? 'dele' : 'do primeiro'}, nenhuma mudança do CDI será avaliada até um administrador atualizar os feriados.`;
}
