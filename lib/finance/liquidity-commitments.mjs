// Compromissos futuros e liquidez (ARA-51): o que está comprometido, quando se concentra e o que falta
// para falar de cobertura. Pura, determinística, centavos em BigInt.
//
// Regras:
//   * obrigação é a parcela datada (principal declarado; juros/correção só quando um motor ou a pessoa os informou);
//     componente não informado é `null`: o total mensal é "conhecido" e nunca o custo/serviço completo;
//   * natureza preservada por linha (`declared` | `projected`): o total conhecido mistura só componentes da mesma
//     leitura de mês, e a participação de cada natureza fica visível;
//   * moedas nunca são somadas nem convertidas;
//   * limite contratado NÃO é disponibilidade de crédito: `credit_availability` é sempre `not_assessed`;
//   * caixa e entradas só existem se DECLARADOS com fonte; sem eles não há saldo projetado nem déficit.
//     Com eles, o saldo acumulado só é calculado se todo mês do horizonte tem obrigações completas e
//     entrada declarada (ou explicitamente zero declarado). Obrigação futura não prova necessidade de captação.
export const LIQUIDITY_COMMITMENTS_METHODOLOGY = 'liquidity-commitments-v1';
const COMPONENTS = ['principal', 'interest', 'monetary_correction'];
const MONEY = /^\d{1,15}\.\d{2}$/;
const cents = (t) => { if (t === null || t === undefined) return null; if (typeof t !== 'string' || !MONEY.test(t)) return NaN; const [w, f] = t.split('.'); return BigInt(w) * 100n + BigInt(f); };
const money = (v) => `${v < 0n ? '-' : ''}${(v < 0n ? -v : v) / 100n}.${String((v < 0n ? -v : v) % 100n).padStart(2, '0')}`;
const day = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d ?? '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const monthOf = (d) => d.slice(0, 7);
const addMonths = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 7); };
const text = (v) => typeof v === 'string' && v.trim().length >= 10 && v.length <= 300 && !/[<>]/.test(v);

/**
 * @param {{asOf:string, horizonMonths?:number, obligations:object[],
 *   declaredCash?:{currency:string,amount:string,as_of:string,source:string}|null,
 *   declaredInflows?:{currency:string,month:string,amount:string,source:string}[]}} input
 */
