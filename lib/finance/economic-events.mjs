// Acontecimentos econômicos (ARA-24, ARA-44): o que o Banco Central publicou e onde isso encosta na dívida registrada.
//
// Metodologia nomeada e versionada: `economic-events-v1`.
//   * Só fato observado: IPCA (SGS 433), dólar venda (SGS 1), Meta Selic (SGS 432) e CDI (SGS 12), lidos das capturas guardadas
//     até o corte. Nenhuma consulta externa aqui e nada coletado depois do corte entra (sem look-ahead).
//   * Um acontecimento por indicador e período: a competência do IPCA, o mês do dólar, o dia em que a taxa mudou. Reler a
//     mesma série não cria outro.
//   * Valor revisto pela fonte aparece como revisão, com o valor anterior; não reescreve o que se sabia antes.
//   * Exposição só por campo registrado da operação (moeda, indexador). Selic não vira CDI: operação em CDI aparece como
//     relação indireta, sem número.
//   * O efeito vem dos motores que já existem (câmbio, IPCA e CDI). Saldo e parcelas são naturezas distintas e não se somam.
import { normalizeSgsDi } from './bcb-sgs-di.mjs';
import { trailing12mPct } from './bcb-sgs-ipca.mjs';
import { normalizeSgsSeries, SGS_SERIES } from './bcb-sgs-series.mjs';
import { projectEconomicImpactReading } from './economic-impact-read.mjs';
import { projectIpcaImpact } from './economic-twin-ipca.mjs';
import { fxDueDeltas, translateFx } from './fx-translation.mjs';
import { ipcaMoney } from './ipca-indexed-credit.mjs';

export const EVENTS_METHODOLOGY = 'economic-events-v1';
/** Janela de comparação do dólar e prazo em que uma mudança de taxa ainda é notícia. Declarados, não estatísticos. */
export const FX_WINDOW_DAYS = 30;
export const RATE_RECENT_DAYS = 45;

const DI_SERIES = Object.freeze({ id: 12, max_age_days: 5, page: 'https://dadosabertos.bcb.gov.br/dataset/12-taxa-de-juros---cdi' });
export const EVENT_KINDS = Object.freeze({
  ipca: Object.freeze({ series: SGS_SERIES[433], rule: 'competence', direct: (r) => r.indexer === 'ipca', term: 'indexer', expected: 'ipca' }),
  fx: Object.freeze({ series: SGS_SERIES[1], rule: 'window', direct: (r) => r.currency === 'USD', term: 'currency', expected: 'USD' }),
  selic: Object.freeze({ series: SGS_SERIES[432], rule: 'step', direct: (r) => r.indexer === 'selic', related: (r) => r.indexer === 'cdi', term: 'indexer', expected: 'selic' }),
  cdi: Object.freeze({ series: DI_SERIES, rule: 'step', direct: (r) => r.indexer === 'cdi', term: 'indexer', expected: 'cdi' })
});

