// Economic Digital Twin — projeção as-of das exposições ao DI (ARA-44).
//
// Pura e determinística: recebe linhas já autorizadas por RLS (facilities,
// versões de contrato e saldos datados) e devolve um snapshot reproduzível
// para a data de corte. Não grava, não cria tabela, não calcula impacto e não
// substitui os registros canônicos.
//
// Regras de conhecimento (look-ahead):
//   * Versão contratual: effective_from <= data de corte E recorded_at <= fim do
//     dia de corte (UTC). Versão registrada depois do corte não existe para a análise.
//   * Saldo: as_of <= data de corte E recorded_at <= fim do dia de corte. Saldo sem
//     instante de registro comprovado não é usado. Revisão posterior não altera o passado.
//   * Ausência nunca vira zero: saldo, percentual, convenção e calendário faltantes
//     aparecem em missing_terms e tornam a exposição candidata incompleta.
//
// Classificações (ordem fixa):
//   confirmed_calculable — DI comprovado no contrato, saldo conhecido e sem conflito.
//   candidate_incomplete — CDI, mas falta termo, versão ou saldo conhecido ao corte.
//   outside_di           — indexador conhecido diferente de CDI.
//   unknown_indexer      — indexador ausente ou 'other'.
//   out_of_scope         — facility fora do estado ativo.
//   evidence_conflict    — evidências contraditórias (indexador, spread, contrato compartilhado).

import { projectDebtExposure } from './debt-exposure.mjs';
import { DI_CONVENTIONS, parseDiCalendar } from './contract-terms.mjs';

export const DI_TWIN_METHODOLOGY = 'economic-twin-di-exposure-v1';
export const DI_TWIN_CLASSIFICATIONS = Object.freeze([
  'confirmed_calculable', 'candidate_incomplete', 'outside_di', 'unknown_indexer', 'out_of_scope', 'evidence_conflict'
]);
export const DI_TWIN_LIMITATIONS = Object.freeze([
  'impact_not_calculated_by_snapshot',
  'daily_di_series_not_in_snapshot',
  'balances_are_registered_not_verified_by_arandu',
  'covenants_not_evaluated',
  'no_currency_conversion'
]);

const ORDER = new Map(DI_TWIN_CLASSIFICATIONS.map((name, index) => [name, index]));
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^\d{1,15}(\.\d{1,2})?$/;
const SHARED_CONTRACT = 'shared_contract_split_not_declared';

export const todayUtc = () => new Date().toISOString().slice(0, 10);

