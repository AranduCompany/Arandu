import { HttpError } from '../../api-core.mjs';
import { explicitMonthlySchedule } from '../../finance/economic-twin.mjs';
import { registeredTerms } from '../../finance/contract-terms.mjs';
import { pagedRows } from './finance-paged-rows.mjs';

// O que o contrato de cada operação declara sobre as parcelas (ARA-34): a amortização e se o pagamento é mensal, lido pela mesma regra
// do Twin. Só leitura, sob o JWT da pessoa. Contrato usado por mais de uma operação fica de fora: não há como saber de qual delas é a condição.
const LIMIT = 5000;

async function all(token, path) {
  const { rows, complete } = await pagedRows(token, `${path}&limit=${LIMIT}`, LIMIT);
  if (!rows || !complete) throw new HttpError(503, 'Os contratos não puderam ser lidos por inteiro. Tente de novo.', 'contract_terms_unavailable');
  return rows;
}

/** @returns {Promise<{facility_id:string, contract_id:string, contract_version:number, monthly:boolean, amortization:string|null}[]>} */
export async function readContractPayments(token, org, contractId = null) {
  const mine = `&organization_id=eq.${org}`, one = contractId ? `&contract_id=eq.${contractId}` : '', today = new Date().toISOString().slice(0, 10);
  const [facilities, versions] = await Promise.all([
    all(token, `fin_facilities?select=id,contract_id${mine}&status=eq.active${one || '&contract_id=not.is.null'}&order=id.asc`),
    all(token, `fin_contract_versions?select=contract_id,version,effective_from,amortization:terms->>amortization,payment_schedule:terms->>payment_schedule${mine}${one}&order=contract_id.asc,version.asc`)
  ]);
  const byContract = new Map(), uses = new Map();
  for (const row of versions) byContract.set(row.contract_id, [...(byContract.get(row.contract_id) ?? []), row]);
  for (const row of facilities) uses.set(row.contract_id, (uses.get(row.contract_id) ?? 0) + 1);
  return facilities.flatMap(({ id, contract_id }) => {
    const version = uses.get(contract_id) === 1 ? registeredTerms(byContract.get(contract_id), today) : null;
    return version ? [{ facility_id: id, contract_id, contract_version: version.version, monthly: explicitMonthlySchedule(version.payment_schedule), amortization: version.amortization ?? null }] : [];
  });
}
