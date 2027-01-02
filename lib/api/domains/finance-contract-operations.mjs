import { HttpError, json } from '../../api-core.mjs';
import { requireUuid, query, rest } from './finance-core.mjs';
import { completeRows, loadSnapshotSources, projectSnapshot } from './finance-economic-twin.mjs';
import { GROUP_LEVEL, section, withGroupLevel } from './finance-economic-structure.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { compareContractOperation, documentDifferences, linkCandidates, operationFromContract } from '../../finance/contract-operations.mjs';
import { acceptedProposal, contractTermsFromProposal } from '../../finance/decided-contract-terms.mjs';
import { realizedPaymentsAnalysis } from '../../finance/realized-payments.mjs';
import { investigatePaymentDivergences, operationRef } from '../../finance/payment-divergence.mjs';

// Do contrato à exposição (ARA-31): GET /api/finance/contract-operations?contract_id=
//   Operações de dívida ligadas ao contrato, com o que contrato, documento e operação dizem de cada campo, o uso no
//   Digital Twin e as divergências de pagamento. Só leitura, sob o JWT do usuário (RLS). Diferença é fato entre dois
//   registros: a resposta não aponta causa nem qual fonte está certa. Seção que falha vira `unavailable`, nunca vazio.

const FACILITY_LIMIT = 500;
const PAYMENT_LIMIT = 5000;
const REPAYMENT_LIMIT = 20000;
const MONTHS = 12;
const FACILITY = 'id,legal_entity_id,provider_id,contract_id,kind,name,currency,approved_limit::text,principal_amount::text,indexer,spread_pct_year::text,rate_pct_year::text,amortization,starts_on,maturity_on,status,source,source_reference';
const inList = (ids) => `(${ids.join(',')})`;

