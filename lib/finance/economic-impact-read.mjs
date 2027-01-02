// Leitura econômica integrada (ARA-44 + ARA-27 + ARA-24): impacto no serviço da dívida
// das exposições DI do Economic Digital Twin, a partir de CDI observado e de um choque declarado.
//
// Pura e determinística. Não grava, não consulta rede e não cria aritmética própria:
//   * exposições: snapshot de projectDiExposureSnapshot (economic-twin.mjs, ARA-44);
//   * impacto por exposição: projectDiServiceImpact (di-impact.mjs, ARA-27), que usa o
//     motor de crédito indexado existente (indexed-credit.mjs);
//   * CDI observado: replayDi (di-replay.mjs, ARA-24), somente com captura conhecida no corte.
//
// Regras (guideline §46 e ADR ECONOMIC_TWIN_DI_ADR):
//   * Taxa de referência = CDI observado na janela de dias úteis esperados, anualizado a 252
//     dias úteis, com premissa explícita de taxa constante no horizonte. Nenhuma taxa é presumida:
//     dia esperado sem observação recusa o cálculo.
//   * Choque: deslocamento paralelo declarado em pontos percentuais. Selic nunca vira CDI.
//   * Cronograma, carência, tarifas e calendário são premissas declaradas por exposição. Sem
//     premissa, a exposição fica incompleta; não há cronograma presumido.
//   * Saldo: saldo registrado conhecido ao corte. Não é valor original contratado.
//   * Exposição ausente não é zero: o total só existe quando há exposição elegível.
//   * Covenant não é avaliado aqui; a margem sob choque fica em covenant-stress.mjs (ARA-27).
//     Impacto de caixa não é calculado.
//
// Saídas rotuladas: realized = null; direct_contractual_impact = false;
// premise_dependent_estimate = true.

import { createHash } from 'node:crypto';
import { projectDiServiceImpact, DI_IMPACT_METHODOLOGY } from './di-impact.mjs';
import { replayDi } from './di-replay.mjs';
import { accumulateDi } from './di-accumulation.mjs';
import { parseDiCalendar } from './contract-terms.mjs';
import { DI_TWIN_METHODOLOGY } from './economic-twin.mjs';

export const ECONOMIC_IMPACT_READ_METHODOLOGY = 'economic-impact-read-v1';
export const BASELINE_METHOD = 'observed_cdi_trailing_252_annualized_v1';
export const BASELINE_SERIES_ID = 12;
export const BASELINE_WINDOW_DEFAULT = 21;
export const BASELINE_WINDOW_MAX = 252;
// ARA-54: o SGS publica o DI do dia depois do fechamento do dia (observado: às 22:05 em Brasília de um dia útil a
// série ainda terminava no dia útil anterior). Uma janela que exige o próprio dia do corte nunca fecha. Com a política
// `latest_known`, a janela termina no último dia útil cujo DI já constava de captura coletada até o corte, no máximo
// BASELINE_MAX_LAG_DAYS dias corridos antes da data da leitura; a defasagem fica no resultado e nas limitações.
export const BASELINE_REFERENCE_POLICY = 'latest_known_at_cutoff_v1';
export const BASELINE_MAX_LAG_DAYS = 5;
const TRADING_DAYS_YEAR = 252;
const MAX_PREMISE_EXPOSURES = 500;
const STALE_BALANCE = 'balance_older_than_last_due_date';

const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PP = /^-?\d{1,3}(?:\.\d{1,4})?$/;
const MONEY = /^-?\d+\.\d{2}$/;

const dayOf = (text) => new Date(`${text}T00:00:00.000Z`);
const isoDay = (date) => date.toISOString().slice(0, 10);

function validDay(text) {
  if (typeof text !== 'string' || !DAY.test(text)) return false;
  const date = dayOf(text);
  return Number.isFinite(date.getTime()) && isoDay(date) === text;
}

// Texto monetário de duas casas em centavos inteiros. Qualquer outro formato recusa.
function centsOf(text) {
  if (typeof text !== 'string' || !MONEY.test(text)) return null;
  const negative = text.startsWith('-');
  const [whole, fraction] = (negative ? text.slice(1) : text).split('.');
  const value = BigInt(whole) * 100n + BigInt(fraction);
  return negative ? -value : value;
}

export { centsOf as economicImpactCents };

const moneyText = (cents) => {
  const sign = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};

