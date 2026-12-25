// Datas, meses e instantes que o servidor devolve em ISO viram texto de tela em pt-BR. Instante sai no horário de Brasília.
// Só valores que são exatamente uma data, um mês ou um instante válidos mudam; qualquer outro texto passa intacto.
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const BRASILIA = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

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
  if (INSTANT.test(value) && Number.isFinite(Date.parse(value))) {
    const part = Object.fromEntries(BRASILIA.formatToParts(new Date(value)).map((p) => [p.type, p.value]));
    return `${part.day}/${part.month}/${part.year} às ${part.hour}:${part.minute}`;
  }
  return value;
}