async function readDivergences(token, org, operations, asOf) {
  const end = new Date(`${asOf}T00:00:00Z`);
  const from = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - MONTHS + 1, 1)).toISOString().slice(0, 10);
  const scope = `&organization_id=eq.${org}&facility_id=in.${inList(operations.map((row) => row.id))}`;
  const [payments, repayments] = await Promise.all([
    completeRows(token, `fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,currency,principal_amount::text,interest_amount::text,monetary_correction_amount::text,fees_amount::text,charges_amount::text,verification_status,verified_at,recorded_at${scope}&competence=gte.${from}&competence=lte.${asOf}&paid_on=lte.${asOf}&order=competence.asc&limit=${PAYMENT_LIMIT}`, PAYMENT_LIMIT),
    completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text,recorded_at${scope}&due_on=gte.${from}&due_on=lte.${asOf}&order=due_on.asc&limit=${REPAYMENT_LIMIT}`, REPAYMENT_LIMIT)
  ]);
  const analysis = realizedPaymentsAnalysis({ payments, repayments, facilities: operations, from, to: asOf, asOf });
  const result = analysis.ok ? investigatePaymentDivergences(analysis) : analysis;
  if (!result.ok) throw new HttpError(502, 'Fonte operacional inconsistente. Tente novamente.', 'invalid_operational_response');
  return { status: 'available', methodology: result.methodology, months: MONTHS, matched_months: result.matched_months, counts: result.counts,
    items: result.items.map(({ operation_ref: ref, ...item }) => ({ ...item, facility_id: operations.find((row) => operationRef(row.id) === ref)?.id ?? null })) };
}

async function readExposures(token, contract, operations, asOf) {
  const sources = withGroupLevel(await loadSnapshotSources(token, contract.organization_id, asOf));
  const entities = [...new Set(operations.map((row) => row.legal_entity_id ?? GROUP_LEVEL))];
  const ids = new Set(operations.map((row) => row.id));
  const rows = entities.flatMap((entity) => projectSnapshot(sources, contract.organization_id, entity, asOf).exposures).filter((row) => ids.has(row.facility_id));
  return { status: 'available', rows: rows.map((row) => ({ facility_id: row.facility_id, classification: row.classification, contract_version: row.contract_version,
    missing_terms: row.missing_terms, conflicts: row.conflicts, reasons: row.reasons, ...(row.schedule_gaps ? { schedule_gaps: row.schedule_gaps } : {}), ...(row.begins_on ? { begins_on: row.begins_on } : {}),
    balance: row.balance ? { outstanding: row.balance.outstanding ?? null, as_of: row.balance.as_of ?? null } : null })) };
}

/** A proposta que a decisão de origem registrou. Contrato fora de uma concorrência não tem uma; leitura que falha é dita, não vira ausência. */
async function readAccepted(token, contract) {
  if (!contract.decision_id) return { status: 'not_applicable' };
  const decision = (await rest(token, `fin_decisions?select=id,proposal_id,external_proposal_id,external_proposal_version,snapshot&id=eq.${contract.decision_id}&organization_id=eq.${contract.organization_id}&limit=1`))?.[0];
  const proposal = decision ? acceptedProposal(decision) : null;
  return proposal ? { status: 'available', proposal } : { status: 'missing' };
}

/** @returns {Promise<boolean>} true quando a rota foi tratada aqui. `readFacts` é a leitura de fatos confirmados do contrato. */
export async function handleContractOperations(req, res, { resource, token, headers }, readFacts) {
  if (resource !== 'contract-operations') return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const contractId = requireUuid(query(req).get('contract_id'), 'contract_id').toLowerCase();
  const contract = (await rest(token, `fin_contracts?select=id,organization_id,legal_entity_id,provider_id,proposal_id,decision_id,product,title,currency,starts_on,ends_on,status&id=eq.${contractId}&limit=1`))?.[0];
  if (!contract) throw new HttpError(404, 'Contrato não encontrado ou sem acesso para a sua conta.', 'contract_not_found');
  const asOf = todayUtc();
  const org = contract.organization_id;
  const [versions, linked, loose] = await Promise.all([
    rest(token, `fin_contract_versions?select=version,effective_from,terms&organization_id=eq.${org}&contract_id=eq.${contractId}&effective_from=lte.${asOf}&order=version.desc&limit=1`),
    completeRows(token, `fin_facilities?select=${FACILITY}&organization_id=eq.${org}&contract_id=eq.${contractId}&order=name.asc,id.asc&limit=${FACILITY_LIMIT}`, FACILITY_LIMIT),
    completeRows(token, `fin_facilities?select=${FACILITY}&organization_id=eq.${org}&provider_id=eq.${contract.provider_id}&contract_id=is.null&status=eq.active&order=name.asc,id.asc&limit=${FACILITY_LIMIT}`, FACILITY_LIMIT)
  ]);
  // Contrato assinado que ainda não começou: os termos registrados são os que vão valer.
  const effective = versions?.[0] ?? (contract.starts_on > asOf ? (await rest(token, `fin_contract_versions?select=version,effective_from,terms&organization_id=eq.${org}&contract_id=eq.${contractId}&order=effective_from.asc,version.desc&limit=1`))?.[0] : null) ?? null;
  const active = linked.filter((row) => row.status === 'active');
  const [accepted, documents, exposures, divergences] = await Promise.all([
    section(() => readAccepted(token, contract)),
    section(async () => ({ status: 'available', ...documentDifferences({ terms: effective?.terms ?? null, ...(await readFacts(token, contract)) }) })),
    linked.length ? section(() => readExposures(token, contract, linked, asOf)) : { status: 'not_applicable' },
    linked.length ? section(() => readDivergences(token, org, linked, asOf)) : { status: 'not_applicable' }
  ]);
  const { draft, from_proposal, monthly_rate_pct } = operationFromContract(contract, effective, accepted.proposal ?? null);
  json(res, 200, {
    ok: true, api_version: 'contract-operations-v1', as_of: asOf, contract: { id: contract.id, legal_entity_id: contract.legal_entity_id, version: effective?.version ?? null },
    operations: linked.map((row) => ({ id: row.id, name: row.name, status: row.status, currency: row.currency, indexer: row.indexer, source_reference: row.source_reference,
      comparison: compareContractOperation({ contract, terms: effective?.terms ?? null, operation: row, operations: active.length }) })),
    candidates: linkCandidates({ contract, terms: effective?.terms ?? null, facilities: loose }), draft,
    accepted: { status: accepted.status, version: accepted.proposal?.version ?? null, terms: accepted.proposal ? contractTermsFromProposal(contract.product, accepted.proposal.terms) : [], draft_fields: from_proposal, monthly_rate_pct },
    documents, exposures, divergences,
    boundary: 'Diferença entre registros não prova erro, cobrança indevida nem descumprimento. A causa precisa de evidência e de uma pessoa.'
  }, headers);
  return true;
}