// Taxa anual em percentual com 4 casas, em unidades inteiras de 1/10000 pp.
function ratePp4(text) {
  if (typeof text !== 'string' || !PP.test(text)) return null;
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const value = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'));
  return negative ? -value : value;
}

const rateText = (units) => {
  const sign = units < 0n ? '-' : '';
  const abs = units < 0n ? -units : units;
  return `${sign}${abs / 10000n}.${String(abs % 10000n).padStart(4, '0')}`;
};

/**
 * Dias úteis esperados (seg a sex, menos feriados declarados), os últimos `windowBusinessDays`
 * até a data de corte, em ordem crescente. O calendário é declarado pelo chamador.
 */
export function expectedBusinessWindow({ asOf, windowBusinessDays = BASELINE_WINDOW_DEFAULT, holidays }) {
  if (!validDay(asOf)) return fail('as_of_invalid');
  if (!Number.isInteger(windowBusinessDays) || windowBusinessDays < 5 || windowBusinessDays > BASELINE_WINDOW_MAX) {
    return fail('window_invalid');
  }
  const calendar = parseDiCalendar(holidays ?? 'nenhum');
  if (!calendar.ok) return fail('calendar_invalid');
  const excluded = new Set(calendar.holidays);
  const days = [];
  let cursor = dayOf(asOf);
  // Limite de varredura: no máximo um ano de calendário por janela de 252 dias úteis.
  for (let guard = 0; days.length < windowBusinessDays && guard < 800; guard += 1) {
    const weekday = cursor.getUTCDay();
    const text = isoDay(cursor);
    if (weekday !== 0 && weekday !== 6 && !excluded.has(text)) days.unshift(text);
    cursor = new Date(cursor.getTime() - 86400000);
  }
  if (days.length < windowBusinessDays) return fail('window_not_found');
  return { ok: true, days, from: days[0], to: days.at(-1) };
}

/**
 * Último dia útil, até `asOf` e a no máximo BASELINE_MAX_LAG_DAYS dias corridos dele, cujo DI já constava de
 * captura coletada até o corte. A defasagem é o número de dias úteis esperados entre esse dia e o último dia útil
 * até `asOf` (0 = o próprio dia já estava publicado). Retorna null quando nenhum dia da faixa foi observado ou
 * quando o calendário ou as capturas são recusados: quem chama volta à janela exata e herda o motivo da recusa.
 */
export function latestKnownBaselineDate({ captures, cutoff, asOf, holidays = 'nenhum' }) {
  if (!validDay(asOf)) return null;
  const calendar = parseDiCalendar(holidays ?? 'nenhum');
  if (!calendar.ok) return null;
  const excluded = new Set(calendar.holidays);
  const candidates = [];
  for (let back = 0; back <= BASELINE_MAX_LAG_DAYS; back += 1) {
    const day = new Date(dayOf(asOf).getTime() - back * 86400000);
    const weekday = day.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !excluded.has(isoDay(day))) candidates.push(isoDay(day));
  }
  if (!candidates.length) return null;
  let replay;
  try {
    replay = replayDi({ captures: captures ?? [], cutoff, expectedDates: candidates });
  } catch {
    return null;
  }
  const latest = replay.observations.map((row) => row.date).sort().at(-1);
  if (!latest) return null;
  return { date: latest, lag_business_days: candidates.indexOf(latest) };
}

/**
 * CDI observado na janela, a partir de capturas coletadas (ARA-24). Só entram capturas coletadas
 * até o corte; a janela precisa estar completa. Retorna a taxa anualizada a 252 dias úteis.
 */
export function observedBaseline({ captures, cutoff, expected }) {
  if (!expected?.ok) return fail('window_invalid');
  let replay;
  try {
    replay = replayDi({ captures: captures ?? [], cutoff, expectedDates: expected.days });
  } catch (error) {
    return fail('capture_refused', { detail: error.message });
  }
  if (replay.missingDates.length) {
    return fail('baseline_capture_incomplete', { missing_dates: replay.missingDates.length });
  }
  const dailyRates = replay.observations.map((row) => row.dailyRate);
  const compounded = accumulateDi({ dailyRates, percentage: '100' });
  if (!compounded.ok) return fail('baseline_accumulation_refused', { detail: compounded.reason });
  const n = dailyRates.length;
  const annual = (Math.pow(Number(compounded.factor), TRADING_DAYS_YEAR / n) - 1) * 100;
  if (!Number.isFinite(annual) || annual < 0 || annual > 100) return fail('baseline_out_of_range');
  // Ponto flutuante só na anualização; o resultado é arredondado a 4 casas antes de qualquer uso.
  const annualUnits = BigInt(Math.round(annual * 10000));
  return {
    ok: true,
    method: BASELINE_METHOD,
    series_id: BASELINE_SERIES_ID,
    window_business_days: n,
    window_from: expected.from,
    window_to: expected.to,
    compounded_factor: compounded.factor,
    observation_digest: createHash('sha256').update(JSON.stringify(replay.observations.map(({ date, dailyRate }) => [date, dailyRate]))).digest('hex'),
    annual_di_pct: rateText(annualUnits),
    observed_at: replay.observations.map((row) => row.observedAt).sort().at(-1),
    publication_history: replay.publicationHistory
  };
}

