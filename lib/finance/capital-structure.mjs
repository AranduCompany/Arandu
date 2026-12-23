// Estrutura de capital: composição por tipo de taxa e moeda, e concentração temporal do principal declarado.
// Somente leitura sobre saldos registrados e cronograma declarado; não projeta juros nem recomenda nada.
//   * Tipo de taxa vem do indexador cadastrado: prefixado, pós-fixado (CDI, Selic, TR, TJLP, SOFR),
//     atrelado à inflação (IPCA), atrelado a câmbio (USD) e não classificado.
//   * Operação sem saldo conhecido sai da participação (listada), nunca vira zero.
//   * Concentração temporal mede PRINCIPAL declarado, não serviço total: sem juros.
export const CAPITAL_STRUCTURE_METHODOLOGY = 'capital-structure-declared-v1';

export const RATE_CLASS = { pre: 'fixed', cdi: 'floating', selic: 'floating', tr: 'floating', tjlp: 'floating', sofr: 'floating', ipca: 'inflation_linked', usd: 'fx_linked' };
export const RATE_CLASS_LABEL = { fixed: 'Prefixado', floating: 'Pós-fixado', inflation_linked: 'Atrelado à inflação (IPCA)', fx_linked: 'Atrelado a câmbio', unclassified: 'Indexador não classificado' };
const cents = (v) => { const t = String(v ?? ''); if (!/^\d+(?:\.\d{1,2})?$/.test(t)) return null; const [w, f = ''] = t.split('.'); const c = Number(w) * 100 + Number(f.padEnd(2, '0')); return Number.isSafeInteger(c) ? c : null; };
const fmt = (c) => (c / 100).toFixed(2);
const bps = (part, whole) => (whole > 0 ? Math.round((part * 10000) / whole) : null);

/** @param {{facilities:{id:string,name:string,currency:string,indexer:string|null,outstanding:string|null}[]}} input */
export function rateStructure({ facilities = [] } = {}) {
  const byCurrency = new Map(); const unknownBalance = [];
  for (const f of facilities) {
    const c = cents(f.outstanding);
    if (c === null) { unknownBalance.push(f.name); continue; }
    const cls = RATE_CLASS[String(f.indexer ?? '').toLowerCase()] ?? 'unclassified';
    const e = byCurrency.get(f.currency) ?? { currency: f.currency, total: 0, classes: new Map(), operations: 0 };
    e.total += c; e.operations += 1;
    const k = e.classes.get(cls) ?? { cents: 0, operations: [] }; k.cents += c; k.operations.push(f.name); e.classes.set(cls, k);
    byCurrency.set(f.currency, e);
  }
  return {
    by_currency: [...byCurrency.values()].map((e) => ({ currency: e.currency, outstanding: fmt(e.total), operations: e.operations,
      classes: [...e.classes.entries()].map(([cls, k]) => ({ rate_class: cls, label: RATE_CLASS_LABEL[cls], outstanding: fmt(k.cents), share_bps: bps(k.cents, e.total), operations: k.operations.slice(0, 8) })).sort((a, b) => b.share_bps - a.share_bps || a.rate_class.localeCompare(b.rate_class)) })),
    unknown_balance: unknownBalance.slice(0, 20)
  };
}

const BUCKETS = [[3, 'até 3 meses'], [6, '3 a 6 meses'], [12, '6 a 12 meses'], [24, '12 a 24 meses'], [Infinity, 'acima de 24 meses']];
const addMonths = (day, n) => { const d = new Date(`${day}T00:00:00Z`); const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d.getUTCDate(), t.getUTCDate()))).toISOString().slice(0, 10); };

/** @param {{asOf:string, items:{facility_id:string,currency:string,status:string,outstanding:number|null,cashflows:{due_on:string,principal:number|null}[]}[], knownOutstanding:Map<string,number>}} input
 * `knownOutstanding`: saldo (centavos) por moeda de TODAS as operações ativas com saldo, para medir a cobertura do cronograma. */
export function temporalConcentration({ asOf, items = [], knownOutstanding = new Map() } = {}) {
  const byCurrency = new Map();
  for (const it of items.filter((i) => i.status === 'available')) {
    const e = byCurrency.get(it.currency) ?? { currency: it.currency, covered: 0, buckets: BUCKETS.map(([, label]) => ({ label, cents: 0 })), months: new Map(), operations: 0 };
    e.operations += 1; e.covered += Math.round(Number(it.outstanding) * 100);
    for (const cf of it.cashflows) {
      const c = Math.round(Number(cf.principal) * 100); if (!Number.isFinite(c) || cf.due_on < asOf) continue;
      const idx = BUCKETS.findIndex(([n]) => n === Infinity || cf.due_on <= addMonths(asOf, n));
      e.buckets[idx].cents += c;
      e.months.set(cf.due_on.slice(0, 7), (e.months.get(cf.due_on.slice(0, 7)) ?? 0) + c);
    }
    byCurrency.set(it.currency, e);
  }
  return [...byCurrency.values()].map((e) => {
    const scheduled = [...e.months.values()].reduce((s, v) => s + v, 0);
    const peak = [...e.months.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? null;
    const hhi = scheduled ? Math.round([...e.months.values()].reduce((s, v) => s + (v / scheduled) ** 2, 0) * 10000) : null;
    const known = knownOutstanding.get(e.currency) ?? null;
    return { currency: e.currency, operations: e.operations, scheduled_principal: fmt(scheduled),
      buckets: e.buckets.map((b) => ({ label: b.label, principal: fmt(b.cents), share_bps: bps(b.cents, scheduled) })),
      peak_month: peak ? { month: peak[0], principal: fmt(peak[1]), share_bps: bps(peak[1], scheduled) } : null, month_hhi_bps: hhi,
      schedule_coverage_bps: known ? bps(e.covered, known) : null };
  });
}
