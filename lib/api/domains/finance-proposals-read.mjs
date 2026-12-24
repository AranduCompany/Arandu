import { HttpError, safeObject } from '../../api-core.mjs';
import { rest } from './finance-core.mjs';

/**
 * Propostas com a versão corrente resolvida, para uma ou várias RFQs.
 *
 * O número de consultas é fixo (propostas, versões, provedores) mesmo com
 * dezenas de RFQs: a versão anterior fazia uma rodada por RFQ, e o portal
 * fazia uma chamada de API por RFQ em cima disso.
 *
 * O que a empresa compara é sempre a última versão enviada; as anteriores
 * continuam no histórico e não são sobrescritas.
 */
export async function loadProposalsWithTerms(token, rfqIds) {
  const ids = (Array.isArray(rfqIds) ? rfqIds : [rfqIds]).filter(Boolean);
  if (!ids.length) return [];
  const proposals = await rest(token, `fin_proposals?select=id,rfq_id,provider_id,provider_organization_id,status,current_version,updated_at&rfq_id=in.(${ids.join(',')})&order=created_at.asc&limit=501`);
  if ((proposals || []).length > 500) throw new HttpError(422, 'Há propostas demais para esta consulta. Reduza o escopo; nenhum resultado parcial foi produzido.', 'proposal_coverage_limit');
  const active = (proposals || []).filter((row) => row.current_version > 0 && row.status !== 'withdrawn');
  if (!active.length) return [];
  const providerIds = [...new Set(active.map((row) => row.provider_id))];
  const [versions, providers] = await Promise.all([
    rest(token, `fin_proposal_versions?select=proposal_id,version,terms,submitted_at,note,rfq_revision&proposal_id=in.(${active.map((row) => row.id).join(',')})&order=version.desc&limit=2001`),
    rest(token, `fin_providers?select=id,name,kind,verification_state&id=in.(${providerIds.join(',')})&limit=500`)
  ]);
  if ((versions || []).length > 2000) throw new HttpError(422, 'O histórico excede o limite desta consulta. Nenhuma comparação parcial foi produzida.', 'proposal_coverage_limit');
  const providerById = new Map((providers || []).map((row) => [row.id, row]));
  const currentByProposal = new Map();
  const previousByProposal = new Map();
  const proposalById = new Map(active.map((row) => [row.id, row]));
  const versionCounts = new Map();
  for (const version of versions || []) {
    const proposal = proposalById.get(version.proposal_id);
    versionCounts.set(version.proposal_id, (versionCounts.get(version.proposal_id) || 0) + 1);
    if (proposal && version.version === proposal.current_version) currentByProposal.set(version.proposal_id, version);
    if (proposal && version.version === proposal.current_version - 1) previousByProposal.set(version.proposal_id, version);
  }
  return active.map((proposal) => {
    const version = currentByProposal.get(proposal.id);
    const provider = providerById.get(proposal.provider_id);
    return {
      id: proposal.id,
      rfq_id: proposal.rfq_id,
      provider_id: proposal.provider_id,
      provider_name: provider?.name || 'Instituição',
      provider_kind: provider?.kind || null,
      provider_verification: provider?.verification_state || 'NAO_VERIFICADO',
      status: proposal.status,
      version: proposal.current_version,
      versions_count: versionCounts.get(proposal.id) || 0,
      previous_version: previousByProposal.get(proposal.id) || null,
      submitted_at: version?.submitted_at || null,
      note: version?.note || null,
      rfq_revision: version?.rfq_revision ?? null,
      terms: safeObject(version?.terms)
    };
  });
}
