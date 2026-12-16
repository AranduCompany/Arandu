import { LIQUIDITY_COMMITMENTS_METHODOLOGY } from './liquidity-commitments.mjs';

const cents = (value) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ''));
  return match ? BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : null;
};

export function buildCommitmentEvidence({ profile, snapshot, asOf, window }) {
  const unavailable = (reason) => ({ status: 'unavailable', reason });
  if (!window || !profile.items.length) return unavailable('no_principal_in_window');
  const active = new Map(snapshot.exposures.filter((row) => row.status === 'active').map((row) => [row.facility_id, row]));
  if (profile.items.length !== active.size) return unavailable('portfolio_mismatch');
  const installments = [];
  for (const item of profile.items) {
    const operation = active.get(item.facility_id);
    const outstanding = cents(operation?.balance?.outstanding);
    if (item.status !== 'available' || outstanding === null || outstanding !== cents(item.outstanding)
      || operation.balance.as_of !== item.as_of || operation.currency !== item.currency
      || !operation.contract_id || !operation.contract_version || operation.conflicts?.length
      || !item.schedule_version) return unavailable('operation_evidence_incomplete');
    let principal = 0n;
    for (const installment of item.cashflows) {
      const value = cents(installment.recorded_principal);
      if (value === null || value !== cents(installment.principal) || installment.due_on <= asOf) return unavailable('principal_not_reconciled');
      principal += value;
      if (installment.due_on.slice(0, 7) > window.through) continue;
      installments.push({
        facility_id: item.facility_id,
        contract_id: operation.contract_id,
        contract_version: operation.contract_version,
        schedule_version: item.schedule_version,
        due_on: installment.due_on,
        currency: item.currency,
        principal: installment.principal.toFixed(2),
        interest: null,
        charges: null
      });
    }
    if (principal !== outstanding) return unavailable('principal_not_reconciled');
  }
  if (!installments.length) return unavailable('no_principal_in_window');
  if (installments.length > 150) return unavailable('evidence_size_limit');
  installments.sort((a, b) => a.facility_id.localeCompare(b.facility_id) || a.due_on.localeCompare(b.due_on));
  return {
    version: 1, status: 'available', basis: 'declared',
    source: 'fin_facility_repayments', methodology: LIQUIDITY_COMMITMENTS_METHODOLOGY,
    as_of: asOf, window, installments
  };
}
