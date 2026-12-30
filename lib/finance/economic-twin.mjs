// Economic Digital Twin — projeção as-of das exposições ao DI (ARA-44).
//
// Pura e determinística: recebe linhas já autorizadas por RLS e devolve um
// snapshot reproduzível para a data de corte. Não grava, não cria tabela, não
// calcula impacto e não substitui os registros canônicos.
//
// Garantias temporais por fonte (declaradas na resposta em `temporal_guarantees`):
//   * fin_contract_versions: imutáveis; conhecimento = recorded_at <= fim do dia de corte.
//   * fin_facility_balances: append-only; conhecimento = recorded_at <= corte e as_of <= data.
//   * fin_facilities: mutáveis. Atributos (status, indexador, entidade, contrato, spread,
//     moeda) são reconstruídos a partir de fin_facility_history (valor anterior da primeira
//     alteração posterior ao corte). A cobertura do trigger só existe desde a sua instalação:
//     alterações anteriores não são verificáveis. Por isso replay_integral é sempre false.
//   * RLS: só entidades visíveis ao usuário. Facility movida para entidade oculta não é observável.
//
// Conflitos não resolvíveis (mesmo instante com valores divergentes, histórico ambíguo,
// versões divergentes) viram evidence_conflict. Nunca são escolhidos silenciosamente.
//
// Classificações (ordem fixa; cada uma mede uma capacidade distinta):
//   calculable_di_252    — DI identificado, termos DI completos (percentual, convenção, spread,
//                          calendário), saldo conhecido e sem conflito. Calculável pelo método 252.
//   candidate_incomplete — CDI, mas falta termo, versão ou saldo conhecido ao corte.
//   outside_di           — indexador conhecido diferente de CDI.
//   unknown_indexer      — indexador ausente ou 'other'.
//   out_of_scope         — fora do estado ativo, criada após o corte, de outra entidade no corte, ou contratada para
//                          começar depois do corte e ainda sem saldo (`begins_on` traz a data).
//   evidence_conflict    — evidências contraditórias.
//
// Capacidades adicionais (booleanas, por exposição): cronograma completo, elegibilidade para
// projeção do serviço da dívida e para avaliação de covenant. Hoje ficam falsas com motivo,
// porque o cronograma não é comprovado nos registros canônicos e as regras de covenant não
// estão modeladas aqui.

import { projectDebtExposure } from './debt-exposure.mjs';
import { startsLater } from './operation-start.mjs';

export const DI_TWIN_METHODOLOGY = 'economic-twin-di-exposure-v3';
export const DI_TWIN_CLASSIFICATIONS = Object.freeze([
  'calculable_di_252', 'candidate_incomplete', 'outside_di', 'unknown_indexer', 'out_of_scope', 'evidence_conflict'
]);
export const DI_TWIN_CONVENTION = 'di_252_effective_multiplicative';
export const DI_TWIN_TEMPORAL_GUARANTEES = Object.freeze({
  contract_versions: 'immutable_recorded_at',
  balances: 'append_only_recorded_at',
  facility_attributes: 'reconstructed_from_fin_facility_history; earlier changes unverifiable',
  visibility: 'rls_visible_entities_only',
  replay_integral: false
});
export const DI_TWIN_LIMITATIONS = Object.freeze([
  'impact_not_calculated_by_snapshot',
  'daily_di_series_not_in_snapshot',
  'balances_are_registered_not_verified_by_arandu',
  'facility_history_coverage_before_trigger_unproven',
  'entities_hidden_by_rls_not_observable',
  'full_schedule_not_canonical',
  'covenants_not_evaluated',
  'no_currency_conversion'
]);

// Motivo de uma operação contratada que começa depois do corte. A linha traz a data em `begins_on`.
export const NOT_STARTED = 'starts_after_cutoff';

const ORDER = new Map(DI_TWIN_CLASSIFICATIONS.map((name, index) => [name, index]));
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^\d{1,15}(\.\d{1,2})?$/;
const SHARED_CONTRACT = 'shared_contract_split_not_declared';

export const todayUtc = () => new Date().toISOString().slice(0, 10);

