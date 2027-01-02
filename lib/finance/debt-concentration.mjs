// Concentração de dívida e de vencimentos (ARA-44), determinística e em centavos inteiros (BigInt).
//
// Entrada: exposições do twin (saldo conhecido no corte, moeda, indexador, situação) e, do cadastro
// atual, o vencimento final declarado e a instituição de cada facility. Sem premissa nova: o saldo
// registrado é tratado como principal e o vencimento final como a data em que ele vence. Isto NÃO é
// fluxo de amortização nem projeção de caixa. Moedas diferentes nunca são somadas nem convertidas.

export const DEBT_CONCENTRATION_METHODOLOGY = 'debt-concentration-v1';
const HORIZON_MAX_MONTHS = 36;

const cents = (text) => {
  if (text === null || text === undefined || text === '') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(text));
  return match ? BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : null;
};
export const centsText = (value) => {
  const negative = value < 0n; const abs = negative ? -value : value;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};
const bps = (part, total) => (total === 0n ? null : Number((part * 10000n + total / 2n) / total));
const monthKey = (day) => String(day).slice(0, 7);
// 31 de agosto mais seis meses é o fim de fevereiro, não 2 de março.
const addMonths = (day, n) => {
  const [y, m, d] = day.split('-').map(Number), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
};

/**
 * @param {{exposures: object[], registry: Record<string, {maturity_on?: string|null, provider?: string|null}>, asOf: string, horizonMonths?: number}} input
 */
export function analyzeDebtConcentration({ exposures = [], registry = {}, asOf, horizonMonths = 12 } = {}) {
  if (!Number.isInteger(horizonMonths) || horizonMonths < 1 || horizonMonths > HORIZON_MAX_MONTHS) return { ok: false, reason: 'invalid_horizon' };
  const horizonEnd = addMonths(asOf, horizonMonths);
  const currencies = new Map();
  const skipped = { inactive: 0, unknown_balance: 0 };
  for (const row of exposures) {
    if (row.status !== 'active') { skipped.inactive += 1; continue; }
    const amount = cents(row.balance?.outstanding);
    // Contratada que ainda não começou não é saldo desconhecido: a dívida não existe na data.
    if (row.begins_on) { skipped.not_started = (skipped.not_started ?? 0) + 1; continue; }
    if (amount === null) { skipped.unknown_balance += 1; continue; }
    const currency = row.currency || 'N/I';
    if (!currencies.has(currency)) currencies.set(currency, { total: 0n, indexers: new Map(), providers: new Map(), months: new Map(), beyond: 0n, past_due: 0n, no_maturity: 0n, count: 0 });
    const bucket = currencies.get(currency);
    const info = registry[row.facility_id] ?? {};
    bucket.total += amount; bucket.count += 1;
    const indexer = row.indexer || 'não informado';
    bucket.indexers.set(indexer, (bucket.indexers.get(indexer) ?? 0n) + amount);
    const provider = info.provider || 'Instituição não informada';
    bucket.providers.set(provider, (bucket.providers.get(provider) ?? 0n) + amount);
    const maturity = info.maturity_on;
    if (!maturity) bucket.no_maturity += amount;
    else if (maturity < asOf) bucket.past_due += amount;
    else if (maturity > horizonEnd) bucket.beyond += amount;
    else bucket.months.set(monthKey(maturity), (bucket.months.get(monthKey(maturity)) ?? 0n) + amount);
  }
  const share = (map, total, limit = 8) => [...map.entries()].sort((a, b) => (a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1)).slice(0, limit)
    .map(([label, amount]) => ({ label, outstanding: centsText(amount), share_bps: bps(amount, total) }));
  return {
    ok: true,
    methodology: DEBT_CONCENTRATION_METHODOLOGY,
    as_of: asOf, horizon_months: horizonMonths, horizon_end: horizonEnd,
    by_currency: [...currencies.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, b]) => {
      const providers = [...b.providers.values()];
      // Herfindahl-Hirschman em escala 0–10000 sobre a participação por instituição.
      const hhi = b.total === 0n ? null : providers.reduce((sum, v) => sum + Number(bps(v, b.total)) ** 2, 0) / 10000;
      return {
        currency, facilities: b.count, outstanding: centsText(b.total),
        by_indexer: share(b.indexers, b.total),
        by_institution: share(b.providers, b.total),
        institution_hhi: hhi === null ? null : Math.round(hhi),
        maturities: [...b.months.entries()].sort(([a], [c]) => a.localeCompare(c)).map(([month, amount]) => ({ month, outstanding: centsText(amount), share_bps: bps(amount, b.total) })),
        beyond_horizon: { outstanding: centsText(b.beyond), share_bps: bps(b.beyond, b.total) },
        past_due_or_stale: { outstanding: centsText(b.past_due), share_bps: bps(b.past_due, b.total) },
        without_maturity: { outstanding: centsText(b.no_maturity), share_bps: bps(b.no_maturity, b.total) }
      };
    }),
    skipped,
    limitations: [
      'saldo registrado tratado como principal',
      'vencimento final declarado no cadastro atual; não é cronograma de amortização nem fluxo de caixa',
      'moedas distintas não são somadas nem convertidas',
      'facilities sem saldo conhecido no corte ficam fora'
    ]
  };
}