/**
 * Dias úteis da janela de referência sem CDI nas capturas conhecidas no corte, pela mesma regra da leitura
 * (política latest_known): diz à pessoa QUAL dia falta, para que ela declare um feriado ou escolha outra janela.
 * Não altera a leitura nem presume feriado. Retorna null quando a janela está completa ou é inválida.
 */
export function baselineGap({ captures, cutoff, asOf, windowBusinessDays = BASELINE_WINDOW_DEFAULT, holidays = 'nenhum', limit = 10 }) {
  const reference = latestKnownBaselineDate({ captures, cutoff, asOf, holidays });
  const expected = expectedBusinessWindow({ asOf: reference?.date ?? asOf, windowBusinessDays, holidays });
  if (!expected.ok) return null;
  let replay;
  try {
    replay = replayDi({ captures: captures ?? [], cutoff, expectedDates: expected.days });
  } catch {
    return null;
  }
  if (!replay.missingDates.length) return null;
  const missing = [...replay.missingDates].sort();
  return { window_from: expected.from, window_to: expected.to, missing_count: missing.length, missing_days: missing.slice(0, limit) };
}

/**
 * Operações que a leitura calcularia se houvesse linha de base: mesma triagem de projectEconomicImpactReading.
 * Quando a linha de base falta, elas não são "elegíveis" (não há cálculo), mas também não são incompletas.
 */
export function exposuresAwaitingBaseline({ snapshot, premisesByFacility = {} }) {
  const exposures = Array.isArray(snapshot?.exposures) ? snapshot.exposures : [];
  return exposures.filter((exposure) => {
    const declared = Object.hasOwn(premisesByFacility, exposure.facility_id);
    const premises = declared ? premisesByFacility[exposure.facility_id] : exposure.contract_schedule ?? null;
    return eligibilityOf(exposure, premises).bucket === 'candidate';
  }).map((exposure) => exposure.facility_id);
}

function eligibilityOf(exposure, premises) {
  const classification = exposure.classification;
  const base = {
    facility_id: exposure.facility_id,
    contract_id: exposure.contract_id,
    contract_version: exposure.contract_version,
    currency: exposure.currency,
    classification
  };
  if (classification === 'out_of_scope') return { bucket: 'excluded', reason: exposure.reasons?.[0] ?? 'out_of_scope', ...(exposure.begins_on ? { begins_on: exposure.begins_on } : {}), ...base };
  if (classification === 'evidence_conflict') return { bucket: 'excluded', reason: 'evidence_conflict', conflicts: exposure.conflicts ?? [], ...base };
  if (classification === 'outside_di') return { bucket: 'excluded', reason: 'indexer_not_di', ...base };
  if (classification === 'unknown_indexer') return { bucket: 'incomplete', reason: 'indexer_unconfirmed', ...base };
  if (classification === 'candidate_incomplete') {
    return { bucket: 'incomplete', reason: 'contract_terms_incomplete', missing_terms: exposure.missing_terms ?? [], ...base };
  }
  if (classification !== 'calculable_di_252') return { bucket: 'excluded', reason: 'unknown_classification', ...base };
  if (exposure.currency !== 'BRL') return { bucket: 'excluded', reason: 'currency_outside_scope', ...base };
  if (centsOf(exposure.balance?.outstanding ?? null) === null) return { bucket: 'incomplete', reason: 'balance_unavailable', ...base };
  if (!premises) {
    // Só o saldo antigo separa o contrato do cálculo: o passo é atualizar o saldo, não redigitar o cronograma que o contrato já traz.
    const gaps = exposure.schedule_gaps ?? [];
    const stale = gaps.length === 1 && gaps[0] === STALE_BALANCE;
    return { bucket: 'incomplete', reason: stale ? 'balance_behind_schedule' : 'schedule_premises_missing', ...(gaps.length ? { schedule_gaps: gaps } : {}), ...(stale ? { balance_as_of: exposure.balance.as_of } : {}), ...base };
  }
  return { bucket: 'candidate', ...base };
}

