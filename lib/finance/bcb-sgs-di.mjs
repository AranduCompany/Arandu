// SGS 12 reports daily DI percent. The indexed simulator expects daily fractions.
export function normalizeSgsDi(rows, { collectedAt, asOf } = {}) {
  const validDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  const timestamp = typeof collectedAt === 'string' ? new Date(collectedAt) : null;
  if (!validDate(asOf) || !timestamp || !Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== collectedAt || timestamp.toISOString().slice(0, 10) > asOf) {
    throw Error('Informe a referência e um horário de coleta UTC conhecido até essa data.');
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 15000) throw Error('Série SGS vazia ou fora do limite.');
  const seen = new Set();
  const observations = rows.map(row => {
    const parts = typeof row?.data === 'string' && /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row.data);
    const date = parts && [parts[3], parts[2], parts[1]].join('-');
    if (!validDate(date) || date > collectedAt.slice(0, 10) || seen.has(date)) throw Error('Data SGS inválida, futura ou duplicada.');
    seen.add(date);
    if (typeof row.valor !== 'string' || !/^\d{1,3}(?:\.\d{1,6})?$/.test(row.valor)) throw Error('Taxa diária SGS inválida ou com precisão não suportada.');
    const [whole, fraction = ''] = row.valor.split('.');
    const units = BigInt(whole + fraction.padEnd(6, '0'));
    return { date, dailyRate: `${units / 100000000n}.${String(units % 100000000n).padStart(8, '0')}` };
  }).sort((a, b) => a.date.localeCompare(b.date));
  return { observations, source: 'Banco Central do Brasil, SGS 12', original_unit: 'percentual diário', collected_at: collectedAt, as_of: asOf, publication_at: null, revision: null };
}
