// Segundo canal de transmissão do Economic Digital Twin: IPCA → contrato indexado → serviço da dívida.
//
// Separa três etapas (guideline §46): o Twin descreve a exposição (economic-twin.mjs), este módulo
// classifica a cobertura contratual e monta a agenda restante, e o motor (ipca-indexed-credit.mjs)
// calcula. Cobertura insuficiente é um estado, nunca um número presumido.
import { explicitMonthlySchedule } from './contract-terms.mjs';
import { monthIndex, validDay } from './economic-twin.mjs';
import { IPCA_NEGATIVE_POLICIES } from './contract-terms.mjs';
import { IPCA_CONVENTION, IPCA_SYSTEMS, competenceFromNumber, compareIpcaScenarios, ipcaMoney, parseMoneyCents } from './ipca-indexed-credit.mjs';

export const IPCA_CLASSIFICATIONS = Object.freeze(['calculable_ipca', 'candidate_incomplete', 'evidence_conflict']);
const withinFourDecimals = (value) => (typeof value === 'number' ? /^\d+(\.\d{1,4})?$/.test(String(value)) : typeof value === 'string' && /^\d{1,3}(\.\d{1,4})?$/.test(value));

/** Classifica as exposições IPCA do snapshot do Twin e monta o contrato calculável de cada uma. */
export function projectIpcaExposures(snapshot) {
  const asOf = snapshot?.as_of;
  const rows = (snapshot?.exposures ?? []).filter((row) => row.indexer === 'ipca' && row.classification === 'outside_di' && row.ipca_source);
  const exposures = rows.map((row) => {
    const source = row.ipca_source;
    const version = source.contract_version;
    const terms = version?.terms ?? {};
    const missing = [];
    const conflicts = [...row.conflicts];
    if (!row.contract_id) missing.push('contract');
    else if (!version) missing.push('contract_version_known_at_cutoff');
    if (source.contract_version_conflict) conflicts.push('contract_version_conflict');
    if (source.shared_contract) conflicts.push('shared_contract_split_not_declared');
    if (version) {
      if (terms.indexer === undefined) missing.push('indexer_in_contract_terms');
      else if (terms.indexer !== 'ipca') conflicts.push('indexer_mismatch');
      if (terms.spread_pct_year === undefined || terms.spread_pct_year === null) missing.push('spread_in_contract_terms');
      else if (!withinFourDecimals(terms.spread_pct_year)) missing.push('spread_precision_unsupported');
      else if (source.facility.spread_pct_year != null && Number(terms.spread_pct_year) !== Number(source.facility.spread_pct_year)) conflicts.push('spread_mismatch');
      if (terms.ipca_convention === undefined || terms.ipca_convention === null) missing.push('ipca_convention');
      else if (terms.ipca_convention !== IPCA_CONVENTION) missing.push('ipca_convention_supported');
      if (terms.ipca_lag_months === undefined || terms.ipca_lag_months === null) missing.push('ipca_lag_months');
      else if (![0, 1, 2].includes(terms.ipca_lag_months)) missing.push('ipca_lag_months_supported');
      if (!IPCA_NEGATIVE_POLICIES.includes(terms.ipca_negative_policy)) missing.push('ipca_negative_policy');
      if (!IPCA_SYSTEMS.includes(terms.amortization)) missing.push('amortization_supported');
      else if (source.facility.amortization != null && source.facility.amortization !== terms.amortization) conflicts.push('amortization_mismatch');
      if (!explicitMonthlySchedule(terms.payment_schedule)) missing.push('payment_schedule_monthly_period_end');
    }
    if (source.facility.currency !== 'BRL') missing.push('currency_brl');
    const balance = row.balance;
    if (!balance) missing.push('balance_known_at_cutoff');
    else if (balance.outstanding === null && !balance.conflict) missing.push('balance_amount_unavailable');
    const { starts_on: start, maturity_on: end } = source.facility;
    let schedule = null;
    if (!validDay(start) || !validDay(end) || end <= start || start.slice(8) !== end.slice(8)) missing.push('term_dates');
    else if (end <= asOf) missing.push('maturity_passed');
    else if (Number(start.slice(8)) > 28) missing.push('due_day_after_28');
    else {
      const dueDay = Number(start.slice(8));
      const firstMonth = Math.max(monthIndex(asOf) + (Number(asOf.slice(8)) >= dueDay ? 1 : 0), monthIndex(start) + 1);
      const termMonths = monthIndex(end) - firstMonth + 1;
      if (termMonths < 1 || termMonths > 120) missing.push('term_over_120_months');
      else {
        // O saldo precisa ser posterior ao último vencimento já ocorrido: senão o principal já pode ter sido amortizado.
        const lastDue = competenceFromNumber(firstMonth - 1) + '-' + String(dueDay).padStart(2, '0');
        if (start < asOf && balance?.as_of && balance.as_of < lastDue) missing.push('balance_older_than_last_due_date');
        schedule = { first_payment_competence: competenceFromNumber(firstMonth), term_months: termMonths, payment_day: start.slice(8) };
      }
    }
    const unique = (list) => [...new Set(list)].sort();
    const classification = conflicts.length ? 'evidence_conflict' : missing.length ? 'candidate_incomplete' : 'calculable_ipca';
    const calculable = classification === 'calculable_ipca' && schedule;
    return {
      facility_id: row.facility_id, name: row.name, contract_id: row.contract_id, currency: row.currency,
      balance: row.balance, contract_version: version?.version ?? null,
      classification: calculable ? classification : (classification === 'calculable_ipca' ? 'candidate_incomplete' : classification),
      missing_terms: unique(missing), conflicts: unique(conflicts),
      starts_on: start ?? null, payment_day: calculable ? schedule.payment_day : null,
      contract: calculable ? {
        balance: balance.outstanding, firstPaymentCompetence: schedule.first_payment_competence, termMonths: schedule.term_months,
        system: terms.amortization, spreadPctYear: String(terms.spread_pct_year), lagMonths: terms.ipca_lag_months,
        negativeAllowed: terms.ipca_negative_policy === 'allowed'
      } : null
    };
  }).sort((a, b) => String(a.facility_id).localeCompare(String(b.facility_id)));
  const counts = Object.fromEntries(IPCA_CLASSIFICATIONS.map((name) => [name, exposures.filter((e) => e.classification === name).length]));
  const cents = (list) => list.reduce((sum, e) => sum + (parseMoneyCents(e.balance?.outstanding) ?? 0n), 0n);
  const calculableBrl = exposures.filter((e) => e.classification === 'calculable_ipca');
  const total = exposures.length;
  return {
    methodology: 'economic-twin-ipca-exposure-v1', as_of: asOf, convention: IPCA_CONVENTION,
    counts, exposures,
    coverage: total === 0
      ? { status: 'no_ipca_exposure_registered', note: 'Nenhuma exposição IPCA registrada no recorte: não há total consolidado.' }
      : { status: calculableBrl.length === total ? 'complete' : 'partial', calculable: calculableBrl.length, total,
          calculable_outstanding_brl: ipcaMoney(cents(calculableBrl)), note: calculableBrl.length === total ? null : 'Total não consolidado: há operações IPCA sem cobertura contratual suficiente.' }
  };
}

