// Datas e meses que o servidor devolve em ISO (AAAA-MM ou AAAA-MM-DD) viram texto de tela em pt-BR.
// Só valores que são exatamente uma data ou um mês válidos mudam; qualquer outro texto passa intacto.
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export function displayPeriod(value) {
  if (typeof value !== 'string') return value;
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month) {
    const m = Number(month[2]);
    return m >= 1 && m <= 12 ? `${MONTHS[m - 1]}/${month[1]}` : value;
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? `${day[3]}/${day[2]}/${day[1]}` : value;
  }
  return value;
}
