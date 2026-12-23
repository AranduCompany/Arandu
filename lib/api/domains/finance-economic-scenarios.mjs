import { HttpError, json, readBody } from '../../api-core.mjs';
import { query, rest } from './finance-core.mjs';
import { loadSnapshot, scopeAccess, scopeFrom } from './finance-economic-twin.mjs';
import { entityLabel, runInvestigationTool } from './finance-economic-investigations.mjs';
import { SCENARIO_KINDS, isScenarioKind } from '../../finance/economic-scenario-kinds.mjs';
import { combinedCalls, combinedShapeValid, combinedSummary } from '../../finance/economic-combined-scenario.mjs';

// Cenários determinísticos da página Cenários (ARA-51), sem modelo de IA. Cada comparação executa a MESMA ferramenta das
// investigações, com a mesma validação e o acesso do usuário (RLS): dois caminhos, um cálculo. Nada é gravado aqui; guardar
// é uma ação separada, pela investigação, que refaz a conta no servidor.
//
// GET  /api/finance/economic-scenarios?organization_id&legal_entity_id&as_of            o que está registrado para cada fator
// POST /api/finance/economic-scenarios/compare?organization_id&legal_entity_id&as_of    { kind, args, declared }
// POST /api/finance/economic-scenarios/combined?organization_id&legal_entity_id&as_of   { scenario, declared }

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

// Cenário combinado: cada fator roda no motor dele, com os mesmos argumentos que a investigação grava. Um fator sem dado
// não impede os outros; ele volta com o motivo e fica fora do quadro.
async function combined({ token, scope, input, spend, fetchSgs }) {
  if (!combinedShapeValid(input)) throw new HttpError(400, 'Confira os campos do cenário combinado.', 'invalid_scenario_request');
  const plan = combinedCalls(input);
  if (plan.errors) throw new HttpError(400, plan.errors.join(' '), 'invalid_combined_scenario');
  await spend(plan.calls.length);
  const label = await entityLabel(token, scope);
  const outcomes = await Promise.all(plan.calls.map(async (call) => {
    try {
      const result = await runInvestigationTool({ token, investigation: scope, label, tool: call.tool, args: call.args, fetchSgs });
      // O motor de câmbio devolve um quadro vazio quando não há dólar registrado: aqui isso é ausência, não resultado.
      return call.step === 'fx' && result.coverage === 'none_registered' ? { error: 'no_fx_exposure', coverage: result.coverage, coverage_gaps: result.coverage_gaps } : result;
    } catch (error) {
      // Pedido inválido ou acesso negado continua sendo erro do pedido; fonte fora do ar é falta de dado deste fator.
      if (error instanceof HttpError && error.status < 500) throw error;
      return { error: 'source_unavailable' };
    }
  }));
  const steps = plan.calls.map(({ step, tool, args }, index) => {
    const result = outcomes[index];
    return { step, tool, args, status: result.error ? 'not_calculated' : 'calculated', reason: result.error ?? null, coverage: result.coverage ?? null,
      coverage_gaps: result.coverage_gaps ?? [], blocks: result.error ? [] : result.blocks ?? [], sources: result.sources ?? [] };
  });
  const dataOf = (step) => { const index = plan.calls.findIndex((call) => call.step === step); return index >= 0 && !outcomes[index].error ? outcomes[index].data : null; };
  return {
    ok: true, kind: 'combined', entity: label, as_of: scope.as_of, persistence: 'not_persisted', model_used: false,
    status: steps.some((step) => step.status === 'calculated') ? 'calculated' : 'not_calculated',
    summary: combinedSummary(plan, { rates: dataOf('rates'), fx: dataOf('fx'), ebitda: dataOf('ebitda') }), steps
  };
}

export async function handleEconomicScenarios(req, res, { resource, sub, token, session, headers, enforceRateLimit = null, fetchSgs = fetch }) {
  if (resource !== 'economic-scenarios') return false;
  if (!(req.method === 'GET' && !sub) && !(req.method === 'POST' && ['compare', 'combined'].includes(sub))) throw new HttpError(405, 'Operação de cenários indisponível.', 'method_not_allowed');
  const params = query(req);
  const { org, entity } = await scopeAccess(token, params);
  const asOf = scopeFrom(params);
  if (req.method === 'GET') {
    json(res, 200, { ok: true, as_of: asOf, factors: await factors(token, org, entity, asOf) }, headers);
    return true;
  }
  const body = await readBody(req);
  const fields = sub === 'combined' ? ['scenario', 'declared'] : ['kind', 'args', 'declared'];
  if (Object.keys(body).some((key) => !fields.includes(key))) throw new HttpError(400, 'Confira os campos do cenário.', 'invalid_scenario_request');
  const scope = { organization_id: org, legal_entity_id: entity, as_of: asOf, premises: body.declared ?? {} };
  // Mesmo orçamento das etapas de investigação, uma unidade por motor: as rotas executam os mesmos cálculos.
  const spend = async (units) => {
    for (let i = 0; enforceRateLimit && i < units; i += 1) {
      await enforceRateLimit(req, 'finance-economic-investigation-user', 60, 600000, session.user.id);
      await enforceRateLimit(req, 'finance-economic-investigation-organization', 240, 600000, org);
    }
  };
  if (sub === 'combined') {
    json(res, 200, await combined({ token, scope, input: body.scenario, spend, fetchSgs }), headers);
    return true;
  }
  if (!isScenarioKind(body.kind)) throw new HttpError(400, 'Tipo de cenário desconhecido.', 'invalid_scenario_kind');
  await spend(1);
  const label = await entityLabel(token, scope);
  const result = await runInvestigationTool({ token, investigation: scope, label, tool: SCENARIO_KINDS[body.kind].tool, args: body.args, fetchSgs });
  json(res, 200, {
    ok: true, kind: body.kind, entity: label, as_of: asOf, persistence: 'not_persisted', model_used: false,
    status: result.error ? 'not_calculated' : 'calculated', reason: result.error ?? null,
    coverage: result.coverage ?? null, coverage_gaps: result.coverage_gaps ?? [], blocks: result.error ? [] : result.blocks ?? [], sources: result.sources ?? []
  }, headers);
  return true;
}
