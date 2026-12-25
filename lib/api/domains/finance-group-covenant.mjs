import { completeRows } from './finance-economic-twin.mjs';
import { runInvestigationTool } from './finance-economic-investigations.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { entityLabel } from '../../finance/entities.mjs';
import { covenantFactorKey, groupCovenantFactors } from '../../finance/covenant-scenario-factors.mjs';

// Covenant do grupo num cenário combinado (ARA-51, ARA-58): o motor do fator roda também nas outras empresas que têm operação
// ligada a ele, com as mesmas hipóteses, e as variações se somam no denominador declarado.
//
// Só leitura, sob o acesso da pessoa: cláusula do grupo só é lida por quem acessa todas as empresas. O resultado não é gravado.
// A evidência de uma investigação é da empresa dela e pode ser lida por quem não acessa as outras.
export const GROUP_COMPANY_LIMIT = 12;
const AT_ONCE = 4;
const FACTORS = Object.freeze({
  fx: { step: 'fx', filter: 'currency=eq.USD', args: (args) => args },
  cdi: { step: 'rates', filter: 'indexer=eq.cdi&currency=eq.BRL',
    args: (args) => ({ scenarios: args.scenarios.map(({ label, shock_pp, cdi_pct }) => ({ label, ...(shock_pp === undefined ? {} : { shock_pp }), ...(cdi_pct === undefined ? {} : { cdi_pct }) })) }) }
});

/** Operações ativas em CDI e em dólar das outras empresas do grupo que a pessoa acessa. */
export async function otherCompanies(token, org, entity) {
  const read = async ({ filter }) => (await completeRows(token, `fin_facilities?select=id,legal_entity_id&organization_id=eq.${org}&status=eq.active&${filter}&order=id.asc&limit=1000`, 1000)).filter((row) => row.legal_entity_id !== entity).length;
  const [cdi, usd] = await Promise.all([read(FACTORS.cdi), read(FACTORS.fx)]);
  return { cdi, usd };
}

/**
 * @param {{token:string, scope:object, plan:object, dataOf:(step:string) => object|null, spend:(units:number) => Promise<void>, fetchSgs?:Function}} input
 * @returns {Promise<object|null>} saída de `groupCovenantFactors`; null quando não se aplica ou a leitura do grupo falhou, e aí
 *   vale a conta desta empresa, que já sai como parcial.
 */
export async function groupCovenant({ token, scope, plan, dataOf, spend, fetchSgs = fetch }) {
  const ebitda = dataOf('ebitda'), factor = ebitda ? covenantFactorKey(ebitda) : null, source = FACTORS[factor];
  const call = plan.calls.find((item) => item.step === source?.step);
  const given = (...keys) => plan.calls.some((item) => item.step === 'rates' && item.args.scenarios.some((row) => keys.some((key) => row[key] !== undefined)));
  const varied = { fx: plan.calls.some((item) => item.step === 'fx'), cdi: given('shock_pp', 'cdi_pct'), ipca: given('ipca_annual_pct') };
  // Num corte passado não é possível provar quais operações cada empresa tinha.
  if (!call || !varied[factor] || ebitda.covenant.group_level !== true || factor === 'cdi' && !plan.covenant_months || scope.as_of < todayUtc()) return null;
  try {
    const org = scope.organization_id, own = String(scope.legal_entity_id).toLowerCase();
    const [facilities, entities] = await Promise.all([
      completeRows(token, `fin_facilities?select=id,legal_entity_id&organization_id=eq.${org}&status=eq.active&${source.filter}&order=id.asc&limit=1000`, 1000),
      completeRows(token, `fin_legal_entities?select=id,legal_name,short_name,parent_id&organization_id=eq.${org}&order=legal_name.asc&limit=200`, 200)
    ]);
    const count = new Map();
    for (const row of facilities) count.set(row.legal_entity_id, (count.get(row.legal_entity_id) ?? 0) + 1);
    const byId = new Map(entities.map((row) => [row.id, row]));
    // A empresa da tela vem primeiro; as outras, por nome.
    const companies = entities.filter((row) => count.has(row.id)).sort((a, b) => (b.id === own) - (a.id === own)), others = companies.filter((row) => row.id !== own).slice(0, GROUP_COMPANY_LIMIT);
    await spend(others.length);
    // Premissas são declaradas por operação da empresa da tela: nas outras vale só o que o contrato registra.
    const data = new Map([[own, dataOf(call.step)]]);
    for (let i = 0; i < others.length; i += AT_ONCE) {
      await Promise.all(others.slice(i, i + AT_ONCE).map(async (row) => {
        const result = await runInvestigationTool({ token, investigation: { ...scope, legal_entity_id: row.id, premises: {} }, label: entityLabel(row, byId), tool: call.tool, args: source.args(call.args), fetchSgs }).catch(() => null);
        data.set(row.id, result && !result.error && result.coverage !== 'none_registered' ? result.data : null);
      }));
    }
    const read = companies.filter((row) => data.has(row.id));
    const parts = read.map((row) => ({ id: row.id, name: entityLabel(row, byId), operations: count.get(row.id), [call.step]: data.get(row.id) }));
    // Operação sem empresa definida, ou de empresa além do limite, falta na conta.
    const missing = facilities.length - parts.reduce((total, part) => total + part.operations, 0);
    return groupCovenantFactors({ shocks: plan.ebitda_shocks, ebitda, months: plan.covenant_months ?? null, varied, parts, missing });
  } catch {
    return null;
  }
}