/**
 * @param {{
 *   snapshot: object,                    // saída de projectDiExposureSnapshot (ARA-44)
 *   asOf: string,                        // AAAA-MM-DD, igual ao corte do snapshot
 *   captures: Array<{rows: object[], collectedAt: string}>,   // capturas SGS 12 (ARA-24)
 *   windowBusinessDays?: number,
 *   holidays?: string,                   // calendário da janela de referência
 *   shockPp?: string,                    // choque paralelo em pp, até 4 casas (ex.: '1.0000')
 *   premisesByFacility?: Record<string, object>,
 *   dues?: boolean|'amounts'             // variação de cada parcela por operação, para quem precisa das datas; 'amounts' traz o valor às duas taxas
 *   baselineAnnualPct?: string           // taxa de partida já gravada (o plano de uma missão): refaz a conta sem reler a linha de base
 * }} input
 */
export function projectEconomicImpactReading({ snapshot, asOf, baselineAsOf = asOf, baselinePolicy = 'exact', captures = [], windowBusinessDays = BASELINE_WINDOW_DEFAULT, holidays = 'nenhum', shockPp = '0', premisesByFacility = {}, baselineAnnualPct = null, dues = false } = {}) {
  if (!snapshot || snapshot.methodology !== DI_TWIN_METHODOLOGY) return fail('snapshot_invalid');
  if (!validDay(baselineAsOf) || baselineAsOf > asOf) return fail('invalid_baseline_date');
  if (baselinePolicy !== 'exact' && baselinePolicy !== 'latest_known') return fail('invalid_baseline_policy');
  if (snapshot.as_of !== asOf) return fail('as_of_mismatch');
  const shock = ratePp4(shockPp);
  if (shock === null) return fail('shock_invalid');
  const exposures = Array.isArray(snapshot.exposures) ? snapshot.exposures : [];
  if (exposures.length > MAX_PREMISE_EXPOSURES) return fail('too_many_exposures');
  const known = new Set(exposures.map((row) => row.facility_id));
  for (const key of Object.keys(premisesByFacility)) {
    if (!known.has(key)) return fail('premise_for_unknown_exposure', { facility_id: key });
  }

  const triage = exposures.map((exposure) => {
    const declared = Object.hasOwn(premisesByFacility, exposure.facility_id);
    const premises = declared ? premisesByFacility[exposure.facility_id] : exposure.contract_schedule ?? null;
    const premiseDetails = premises ? { premises_origin: declared ? 'declared' : 'contract', premises_source: premises.source ?? null } : {};
    return { exposure, premises, ...eligibilityOf(exposure, premises), ...premiseDetails };
  });

  // Coverage uses the DI-indexed registered base in BRL (balance known at cutoff).
  const diBase = exposures.filter((row) => row.indexer === 'cdi' && row.currency === 'BRL' && row.classification !== 'out_of_scope');
  const registeredCents = diBase.reduce((total, row) => {
    const cents = centsOf(row.balance?.outstanding ?? null);
    return cents === null ? total : total + cents;
  }, 0n);
  const unknownBalance = diBase.filter((row) => centsOf(row.balance?.outstanding ?? null) === null).length;

  const limitations = new Set([
    'baseline_assumes_constant_cdi_over_horizon',
    'shock_is_uniform_parallel_shift',
    'balance_used_as_principal_premise_not_contract',
    'covenant_not_evaluated',
    'cash_impact_not_calculated',
    'contract_fees_outside_installments',
    'no_currency_conversion',
    'selic_not_converted_to_cdi',
    ...(snapshot.limitations ?? [])
  ]);

  if (triage.some(item => item.premises_origin === 'contract' && item.premises.remaining)) {
    limitations.add('remaining_schedule_excludes_pre_cutoff_accrual');
  }

  const reading = {
    methodology: ECONOMIC_IMPACT_READ_METHODOLOGY,
    impact_methodology: DI_IMPACT_METHODOLOGY,
    twin_methodology: snapshot.methodology,
    as_of: asOf,
    cutoff: snapshot.cutoff,
    scope: { ...snapshot.scope, currency_scope: 'BRL' },
    labels: { realized: null, direct_contractual_impact: false, premise_dependent_estimate: true },
    labels_note: 'Estimativa dependente de premissas declaradas. Não é valor contratual nem realizado.'
  };

  // `latest_known` só vale quando a data da linha de base não foi fixada por quem chama (o monitor fixa a sua).
  const reference = baselinePolicy === 'latest_known' && baselineAsOf === asOf
    ? latestKnownBaselineDate({ captures, cutoff: snapshot.cutoff, asOf, holidays })
    : null;
  const recorded = baselineAnnualPct === null ? null : ratePp4(baselineAnnualPct);
  if (baselineAnnualPct !== null && recorded === null) return fail('baseline_invalid');
  const baseline = recorded !== null ? { ok: true, method: 'recorded_baseline', annual_di_pct: rateText(recorded), observed_at: null } : observedBaseline({
    captures,
    cutoff: snapshot.cutoff,
    expected: expectedBusinessWindow({ asOf: reference?.date ?? baselineAsOf, windowBusinessDays, holidays })
  });
  if (!baseline.ok) {
    return {
      ...reading,
      ok: true,
      calculation: { status: 'baseline_unavailable', reason: baseline.reason, detail: baseline.detail ?? null },
      baseline: null,
      alternative: null,
      exposures: summarize(triage),
      totals: null,
      maturities: null,
      coverage: coverageOf({ triage, registeredCents, unknownBalance, eligibleCents: null }),
      limitations: [...limitations].sort()
    };
  }

  const alternativeUnits = ratePp4(baseline.annual_di_pct) + shock;
  if (alternativeUnits < 0n || alternativeUnits > 1000000n) {
    return { ...reading, ok: true, calculation: { status: 'alternative_out_of_range', reason: 'alternative_out_of_range' }, baseline: null, alternative: null, exposures: summarize(triage), totals: null, maturities: null, coverage: coverageOf({ triage, registeredCents, unknownBalance, eligibleCents: null }), limitations: [...limitations].sort() };
  }
  const alternativeAnnualDiPct = rateText(alternativeUnits);

  const eligible = [];
  for (const item of triage) {
    if (item.bucket !== 'candidate') continue;
    const impact = projectDiServiceImpact({
      exposure: item.exposure,
      premises: item.premises,
      baselineAnnualDiPct: baseline.annual_di_pct,
      alternativeAnnualDiPct
    });
    if (!impact.ok) {
      item.bucket = 'incomplete';
      item.reason = 'premises_refused';
      item.detail = impact.reason;
      continue;
    }
    item.bucket = 'eligible';
    item.impact = impact;
  }
  const rows = triage.filter((item) => item.bucket === 'eligible');

  const sumCents = (pick) => rows.reduce((total, item) => total + pick(item.impact), 0n);
  const eligibleCents = rows.reduce((total, item) => total + centsOf(item.exposure.balance.outstanding), 0n);
  const baselineInstallments = sumCents((impact) => centsOf(impact.baseline.installments));
  const alternativeInstallments = sumCents((impact) => centsOf(impact.alternative.installments));
  const baselineInterest = sumCents((impact) => centsOf(impact.baseline.interest));
  const alternativeInterest = sumCents((impact) => centsOf(impact.alternative.interest));
  const deltaPrincipal = sumCents((impact) => BigInt(impact.delta.principal_cents));

  const maturityMap = new Map();
  for (const item of rows) {
    for (const payment of item.impact.payments) {
      const current = maturityMap.get(payment.period_end) ?? { delta: 0n, exposures: 0, bi: 0n, ai: 0n, bj: 0n, aj: 0n };
      current.delta += centsOf(payment.delta_installment);
      current.bi += centsOf(payment.baseline.installment);
      current.ai += centsOf(payment.alternative.installment);
      current.bj += centsOf(payment.baseline.interest);
      current.aj += centsOf(payment.alternative.interest);
      current.exposures += 1;
      maturityMap.set(payment.period_end, current);
    }
  }
  const maturities = [...maturityMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period_end, value]) => ({
      period_end,
      delta_installment: moneyText(value.delta),
      baseline_installment: moneyText(value.bi),
      alternative_installment: moneyText(value.ai),
      baseline_interest: moneyText(value.bj),
      alternative_interest: moneyText(value.aj),
      exposures: value.exposures
    }));

  return {
    ...reading,
    ok: true,
    calculation: rows.length
      ? { status: 'calculated', reason: null }
      : { status: 'no_eligible_exposure', reason: 'Nenhuma exposição elegível com premissas completas; não há total a apresentar.' },
    baseline: {
      ...baseline,
      source: 'Banco Central do Brasil, SGS 12',
      collected_at: baseline.observed_at,
      ...(baselinePolicy === 'latest_known' ? { reference_policy: BASELINE_REFERENCE_POLICY, reference_lag_business_days: reference?.lag_business_days ?? 0 } : {})
    },
    alternative: { shock_pp: rateText(shock), annual_di_pct: alternativeAnnualDiPct },
    exposures: summarize(triage, dues),
    totals: rows.length ? {
      currency: 'BRL',
      outstanding: moneyText(eligibleCents),
      baseline_installments: moneyText(baselineInstallments),
      alternative_installments: moneyText(alternativeInstallments),
      delta_installments: moneyText(alternativeInstallments - baselineInstallments),
      baseline_interest: moneyText(baselineInterest),
      alternative_interest: moneyText(alternativeInterest),
      delta_interest: moneyText(alternativeInterest - baselineInterest),
      delta_principal: moneyText(deltaPrincipal),
      horizon_months: Math.max(...rows.map((item) => item.premises.termMonths)),
      last_period_end: maturities.at(-1)?.period_end ?? null
    } : null,
    maturities: rows.length ? maturities : null,
    coverage: coverageOf({ triage, registeredCents, unknownBalance, eligibleCents: rows.length ? eligibleCents : null }),
    provenance: rows.map((item) => ({
      facility_id: item.facility_id,
      contract_id: item.contract_id,
      contract_version: item.contract_version,
      balance_as_of: item.exposure.balance.as_of,
      balance_recorded_at: item.exposure.balance.recorded_at ?? null,
      premises_origin: item.premises_origin,
      projection_start: item.premises.startDate,
      remaining_schedule: item.premises_origin === 'contract' && item.premises.remaining === true,
      premises_source: item.premises.source
    })),
    limitations: [...limitations, ...(reference?.lag_business_days > 0 ? ['baseline_reference_precedes_as_of'] : [])].sort()
  };
}

