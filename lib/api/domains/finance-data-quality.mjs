import { HttpError, json } from '../../api-core.mjs';
import { GUARANTEE_DEBT, clauseHomes, entityOrGroup, markGroupLevel, query } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { readScope, readStructure } from './finance-economic-structure.mjs';
import { readPaymentHistory } from './finance-payment-history.mjs';
import { QUALITY_MONTHS, buildDataQuality } from '../../finance/data-quality.mjs';
import { guaranteeOwner } from '../../finance/debt-guarantees.mjs';

// Qualidade dos dados (ARA-51).
//
// GET /api/finance/data-quality?organization_id[&legal_entity_id]
//   Só leitura, sob o JWT da pessoa: o que ela não enxerga não entra na contagem. A estrutura da dívida é a base; cada outra
//   fonte que falhar volta nula e a tela diz que não foi lida, em vez de contar como completa.
const LIMIT = 5000;
const SOURCE_NAMES = { 12: 'CDI diário', 433: 'IPCA mensal', 1: 'Dólar comercial', 11: 'Selic diária', 432: 'Meta Selic' };

/** `known` traz a estrutura e os pagamentos já lidos por quem chama, para não ler de novo. */
export async function readDataQuality(token, scope, known = {}) {
  const { org, entity, asOf } = scope, homes = clauseHomes(scope);
  const mine = `&organization_id=eq.${org}`;
  const scoped = `${mine}${entity ? `&legal_entity_id=eq.${entity}` : ''}`;
  const read = (path) => completeRows(token, `${path}&limit=${LIMIT}`, LIMIT);
  const attempt = async (work) => { try { return await work(); } catch { return null; } };
  const [structure, facilities, paid, covenants, contracts, guarantees, facts, captures] = await Promise.all([
    known.structure ?? readStructure(token, scope),
    attempt(() => read(`fin_facilities?select=id,name,status,kind,currency,provider_id,legal_entity_id,contract_id,principal_amount::text,approved_limit::text,indexer,rate_pct_year,spread_pct_year,starts_on,maturity_on,source_reference,verified_at,review_after_days,created_at${scoped}&status=in.(active,matured)`)),
    known.paid ?? attempt(() => readPaymentHistory(token, scope, QUALITY_MONTHS)),
    attempt(async () => markGroupLevel(await read(`fin_obligation_monitor?select=id,obligation_id,title,kind,contract_id,legal_entity_id,due_on,period_start,period_end,cancellation_reason,facts${mine}${entityOrGroup(entity, homes)}&order=due_on.desc`), entity, homes)),
    attempt(async () => (await read(`fin_contracts?select=id,title,product,ends_on,provider:fin_providers(name)${scoped}&status=in.(active,renewing)&order=title.asc.nullslast`)).map(({ provider, ...row }) => ({ ...row, provider_name: provider?.name ?? null }))),
    // De uma empresa são as garantias da dívida dela, mesmo registradas antes de a operação mudar de empresa.
    attempt(async () => (await read(`fin_guarantees?select=id,description,kind,currency,provider_id,committed_amount::text,facility_id,contract_id,legal_entity_id,starts_on,ends_on,created_at${GUARANTEE_DEBT}${mine}&status=eq.active&order=description.asc`))
      .filter((row) => !entity || guaranteeOwner(row) === entity)),
    // Documento não tem entidade: no recorte de uma entidade ele não entra, em vez de aparecer como se fosse dela.
    entity ? undefined : attempt(async () => {
      const [rows, extractions, documents] = await Promise.all([
        read(`fin_extraction_facts?select=extraction_id,status${mine}&status=in.(extracted,needs_review,confirmed)`),
        read(`fin_document_extractions?select=id,document_id${mine}&status=eq.completed`),
        attempt(() => read(`fin_private_documents?select=id,title&buyer_organization_id=eq.${org}`))
      ]);
      const titles = new Map((documents ?? []).map((row) => [row.id, row.title]));
      const known = new Map(extractions.map((row) => [row.id, titles.get(row.document_id) ?? null]));
      return rows.filter((row) => known.has(row.extraction_id)).map((row) => ({ ...row, title: known.get(row.extraction_id) }));
    }),
    attempt(() => read('fin_di_captures?select=series_id,requested_through,collected_at&order=collected_at.desc'))
  ]);
  const latest = new Map();
  for (const row of captures ?? []) if (SOURCE_NAMES[row.series_id] && !latest.has(row.series_id)) latest.set(row.series_id, row);
  const sources = captures && [...latest.values()].map((row) => ({ name: SOURCE_NAMES[row.series_id], publisher: 'Banco Central', through: row.requested_through, collected_at: row.collected_at })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return buildDataQuality({ today: asOf, structure, facilities, history: paid?.history ?? null, payments: paid?.payments ?? null, covenants, contracts, guarantees, facts, sources });
}

export async function handleDataQuality(req, res, { resource, sub, token, headers }) {
  if (resource !== 'data-quality' || sub) return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req);
  if (params.has('as_of')) throw new HttpError(400, 'A qualidade dos dados é lida na data de hoje.', 'invalid_as_of');
  const scope = await readScope(token, params);
  json(res, 200, { ok: true, api_version: 'data-quality-v1', scope: scope.entity ? 'entity' : 'group', ...await readDataQuality(token, scope) }, headers);
  return true;
}
