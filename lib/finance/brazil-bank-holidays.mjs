// Feriados bancários nacionais (sem feriados estaduais ou municipais): Confraternização, Carnaval (segunda e terça),
// Paixão de Cristo, Tiradentes, Dia do Trabalho, Corpus Christi, Independência, Nossa Senhora Aparecida, Finados,
// Proclamação da República, Consciência Negra (nacional a partir de 2024, Lei 14.759/2023) e Natal.
//
// Isto é um calendário para a pessoa DECLARAR, não uma presunção: a leitura de impacto continua exigindo o calendário
// explícito (contract-terms.mjs). A tela só preenche o campo quando a pessoa pede, e o valor fica visível e editável.

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher), em milissegundos UTC. */
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), date = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, date);
}

/** Feriados bancários nacionais do ano, AAAA-MM-DD em ordem. */
export function nationalBankHolidays(year) {
  if (!Number.isInteger(year) || year < 1900 || year > 2999) return [];
  const fixed = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '12-25'];
  if (year >= 2024) fixed.push('11-20');
  const base = easter(year);
  const moving = [-48, -47, -2, 60].map((offset) => day(base + offset * 86400000));
  return [...fixed.map((md) => `${year}-${md}`), ...moving].sort();
}

/** Feriados bancários nacionais entre duas datas AAAA-MM-DD (inclusive), em ordem. */
export function nationalBankHolidaysBetween(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(to)) || from > to) return [];
  const out = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year += 1) {
    for (const holiday of nationalBankHolidays(year)) if (holiday >= from && holiday <= to) out.push(holiday);
  }
  return out;
}
