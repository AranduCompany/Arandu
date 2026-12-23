import { HttpError, json, readBody } from '../../api-core.mjs';
import { query, rest } from './finance-core.mjs';
import { loadSnapshot, scopeAccess, scopeFrom } from './finance-economic-twin.mjs';
import { entityLabel, runInvestigationTool } from './finance-economic-investigations.mjs';
import { SCENARIO_KINDS, isScenarioKind } from '../../finance/economic-scenario-kinds.mjs';

// Cenários determinísticos da página Cenários (ARA-51), sem modelo de IA. Cada comparação executa a MESMA ferramenta das
// investigações, com a mesma validação e o acesso do usuário (RLS): dois caminhos, um cálculo. Nada é gravado aqui; guardar
// é uma ação separada, pela investigação, que refaz a conta no servidor.
//
// GET  /api/finance/economic-scenarios?organization_id&legal_entity_id&as_of            o que está registrado para cada fator
// POST /api/finance/economic-scenarios/compare?organization_id&legal_entity_id&as_of    { kind, args, declared }

// Falha de leitura vira null ("não consultado"): nunca zero operação.
async function factors(token, org, entity, asOf) {
  const [snapshot, covenants] = await Promise.allSettled([
    loadSnapshot(token, org, entity, asOf),
    rest(token, `fin_obligations?select=id,title&organization_id=eq.${org}&legal_entity_id=eq.${entity}&kind=eq.financial_covenant&status=eq.active&order=id.asc&limit=30`)
  ]);
  const rows = snapshot.status === 'fulfilled' ? snapshot.value.exposures.filter((row) => row.status === 'active') : null;
  const count = (test) => (rows ? rows.filter(test).length : null);
  return {
    cdi: count((row) => row.indexer === 'cdi'), ipca: count((row) => row.indexer === 'ipca'), usd: count((row) => row.currency === 'USD'),
    covenants: covenants.status === 'fulfilled' && Array.isArray(covenants.value) ? covenants.value.map((row) => row.title).filter(Boolean) : null
  };
}

export async function handleEconomicScenarios(req, res, { resource, sub, token, session, headers, enforceRateLimit = null, fetchSgs = fetch }) {
  if (resource !== 'economic-scenarios') return false;
  if (!(req.method === 'GET' && !sub) && !(req.method === 'POST' && sub === 'compare')) throw new HttpError(405, 'Operação de cenários indisponível.', 'method_not_allowed');
  const params = query(req);
  const { org, entity } = await scopeAccess(token, params);
  const asOf = scopeFrom(params);
  if (req.method === 'GET') {
    json(res, 200, { ok: true, as_of: asOf, factors: await factors(token, org, entity, asOf) }, headers);
    return true;
  }
  const body = await readBody(req);
  if (Object.keys(body).some((key) => !['kind', 'args', 'declared'].includes(key))) throw new HttpError(400, 'Confira os campos do cenário.', 'invalid_scenario_request');
  if (!isScenarioKind(body.kind)) throw new HttpError(400, 'Tipo de cenário desconhecido.', 'invalid_scenario_kind');
  // Mesmo orçamento das etapas de investigação: as duas rotas executam os mesmos cálculos.
  if (enforceRateLimit) {
    await enforceRateLimit(req, 'finance-economic-investigation-user', 60, 600000, session.user.id);
    await enforceRateLimit(req, 'finance-economic-investigation-organization', 240, 600000, org);
  }
  const scope = { organization_id: org, legal_entity_id: entity, as_of: asOf, premises: body.declared ?? {} };
  const label = await entityLabel(token, scope);
  const result = await runInvestigationTool({ token, investigation: scope, label, tool: SCENARIO_KINDS[body.kind].tool, args: body.args, fetchSgs });
  json(res, 200, {
    ok: true, kind: body.kind, entity: label, as_of: asOf, persistence: 'not_persisted', model_used: false,
    status: result.error ? 'not_calculated' : 'calculated', reason: result.error ?? null,
    coverage: result.coverage ?? null, coverage_gaps: result.coverage_gaps ?? [], blocks: result.error ? [] : result.blocks ?? [], sources: result.sources ?? []
  }, headers);
  return true;
}
