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
//     Com eles, cada mês precisa de cobertura de saídas declarada com fonte, componentes completos
//     e entrada declarada. Uma obrigação futura por si só não prova necessidade de captação.
import { validDay } from './economic-twin.mjs';

export const LIQUIDITY_COMMITMENTS_METHODOLOGY = 'liquidity-commitments-v1';
const COMPONENTS = ['principal', 'interest', 'monetary_correction'];
const MONEY = /^\d{1,15}\.\d{2}$/;
const cents = (t) => { if (t === null || t === undefined) return null; if (typeof t !== 'string' || !MONEY.test(t)) return NaN; const [w, f] = t.split('.'); return BigInt(w) * 100n + BigInt(f); };
const money = (v) => `${v < 0n ? '-' : ''}${(v < 0n ? -v : v) / 100n}.${String((v < 0n ? -v : v) % 100n).padStart(2, '0')}`;
const monthIsValid = month => typeof month === 'string' && validDay(month + '-01');
const monthOf = (d) => d.slice(0, 7);
const addMonths = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 7); };
const text = (v) => typeof v === 'string' && v.trim().length >= 10 && v.length <= 300 && !/[<>]/.test(v);

/**
 * @param {{asOf:string, horizonMonths?:number, obligations:object[],
 *   declaredCash?:{currency:string,amount:string,as_of:string,source:string}|null,
 *   declaredInflows?:{currency:string,month:string,amount:string,source:string}[],
 *   declaredOutflowCoverage?:{currency:string,month:string,source:string}[],
 *   declaredOutflows?:{currency:string,month:string,amount:string}[]}} input `declaredOutflows`: saídas fora da dívida; reduzem o saldo e não viram compromisso
 */
