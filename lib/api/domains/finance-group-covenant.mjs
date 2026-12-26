import { completeRows } from './finance-economic-twin.mjs';
import { runInvestigationTool } from './finance-economic-investigations.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { entityLabel } from '../../finance/entities.mjs';
import { covenantFactorKey, groupCovenantFactors } from '../../finance/covenant-scenario-factors.mjs';

// Covenant do grupo num cenário combinado (ARA-51, ARA-58): o motor do fator roda também nas outras empresas que têm operação
// ligada a ele, com as mesmas hipóteses, e as variações se somam no denominador declarado.
//
// O mesmo vale para a cláusula de uma empresa com unidades (filiais): a dívida da unidade é da empresa, e entra só com a empresa e
// as unidades dela.
//
// Só leitura, sob o acesso da pessoa: cláusula do grupo só é lida por quem acessa todas as empresas, e o acesso à empresa vale para
// as unidades. O resultado não é gravado. A evidência de uma investigação é da empresa dela e pode ser lida por quem não acessa as outras.
export const GROUP_COMPANY_LIMIT = 12;
const AT_ONCE = 4;
const FACTORS = Object.freeze({
  fx: { step: 'fx', filter: 'currency=eq.USD', args: (args) => args },
  cdi: { step: 'rates', filter: 'indexer=eq.cdi&currency=eq.BRL',
    args: (args) => ({ scenarios: args.scenarios.map(({ label, shock_pp, cdi_pct }) => ({ label, ...(shock_pp === undefined ? {} : { shock_pp }), ...(cdi_pct === undefined ? {} : { cdi_pct }) })) }) }
});

const entitiesOf = (token, org) => completeRows(token, `fin_legal_entities?select=id,legal_name,short_name,parent_id&organization_id=eq.${org}&order=legal_name.asc&limit=200`, 200);
const activeIn = (token, org, filter) => completeRows(token, `fin_facilities?select=id,legal_entity_id&organization_id=eq.${org}&status=eq.active&${filter}&order=id.asc&limit=1000`, 1000);

/**
 * Operações ativas em CDI e em dólar fora desta empresa que entram num covenant que ela lê: as das outras empresas, se há cláusula
 * do grupo, e as das unidades dela, se há cláusula da própria empresa.
 * @param {{group:boolean, own:boolean}} clauses
 * @returns {Promise<{group:{cdi:number,usd:number}|null, units:{cdi:number,usd:number}|null}>}
 */
export async function otherCompanies(token, org, entity, { group, own }) {
  const units = own ? new Set((await entitiesOf(token, org)).filter((row) => row.parent_id === entity).map((row) => row.id)) : new Set();
  if (!group && !units.size) return { group: null, units: null };
  const [cdi, usd] = await Promise.all([activeIn(token, org, FACTORS.cdi.filter), activeIn(token, org, FACTORS.fx.filter)]);
  const count = (test) => ({ cdi: cdi.filter(test).length, usd: usd.filter(test).length });
  return { group: group ? count((row) => row.legal_entity_id !== entity) : null, units: units.size ? count((row) => units.has(row.legal_entity_id)) : null };
}

/**
 * @param {{token:string, scope:object, plan:object, dataOf:(step:string) => object|null, spend:(units:number) => Promise<void>, fetchSgs?:Function}} input
 * @returns {Promise<object|null>} saída de `groupCovenantFactors` com `reach` ('group' ou 'units'); null quando não se aplica ou a
 *   leitura falhou, e aí vale a conta desta empresa, que já sai como parcial; `{ ok: false, reason }` quando nenhuma operação pôde ser contada.
 */
export async function groupCovenant({ token, scope, plan, dataOf, spend, fetchSgs = fetch }) {
  const ebitda = dataOf('ebitda'), factor = ebitda ? covenantFactorKey(ebitda) : null, source = FACTORS[factor];
  const call = plan.calls.find((item) => item.step === source?.step);
  const given = (...keys) => plan.calls.some((item) => item.step === 'rates' && item.args.scenarios.some((row) => keys.some((key) => row[key] !== undefined)));
  const varied = { fx: plan.calls.some((item) => item.step === 'fx'), cdi: given('shock_pp', 'cdi_pct'), ipca: given('ipca_annual_pct') };
  // Num corte passado não é possível provar quais operações cada empresa tinha.
  if (!call || !varied[factor] || factor === 'cdi' && !plan.covenant_months || scope.as_of < todayUtc()) return null;
  try {
    const org = scope.organization_id, own = String(scope.legal_entity_id).toLowerCase();
    const whole = ebitda.covenant.group_level === true, all = await entitiesOf(token, org);
    // Cláusula da própria empresa: entram ela e as unidades dela. Sem unidade com operação ligada ao fator, a conta dela já basta.
    const entities = whole ? all : all.filter((row) => row.id === own || row.parent_id === own);
    if (!whole && entities.length < 2) return null;
    const within = new Set(entities.map((row) => row.id));
    const facilities = (await activeIn(token, org, source.filter)).filter((row) => whole || within.has(row.legal_entity_id));
    if (!whole && facilities.every((row) => row.legal_entity_id === own)) return null;
    const count = new Map();
    for (const row of facilities) count.set(row.legal_entity_id, (count.get(row.legal_entity_id) ?? 0) + 1);
    const byId = new Map(all.map((row) => [row.id, row]));
    // A empresa da tela vem primeiro; as outras, por nome.
    const companies = entities.filter((row) => count.has(row.id)).sort((a, b) => (b.id === own) - (a.id === own)), others = companies.filter((row) => row.id !== own).slice(0, GROUP_COMPANY_LIMIT);
    await spend(others.length);
    // Premissas são declaradas por operação da empresa da tela: nas outras vale só o que o contrato registra.
    const data = new Map([[own, dataOf(call.step)]]), unread = new Map();
    for (let i = 0; i < others.length; i += AT_ONCE) {
      await Promise.all(others.slice(i, i + AT_ONCE).map(async (row) => {
        const result = await runInvestigationTool({ token, investigation: { ...scope, legal_entity_id: row.id, premises: {} }, label: entityLabel(row, byId), tool: call.tool, args: source.args(call.args), fetchSgs }).catch(() => null);
        data.set(row.id, result && !result.error && result.coverage !== 'none_registered' ? result.data : null);
        if (result?.error === 'fx_rate_unavailable') unread.set(row.id, 'fx_base_unread');
      }));
    }
    const read = companies.filter((row) => data.has(row.id));
    const parts = read.map((row) => ({ id: row.id, name: entityLabel(row, byId), operations: count.get(row.id), [call.step]: data.get(row.id), reason: unread.get(row.id) }));
    // Operação sem empresa definida, ou de empresa além do limite, falta na conta.
    const missing = facilities.length - parts.reduce((total, part) => total + part.operations, 0);
    const summed = groupCovenantFactors({ shocks: plan.ebitda_shocks, ebitda, months: plan.covenant_months ?? null, varied, parts, missing });
    return summed?.ok ? { ...summed, reach: whole ? 'group' : 'units' } : summed;
  } catch {
    return null;
  }
}
