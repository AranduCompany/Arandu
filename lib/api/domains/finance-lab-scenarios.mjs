import { HttpError, json, readBody } from '../../api-core.mjs';
import { adminSupabaseRpc } from '../../supabase.mjs';
import { createStructuredScenario } from '../../finance/structured-scenario.mjs';
import { memberOrganization, query, requireUuid, rest, upstream } from './finance-core.mjs';

const operations = new Set(['create', 'revise', 'duplicate', 'archive']);
const invalid = message => new HttpError(400, message, 'invalid_lab_scenario');

export async function handleFinanceLabScenarios(req, res, { resource, sub, token, session, headers }) {
  if (resource !== 'lab-scenarios') return false;

  if (req.method === 'GET' && (!sub || sub === 'versions')) {
    const params = query(req);
    const org = requireUuid(params.get('organization_id'), 'organization_id');
    await memberOrganization(token, org, ['BUYER']);
    const collection = sub
      ? `fin_lab_scenario_versions?scenario_id=eq.${requireUuid(params.get('id'), 'id')}&order=version.desc`
      : 'fin_lab_scenarios?order=created_at.desc,id.desc';
    const rows = await rest(token, `${collection}&organization_id=eq.${org}&limit=101`);
    if (rows.length > 100) throw new HttpError(422, 'A consulta excedeu o limite de 100 registros.', 'lab_coverage_limit');
    json(res, 200, { ok: true, rows }, headers);
    return true;
  }

  if (req.method !== 'POST' || !operations.has(sub)) return false;
  const body = await readBody(req);
  const org = requireUuid(body.organization_id, 'organization_id');
  await memberOrganization(token, org, ['BUYER']);
  const existing = sub === 'revise' || sub === 'archive';
  if (existing && (!Number.isSafeInteger(body.expected_version) || body.expected_version < 1)) {
    throw invalid('Informe a versão atualmente aberta.');
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (sub !== 'archive' && (name.length < 1 || name.length > 80)) throw invalid('Informe um nome de até 80 caracteres.');
  let version;
  if (sub === 'create' || sub === 'revise') {
    try {
      version = createStructuredScenario({ name, input: body.input, assumptions: body.assumptions }).versions[0];
    } catch (error) {
      throw invalid(error.message);
    }
  }

  const saved = await upstream(adminSupabaseRpc('fin_lab_scenario_command', {
    p_actor: session.user.id,
    p_org: org,
    p_id: existing ? requireUuid(body.id, 'id') : null,
    p_expected: existing ? body.expected_version : null,
    p_operation: sub,
    p_name: name,
    p_assumptions: version?.assumptions ?? null,
    p_inputs: version?.input ?? null,
    p_source_version: sub === 'duplicate' ? requireUuid(body.source_version_id, 'source_version_id') : null
  }));
  json(res, sub === 'create' || sub === 'duplicate' ? 201 : 200, { ok: true, ...saved }, headers);
  return true;
}