export function validDay(value) {
  return typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

// Valor monetário como texto exato de duas casas; nunca ponto flutuante.
function moneyCents(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value);
  if (!MONEY.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}
const formatCents = cents => `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;

const instant = value => {
  if (value === null || value === undefined || value === '') return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const id = row?.[key];
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return map;
}

/**
 * @param {{organizationId:string, entityId:string, asOf:string, facilities:object[], versions?:object[], balances?:object[]}} input
 * asOf: data de corte AAAA-MM-DD (UTC). Conhecimento considerado até 23:59:59.999Z desse dia.
 */
export function projectDiExposureSnapshot({ organizationId, entityId, asOf, facilities = [], versions = [], balances = [] } = {}) {
  if (!organizationId || !entityId) throw new Error('Informe a organização e a entidade.');
  if (!validDay(asOf)) throw new Error('Informe a data de corte no formato AAAA-MM-DD.');
  const cutoff = `${asOf}T23:59:59.999Z`;
  const cutoffMs = Date.parse(cutoff);

  const excluded = { other_organization: 0, other_entity_or_unassigned: 0 };
  const scoped = [];
  const ids = new Set();
  for (const facility of facilities) {
    if (facility.organization_id !== organizationId) { excluded.other_organization += 1; continue; }
    if (facility.legal_entity_id !== entityId) { excluded.other_entity_or_unassigned += 1; continue; }
    if (!facility.id || ids.has(facility.id)) throw new Error('Identidade de facility ausente ou duplicada.');
    ids.add(facility.id);
    scoped.push(facility);
  }

  // Reutiliza a classificação de indexador do ARA-44 (mesma fronteira de escopo).
  const coverage = new Map(projectDebtExposure({
    organizationId, entityId, facilities: scoped.filter(f => f.status === 'active')
  }).map(row => [row.facilityId, row.coverage]));

  const sharedCount = new Map();
  for (const facility of scoped) {
    if (facility.status === 'active' && facility.contract_id) {
      sharedCount.set(facility.contract_id, (sharedCount.get(facility.contract_id) || 0) + 1);
    }
  }

  const versionsByContract = groupBy(versions.filter(v => v.organization_id === organizationId), 'contract_id');
  const knownVersion = contractId => {
    let best = null;
    for (const row of versionsByContract.get(contractId) || []) {
      if (!validDay(String(row.effective_from)) || String(row.effective_from) > asOf) continue;
      const recorded = instant(row.recorded_at);
      if (recorded === null || recorded > cutoffMs) continue;
      if (!best || row.version > best.version) best = row;
    }
    return best;
  };

  const balancesByFacility = groupBy(balances.filter(b => b.organization_id === organizationId), 'facility_id');
  const knownBalance = facilityId => {
    let best = null;
    for (const row of balancesByFacility.get(facilityId) || []) {
      if (!validDay(String(row.as_of)) || String(row.as_of) > asOf) continue;
      const recorded = instant(row.recorded_at);
      if (recorded === null || recorded > cutoffMs) continue;
      if (!best || String(row.as_of) > String(best.as_of) || (String(row.as_of) === String(best.as_of) && recorded > best.recordedMs)) {
        best = { ...row, recordedMs: recorded };
      }
    }
    if (!best) return null;
    const cents = moneyCents(best.outstanding_amount);
    return { as_of: String(best.as_of), recorded_at: best.recorded_at, outstanding: cents === null ? null : formatCents(cents) };
  };

  const exposures = scoped.map(facility => {
    const base = {
      facility_id: facility.id,
      name: facility.name ?? null,
      contract_id: facility.contract_id ?? null,
      legal_entity_id: entityId,
      currency: facility.currency ?? null,
      indexer: facility.indexer ?? null,
      status: facility.status ?? null,
      contract_version: null,
      declared_terms: null,
      balance: null,
      missing_terms: [],
      conflicts: [],
      reasons: []
    };
    if (facility.status !== 'active') {
      return { ...base, classification: 'out_of_scope', reasons: [`status_${facility.status}`] };
    }
    base.balance = knownBalance(facility.id);
    const cover = coverage.get(facility.id);
    if (cover === 'indexer_unconfirmed') return { ...base, classification: 'unknown_indexer', reasons: ['indexer_unconfirmed'] };
    if (cover === 'outside_di_scope') return { ...base, classification: 'outside_di', reasons: ['indexer_not_di'] };

    const missing = [];
    const conflicts = [];
    let version = null;
    let terms = {};
    if (!facility.contract_id) missing.push('contract');
    else {
      version = knownVersion(facility.contract_id);
      if (!version) missing.push('contract_version_known_at_cutoff');
      else terms = version.terms || {};
    }
    let holidays = null;
    if (version) {
      if (terms.indexer === undefined) missing.push('indexer_in_contract_terms');
      else if (terms.indexer !== 'cdi') conflicts.push('indexer_mismatch');
      if (terms.spread_pct_year === undefined || terms.spread_pct_year === null) missing.push('spread_in_contract_terms');
      else if (facility.spread_pct_year !== null && facility.spread_pct_year !== undefined && Number(terms.spread_pct_year) !== Number(facility.spread_pct_year)) conflicts.push('spread_mismatch');
      const di = terms.di_percentage === undefined || terms.di_percentage === null ? null : Number(terms.di_percentage);
      if (di === null) missing.push('di_percentage');
      else if (!Number.isFinite(di) || di <= 0 || di > 1000) missing.push('di_percentage_invalid');
      if (terms.di_convention === undefined || terms.di_convention === null) missing.push('di_convention');
      else if (!DI_CONVENTIONS.includes(terms.di_convention)) missing.push('di_convention_supported');
      const calendar = terms.di_calendar === undefined || terms.di_calendar === null ? null : parseDiCalendar(terms.di_calendar);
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
    else if (base.balance.outstanding === null) missing.push('balance_amount_unavailable');

    const classification = conflicts.length ? 'evidence_conflict' : missing.length ? 'candidate_incomplete' : 'confirmed_calculable';
    return { ...base, classification, missing_terms: [...new Set(missing)].sort(), conflicts: [...new Set(conflicts)].sort() };
  }).sort((a, b) => (ORDER.get(a.classification) - ORDER.get(b.classification)) || String(a.facility_id).localeCompare(String(b.facility_id)));

  // Totais por moeda com aritmética exata. Moedas nunca se somam entre si.
  const counts = Object.fromEntries(DI_TWIN_CLASSIFICATIONS.map(name => [name, 0]));
  const byCurrency = new Map();
  let unavailable = 0;
  for (const row of exposures) {
    counts[row.classification] += 1;
    if (row.classification === 'out_of_scope') continue;
    const cents = moneyCents(row.balance?.outstanding);
    if (cents === null) { unavailable += 1; continue; }
    if (!byCurrency.has(row.currency)) byCurrency.set(row.currency, Object.fromEntries(DI_TWIN_CLASSIFICATIONS.filter(name => name !== 'out_of_scope').map(name => [name, 0n])));
    byCurrency.get(row.currency)[row.classification] += cents;
  }

  return {
    methodology: DI_TWIN_METHODOLOGY,
    as_of: asOf,
    cutoff,
    scope: { organization_id: organizationId, legal_entity_id: entityId },
    classifications: [...DI_TWIN_CLASSIFICATIONS],
    summary: {
      counts,
      unavailable_balance_count: unavailable,
      outstanding_by_currency: Object.fromEntries([...byCurrency.entries()].sort(([a], [b]) => String(a).localeCompare(String(b))).map(([currency, buckets]) => [
        currency, Object.fromEntries(Object.entries(buckets).map(([name, cents]) => [name, formatCents(cents)]))
      ]))
    },
    exposures,
    excluded,
    limitations: [...DI_TWIN_LIMITATIONS]
  };
}
