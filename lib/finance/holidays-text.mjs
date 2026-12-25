// Feriados como a pessoa os escreve (DD/MM/AAAA) e como a API e os contratos os guardam (AAAA-MM-DD). Sem DOM e sem presunção:
// feriado só entra por ação de alguém.
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
export function isCalendarDay(text) {
  const match = DAY.exec(String(text ?? ''));
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const HOLIDAYS_TEXT = /^(nenhum|\d{4}-\d{2}-\d{2}(\s*,\s*\d{4}-\d{2}-\d{2})*)$/;
/** O que a pessoa digita (DD/MM/AAAA) vira o formato da API (AAAA-MM-DD); o formato da API também é aceito. */
export function holidaysText(text) {
  const value = (String(text ?? '').trim().toLowerCase() || 'nenhum').replace(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g, '$3-$2-$1');
  if (!HOLIDAYS_TEXT.test(value)) return { ok: false, error: 'Feriados: use datas DD/MM/AAAA separadas por vírgula, ou deixe "nenhum".' };
  if (value !== 'nenhum' && value.split(',').some((day) => !isCalendarDay(day.trim()))) return { ok: false, error: 'Feriados: alguma data não existe no calendário.' };
  return { ok: true, value: value === 'nenhum' ? 'nenhum' : value.split(',').map((day) => day.trim()).join(',') };
}

/**
 * Junta datas declaradas pela pessoa ao campo de feriados, sem repetir e em ordem. Feriado só entra por ação dela
 * (botão), nunca por presunção; o resultado é o mesmo texto que o campo aceita ("nenhum" ou DD/MM/AAAA, ...).
 */
export function mergeHolidays(current, days) {
  const parsed = holidaysText(current);
  const existing = parsed.ok && parsed.value !== 'nenhum' ? parsed.value.split(',') : [];
  const merged = [...new Set([...existing, ...(days ?? []).filter((day) => isCalendarDay(day))])].sort();
  return merged.length ? merged.map((iso) => iso.split('-').reverse().join('/')).join(', ') : 'nenhum';
}
