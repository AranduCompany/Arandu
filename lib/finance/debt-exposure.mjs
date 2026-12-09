// Input rows must already be filtered by the caller's authenticated RLS.
export function projectDebtExposure({ organizationId, entityId, facilities }) {
  if (!organizationId || !entityId) throw new Error('Informe a organização e a entidade.');
  const seen = new Set();
  const rows = [];
  for (const facility of facilities) {
    if (facility.organization_id !== organizationId || facility.legal_entity_id !== entityId) continue;
    if (facility.status !== 'active') continue;
    if (!facility.id || seen.has(facility.id)) throw new Error('Identidade de facility ausente ou duplicada.');
    seen.add(facility.id);
    const indexer = facility.indexer ?? null;
    const coverage = indexer === 'cdi' ? 'contract_terms_required'
      : !indexer || indexer === 'other' ? 'indexer_unconfirmed' : 'outside_di_scope';
    rows.push({
      facilityId: facility.id,
      contractId: facility.contract_id ?? null,
      entityId,
      currency: facility.currency,
      indexer,
      coverage
    });
  }
  return rows.sort((a, b) => a.facilityId.localeCompare(b.facilityId));
}
