import { moneyText } from './display-text.mjs';
import { informedTotal, PAYMENT_FIELDS } from './payment-ledger.mjs';
import { realizedPaymentsAnalysis } from './realized-payments.mjs';

// Conferência de pagamentos lançados por outra pessoa (ARA-34). Aqui se lê o que espera conferência e o que os registros dizem de cada
// lançamento; quem compara com o comprovante e responde é a pessoa. Quem lançou não confere o próprio lançamento: o banco repete a regra.
const AMOUNTS = PAYMENT_FIELDS.map(([key]) => key);
/** Cada linha de uma planilha tem a própria referência, mas o arquivo a abrir é um só. */
const SHEET_LINE = /, linha (\d+)(?: \(\d+\))?$/;
const days = (count) => `${count} ${count === 1 ? 'dia' : 'dias'}`;

function scheduleNote(row, currency) {
  if (!row) return null;
  const gap = row.difference && moneyText(String(row.difference).replace('-', ''), currency);
  return {
    matched: { tone: 'ok', text: 'Principal do mês igual ao cronograma.' },
    matched_paid_late: { tone: 'ok', text: `Principal do mês igual ao cronograma, pago ${days(row.days_late)} depois do vencimento.` },
    below_schedule: { tone: 'warn', text: `Principal do mês ${gap} abaixo do cronograma.` },
    above_schedule: { tone: 'warn', text: `Principal do mês ${gap} acima do cronograma.` },
    principal_without_schedule: { tone: 'info', text: 'Não há parcela deste mês no cronograma.' },
    principal_not_informed: { tone: 'warn', text: 'Principal não informado: a parcela do mês segue sem conferência.' }
  }[row.status] ?? null;
}

/**
 * O mesmo, resumido por operação, para quem só precisa saber que há algo a fazer (fila da Central): parcelas vencidas sem lançamento e
 * pagamentos à espera da conferência desta pessoa. Fonte nula volta nula: leitura que falhou não é "nada pendente".
 */
export function pendingPayments({ facilities, installments, review }) {
  const byId = new Map(facilities.map((row) => [row.id, row]));
  const count = (rows, more) => {
    const found = new Map();
    for (const row of rows.filter((one) => byId.has(one.facility_id))) {
      const { name, legal_entity_id: entity } = byId.get(row.facility_id), own = found.get(row.facility_id) ?? { facility_id: row.facility_id, operation: name, legal_entity_id: entity ?? null, count: 0 };
      own.count += 1; more?.(own, row); found.set(row.facility_id, own);
    }
    return [...found.values()];
  };
  return {
    missing: installments && count(installments, (own, row) => { if (row.due_on && !(own.since <= row.due_on)) own.since = row.due_on; }).sort((a, b) => String(a.since).localeCompare(String(b.since)) || a.operation.localeCompare(b.operation, 'pt-BR')),
    review: review && count(review.groups.flatMap((group) => group.rows)).sort((a, b) => b.count - a.count || a.operation.localeCompare(b.operation, 'pt-BR'))
  };
}

/**
 * O que espera a conferência desta pessoa, agrupado pela fonte que ela vai abrir, da mais antiga à mais nova.
 * @param {{ facilities: object[], payments: object[], repayments: object[]|null, viewer: string, today: string }} input
 *   `payments`: todos os lançamentos e estornos das operações que têm algo sem conferência. `repayments` nulo: cronograma não lido.
 * @returns {{ groups: object[], own: {facility_id:string}[], schedule_read: boolean }} `own`: lançados por quem está lendo, que ficam com outra pessoa.
 */
export function paymentsToReview({ facilities, payments, repayments, viewer, today }) {
  const byId = new Map(facilities.map((row) => [row.id, row]));
  const reversed = new Set(payments.filter((row) => row.entry_kind === 'reversal').map((row) => row.reverses_payment_id));
  const live = payments.filter((row) => row.entry_kind === 'payment' && row.verification_status !== 'rejected' && !reversed.has(row.id) && byId.has(row.facility_id));
  const waiting = live.filter((row) => row.verification_status === 'unverified'), mine = waiting.filter((row) => row.recorded_by !== viewer);
  const from = waiting.map((row) => row.competence).sort()[0];
  const analysis = repayments && from ? realizedPaymentsAnalysis({ payments: live, facilities, repayments, from, to: today, asOf: today }) : null;
  const months = new Map((analysis?.ok ? analysis.reconciliation.rows : []).map((row) => [`${row.facility_id}|${row.month}`, row]));
  const total = (row) => informedTotal(AMOUNTS.map((key) => row[key] ?? null));
  const seen = new Map();
  for (const row of live) { const key = [row.facility_id, row.paid_on, total(row)].join('|'); seen.set(key, (seen.get(key) ?? 0) + 1); }
  const groups = new Map();
  for (const row of mine) {
    const line = SHEET_LINE.exec(row.source_reference ?? '')?.[1] ?? null, reference = String(row.source_reference ?? '').replace(SHEET_LINE, ''), key = [row.source_type, reference, row.recorded_by].join('|');
    const group = groups.get(key) ?? { source_type: row.source_type, reference, recorded_by: row.recorded_by, recorded_at: row.recorded_at, rows: [] };
    if (String(row.recorded_at) > String(group.recorded_at)) group.recorded_at = row.recorded_at;
    group.rows.push({ id: row.id, facility_id: row.facility_id, competence: row.competence, paid_on: row.paid_on, currency: row.currency, line, amounts: Object.fromEntries(AMOUNTS.map((name) => [name, row[name] ?? null])), total: total(row),
      // Na planilha sem coluna de comprovante, ele repete a referência: dizer duas vezes não ajuda a achar.
      evidence: row.evidence_reference === row.source_reference ? null : row.evidence_reference,
      notes: [scheduleNote(months.get(`${row.facility_id}|${row.competence.slice(0, 7)}`), row.currency), (row.interest_amount ?? null) === null ? { tone: 'warn', text: 'Juros não informados.' } : null,
        seen.get([row.facility_id, row.paid_on, total(row)].join('|')) > 1 ? { tone: 'warn', text: 'Há outro pagamento de mesmo valor nesta data. Confira se não entrou duas vezes.' } : null].filter(Boolean) });
    groups.set(key, group);
  }
  for (const group of groups.values()) group.rows.sort((a, b) => a.paid_on.localeCompare(b.paid_on) || String(byId.get(a.facility_id).name).localeCompare(String(byId.get(b.facility_id).name), 'pt-BR'));
  return { groups: [...groups.values()].sort((a, b) => String(a.recorded_at).localeCompare(String(b.recorded_at))), own: waiting.filter((row) => row.recorded_by === viewer).map((row) => ({ facility_id: row.facility_id })), schedule_read: repayments !== null };
}
