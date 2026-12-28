// Canal cambial do Economic Digital Twin — tradução de dívida em dólar para reais.
//
// Metodologia nomeada e versionada: `fx-translation-v1`.
//   * Escopo: operações em USD com saldo e/ou cronograma de principal declarados. Outras moedas
//     estrangeiras não têm fonte oficial no Arandu e saem como `unsupported_currency`.
//   * Taxa-base: dólar venda do BCB (SGS 1) conhecido no corte, informado pelo chamador (com data
//     e fonte). Cenário: nível absoluto (R$ por US$) OU choque percentual sobre a taxa-base.
//   * Sem taxa-base (`baseline: null`), só cenários em nível absoluto são convertidos: a base sai sem valor
//     e nenhuma variação é calculada. Choque percentual sem taxa-base é recusado.
//   * Duas naturezas, NUNCA somadas entre si:
//       - balance_translation: saldo devedor registrado em USD × taxa (efeito de conversão do saldo;
//         não é caixa);
//       - principal_cash_translation: principal declarado a vencer no horizonte × taxa (efeito de caixa
//         se a taxa do cenário valesse nas datas de pagamento; hipótese de taxa constante).
//   * Juros em moeda estrangeira, hedge/derivativos e tarifas NÃO são modelados: ficam declarados
//     como lacuna. Ausência de saldo ou de cronograma nunca vira zero.
//   * Aritmética inteira (centavos de USD × micro-reais por dólar, BigInt), arredondamento
//     meio-para-cima por conversão; nada de ponto flutuante em dinheiro.
import { addMonthsClamped } from './projected-debt-service.mjs';

export const FX_METHODOLOGY = 'fx-translation-v1';
export const FX_SUPPORTED_CURRENCY = 'USD';
export const FX_NO_BASELINE_GAP = 'taxa oficial do dólar não lida para esta data de corte: sem variação contra a base';
/** Lacunas do motor que valem para "alguma operação". Quem lista as operações diz quais, e dispensa a frase genérica. */
export const FX_OPERATION_GAPS = Object.freeze({
  balance: 'saldo em USD ausente em alguma operação (não é zero)', schedule: 'cronograma de principal em USD indisponível ou inconsistente em alguma operação',
  currency: 'moeda estrangeira diferente de USD sem fonte oficial no Arandu'
});
export const FX_RATE_BOUNDS = Object.freeze({ min: '1.000000', max: '20.000000' });
export const FX_SHOCK_BOUNDS_PCT = Object.freeze({ min: '-50', max: '100' });

const MICRO = 1_000_000n;
const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** "5.4321" → 5432100n (micro-reais por dólar); null se fora do formato ou dos limites. */
export function parseRate(text) {
  const s = String(text ?? '');
  if (!/^\d{1,2}(?:\.\d{1,6})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  const micro = BigInt(w) * MICRO + BigInt(f.padEnd(6, '0'));
  return micro >= 1_000_000n && micro <= 20_000_000n ? micro : null;
}
/** "-12.5" → -1250n (centésimos de ponto percentual); null se inválido ou fora de [-50, 100]. */
export function parseShockPct(text) {
  const s = String(text ?? '');
  if (!/^-?\d{1,3}(?:\.\d{1,2})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const [w, f = ''] = s.replace('-', '').split('.');
  const hundredths = BigInt(w) * 100n + BigInt(f.padEnd(2, '0'));
  const v = neg ? -hundredths : hundredths;
  return v >= -5000n && v <= 10000n ? v : null;
}
const centsOf = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v);
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  return BigInt(w) * 100n + BigInt(f.padEnd(2, '0'));
};
// centavos de USD × micro (R$/US$) → centavos de BRL, meio-para-cima (valores não negativos)
const toBrl = (usdCents, rateMicro) => (usdCents * rateMicro + MICRO / 2n) / MICRO;
const fmt = (cents) => `${cents < 0n ? '-' : ''}${(cents < 0n ? -cents : cents) / 100n}.${String((cents < 0n ? -cents : cents) % 100n).padStart(2, '0')}`;
const fmtRate = (micro) => `${micro / MICRO}.${String(micro % MICRO).padStart(6, '0')}`;
// aplica choque percentual (centésimos de ponto) à taxa: micro × (10000 + shock) / 10000, meio-para-cima
const shocked = (baseMicro, shockHundredths) => (baseMicro * (10000n + shockHundredths) + 5000n) / 10000n;

