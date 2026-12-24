// Cronograma de principal declarado das operações, com o saldo conhecido no corte. Leitura única do agente e dos acontecimentos.
import { declaredDebtSchedule } from '../../finance/debt-intelligence.mjs';
import { completeRows } from './finance-economic-twin.mjs';

export async function readDeclaredProfile(token, { organizationId, entityId, asOf }, active) {
  const ids = active.map((f) => f.id).join(',');
  const [versions, balances, repayments] = await Promise.all([
    completeRows(token, `fin_facilities?select=id,schedule_version&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&id=in.(${ids})&limit=500`, 500),
    completeRows(token, `fin_facility_balances?select=facility_id,as_of,recorded_at,outstanding_amount::text&organization_id=eq.${organizationId}&facility_id=in.(${ids})&as_of=lte.${asOf}&recorded_at=lte.${asOf}T23:59:59.999Z&order=as_of.desc&limit=5000`, 5000),
    completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text&organization_id=eq.${organizationId}&facility_id=in.(${ids})&recorded_at=lte.${asOf}T23:59:59.999Z&order=due_on.asc&limit=20000`, 20000)
  ]);
  const versionOf = new Map((versions || []).map((r) => [r.id, r.schedule_version || 0]));
  const profile = declaredDebtSchedule({ facilities: active.map((f) => ({ ...f, schedule_version: versionOf.get(f.id) ?? 0 })), balances: balances || [], repayments: repayments || [], today: asOf });
  const principalByInstallment = new Map(repayments.map((row) => [JSON.stringify([row.facility_id, row.schedule_version, row.due_on]), row.principal_amount]));
  for (const item of profile.items) {
    item.schedule_version = versionOf.get(item.facility_id) ?? null;
    for (const installment of item.cashflows) {
      const key = JSON.stringify([item.facility_id, item.schedule_version, installment.due_on]);
      installment.recorded_principal = principalByInstallment.get(key);
    }
  }
  return profile;
}
