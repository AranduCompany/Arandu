// Pagamentos de uma operação (ARA-51): o que foi lançado, quem conferiu, o que foi estornado e as parcelas vencidas que ainda
// não têm lançamento. Função pura sobre realizedPaymentsAnalysis; aqui nada é somado entre moedas nem estimado.
import { PAYMENT_COMPONENTS, realizedPaymentsAnalysis } from './realized-payments.mjs';

export const PAYMENT_SOURCES = Object.freeze({ manual: 'Lançamento manual', bank_statement: 'Extrato bancário', erp: 'ERP', bank_file: 'Arquivo do banco', confirmed_document_extraction: 'Documento confirmado', other_import: 'Outra importação' });
export const PAYMENT_FIELDS = Object.freeze([['principal_amount', 'Principal'], ['interest_amount', 'Juros'], ['monetary_correction_amount', 'Correção monetária'], ['fees_amount', 'Tarifas'], ['charges_amount', 'Encargos']]);
/** Quantos meses para trás uma parcela sem lançamento ainda é cobrada. */
export const OPEN_MONTHS = 24;

const cents = (value) => { const [whole, fraction = ''] = String(value).split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2)); };
const text = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
/** Soma exata, em centavos, do que foi informado; sem nenhum valor, nulo. */
export const informedTotal = (values) => { const known = values.filter((value) => value !== null && value !== undefined && value !== ''); return known.length ? text(known.reduce((sum, value) => sum + cents(value), 0n)) : null; };
const back = (day, months) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 - months, 1)).toISOString().slice(0, 10);

/**
 * Parcelas que já venceram e não têm lançamento, de uma ou de várias operações, da mais nova à mais antiga. `null`: não deu para conferir.
 * `due_on` é o último vencimento do mês; `principal`, a soma das parcelas dele.
 */
export function overdueInstallments({ facilities, payments = [], repayments, today, months = OPEN_MONTHS }) {
  // Estornado não é pago: o par sai da conta, e a parcela volta a esperar lançamento.
  const reversed = new Set(payments.filter((row) => row.entry_kind === 'reversal').map((row) => row.reverses_payment_id));
  const kept = payments.filter((row) => row.entry_kind !== 'reversal' && !reversed.has(row.id));
  const analysis = realizedPaymentsAnalysis({ payments: kept, facilities, repayments, from: back(today, months), to: today, asOf: today });
  if (!analysis.ok) return null;
  const version = new Map(), last = new Map();
  for (const row of repayments) version.set(row.facility_id, Math.max(version.get(row.facility_id) ?? 0, Number(row.schedule_version)));
  for (const row of repayments) {
    const key = `${row.facility_id}|${row.due_on.slice(0, 7)}`;
    if (Number(row.schedule_version) === version.get(row.facility_id) && row.due_on <= today && row.due_on > (last.get(key) ?? '')) last.set(key, row.due_on);
  }
  return analysis.reconciliation.rows.filter((row) => row.status === 'no_payment_record')
    .map((row) => ({ facility_id: row.facility_id, month: row.month, principal: row.scheduled_principal, due_on: last.get(`${row.facility_id}|${row.month}`) ?? null }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

/**
 * Parcelas do cronograma vigente que vencem na janela, da mais próxima à mais distante. A que já tem lançamento para o mesmo vencimento sai: foi paga antes.
 * `last`: é a última do cronograma. O valor é só o principal registrado; juros não entram.
 */
export function installmentsDue({ facilities, repayments, payments = [], from, until }) {
  const byId = new Map(facilities.map((row) => [row.id, row])), reversed = new Set(payments.filter((row) => row.entry_kind === 'reversal').map((row) => row.reverses_payment_id));
  const paid = new Set(payments.filter((row) => row.entry_kind !== 'reversal' && !reversed.has(row.id) && row.schedule_due_on).map((row) => `${row.facility_id}|${row.schedule_due_on}`));
  return repayments.flatMap((row) => {
    const o = byId.get(row.facility_id);
    if (!o || Number(row.schedule_version) !== Number(o.schedule_version || 0) || row.due_on < from || row.due_on > until || paid.has(`${row.facility_id}|${row.due_on}`)) return [];
    return [{ facility_id: o.id, operation: o.name, legal_entity_id: o.legal_entity_id ?? null, currency: o.currency, due_on: row.due_on, principal: row.principal_amount, last: row.due_on === o.maturity_on }];
  }).sort((a, b) => a.due_on.localeCompare(b.due_on) || a.operation.localeCompare(b.operation, 'pt-BR'));
}

/** @param {{facility:object, payments?:object[], repayments?:object[]|null, today:string}} input `repayments` nulo = cronograma não lido. */
export function paymentLedger({ facility, payments = [], repayments = [], today }) {
  const reversals = new Map(payments.filter((row) => row.entry_kind === 'reversal').map((row) => [row.reverses_payment_id, row]));
  const rows = payments.filter((row) => row.entry_kind === 'payment').map((row) => {
    const reversal = reversals.get(row.id) ?? null;
    return {
      id: row.id, competence: row.competence, paid_on: row.paid_on, currency: row.currency, schedule_due_on: row.schedule_due_on ?? null,
      amounts: Object.fromEntries(PAYMENT_FIELDS.map(([key]) => [key, row[key] ?? null])), informed_total: informedTotal(PAYMENT_FIELDS.map(([key]) => row[key])),
      state: reversal ? 'reversed' : row.verification_status, source_type: row.source_type, source_reference: row.source_reference, evidence_reference: row.evidence_reference,
      recorded_by: row.recorded_by, recorded_at: row.recorded_at, verified_by: row.verified_by ?? null, verified_at: row.verified_at ?? null, verification_reason: row.verification_reason ?? null,
      reversal: reversal ? { reason: reversal.evidence_reference, recorded_by: reversal.recorded_by, recorded_at: reversal.recorded_at } : null
    };
  }).sort((a, b) => b.paid_on.localeCompare(a.paid_on) || String(b.recorded_at).localeCompare(String(a.recorded_at)));
  const open = repayments === null ? null : overdueInstallments({ facilities: [facility], payments, repayments, today })?.map(({ facility_id: _operation, ...row }) => row) ?? null;
  const live = rows.filter((row) => ['verified', 'unverified'].includes(row.state));
  return { facility: { id: facility.id, name: facility.name, currency: facility.currency, active: facility.status === 'active' }, rows, open,
    counts: { live: live.length, unverified: live.filter((row) => row.state === 'unverified').length }, components: PAYMENT_COMPONENTS.length };
}