export function liquidityCommitments({ asOf, horizonMonths = 12, obligations = [], declaredCash = null, declaredInflows = [] } = {}) {
  if (!day(asOf)) return { ok: false, reason: 'invalid_as_of' };
  if (!Number.isInteger(horizonMonths) || horizonMonths < 1 || horizonMonths > 36) return { ok: false, reason: 'invalid_horizon' };
  const first = addMonths(asOf, 0), last = addMonths(asOf, horizonMonths - 1);
  const months = Array.from({ length: horizonMonths }, (_, i) => addMonths(asOf, i));
  const excluded = { invalid: 0, outside_horizon: 0, past: 0 };
  const rows = [];
  for (const o of obligations) {
    const parsed = Object.fromEntries(COMPONENTS.map((k) => [k, cents(o[k])]));
    if (!day(o.due_on) || !/^[A-Z]{3}$/.test(o.currency ?? '') || !['declared', 'projected'].includes(o.nature) || Object.values(parsed).some(Number.isNaN)) { excluded.invalid += 1; continue; }
    if (o.due_on <= asOf) { excluded.past += 1; continue; }
    const m = monthOf(o.due_on);
    if (m < first || m > last) { excluded.outside_horizon += 1; continue; }
    rows.push({ ...o, parsed, month: m });
  }
  const currencies = [...new Set(rows.map((r) => r.currency))].sort();
  const by_currency = currencies.map((currency) => {
    const cr = rows.filter((r) => r.currency === currency);
    const by_month = months.map((month) => {
      const mr = cr.filter((r) => r.month === month);
      const components = Object.fromEntries(COMPONENTS.map((k) => {
        const informed = mr.filter((r) => r.parsed[k] !== null);
        return [k, { total: informed.length ? money(informed.reduce((s, r) => s + r.parsed[k], 0n)) : null, informed_entries: informed.length, entries_without_component: mr.length - informed.length }];
      }));
      const known = COMPONENTS.reduce((s, k) => s + (components[k].total === null ? 0n : cents(components[k].total)), 0n);
      return { month, entries: mr.length, components, known_total: mr.length ? money(known) : null, complete: mr.length > 0 && COMPONENTS.every((k) => components[k].entries_without_component === 0),
        natures: { declared: mr.filter((r) => r.nature === 'declared').length, projected: mr.filter((r) => r.nature === 'projected').length } };
    });
    const withKnown = by_month.filter((m) => m.known_total !== null);
    const totalKnown = withKnown.reduce((s, m) => s + cents(m.known_total), 0n);
    const ranked = [...withKnown].sort((a, b) => Number(cents(b.known_total) - cents(a.known_total)) || a.month.localeCompare(b.month));
    const top = ranked.slice(0, 3).map((m) => ({ month: m.month, known_total: m.known_total, share_bps: totalKnown > 0n ? Number((cents(m.known_total) * 10000n * 2n + totalKnown) / (totalKnown * 2n)) : null }));
    // Saldo acumulado: só com caixa e entradas declarados e obrigações completas em todos os meses com compromisso.
    let cash_position = { status: 'not_computable', reasons: [] };
    const cashOk = declaredCash && declaredCash.currency === currency && MONEY.test(declaredCash.amount ?? '') && day(declaredCash.as_of) && text(declaredCash.source);
    if (!cashOk) cash_position.reasons.push('caixa disponível não declarado com fonte');
    else if (declaredCash.as_of > asOf) cash_position.reasons.push('caixa declarado é posterior ao corte');
    const inflowOf = new Map(declaredInflows.filter((f) => f.currency === currency && MONEY.test(f.amount ?? '') && /^\d{4}-\d{2}$/.test(f.month ?? '') && text(f.source)).map((f) => [f.month, cents(f.amount)]));
    const missingInflow = months.filter((m) => !inflowOf.has(m));
    if (missingInflow.length) cash_position.reasons.push(`entradas não declaradas em ${missingInflow.length} mês(es) do horizonte`);
    const incomplete = by_month.filter((m) => m.entries > 0 && !m.complete);
    if (incomplete.length) cash_position.reasons.push(`compromissos incompletos (juros ou correção não informados) em ${incomplete.length} mês(es)`);
    if (!cash_position.reasons.length) {
      let balance = cents(declaredCash.amount);
      const path = by_month.map((m) => { balance += inflowOf.get(m.month) - (m.known_total === null ? 0n : cents(m.known_total)); return { month: m.month, balance: money(balance) }; });
      cash_position = { status: 'computed_from_declared_premises', path, first_negative_month: path.find((p) => p.balance.startsWith('-'))?.month ?? null, premises: { cash_source: declaredCash.source.trim(), inflows_declared_months: months.length },
        note: 'Saldo sob premissas declaradas; não é previsão de caixa nem prova de necessidade de captação.' };
    }
    return {
      currency, nature: 'commitments', horizon: { from: first, through: last, months: horizonMonths },
      known_total: money(totalKnown), months_with_commitments: withKnown.length, by_month, peak_months: top,
      share_of_known_in_top_3_bps: totalKnown > 0n ? top.reduce((s, t) => s + t.share_bps, 0) : null,
      cash_position, credit_availability: 'not_assessed'
    };
  });
  return {
    ok: true, methodology: LIQUIDITY_COMMITMENTS_METHODOLOGY, as_of: asOf, by_currency, excluded,
    limitations: ['total_conhecido_nao_e_serviço_completo', 'componente_ausente_nao_e_zero', 'limite_contratado_nao_e_disponibilidade', 'sem_caixa_declarado_nao_ha_saldo_nem_deficit', 'sem_conversao_cambial', 'obrigacao_futura_nao_prova_necessidade_de_captacao']
  };
}