export function validDay(value) {
  return typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

// Valor monetário como texto exato de duas casas. Número JS só é aceito se a
// representação decimal exata couber; caso contrário é indisponível, nunca arredondado.
function moneyCents(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = typeof value === 'number' ? (Number.isSafeInteger(value * 100) ? value.toFixed(2) : String(value)) : String(value);
  if (!MONEY.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}
const formatCents = cents => `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;

// Percentual com até 4 casas, como o motor DI aceita. Outros valores são recusados.
const withinFourDecimals = value => {
  if (typeof value === 'number') return Number.isFinite(value) && (/^-?\d+(\.\d{1,4})?$/.test(String(value)));
  return typeof value === 'string' && /^\d{1,3}(\.\d{1,4})?$/.test(value);
};

const instant = value => {
  if (value === null || value === undefined || value === '') return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

const canonical = value => JSON.stringify(value ?? null, (key, inner) => (
  inner && typeof inner === 'object' && !Array.isArray(inner)
    ? Object.fromEntries(Object.keys(inner).sort().map(k => [k, inner[k]]))
    : inner
));

function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const id = row?.[key];
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return map;
}

// Estado de uma facility na data de corte: valor atual desfeito pelas alterações posteriores.
// Entradas ordenadas por instante e por valor canônico, para não depender da ordem de entrada.
function stateAtCutoff(facility, entries, cutoffMs) {
  const later = entries
    .map(entry => ({ ms: instant(entry.changed_at), previous: entry.previous || {} }))
    .filter(entry => entry.ms !== null && entry.ms > cutoffMs);
  const recovered = new Map();
  let ambiguous = false;
  for (const entry of later) {
    for (const key of Object.keys(entry.previous)) {
      const value = canonical(entry.previous[key]);
      const current = recovered.get(key);
      if (!current || entry.ms < current.ms) recovered.set(key, { ms: entry.ms, values: new Set([value]) });
      else if (entry.ms === current.ms) {
        current.values.add(value);
        if (current.values.size > 1) ambiguous = true;
      }
    }
  }
  const state = { ...facility };
  for (const [key, { values }] of recovered) state[key] = JSON.parse([...values][0]);
  return { state, changedAfterCutoff: later.length > 0, ambiguous };
}

/** Cadastro de cada operação como estava no corte, pelo histórico de alterações. */
export function facilityStates(facilities, history, cutoff) {
  const cutoffMs = Date.parse(cutoff), byFacility = groupBy(history, 'facility_id');
  return new Map(facilities.map((facility) => [facility.id, stateAtCutoff(facility, byFacility.get(facility.id) || [], cutoffMs).state]));
}

// Só reconhece declarações fechadas. Texto livre, carência e liquidação ambígua exigem revisão.
export function explicitMonthlySchedule(summary) {
  if (typeof summary !== 'string') return false;
  const clauses = summary.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(';').map(part => part.trim().replace(/\s+/g, ' '));
  return clauses.length === 3 && clauses.includes('mensal') &&
    clauses.some(part => /^(?:sem carencia|carencia\s*:\s*0(?: meses)?)$/.test(part)) &&
    clauses.some(part => /^pagamento\s*:\s*(?:no )?fim do periodo$/.test(part));
}

export const monthIndex = day => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

/**
 * O cronograma que o contrato e o saldo conhecido permitem montar, ou `gaps`: o que impede, em códigos que a tela traduz.
 * Nada é presumido: com qualquer lacuna não há cronograma.
 * @returns {{schedule:object|null, gaps:string[]}}
 */
function contractSchedule(facility, terms, version, asOf, balance) {
  const start = facility.starts_on, end = facility.maturity_on, gaps = [];
  if (!validDay(start) || !validDay(end) || end <= start || start.slice(8) !== end.slice(8)) gaps.push('term_dates');
  else if (end <= asOf) return { schedule: null, gaps: ['maturity_passed'] }; // Sem parcela futura, o resto dos termos não importa.
  else if (Number(start.slice(8)) > 28) gaps.push('due_day_after_28');
  if (!['price', 'sac', 'bullet'].includes(terms.amortization)) gaps.push('amortization_supported');
  else if (facility.amortization != null && facility.amortization !== terms.amortization) gaps.push('amortization_differs');
  if (!explicitMonthlySchedule(terms.payment_schedule)) gaps.push('payment_schedule_monthly_period_end');
  if (terms.currency != null && terms.currency !== facility.currency) gaps.push('currency_differs');

  // A projeção reamortiza só o saldo conhecido. Nunca retroage esse principal ao desembolso.
  const active = start < asOf;
  let schedule = null;
  if (!gaps.some((code) => ['term_dates', 'due_day_after_28'].includes(code))) {
    const startDate = active ? asOf : start;
    const dueDay = Number(start.slice(8));
    const firstMonth = monthIndex(startDate) + (Number(startDate.slice(8)) >= dueDay ? 1 : 0);
    const termMonths = monthIndex(end) - firstMonth + 1;
    if (termMonths < 1 || termMonths > 120) gaps.push('term_over_120_months');
    const anniversary = month => new Date(Date.UTC(Math.floor(month / 12), month % 12, dueDay)).toISOString().slice(0, 10);
    if (active && (!balance?.outstanding || balance.conflict || balance.as_of < anniversary(firstMonth - 1))) gaps.push('balance_older_than_last_due_date');
    schedule = { startDate, termMonths, firstPaymentDate: anniversary(firstMonth) };
  }

  // Não inferir quitação de tarifa única em operação já iniciada.
  if (!Array.isArray(terms.fees) || !terms.fees.length) gaps.push('fees_in_contract_terms');
  else if (terms.fees.some(fee => fee?.unit !== 'one_off' || !Number.isFinite(fee.amount) || fee.amount < 0 || Math.round(fee.amount * 100) / 100 !== fee.amount)) gaps.push('fees_not_one_off');
  else if (active && terms.fees.some(fee => fee.amount !== 0)) gaps.push('one_off_fee_already_started');
  if (gaps.length) return { schedule: null, gaps };
  const feeCents = terms.fees.reduce((sum, fee) => sum + Math.round(fee.amount * 100), 0);
  if (!Number.isSafeInteger(feeCents)) return { schedule: null, gaps: ['fees_not_one_off'] };
  return { schedule: {
    startDate: schedule.startDate, termMonths: schedule.termMonths, system: terms.amortization, holidays: terms.di_calendar,
    feesAmount: feeCents / 100, graceMonths: 0, settlement: 'period_end',
    firstPaymentDate: schedule.firstPaymentDate, remaining: active,
    source: `fin_contract_versions:${version.version};fin_facilities${active ? ';fin_facility_balances:' + balance.as_of : ''}`
  }, gaps: [] };
}

/**
 * @param {{
 *   organizationId:string, entityId:string, asOf:string,
 *   facilities?:object[], facilityHistory?:object[], versions?:object[], balances?:object[]
 * }} input
 * asOf: data de corte AAAA-MM-DD (UTC). Conhecimento considerado até 23:59:59.999Z desse dia.
 */
export function projectDiExposureSnapshot({ organizationId, entityId, asOf, cutoff = `${asOf}T23:59:59.999Z`, facilities = [], facilityHistory = [], versions = [], balances = [] } = {}) {
  if (!organizationId || !entityId) throw new Error('Informe a organização e a entidade.');
  if (!validDay(asOf)) throw new Error('Informe a data de corte no formato AAAA-MM-DD.');
  if (!cutoff.startsWith(asOf + 'T') || new Date(cutoff).toISOString() !== cutoff) throw Error('Corte inválido.');
  const cutoffMs = Date.parse(cutoff);
  // Identidades comparadas normalizadas: UUID aceito em qualquer caixa não pode excluir a entidade.
  const entityKey = String(entityId).toLowerCase();
  entityId = entityKey;

  const excluded = { other_organization: 0, other_entity_at_cutoff: 0, created_after_cutoff: 0 };
  const historyByFacility = groupBy(facilityHistory.filter(h => h.organization_id === organizationId), 'facility_id');
  const ids = new Set();
  const inScope = [];
  for (const facility of facilities) {
    if (facility.organization_id !== organizationId) { excluded.other_organization += 1; continue; }
    if (!facility.id || ids.has(facility.id)) throw new Error('Identidade de facility ausente ou duplicada.');
    ids.add(facility.id);
    const created = instant(facility.created_at);
    if (created !== null && created > cutoffMs) { excluded.created_after_cutoff += 1; continue; }
    const { state, changedAfterCutoff, ambiguous } = stateAtCutoff(facility, historyByFacility.get(facility.id) || [], cutoffMs);
    if (String(state.legal_entity_id).toLowerCase() !== entityKey) { excluded.other_entity_at_cutoff += 1; continue; }
    inScope.push({ state, ambiguous, changedAfterCutoff });
  }

  // Indexador: mesma fronteira de escopo do ARA-44 (sobre o estado no corte).
  const coverage = new Map(projectDebtExposure({
    organizationId, entityId, facilities: inScope.filter(x => x.state.status === 'active').map(x => x.state)
  }).map(row => [row.facilityId, row.coverage]));

  const sharedCount = new Map();
  for (const { state } of inScope) {
    if (state.status === 'active' && state.contract_id) sharedCount.set(state.contract_id, (sharedCount.get(state.contract_id) || 0) + 1);
  }

  // Versões: mesma chave (contrato, versão) com conteúdo divergente é conflito, não escolha.
  const versionsByContract = groupBy(versions.filter(v => v.organization_id === organizationId), 'contract_id');
  const knownVersion = contractId => {
    const candidates = [];
    for (const row of versionsByContract.get(contractId) || []) {
      if (!validDay(String(row.effective_from)) || String(row.effective_from) > asOf) continue;
      const recorded = instant(row.recorded_at);
      if (recorded === null || recorded > cutoffMs) continue;
      candidates.push(row);
    }
    if (!candidates.length) return { row: null, conflict: false };
    const top = Math.max(...candidates.map(row => Number(row.version)));
    const winners = candidates.filter(row => Number(row.version) === top);
    const keys = new Set(winners.map(row => canonical({ effective_from: row.effective_from, recorded_at: row.recorded_at, terms: row.terms })));
    return { row: winners[0], conflict: keys.size > 1 };
  };

  // Saldos: maior as_of, depois maior recorded_at. Mesmo instante com valores divergentes é conflito.
  const balancesByFacility = groupBy(balances.filter(b => b.organization_id === organizationId), 'facility_id');
  const knownBalance = facilityId => {
    const candidates = [];
    for (const row of balancesByFacility.get(facilityId) || []) {
      if (!validDay(String(row.as_of)) || String(row.as_of) > asOf) continue;
      const recorded = instant(row.recorded_at);
      if (recorded === null || recorded > cutoffMs) continue;
      candidates.push({ row, recorded });
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => (String(b.row.as_of).localeCompare(String(a.row.as_of))) || (b.recorded - a.recorded));
    const topAsOf = String(candidates[0].row.as_of);
    const topRecorded = candidates[0].recorded;
    const winners = candidates.filter(c => String(c.row.as_of) === topAsOf && c.recorded === topRecorded);
    const values = new Set(winners.map(c => canonical(c.row.outstanding_amount)));
    const cents = values.size === 1 ? moneyCents(winners[0].row.outstanding_amount) : null;
    return {
      as_of: topAsOf,
      recorded_at: candidates[0].row.recorded_at,
      outstanding: cents === null ? null : formatCents(cents),
      conflict: values.size > 1
    };
  };

  const exposures = inScope.map(({ state, ambiguous, changedAfterCutoff }) => {
    const facility = state;
    const base = {
      facility_id: facility.id,
      name: facility.name ?? null,
      contract_id: facility.contract_id ?? null,
      legal_entity_id: entityId,
      currency: facility.currency ?? null,
      indexer: facility.indexer ?? null,
      status: facility.status ?? null,
      attributes_changed_after_cutoff: changedAfterCutoff,
      contract_version: null,
      declared_terms: null,
      balance: null,
      missing_terms: [],
      conflicts: [],
      reasons: [],
      capabilities: { di_indexed_exposure: false, calculable_di_252: false, full_schedule_declared: false, debt_service_projection_eligible: false, covenant_evaluation_eligible: false, limits: ['schedule_not_canonical', 'covenant_rules_not_modeled'] }
    };
    if (facility.status !== 'active') {
      return { ...base, classification: 'out_of_scope', reasons: [`status_${facility.status}`] };
    }
    base.balance = knownBalance(facility.id);
    const cover = coverage.get(facility.id);
    // Contratada com início depois do corte e sem saldo: ainda não há dívida, então não há o que completar nem o que somar (ADR, revisão 6).
    const begins = ambiguous ? null : startsLater(facility.starts_on, asOf, Boolean(base.balance));
    if (begins) base.begins_on = begins;
    if (begins && cover !== 'outside_di_scope') return { ...base, classification: 'out_of_scope', reasons: [NOT_STARTED] };
    const conflicts = [];
    if (ambiguous) conflicts.push('facility_history_ambiguous');
    if (base.balance?.conflict) conflicts.push('balance_conflict_same_instant');
    if (cover === 'indexer_unconfirmed') {
      return { ...base, classification: 'unknown_indexer', reasons: ['indexer_unconfirmed'], conflicts: [...new Set(conflicts)] };
    }
    if (cover === 'outside_di_scope') {
      const row = { ...base, classification: 'outside_di', reasons: ['indexer_not_di'], conflicts: [...new Set(conflicts)] };
      if (facility.indexer === 'ipca' && !begins) {
        // Contexto bruto para o canal IPCA (economic-twin-ipca.mjs): o estado no corte, a versão
        // contratual conhecida no corte e a bandeira de contrato compartilhado. Nada é inferido aqui.
        const known = facility.contract_id ? knownVersion(facility.contract_id) : { row: null, conflict: false };
        row.ipca_source = {
          facility: {
            starts_on: facility.starts_on ?? null, maturity_on: facility.maturity_on ?? null, amortization: facility.amortization ?? null,
            spread_pct_year: facility.spread_pct_year ?? null, currency: facility.currency ?? null
          },
          contract_version: known.row ? { version: known.row.version, terms: known.row.terms ?? {} } : null,
          contract_version_conflict: known.conflict,
          shared_contract: Boolean(facility.contract_id && (sharedCount.get(facility.contract_id) || 0) > 1)
        };
      }
      return row;
    }

    const missing = [];
    let version = null;
    let terms = {};
    if (!facility.contract_id) missing.push('contract');
    else {
      const known = knownVersion(facility.contract_id);
      if (known.conflict) conflicts.push('contract_version_conflict');
      version = known.row;
      if (!version) missing.push('contract_version_known_at_cutoff');
      else terms = version.terms || {};
    }
    let holidays = null;
    if (version) {
      if (terms.indexer === undefined) missing.push('indexer_in_contract_terms');
      else if (terms.indexer !== 'cdi') conflicts.push('indexer_mismatch');
      if (terms.spread_pct_year === undefined || terms.spread_pct_year === null) missing.push('spread_in_contract_terms');
      else if (!withinFourDecimals(terms.spread_pct_year)) missing.push('spread_precision_unsupported');
      else if (facility.spread_pct_year !== null && facility.spread_pct_year !== undefined && Number(terms.spread_pct_year) !== Number(facility.spread_pct_year)) conflicts.push('spread_mismatch');
      if (terms.di_percentage === undefined || terms.di_percentage === null) missing.push('di_percentage');
      else if (!withinFourDecimals(terms.di_percentage) || Number(terms.di_percentage) <= 0 || Number(terms.di_percentage) > 1000) missing.push('di_percentage_invalid');
      if (terms.di_convention === undefined || terms.di_convention === null) missing.push('di_convention');
      else if (terms.di_convention !== DI_TWIN_CONVENTION) missing.push('di_convention_supported');
      const calendar = terms.di_calendar === undefined || terms.di_calendar === null ? null : parseCalendar(terms.di_calendar);
      if (!calendar) missing.push('di_calendar');
      else if (!calendar.ok) missing.push('di_calendar_invalid');
      else holidays = calendar.holidays.length;
      base.contract_version = version.version;
      base.declared_terms = {
        di_percentage: terms.di_percentage ?? null,
        di_convention: terms.di_convention ?? null,
        spread_pct_year: terms.spread_pct_year ?? null,
        di_calendar_holidays: holidays
      };
    }
    if (facility.contract_id && (sharedCount.get(facility.contract_id) || 0) > 1) conflicts.push(SHARED_CONTRACT);
    if (!base.balance) missing.push('balance_known_at_cutoff');
    else if (base.balance.outstanding === null && !base.balance.conflict) missing.push('balance_amount_unavailable');

    const uniqueConflicts = [...new Set(conflicts)].sort();
    const classification = uniqueConflicts.length ? 'evidence_conflict' : missing.length ? 'candidate_incomplete' : 'calculable_di_252';
    // Termos e saldo bastam para classificar; as parcelas pedem mais. O que falta para elas fica dito, sem mudar a classificação.
    const plan = classification === 'calculable_di_252' && facility.currency === 'BRL' ? contractSchedule(facility, terms, version, asOf, base.balance) : null;
    base.contract_schedule = plan?.schedule ?? null;
    if (plan?.gaps.length) base.schedule_gaps = plan.gaps;
    const indexedExposure = facility.indexer === 'cdi' && !uniqueConflicts.length;
    return {
      ...base,
      classification,
      missing_terms: [...new Set(missing)].sort(),
      conflicts: uniqueConflicts,
      capabilities: { ...base.capabilities, di_indexed_exposure: indexedExposure, calculable_di_252: classification === 'calculable_di_252' }
    };
  }).sort((a, b) => (ORDER.get(a.classification) - ORDER.get(b.classification)) || String(a.facility_id).localeCompare(String(b.facility_id)));

  // Três leituras distintas: registrado, elegível para cálculo e consolidado.
  const counts = Object.fromEntries(DI_TWIN_CLASSIFICATIONS.map(name => [name, 0]));
  const registered = new Map();
  const calculable = new Map();
  let unavailable = 0;
  for (const row of exposures) {
    counts[row.classification] += 1;
    if (row.classification === 'out_of_scope') continue;
    const cents = moneyCents(row.balance?.outstanding);
    if (cents === null) { unavailable += 1; continue; }
    registered.set(row.currency, (registered.get(row.currency) || 0n) + cents);
    if (row.classification === 'calculable_di_252') calculable.set(row.currency, (calculable.get(row.currency) || 0n) + cents);
  }
  const diRows = exposures.filter(row => row.indexer === 'cdi' && row.classification !== 'out_of_scope');
  const blocking = [...new Set(exposures.filter(row => ['candidate_incomplete', 'evidence_conflict', 'unknown_indexer'].includes(row.classification)).map(row => row.classification))].sort();
  const complete = blocking.length === 0;
  const byCurrency = map => Object.fromEntries([...map.entries()].sort(([a], [b]) => String(a).localeCompare(String(b))).map(([currency, cents]) => [currency, formatCents(cents)]));

  return {
    methodology: DI_TWIN_METHODOLOGY,
    as_of: asOf,
    cutoff,
    scope: { organization_id: organizationId, legal_entity_id: entityId },
    classifications: [...DI_TWIN_CLASSIFICATIONS],
    temporal_guarantees: { ...DI_TWIN_TEMPORAL_GUARANTEES },
    summary: {
      counts,
      unavailable_balance_count: unavailable,
      registered_outstanding_by_currency: byCurrency(registered),
      calculable_outstanding_by_currency: byCurrency(calculable),
      // Sem nenhuma exposição DI registrada, não há total: ausência não é zero consolidado.
      consolidated_di_exposure: diRows.length === 0
        ? { status: 'no_di_exposure_registered', by_currency: null, blocking: [], note: 'Nenhuma exposição DI registrada no recorte: não há total consolidado.' }
        : complete
        ? { status: 'complete', by_currency: byCurrency(calculable), blocking: [] }
        : { status: 'partial', by_currency: null, blocking, note: 'Total não consolidado: há exposições fora de DI calculável ou sem indexador confirmado.' },
      di_rows: diRows.length
    },
    exposures,
    excluded,
    limitations: [...DI_TWIN_LIMITATIONS]
  };
}

// Calendário declarado: datas AAAA-MM-DD ou "nenhum". Mesma regra do catálogo de contratos.
function parseCalendar(value) {
  const text = String(value ?? '').trim();
  if (text === 'nenhum') return { ok: true, holidays: [] };
  const items = text.split(',').map(item => item.trim()).filter(Boolean);
  if (!items.length || items.length > 1000) return { ok: false, holidays: [] };
  const seen = new Set();
  for (const item of items) {
    if (!validDay(item) || seen.has(item)) return { ok: false, holidays: [] };
    seen.add(item);
  }
  return { ok: true, holidays: [...seen].sort() };
}
