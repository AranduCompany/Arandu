// Inteligência de custos financeiros — somente o que está registrado.
//
// Natureza dos valores (nunca misturadas):
//   * observed_fee   — tarifa/encargo lançado (fin_fee_observations), com situação de verificação.
//   * interest       — juros pagos: o Arandu NÃO tem lançamento de juros; fica `not_recorded`, jamais zero.
//   * projected      — serviço projetado pelos motores de CDI/IPCA (ferramentas próprias, outra natureza).
// Amortização/principal e saldo devedor não são custo e não entram aqui.
// Moedas nunca são somadas entre si. Valores em centavos inteiros.
export const COST_METHODOLOGY = 'financial-cost-observed-v1';

const cents = (v) => {
  const text = String(v ?? '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [w, f = ''] = text.split('.');
  const c = Number(w) * 100 + Number(f.padEnd(2, '0'));
  return Number.isSafeInteger(c) ? c : null;
};
const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const add = (map, key, c) => map.set(key, (map.get(key) ?? 0) + c);
const money = (c) => (c / 100).toFixed(2);
const group = (rows, keyOf) => {
  const out = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    const e = out.get(k) ?? { cents: 0, count: 0 };
    e.cents += r.cents; e.count += 1; out.set(k, e);
  }
  return [...out.entries()].map(([key, e]) => ({ key, cents: e.cents, count: e.count })).sort((a, b) => b.cents - a.cents || String(a.key).localeCompare(String(b.key)));
};

/**
 * @param {{observations:object[], providerNames?:Map<string,string>, from:string, to:string}} input
 * `from`/`to` (inclusive) delimitam o período; observação só entra se o período dela cabe inteiro na janela
 * (sem ratear tarifa entre janelas: parcial seria inventar).
 */
export function financialCostBreakdown({ observations = [], providerNames = new Map(), from, to } = {}) {
  if (!iso(from) || !iso(to) || from > to) return { ok: false, reason: 'invalid_window' };
  const included = [], excluded = { rejected: 0, outside_window: 0, partially_in_window: 0, invalid: 0 };
  for (const o of observations) {
    const c = cents(o.observed_amount);
    if (c === null || !iso(o.period_start) || !iso(o.period_end) || !o.currency) { excluded.invalid += 1; continue; }
    if (o.verification_status === 'rejected') { excluded.rejected += 1; continue; }
    if (o.period_end < from || o.period_start > to) { excluded.outside_window += 1; continue; }
    if (o.period_start < from || o.period_end > to) { excluded.partially_in_window += 1; continue; }
    included.push({ ...o, cents: c, verified: o.verification_status === 'verified' });
  }
  const byCurrency = group(included, (r) => r.currency).map(({ key: currency }) => {
    const rows = included.filter((r) => r.currency === currency);
    const total = rows.reduce((s, r) => s + r.cents, 0);
    const verified = rows.filter((r) => r.verified).reduce((s, r) => s + r.cents, 0);
    const name = (id) => providerNames.get(id) || 'Instituição não informada';
    return {
      currency, nature: 'observed_fee', count: rows.length, total: money(total), verified_total: money(verified), unverified_total: money(total - verified),
      by_service: group(rows, (r) => String(r.service).trim()).map((g) => ({ service: g.key, total: money(g.cents), count: g.count, share_bps: total ? Math.round((g.cents * 10000) / total) : 0 })),
      by_institution: group(rows, (r) => r.provider_id).map((g) => ({ provider_id: g.key, institution: name(g.key), total: money(g.cents), count: g.count, share_bps: total ? Math.round((g.cents * 10000) / total) : 0 })),
      by_month: group(rows, (r) => r.period_start.slice(0, 7)).sort((a, b) => a.key.localeCompare(b.key)).map((g) => ({ month: g.key, total: money(g.cents), count: g.count }))
    };
  });
  const reasonNote = [];
  if (excluded.partially_in_window) reasonNote.push(`${excluded.partially_in_window} lançamento(s) cruzam o limite do período e não foram rateados`);
  if (excluded.rejected) reasonNote.push(`${excluded.rejected} lançamento(s) rejeitado(s) na verificação`);
  if (excluded.invalid) reasonNote.push(`${excluded.invalid} lançamento(s) inválido(s)`);
  return {
    ok: true, methodology: COST_METHODOLOGY, window: { from, to }, by_currency: byCurrency, excluded, notes: reasonNote,
    components: {
      observed_fees: { status: included.length ? 'recorded' : 'none_recorded', count: included.length },
      interest_paid: { status: 'not_recorded', note: 'Não há lançamento de juros pagos; ausência não é custo zero.' },
      monetary_correction_paid: { status: 'not_recorded', note: 'Não há lançamento de correção monetária paga.' },
      projected_service: { status: 'separate_tools', note: 'Juros e correção projetados vêm dos motores de CDI e IPCA e não se somam a valores observados.' }
    },
    limitations: ['juros_pagos_nao_registrados', 'amortizacao_nao_e_custo', 'saldo_nao_e_custo', 'sem_conversao_cambial', 'tarifa_sem_rateio_entre_periodos']
  };
}