/** O que a tela do Twin precisa de cada operação em IPCA: se dá para calcular e o que falta. A agenda montada fica no servidor. */
export function ipcaCoverage(snapshot) {
  const { coverage, exposures } = projectIpcaExposures(snapshot);
  return { coverage, exposures: exposures.map(({ facility_id, contract_version, classification, missing_terms, conflicts }) => ({ facility_id, contract_version, classification, missing_terms, conflicts })) };
}

/** Executa a comparação de cenários para cada exposição calculável; as demais mantêm o motivo. */
export function projectIpcaImpact({ snapshot, observations, cutoff, scenarios }) {
  const exposure = projectIpcaExposures(snapshot);
  const results = exposure.exposures.map((row) => {
    if (!row.contract) return { facility_id: row.facility_id, name: row.name, status: 'not_calculable', classification: row.classification, missing_terms: row.missing_terms, conflicts: row.conflicts };
    const cmp = compareIpcaScenarios({ contract: row.contract, observations, cutoff, scenarios });
    if (!cmp.ok) return { facility_id: row.facility_id, name: row.name, status: 'refused', reason: cmp.reason, competences: cmp.competences ?? null };
    return { facility_id: row.facility_id, name: row.name, status: 'calculated', comparison: cmp };
  });
  return { exposure, results };
}