function summarize(triage, dues = false) {
  const pick = (bucket) => triage.filter((item) => item.bucket === bucket).map((item) => {
    const row = strip(item);
    if (dues && bucket === 'eligible') row.impact.dues = item.impact.payments.map((p) => ({ due_on: p.period_end, delta: p.delta_installment, ...(dues === 'amounts' ? { baseline: p.baseline.installment, alternative: p.alternative.installment } : {}) }));
    return row;
  });
  const eligible = pick('eligible');
  const incomplete = pick('incomplete');
  const excluded = pick('excluded');
  return {
    eligible,
    incomplete,
    excluded,
    counts: { eligible: eligible.length, incomplete: incomplete.length, excluded: excluded.length }
  };
}

function strip(item) {
  const { exposure, premises, impact, bucket, ...rest } = item;
  if (bucket === 'eligible') {
    rest.outstanding = exposure.balance.outstanding;
    rest.impact = {
      baseline_installments: impact.baseline.installments,
      alternative_installments: impact.alternative.installments,
      delta_installments: impact.delta.installments,
      delta_interest: impact.delta.interest,
      delta_principal: impact.delta.principal,
      horizon_months: premises.termMonths,
      projection_start: premises.startDate,
      remaining_schedule: item.premises_origin === 'contract' && premises.remaining === true,
      premises_source: premises.source,
      // Pagamento único: os juros só aparecem nesta data, embora corram antes dela.
      ...(premises.system === 'bullet' ? { single_payment_on: impact.payments.at(-1)?.period_end ?? null } : {})
    };
  }
  return rest;
}

function coverageOf({ triage, registeredCents, unknownBalance, eligibleCents }) {
  const registered = registeredCents;
  const ratio = eligibleCents === null || registered === 0n
    ? null
    : (eligibleCents * 10000n + registered / 2n) / registered;
  return {
    di_registered_outstanding_brl: moneyText(registered),
    eligible_outstanding_brl: eligibleCents === null ? null : moneyText(eligibleCents),
    ratio_bps: ratio === null ? null : Number(ratio),
    di_exposures: triage.filter((item) => item.exposure.indexer === 'cdi' && item.currency === 'BRL' && item.classification !== 'out_of_scope').length,
    incomplete_count: triage.filter((item) => item.bucket === 'incomplete').length,
    excluded_count: triage.filter((item) => item.bucket === 'excluded').length,
    unknown_balance_count: unknownBalance
  };
}
