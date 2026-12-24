import { rest } from './finance-core.mjs';

// PostgreSQL compares timestamptz at microsecond precision. Date.parse alone
// would silently accept a changed RFQ within the same JavaScript millisecond.
export function approvalTimestamp(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/);
  if (!match) return null;
  const base = Date.parse(match[1] + match[3]);
  return Number.isFinite(base) ? BigInt(base) * 1000n + BigInt((match[2] || '').padEnd(6, '0')) : null;
}

async function missingRows(token, resource, scope, select, ids, known = []) {
  const rows = new Map(known.map(row => [row.id, row]));
  const missing = [...new Set(ids)].filter(id => id && !rows.has(id));
  for (let offset = 0; offset < missing.length; offset += 50) {
    const batch = missing.slice(offset, offset + 50);
    for (const row of await rest(token, `${resource}?select=${select}&${scope}&id=in.(${batch.join(',')})&limit=${batch.length}`)) rows.set(row.id, row);
  }
  return rows;
}

// A read diagnostic, never authorization or a replacement for SQL locks.
// Reuse the same rule in the inbox, RFQ page and bounded workspace summary.
export async function approvalReadContext(token, organization, requests, { rfqs = [], proposals = [], now = Date.now() } = {}) {
  const active = requests.filter(row => ['pending', 'approved'].includes(row.status));
  const [rfqById, proposalById, externalById] = await Promise.all([
    missingRows(token, 'fin_rfqs', `organization_id=eq.${organization}`, 'id,status,updated_at', active.map(row => row.rfq_id), rfqs),
    missingRows(token, 'fin_proposals', `buyer_organization_id=eq.${organization}`, 'id,rfq_id,status,current_version', active.map(row => row.proposal_id), proposals),
    missingRows(token, 'fin_external_proposal_current', `organization_id=eq.${organization}`, 'id,rfq_id,state,current_version,currency,rfq_revision_matches,document_id,document_available', active.map(row => row.external_proposal_id))
  ]);
  return requests.map(row => {
    const rfq = rfqById.get(row.rfq_id);
    const source = row.external_proposal_id ? externalById.get(row.external_proposal_id) : proposalById.get(row.proposal_id);
    const historical = !['pending', 'approved'].includes(row.status)
      || (row.status === 'approved' && ['decided', 'contracted', 'closed'].includes(rfq?.status));
    const expired = row.expires_at != null && (!Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) < now);
    const recorded = approvalTimestamp(row.rfq_updated_at), current = approvalTimestamp(rfq?.updated_at);
    const eligible = source && source.rfq_id === row.rfq_id && (row.external_proposal_id
      ? source.state === 'reviewed' && source.rfq_revision_matches === true && (!source.document_id || source.document_available === true)
      : ['submitted', 'revised'].includes(source.status));
    const reasons = [];
    const unavailable = !rfq || !source || recorded === null || current === null
      || !Number.isSafeInteger(source?.current_version) || !Number.isSafeInteger(row.proposal_version);
    if (!historical) {
      if (unavailable) reasons.push('context_unavailable');
      if (recorded !== null && current !== null && recorded !== current) reasons.push('rfq_changed');
      if (source && !eligible) reasons.push('source_ineligible');
      if (source && source.current_version !== row.proposal_version) reasons.push('proposal_changed');
      if (rfq && !['open','collecting','comparing'].includes(rfq.status)) reasons.push('process_ineligible');
    }
    const reason = reasons[0] || null;
    const coverage = historical ? 'historical' : unavailable ? 'incomplete' : 'complete';
    const contextCurrent = !historical && !reason && !expired;
    return { ...row, stale: Boolean(reason), stale_reason: reason, stale_reasons: reasons, expired,
      freshness: historical ? 'historical' : unavailable ? 'unknown' : reason ? 'stale' : expired ? 'expired' : 'current',
      context_coverage: coverage,
      context_reference: {
        rfq_id: row.rfq_id, source_id: row.external_proposal_id || row.proposal_id,
        source_kind: row.external_proposal_id ? 'buyer_recorded_external' : 'institution_authenticated',
        // A instituição preenche em reais; a proposta registrada de fora traz a moeda do material, que só vale para a versão enviada.
        currency: !row.external_proposal_id ? 'BRL' : source && source.current_version === row.proposal_version ? source.currency ?? null : null,
        recorded: { rfq_updated_at: row.rfq_updated_at ?? null, proposal_version: row.proposal_version ?? null, rfq_revision: row.external_rfq_revision ?? null },
        current: { rfq_updated_at: rfq?.updated_at ?? null, proposal_version: source?.current_version ?? null, rfq_status: rfq?.status ?? null, source_status: source?.status ?? source?.state ?? null }
      },
      action_conditions: { context_current: contextCurrent, pending: row.status === 'pending', unexpired: !expired,
        assignment: 'checked_by_approval_endpoint', authorization: 'rechecked_transactionally' }
    };
  });
}