/**
 * @param {{asOf:string, horizonMonths?:number, baseline:{rate:string,date:string,source?:string}|null,
 *   exposures:{facility_id:string,name:string,institution?:string,currency:string,outstanding:number|string|null,
 *     status?:string,reasons?:string[],cashflows?:{due_on:string,principal:number|string|null}[]}[],
 *   scenarios:{label:string,rate?:string,shock_pct?:string}[]}} input
 */
export function translateFx({ asOf, horizonMonths = 12, baseline, exposures = [], scenarios = [] } = {}) {
  if (!iso(asOf)) return { ok: false, reason: 'invalid_as_of' };
  if (!Number.isInteger(horizonMonths) || horizonMonths < 1 || horizonMonths > 60) return { ok: false, reason: 'invalid_horizon' };
  const baseMicro = baseline ? parseRate(baseline.rate) : null;
  const given = (value) => value !== undefined && value !== null;
  const ratesOnly = (baseline ?? null) === null && scenarios.length > 0 && scenarios.every((s) => given(s.rate) && !given(s.shock_pct));
  if (baseMicro === null && !ratesOnly) return { ok: false, reason: 'baseline_unavailable' };
  if (baseline && (!baseline.date || !iso(baseline.date) || baseline.date > asOf)) return { ok: false, reason: 'baseline_date_invalid' };
  const horizonEnd = addMonthsClamped(asOf, horizonMonths);

  const resolved = [baseMicro === null ? { label: 'Base', kind: 'baseline_unavailable', micro: null, shock_pct: null } : { label: 'Base', kind: 'baseline', micro: baseMicro, shock_pct: '0' }];
  for (const s of scenarios) {
    const hasRate = given(s.rate), hasShock = given(s.shock_pct);
    if (hasRate === hasShock) return { ok: false, reason: 'scenario_needs_rate_or_shock', label: s.label };
    if (hasRate) {
      const micro = parseRate(s.rate);
      if (micro === null) return { ok: false, reason: 'invalid_scenario_rate', label: s.label };
      resolved.push({ label: s.label, kind: 'absolute_rate', micro, shock_pct: null });
    } else {
      const sh = parseShockPct(s.shock_pct);
      if (sh === null) return { ok: false, reason: 'invalid_scenario_shock', label: s.label };
      const micro = shocked(baseMicro, sh);
      if (micro < 1_000_000n || micro > 20_000_000n) return { ok: false, reason: 'invalid_scenario_rate', label: s.label };
      resolved.push({ label: s.label, kind: 'shock_pct', micro, shock_pct: String(s.shock_pct) });
    }
  }

  const unsupported = [], operations = [];
  for (const e of exposures) {
    if (e.currency === 'BRL') continue;
    if (e.currency !== FX_SUPPORTED_CURRENCY) { unsupported.push({ operation: e.name, currency: e.currency, reason: 'unsupported_currency' }); continue; }
    const balance = centsOf(e.outstanding);
    const horizonRows = (e.cashflows ?? []).filter((c) => iso(c.due_on) && c.due_on > asOf && c.due_on <= horizonEnd);
    const principals = horizonRows.map((c) => centsOf(c.principal));
    const scheduleUsable = e.status === 'available' && principals.every((p) => p !== null);
    const horizonUsd = scheduleUsable ? principals.reduce((s, p) => s + p, 0n) : null;
    operations.push({
      facility_id: e.facility_id, operation: e.name, institution: e.institution ?? null, currency: e.currency,
      outstanding_usd: balance === null ? null : fmt(balance), balance_status: balance === null ? 'balance_missing' : 'available',
      horizon_principal_usd: horizonUsd === null ? null : fmt(horizonUsd),
      schedule_status: scheduleUsable ? (horizonRows.length ? 'available' : 'no_principal_in_horizon') : 'schedule_unavailable',
      schedule_reasons: scheduleUsable ? [] : (e.reasons ?? []),
      _balance: balance, _horizon: horizonUsd
    });
  }

  const results = resolved.map((sc) => {
    const per = operations.map((op) => {
      const convert = (usd, micro) => (usd === null || micro === null ? null : toBrl(usd, micro));
      const balBase = convert(op._balance, baseMicro), balSc = convert(op._balance, sc.micro);
      const cashBase = convert(op._horizon, baseMicro), cashSc = convert(op._horizon, sc.micro);
      return {
        operation: op.operation, institution: op.institution,
        balance_translation: balSc === null ? null : { brl: fmt(balSc), delta_vs_base_brl: balBase === null ? null : fmt(balSc - balBase) },
        principal_cash_translation: cashSc === null ? null : { brl: fmt(cashSc), delta_vs_base_brl: cashBase === null ? null : fmt(cashSc - cashBase) },
        _bal: balSc === null ? null : [balSc, balBase], _cash: cashSc === null ? null : [cashSc, cashBase]
      };
    });
    const sum = (key) => {
      const rows = per.filter((p) => p[key] !== null);
      if (!rows.length) return null;
      return { brl: fmt(rows.reduce((s, p) => s + p[key][0], 0n)), delta_vs_base_brl: baseMicro === null ? null : fmt(rows.reduce((s, p) => s + (p[key][0] - p[key][1]), 0n)), operations: rows.length, operations_without_value: per.length - rows.length };
    };
    return {
      label: sc.label, kind: sc.kind, rate_brl_per_usd: sc.micro === null ? null : fmtRate(sc.micro), shock_pct: sc.shock_pct,
      // naturezas distintas: não existe total que as combine
      balance_translation: sum('_bal'), principal_cash_translation: sum('_cash'),
      by_operation: per.map(({ _bal, _cash, ...rest }) => rest)
    };
  });

  const gaps = [];
  if (baseMicro === null) gaps.push(FX_NO_BASELINE_GAP);
  if (!operations.length) gaps.push('nenhuma operação em USD com dados no corte');
  if (operations.some((o) => o.balance_status === 'balance_missing')) gaps.push(FX_OPERATION_GAPS.balance);
  if (operations.some((o) => o.schedule_status === 'schedule_unavailable')) gaps.push(FX_OPERATION_GAPS.schedule);
  if (unsupported.length) gaps.push(FX_OPERATION_GAPS.currency);
  return {
    ok: true, methodology: FX_METHODOLOGY, as_of: asOf, horizon_months: horizonMonths, horizon_end: horizonEnd,
    baseline: baseMicro === null ? null : { rate_brl_per_usd: fmtRate(baseMicro), date: baseline.date, source: baseline.source ?? 'SGS 1 — dólar venda (BCB)' },
    operations: operations.map(({ _balance, _horizon, ...o }) => o), unsupported, scenarios: results, gaps,
    limitations: ['juros_em_moeda_estrangeira_nao_modelados', 'hedge_e_derivativos_nao_modelados', 'taxa_constante_no_horizonte', 'saldo_e_caixa_nunca_somados', 'sem_previsao_cambial', 'apenas_usd']
  };
}

/**
 * Variação em reais de cada parcela de principal em dólar entre duas cotações, no mesmo horizonte de `translateFx`. O arredondamento
 * é acumulado: a soma das parcelas é, ao centavo, a variação que o motor dá para a operação inteira.
 * @returns {{due_on:string,delta:string}[]|null} null quando o cronograma não serve ou a cotação está fora dos limites
 */
export function fxDueDeltas({ asOf, horizonMonths = 12, before, after, status, cashflows = [] }) {
  const from = parseRate(before), to = parseRate(after);
  if (from === null || to === null || !iso(asOf) || status !== 'available') return null;
  const end = addMonthsClamped(asOf, horizonMonths);
  const rows = cashflows.filter((c) => iso(c.due_on) && c.due_on > asOf && c.due_on <= end).sort((a, b) => a.due_on.localeCompare(b.due_on));
  let sum = 0n, told = 0n;
  const out = [];
  for (const row of rows) {
    const principal = centsOf(row.principal);
    if (principal === null) return null;
    sum += principal;
    const total = toBrl(sum, to) - toBrl(sum, from);
    out.push({ due_on: row.due_on, delta: fmt(total - told) });
    told = total;
  }
  return out;
}