const DAY = 86400000;
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const previousMonth = (date) => { const d = new Date(`${date}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); };

// Decimal como texto → inteiro com 6 casas: diferença e variação saem exatas, sem ponto flutuante.
const units = (text) => {
  const negative = String(text).startsWith('-');
  const [whole, fraction = ''] = String(text).replace('-', '').split('.');
  const value = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0').slice(0, 6));
  return negative ? -value : value;
};
const decimal = (value, places) => {
  const scale = 10n ** BigInt(6 - places), size = value < 0n ? -value : value;
  const rounded = (size + scale / 2n) / scale, unit = 10n ** BigInt(places);
  return `${value < 0n && rounded ? '-' : ''}${rounded / unit}.${String(rounded % unit).padStart(places, '0')}`;
};
const diff = (before, after) => decimal(units(after) - units(before), 2);
const pct = (before, after) => { const base = units(before); return base ? decimal(((units(after) - base) * 100000000n) / base, 2) : null; };
// A série do CDI é diária; a taxa ao ano é a que a pessoa reconhece. Ponto flutuante só aqui, arredondado antes de qualquer uso.
const annual = (daily) => ((Math.pow(1 + Number(daily), 252) - 1) * 100).toFixed(4);

function rowsOf(kind, capture) {
  const asOf = capture.collectedAt.slice(0, 10);
  if (kind === 'cdi') return normalizeSgsDi(capture.rows, { collectedAt: capture.collectedAt, asOf }).observations.map((o) => ({ date: o.date, value: o.dailyRate }));
  return normalizeSgsSeries(EVENT_KINDS[kind].series.id, capture.rows, { collectedAt: capture.collectedAt, asOf }).observations;
}

/** Cada data com os valores que a fonte já publicou para ela, na ordem em que foram lidos até o corte. */
export function eventTimeline(kind, captures, cutoff) {
  const byDate = new Map();
  const known = (captures ?? []).filter((c) => c.collectedAt <= cutoff).sort((a, b) => a.collectedAt.localeCompare(b.collectedAt));
  for (const capture of known) {
    for (const { date, value } of rowsOf(kind, capture)) {
      const versions = byDate.get(date) ?? [];
      const last = versions.at(-1);
      if (last?.read_at === capture.collectedAt && last.value !== value) throw new Error('Capturas conflitantes no mesmo instante.');
      if (!last || last.value !== value) versions.push({ value, read_at: capture.collectedAt });
      byDate.set(date, versions);
    }
  }
  const dates = [...byDate.keys()].sort();
  return { dates, versions: byDate, read_at: known.at(-1)?.collectedAt ?? null, oldest_read_at: known[0]?.collectedAt ?? null, at: (date) => byDate.get(date)?.at(-1)?.value ?? null };
}

function compared(kind, line) {
  const { rule } = EVENT_KINDS[kind];
  const last = line.dates.at(-1);
  const point = (date) => (date && line.at(date) !== null ? { date, value: line.at(date) } : null);
  const after = point(last);
  if (rule === 'competence') {
    const before = point(previousMonth(last));
    return { period: last.slice(0, 7), before, after, changed: true, since: last };
  }
  if (rule === 'window') {
    const limit = shift(last, -FX_WINDOW_DAYS);
    const reference = line.dates.filter((d) => d <= limit).at(-1);
    // Sem observação perto do começo da janela, comparar com uma data qualquer mudaria a pergunta.
    const before = reference && daysBetween(reference, limit) <= 7 ? point(reference) : null;
    return { period: last.slice(0, 7), before, after, changed: Boolean(before) && before.value !== after.value, since: before?.date ?? null };
  }
  let index = line.dates.length - 1;
  while (index > 0 && line.at(line.dates[index - 1]) === after.value) index -= 1;
  const since = line.dates[index], before = index > 0 ? point(line.dates[index - 1]) : null;
  return { period: since, before, after, changed: Boolean(before) && daysBetween(since, last) <= RATE_RECENT_DAYS, since };
}

/**
 * O acontecimento de um indicador, como era conhecido no corte. Sem captura, `unavailable`; nunca zero.
 * @param {{kind:string, captures:{collectedAt:string,rows:object[]}[], cutoff:string}} input
 */
export function economicEvent({ kind, captures, cutoff }) {
  const { series } = EVENT_KINDS[kind];
  const source = { name: 'Banco Central do Brasil', series: series.id, page: series.page };
  let line;
  try { line = eventTimeline(kind, captures, cutoff); } catch { return { id: null, kind, state: 'unreadable', source, before: null, after: null, read_at: null }; }
  if (!line.dates.length) return { id: null, kind, state: 'unavailable', source, before: null, after: null, read_at: null };
  const { period, before, after, changed, since } = compared(kind, line);
  const age = daysBetween(after.date, cutoff.slice(0, 10));
  const stale = age > series.max_age_days;
  const shown = (point) => point && (kind === 'cdi' ? { ...point, value: annual(point.value), daily: point.value } : point);
  const a = shown(before), b = shown(after);
  const revisions = [before, after].filter(Boolean).flatMap(({ date }) => {
    const versions = line.versions.get(date);
    return versions.length > 1 ? [{ date, before: shown({ date, value: versions.at(-2).value }).value, after: shown({ date, value: versions.at(-1).value }).value, read_at: versions.at(-1).read_at }] : [];
  });
  return {
    id: `${kind}:${period}`, kind, nature: 'fact', state: stale ? 'stale' : changed ? 'changed' : 'steady',
    before: a, after: b, since, known_from: line.dates[0],
    change: !a ? null : kind === 'fx' ? { unit: 'pct', value: pct(a.value, b.value) } : { unit: 'pp', value: diff(a.value, b.value) },
    ...(kind === 'ipca' ? { trailing: trailing(line, after.date) } : {}),
    revisions, read_at: line.read_at, first_read: firstRead(line, EVENT_KINDS[kind].rule === 'step' ? since : after.date), age_days: age, source
  };
}

/** Quando o Arandu leu pela primeira vez a mudança. Se ele já vinha na captura mais antiga lida aqui, a data é só um limite. */
function firstRead(line, date) {
  const at = line.versions.get(date).at(-1).read_at;
  return { at, exact: at !== line.oldest_read_at };
}

function trailing(line, last) {
  const upTo = (date) => trailing12mPct(line.dates.filter((d) => d <= date).map((d) => ({ competence: d.slice(0, 7), value: line.at(d), basis: 'observed' })));
  const at = upTo(last), previous = upTo(previousMonth(last));
  const same = at && previous && previous.through === previousMonth(last).slice(0, 7);
  return { after: at ? { value: at.value, from: at.from, through: at.through } : null, before: same ? { value: previous.value, from: previous.from, through: previous.through } : null };
}

/** Prova do vínculo: a versão do contrato diz a mesma moeda ou o mesmo indexador que o cadastro da operação? */
function evidenceOf(kind, row, terms) {
  const { term, expected } = EVENT_KINDS[kind];
  const version = row.contract_id ? terms.get(String(row.contract_id).toLowerCase()) : null;
  const written = version?.terms?.[term];
  if (written === undefined || written === null || written === '') return { basis: 'registry', contract_version: version?.version ?? null };
  return { basis: String(written).toLowerCase() === expected.toLowerCase() ? 'contract' : 'conflict', contract_version: version.version };
}

/** Operações ativas que o acontecimento toca. `direct` por campo registrado; `related` é hipótese e não recebe número. */
export function exposedOperations(kind, exposures, terms = new Map()) {
  const { direct, related } = EVENT_KINDS[kind];
  // Contratada que ainda não começou não tem saldo que o acontecimento mude.
  const active = (exposures ?? []).filter((r) => r.status === 'active' && !r.begins_on);
  const shape = (r) => ({ facility_id: r.facility_id, name: r.name ?? null, contract_id: r.contract_id ?? null, currency: r.currency ?? null,
    outstanding: r.balance?.outstanding ?? null, balance_as_of: r.balance?.as_of ?? null, evidence: evidenceOf(kind, r, terms) });
  return {
    direct: active.filter(direct).map(shape),
    related: related ? active.filter(related).map((r) => { const { evidence, ...rest } = shape(r); return rest; }) : [],
    // Sem indexador ou moeda no cadastro não dá para afirmar nem negar o vínculo.
    undetermined: active.filter((r) => (kind === 'fx' ? !r.currency : !r.indexer || r.indexer === 'other')).map((r) => ({ facility_id: r.facility_id, name: r.name ?? null })),
    // Outra moeda estrangeira não tem cotação oficial lida aqui: aparece, sem número.
    unsupported: kind === 'fx' ? active.filter((r) => r.currency && !['BRL', 'USD'].includes(r.currency)).map((r) => ({ facility_id: r.facility_id, name: r.name ?? null, currency: r.currency })) : [],
    active: active.length
  };
}

const sumOf = (rows, key) => { const values = rows.map((r) => r[key]).filter((v) => v !== null); return values.length ? values.reduce((s, v) => s + v, 0n) : null; };
const centsOf = (text) => (text === null || text === undefined ? null : BigInt(String(text).replace('.', '')));
export const noImpact = (reason, extra = {}) => ({ status: 'not_calculated', reason, stock: null, flow: null, operations: [], ...extra });
/** Efeito a partir das linhas por operação, em centavos. Saldo e parcelas ficam separados; linha sem valor não vira zero. */
export function impactFromRows({ methodology, hypothesis, horizon = null, rows }) {
  const value = (key) => { const total = sumOf(rows, key); return total === null ? null : { delta: ipcaMoney(total), operations: rows.filter((r) => r[key] !== null).length }; };
  const operations = rows.map(({ facility_id, stock, flow, reason = null, dues }) => ({ facility_id, stock: stock === null ? null : ipcaMoney(stock), flow: flow === null ? null : ipcaMoney(flow), reason, ...(dues ? { dues } : {}) }));
  const flow = value('flow');
  if (!flow && !value('stock')) return { ...noImpact('no_operation_calculated'), operations };
  return { status: 'calculated', reason: null, methodology, hypothesis, stock: value('stock'), flow: flow && { ...flow, horizon_months: horizon }, operations, incomplete: rows.filter((r) => r.stock === null && r.flow === null).length };
}

/**
 * Quanto a mudança pesa, pelos motores canônicos. `stock` é o saldo de hoje convertido às duas taxas; `flow` é a diferença nas
 * parcelas. Os dois nunca são somados. Com `dues`, cada operação traz a variação por data de parcela.
 */
export function eventImpact({ event, exposure, snapshot, asOf, cutoff, fxCashflows = new Map(), ipcaObservations = [], dues = false }) {
  if (['unavailable', 'unreadable'].includes(event.state)) return noImpact('no_reading');
  if (!exposure.direct.length && !exposure.related.length) return noImpact('no_exposure');
  if (event.kind === 'selic') return noImpact(exposure.direct.length ? 'selic_without_engine' : 'selic_not_cdi');
  if (event.state === 'stale') return noImpact('stale_reading');
  if (event.state === 'steady') return noImpact('no_change');
  if (event.kind === 'fx') {
    const exposures = exposure.direct.map((r) => ({ facility_id: r.facility_id, name: r.name, currency: 'USD', outstanding: r.outstanding, ...(fxCashflows.get(r.facility_id) ?? { status: 'unavailable', cashflows: [] }) }));
    const result = translateFx({ asOf, horizonMonths: 12, baseline: { rate: event.before.value, date: event.before.date }, exposures, scenarios: [{ label: 'Atual', rate: event.after.value }] });
    if (!result.ok) return noImpact('engine_refused');
    const [, current] = result.scenarios;
    return impactFromRows({ methodology: result.methodology, hypothesis: 'fx_constant', horizon: 12, rows: result.operations.map((o, i) => ({ facility_id: o.facility_id,
      stock: centsOf(current.by_operation[i].balance_translation?.delta_vs_base_brl), flow: o.schedule_status === 'available' ? centsOf(current.by_operation[i].principal_cash_translation?.delta_vs_base_brl) : null,
      ...(dues && o.schedule_status === 'available' ? { dues: fxDueDeltas({ asOf, before: event.before.value, after: event.after.value, ...fxCashflows.get(o.facility_id) }) } : {}),
      reason: o.balance_status === 'balance_missing' ? 'balance_missing' : o.schedule_status === 'schedule_unavailable' ? 'schedule_unavailable' : o.schedule_status === 'no_principal_in_horizon' ? 'no_principal_in_horizon' : null })) });
  }
  if (event.kind === 'ipca') {
    if (!event.trailing?.before || !event.trailing?.after) return noImpact('previous_trailing_missing');
    const scenario = (id, t) => ({ id, label: id, assumption: { kind: 'annual_pct', value: t.value } });
    const { results } = projectIpcaImpact({ snapshot, observations: ipcaObservations, cutoff, scenarios: [scenario('antes', event.trailing.before), scenario('agora', event.trailing.after)] });
    return impactFromRows({ methodology: 'economic-ipca-service-impact-v1', hypothesis: 'ipca_trailing', rows: results.map((r) => ({ facility_id: r.facility_id, stock: null,
      flow: r.status === 'calculated' ? r.comparison.scenarios[1].delta_vs_base.service_cents : null, reason: r.status === 'calculated' ? null : r.status === 'refused' ? r.reason : 'terms_missing',
      ...(dues && r.status === 'calculated' ? { dues: r.comparison.scenarios[1].period_deltas.map((p) => ({ due_on: p.period_end, delta: ipcaMoney(p.service_cents) })) } : {}) })) });
  }
  // CDI: parte da taxa publicada na véspera da mudança, que o próprio acontecimento traz. Uma janela de dias úteis exigiria o
  // calendário de feriados e misturaria outra taxa se a mudança anterior fosse recente.
  const reading = projectEconomicImpactReading({ snapshot, asOf, baselineAnnualPct: event.before.value, shockPp: decimal(units(event.after.value) - units(event.before.value), 4), dues });
  if (!reading.ok || reading.calculation?.status === 'baseline_unavailable') return noImpact('baseline_unavailable');
  const eligible = new Map(reading.exposures.eligible.map((r) => [r.facility_id, r]));
  const why = new Map([...reading.exposures.incomplete, ...reading.exposures.excluded].map((r) => [r.facility_id, r.reason]));
  return impactFromRows({ methodology: reading.impact_methodology, hypothesis: 'cdi_constant', horizon: reading.totals?.horizon_months ?? null,
    rows: exposure.direct.map((r) => ({ facility_id: r.facility_id, stock: null, flow: centsOf(eligible.get(r.facility_id)?.impact.delta_installments), reason: why.get(r.facility_id) ?? null,
      ...(eligible.get(r.facility_id)?.impact.dues ? { dues: eligible.get(r.facility_id).impact.dues } : {}) })) });
}

/** O efeito nas parcelas diante do limite que a própria empresa declarou. Sem limite declarado, não há classificação. */
export function againstLimit(impact, limitCents) {
  if (!Number.isSafeInteger(limitCents) || limitCents <= 0) return { state: 'no_limit', limit: null };
  const limit = ipcaMoney(BigInt(limitCents));
  if (!impact?.flow) return { state: 'not_comparable', limit };
  const flow = centsOf(impact.flow.delta), size = flow < 0n ? -flow : flow;
  return { state: size >= BigInt(limitCents) ? 'above' : 'below', limit };
}

// Ordem de leitura: primeiro o que mudou e toca operação registrada. Não é nota de gravidade.
const ORDER = { changed: 0, stale: 2, steady: 3, unreadable: 4, unavailable: 5 };
export const sortEvents = (events) => [...events].sort((a, b) => (ORDER[a.state] + (a.state === 'changed' && !a.exposure?.direct.length ? 1 : 0)) - (ORDER[b.state] + (b.state === 'changed' && !b.exposure?.direct.length ? 1 : 0)));
