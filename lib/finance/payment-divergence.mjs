// Investigação de divergências entre pagamentos realizados e cronograma declarado (ARA-52).
//
// Consome as linhas de conciliação de `realizedPaymentsAnalysis` (não cria outro ledger) e as classifica
// em três categorias, sem nunca concluir cobrança indevida, inadimplência ou má-fé:
//   * confirmed_difference — diferença numérica entre principal pago e parcela declarada, com TODOS os
//     lançamentos do mês verificados por outra pessoa. "Confirmada" vale para a diferença aritmética entre
//     dois registros, não para a causa.
//   * explainable_difference — a diferença se explica por fatos já registrados: pagamento com atraso de
//     mesmo valor, ou deslocamento entre meses (abaixo num mês e acima no seguinte, mesma operação e moeda,
//     soma líquida zero no par).
//   * insufficient_data — ausência de pagamento lançado, principal não informado, lançamento ainda não
//     verificado, pagamento sem parcela, moeda divergente. Não é inadimplência.
// Linhas conciliadas (`matched`) e parcelas ainda não vencidas não são divergência.
// A versão segue a da comparação lida: na v2, pagamento desfeito e seu estorno não contam, e um mês corrigido por estorno pode ser
// confirmado; na v1, o estorno sem conferência deixava esse mês em insufficient_data para sempre. Uma missão gravada com a v1 continua relida com ela.
import { createHash } from 'node:crypto';

/**
 * Referência opaca e estável da operação: permite distinguir operações homônimas entre leituras sem expor o id interno.
 * É resumo unidirecional do id (não reversível, sem significado fora do Arandu) e não é um identificador de acesso.
 */
export const operationRef = (facilityId) => `op_${createHash('sha256').update(`arandu.operation-ref.v1|${facilityId}`).digest('hex').slice(0, 20)}`;

export const PAYMENT_DIVERGENCE_METHODOLOGY = 'payment-divergence-v2';
/** Versões que um plano ou acompanhamento aceita como evidência. */
export const PAYMENT_DIVERGENCE_VERSIONS = Object.freeze(['payment-divergence-v1', PAYMENT_DIVERGENCE_METHODOLOGY]);

const cents = (t) => { if (t === null || t === undefined) return null; const neg = t.startsWith('-'); const [w, f] = (neg ? t.slice(1) : t).split('.'); const v = BigInt(w) * 100n + BigInt(f); return neg ? -v : v; };
const money = (v) => `${v < 0n ? '-' : ''}${(v < 0n ? -v : v) / 100n}.${String((v < 0n ? -v : v) % 100n).padStart(2, '0')}`;
const nextMonth = (m) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo, 1)); return d.toISOString().slice(0, 7); };
const REVERSED = 'O pagamento lançado foi estornado e não há outro no lugar; ausência de registro não prova inadimplência.';
const REASON = {
  no_payment_record: 'Parcela vencida sem pagamento lançado; ausência de registro não prova inadimplência.',
  principal_not_informed: 'Há pagamento no mês, mas sem o componente principal informado.',
  principal_without_schedule: 'Principal pago sem parcela declarada no mês; pode ser amortização extraordinária ou cronograma não registrado.',
  currency_mismatch: 'Moeda do pagamento difere da operação; sem comparação.'
};

/** @param analysis resultado de `realizedPaymentsAnalysis`: a versão dele decide a desta leitura. */
export function investigatePaymentDivergences({ reconciliation, methodology } = {}) {
  const rows = reconciliation?.rows;
  if (!Array.isArray(rows)) return { ok: false, reason: 'invalid_reconciliation' };
  const key = (r) => `${r.facility_id ?? r.operation}|${r.currency}`;
  const diffRows = rows.filter((r) => ['below_schedule', 'above_schedule'].includes(r.status));
  const index = new Map(diffRows.map((r) => [`${key(r)}|${r.month}`, r]));
  const offset = new Set();
  for (const r of diffRows) {
    const next = index.get(`${key(r)}|${nextMonth(r.month)}`);
    if (next && cents(r.difference) + cents(next.difference) === 0n && r.status !== next.status) { offset.add(`${key(r)}|${r.month}`); offset.add(`${key(next)}|${next.month}`); }
  }
  const items = [];
  let matched = 0, notDue = 0;
  for (const r of rows) {
    if (r.status === 'matched') { matched += 1; continue; }
    if (r.status === 'not_yet_due') { notDue += 1; continue; }
    const base = { ...(r.facility_id ? { operation_ref: operationRef(r.facility_id) } : {}), operation: r.operation, institution: r.institution, currency: r.currency, month: r.month, status: r.status, scheduled_principal: r.scheduled_principal, realized_principal: r.realized_principal };
    if (r.status === 'matched_paid_late') { items.push({ ...base, category: 'explainable_difference', explanation: `Principal igual ao cronograma, pago ${r.days_late} dia(s) após o vencimento declarado.`, days_late: r.days_late }); continue; }
    if (r.status === 'below_schedule' || r.status === 'above_schedule') {
      if (offset.has(`${key(r)}|${r.month}`)) { items.push({ ...base, category: 'explainable_difference', difference: r.difference, explanation: 'A diferença se compensa com o mês vizinho (deslocamento entre competências); soma líquida zero no par.' }); continue; }
      if (r.unverified_entries > 0) { items.push({ ...base, category: 'insufficient_data', difference: r.difference, reason: 'Há lançamento do mês ainda sem verificação por outra pessoa; a diferença não está confirmada.' }); continue; }
      items.push({ ...base, category: 'confirmed_difference', difference: r.difference,
        note: 'Diferença aritmética entre lançamentos verificados e a parcela declarada. A causa não está nos dados: pode ser atraso, alteração contratual, amortização extraordinária ou cronograma desatualizado; não é, por si, cobrança indevida.',
        evidence_needed: ['aditivo ou notificação do credor', 'extrato da operação', 'cronograma vigente'] });
      continue;
    }
    items.push({ ...base, category: 'insufficient_data', reason: (r.status === 'no_payment_record' && r.reversed_entries ? REVERSED : REASON[r.status]) ?? 'Dados insuficientes para classificar.' });
  }
  const counts = { confirmed_difference: 0, explainable_difference: 0, insufficient_data: 0 };
  for (const i of items) counts[i.category] += 1;
  const order = { confirmed_difference: 0, explainable_difference: 1, insufficient_data: 2 };
  items.sort((a, b) => order[a.category] - order[b.category] || a.month.localeCompare(b.month) || a.operation.localeCompare(b.operation) || String(a.operation_ref ?? '').localeCompare(String(b.operation_ref ?? '')));
  const confirmedNet = {};
  for (const i of items.filter((x) => x.category === 'confirmed_difference')) confirmedNet[i.currency] = (confirmedNet[i.currency] ?? 0n) + cents(i.difference);
  return {
    ok: true, methodology: methodology === 'realized-payments-v1' ? 'payment-divergence-v1' : PAYMENT_DIVERGENCE_METHODOLOGY, nature: 'realized_vs_declared', counts, matched_months: matched, not_yet_due_months: notDue,
    confirmed_net_by_currency: Object.fromEntries(Object.entries(confirmedNet).map(([c, v]) => [c, money(v)])), items,
    limitations: ['diferenca_nao_e_cobranca_indevida', 'ausencia_de_registro_nao_e_inadimplencia', 'causa_nao_inferida', 'sem_conversao_cambial', 'so_principal_conciliado_com_cronograma']
  };
}