export function liquidityCommitments({ asOf, horizonMonths = 12, obligations = [], declaredCash = null,
  declaredInflows = [], declaredOutflowCoverage = [], declaredOutflows = [] } = {}) {
  if (!validDay(asOf)) return { ok: false, reason: 'invalid_as_of' };
  if (!Number.isInteger(horizonMonths) || horizonMonths < 1 || horizonMonths > 36) return { ok: false, reason: 'invalid_horizon' };
  const first = addMonths(asOf, 0), last = addMonths(asOf, horizonMonths - 1);
  const months = Array.from({ length: horizonMonths }, (_, i) => addMonths(asOf, i));
  const excluded = { invalid: 0, outside_horizon: 0, past: 0 };
  const rows = [];
  for (const o of obligations) {
    const parsed = Object.fromEntries(COMPONENTS.map((k) => [k, cents(o[k])]));
    if (!validDay(o.due_on) || !/^[A-Z]{3}$/.test(o.currency ?? '') || !['declared', 'projected'].includes(o.nature) || Object.values(parsed).some(Number.isNaN)) { excluded.invalid += 1; continue; }
    if (o.due_on <= asOf) { excluded.past += 1; continue; }
    const m = monthOf(o.due_on);
    if (m < first || m > last) { excluded.outside_horizon += 1; continue; }
    rows.push({ ...o, parsed, month: m });
  }
  const coverageRows = declaredOutflowCoverage.filter(row =>
    /^[A-Z]{3}$/.test(row.currency ?? '') && monthIsValid(row.month) && text(row.source) && months.includes(row.month));
  const currencies = [...new Set([...rows.map(row => row.currency), ...coverageRows.map(row => row.currency)])].sort();
  const by_currency = currencies.map(currency => {
    const currencyRows = rows.filter(row => row.currency === currency);
    const monthRows = months.map(month => {
      const commitments = currencyRows.filter(row => row.month === month);
      let total = null;
      const components = Object.fromEntries(COMPONENTS.map(key => {
        const informed = commitments.filter(row => row.parsed[key] !== null);
        const sum = informed.length ? informed.reduce((value, row) => value + row.parsed[key], 0n) : null;
        if (sum !== null) total = (total ?? 0n) + sum;
        return [key, { total: sum === null ? null : money(sum), informed_entries: informed.length, entries_without_component: commitments.length - informed.length }];
      }));
      return {
        total,
        report: {
          month, entries: commitments.length, components, known_total: total === null ? null : money(total),
          complete: commitments.length > 0 && COMPONENTS.every(key => components[key].entries_without_component === 0),
          natures: { declared: commitments.filter(row => row.nature === 'declared').length, projected: commitments.filter(row => row.nature === 'projected').length }
        }
      };
    });
    const known = monthRows.filter(row => row.total !== null);
    const totalKnown = known.reduce((sum, row) => sum + row.total, 0n);
    const ranked = [...known].sort((a, b) => a.total === b.total
      ? a.report.month.localeCompare(b.report.month) : a.total > b.total ? -1 : 1);
    const top = ranked.slice(0, 3).map(row => ({
      month: row.report.month, known_total: row.report.known_total,
      share_bps: totalKnown > 0n ? Number((row.total * 20000n + totalKnown) / (totalKnown * 2n)) : null
    }));

    const reasons = [];
    const cashAmount = cents(declaredCash?.amount);
    if (declaredCash?.currency !== currency || cashAmount === null || Number.isNaN(cashAmount) ||
        !validDay(declaredCash.as_of) || !text(declaredCash.source)) reasons.push('caixa disponível não declarado com fonte');
    else if (declaredCash.as_of > asOf) reasons.push('caixa declarado é posterior ao corte');
    else if (declaredCash.as_of < asOf) reasons.push('caixa declarado é anterior ao corte');

    const inflows = new Map();
    const conflictingInflows = new Set();
    for (const inflow of declaredInflows) {
      if (inflow.currency !== currency || !months.includes(inflow.month) || !text(inflow.source)) continue;
      const amount = cents(inflow.amount);
      if (amount === null || Number.isNaN(amount)) continue;
      const previous = inflows.get(inflow.month);
      if (previous && previous.amount !== amount) conflictingInflows.add(inflow.month);
      const source = inflow.source.trim();
      if (!previous || source < previous.source) inflows.set(inflow.month, { amount, source });
    }
    if (conflictingInflows.size) reasons.push(`entradas conflitantes em ${conflictingInflows.size} mês(es)`);
    const missingInflow = months.filter(month => !inflows.has(month));
    if (missingInflow.length) reasons.push(`entradas não declaradas em ${missingInflow.length} mês(es) do horizonte`);

    const outflows = new Map();
    for (const row of declaredOutflows.filter((item) => item.currency === currency && months.includes(item.month))) {
      const amount = cents(row.amount);
      if (amount === null || Number.isNaN(amount)) reasons.push(`saída declarada inválida em ${row.month}`);
      else outflows.set(row.month, (outflows.get(row.month) ?? 0n) + amount);
    }
    const coverage = new Map();
    for (const row of coverageRows.filter(row => row.currency === currency)) {
      const source = row.source.trim();
      const previous = coverage.get(row.month);
      if (!previous || source < previous) coverage.set(row.month, source);
    }
    const missingCoverage = months.filter(month => !coverage.has(month));
    if (missingCoverage.length) reasons.push(`cobertura de saídas não declarada em ${missingCoverage.length} mês(es) do horizonte`);
    const incomplete = monthRows.filter(({ report }) => report.entries > 0 && !report.complete);
    if (incomplete.length) reasons.push(`compromissos incompletos (principal, juros ou correção não informados) em ${incomplete.length} mês(es)`);
    if (excluded.invalid) reasons.push('há compromissos inválidos fora da composição');

    let cash_position = { status: 'not_computable', reasons };
    if (!reasons.length) {
      let balance = cashAmount;
      const path = monthRows.map(({ report, total }) => {
        balance += inflows.get(report.month).amount - (outflows.get(report.month) ?? 0n) - (total ?? 0n);
        return { month: report.month, balance: money(balance) };
      });
      cash_position = {
        status: 'computed_from_declared_premises', methodology: 'liquidity-declared-cash-v2',
        path, first_negative_month: path.find(row => row.balance.startsWith('-'))?.month ?? null,
        premises: {
          cash_source: declaredCash.source.trim(), inflows_declared_months: months.length,
          months: months.map(month => ({ month, inflow_source: inflows.get(month).source, outflow_coverage_source: coverage.get(month) }))
        },
        note: 'Saldo sob premissas declaradas; não é previsão de caixa nem prova de necessidade de captação.'
      };
    }
    return {
      currency, nature: 'commitments', horizon: { from: first, through: last, months: horizonMonths },
      known_total: known.length ? money(totalKnown) : null,
      months_with_commitments: monthRows.filter(row => row.report.entries > 0).length,
      by_month: monthRows.map(row => row.report), peak_months: top,
      share_of_known_in_top_3_bps: totalKnown > 0n ? top.reduce((sum, row) => sum + row.share_bps, 0) : null,
      cash_position, credit_availability: 'not_assessed'
    };
  });
  return {
    ok: true, methodology: LIQUIDITY_COMMITMENTS_METHODOLOGY, as_of: asOf, by_currency, excluded,
    limitations: ['total_conhecido_nao_e_serviço_completo', 'componente_ausente_nao_e_zero', 'limite_contratado_nao_e_disponibilidade', 'sem_caixa_declarado_nao_ha_saldo_nem_deficit', 'sem_conversao_cambial', 'obrigacao_futura_nao_prova_necessidade_de_captacao']
  };
}
