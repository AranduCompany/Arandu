// Pagamentos realizados por operação — somente o que foi lançado e comprovado.
//
// Natureza dos valores (nunca misturadas):
//   * realized   — pagamento lançado em fin_facility_payments (append-only; estorno é lançamento próprio).
//   * contracted — cronograma de principal declarado (fin_facility_repayments, última versão).
//   * projected  — serviço projetado pelos motores de CDI/IPCA (outras ferramentas; não entra aqui).
// Regras:
//   * componente não informado é `null`, nunca zero: o total de um componente só existe se algum
//     lançamento o informou, e a contagem de lançamentos sem o componente acompanha o total;
//   * estorno subtrai o lançamento original (mesmos componentes); rejeitado na verificação não entra;
//   * moedas nunca são somadas; valores em centavos inteiros; sem conversão cambial;
//   * diferença entre realizado e cronograma NUNCA é chamada de cobrança indevida: pode ser atraso,
//     alteração contratual, amortização extraordinária ou cronograma desatualizado. A leitura só
//     descreve a diferença e lista o que falta para concluir.
//
// Comparação do mês com o cronograma, por versão:
//   * v2 (vigente): o lançamento desfeito e o estorno que o desfez saem os dois da comparação, porque o par não paga nada e o estorno não
//     passa por conferência. Mês só com lançamentos desfeitos volta a ser "sem lançamento", com a contagem dos estornos;
//   * v1: o par continuava no mês. Os totais já davam certo, mas o estorno contava como lançamento à espera de conferência, que nunca
//     vem. Fica só para reproduzir o que foi gravado com ela.
// Totais por componente são iguais nas duas.
import { validDay } from './economic-twin.mjs';

export const REALIZED_PAYMENTS_METHODOLOGY = 'realized-payments-v2';
const PREVIOUS = 'realized-payments-v1';
/** Versão com que uma leitura gravada foi feita, a partir das metodologias que ela registra. Sem registro anterior, a vigente. */
export const recordedPaymentsMethodology = (methodologies = []) => (methodologies.some((id) => id === PREVIOUS || id === 'payment-divergence-v1') ? PREVIOUS : REALIZED_PAYMENTS_METHODOLOGY);

export const PAYMENT_COMPONENTS = ['principal', 'interest', 'monetary_correction', 'fees', 'charges'];
const COST_COMPONENTS = ['interest', 'monetary_correction', 'fees', 'charges'];
const FIELD = { principal: 'principal_amount', interest: 'interest_amount', monetary_correction: 'monetary_correction_amount', fees: 'fees_amount', charges: 'charges_amount' };

const cents = (v) => {
  if (v === null || v === undefined) return null;
  const text = String(v);
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return NaN;
  const [w, f = ''] = text.split('.');
  const c = Number(w) * 100 + Number(f.padEnd(2, '0'));
  return Number.isSafeInteger(c) ? c : NaN;
};
const instant = value => typeof value === 'string' && value.includes('T') ? Date.parse(value) : NaN;
const knownAt = (row, field, cutoff) => !Object.hasOwn(row, field) || instant(row[field]) < cutoff;

export function paymentVerificationAtCutoff(row, cutoffExclusiveMs) {
  return knownAt(row, 'verified_at', cutoffExclusiveMs) ? row.verification_status : 'unverified';
}
const money = (c) => (c / 100).toFixed(2);
const monthOf = (d) => String(d).slice(0, 7);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

function emptyTotals() { return Object.fromEntries(PAYMENT_COMPONENTS.map((k) => [k, { cents: 0, informed: 0, missing: 0 }])); }
function addRow(totals, row) {
  for (const k of PAYMENT_COMPONENTS) {
    const v = row.cents[k];
    if (v === null) totals[k].missing += 1;
    else { totals[k].cents += row.sign * v; totals[k].informed += 1; }
  }
}
function shapeTotals(totals) {
  const components = Object.fromEntries(PAYMENT_COMPONENTS.map((k) => [k, {
    total: totals[k].informed ? money(totals[k].cents) : null,
    informed_entries: totals[k].informed, entries_without_component: totals[k].missing
  }]));
  const costInformed = COST_COMPONENTS.reduce((s, k) => s + (totals[k].informed ? totals[k].cents : 0), 0);
  const anyCost = COST_COMPONENTS.some((k) => totals[k].informed);
  const complete = COST_COMPONENTS.every((k) => totals[k].missing === 0) && anyCost;
  return { components, cost_informed_total: anyCost ? money(costInformed) : null, cost_complete: complete };
}

/** Ids do pagamento e do estorno que o desfaz por inteiro. Estorno sem o pagamento na leitura, ou com valor diferente do dele, não anula nada. */
function undonePairs(rows) {
  const paid = new Map(rows.filter((r) => r.entry_kind === 'payment').map((r) => [r.id, r]));
  const pairs = new Set();
  for (const r of rows) {
    const original = r.entry_kind === 'reversal' ? paid.get(r.reverses_payment_id) : null;
    if (!original || pairs.has(original.id) || original.facility_id !== r.facility_id || original.currency !== r.currency || monthOf(original.competence) !== monthOf(r.competence)
      || PAYMENT_COMPONENTS.some((k) => original.cents[k] !== r.cents[k])) continue;
    pairs.add(original.id); pairs.add(r.id);
  }
  return pairs;
}

/**
 * @param {{payments:object[], facilities:Map<string,{name:string,provider_id?:string,indexer?:string,currency:string}>|object[],
 *   providerNames?:Map<string,string>, repayments?:{facility_id:string,schedule_version:number,due_on:string,principal_amount:string|number}[],
 *   from:string, to:string, asOf?:string, knownUntil?:string, methodology?:string}} input
 * `from`/`to` (inclusive) delimitam a competência. `asOf` é o corte: sem ele, `to`.
 * `knownUntil` (instante, exclusivo) é até quando os registros são conhecidos. Sem ele, o fim do dia do corte. Um acompanhamento
 * relê o mesmo corte com o que foi registrado depois: a competência e a data do pagamento continuam presas ao corte. O estorno é datado
 * no dia em que foi feito, então segue o pagamento que desfaz: contar o lançamento corrigido sem o estorno dobraria o mês.
 * `methodology` só é informada para reproduzir uma leitura gravada com a versão anterior.
 */
export function realizedPaymentsAnalysis({ payments = [], facilities = [], providerNames = new Map(), repayments = [], from, to, asOf, knownUntil, methodology = REALIZED_PAYMENTS_METHODOLOGY } = {}) {
  if (![REALIZED_PAYMENTS_METHODOLOGY, PREVIOUS].includes(methodology)) return { ok: false, reason: 'unsupported_methodology' };
  if (!validDay(from) || !validDay(to) || from > to) return { ok: false, reason: 'invalid_window' };
  if (asOf !== undefined && !validDay(asOf)) return { ok: false, reason: 'invalid_cutoff' };
  const cutoff = asOf ?? to;
  if (knownUntil !== undefined && !Number.isFinite(instant(knownUntil))) return { ok: false, reason: 'invalid_cutoff' };
  const knownBefore = Math.max(Date.parse(cutoff) + 86400000, knownUntil === undefined ? 0 : instant(knownUntil));
  const facilityMap = facilities instanceof Map ? facilities : new Map(facilities.map((f) => [f.id, f]));
  const fromMonth = `${monthOf(from)}-01`;
  const excluded = { rejected: 0, outside_window: 0, invalid: 0, unknown_facility: 0, after_cutoff: 0 };
  const included = [];
  const onTime = new Set(knownUntil === undefined ? [] : payments.filter((p) => p.entry_kind === 'payment' && p.paid_on <= cutoff).map((p) => p.id));
  const undoes = (p) => p.entry_kind === 'reversal' && onTime.has(p.reverses_payment_id);
  for (const p of payments) {
    const parsed = Object.fromEntries(PAYMENT_COMPONENTS.map((k) => [k, cents(p[FIELD[k]])]));
    const values = Object.values(parsed);
    if (!validDay(p.competence) || !validDay(p.paid_on) || !p.currency || !['payment', 'reversal'].includes(p.entry_kind) || values.some((v) => Number.isNaN(v)) || values.every((v) => v === null)) { excluded.invalid += 1; continue; }
    if (Object.hasOwn(p, 'recorded_at') && !Number.isFinite(instant(p.recorded_at))) { excluded.invalid += 1; continue; }
    if (!facilityMap.has(p.facility_id)) { excluded.unknown_facility += 1; continue; }
    if ((p.paid_on > cutoff && !undoes(p)) || !knownAt(p, 'recorded_at', knownBefore)) { excluded.after_cutoff += 1; continue; }
    // Verificação e rejeição são transições terminais separadas do lançamento.
    const status = paymentVerificationAtCutoff(p, knownBefore);
    if (status === 'rejected') { excluded.rejected += 1; continue; }
    if (p.competence < fromMonth || p.competence > to) { excluded.outside_window += 1; continue; }
    included.push({ ...p, cents: parsed, sign: p.entry_kind === 'reversal' ? -1 : 1, verified: status === 'verified' });
  }
  const reversedIds = new Set(included.filter(row => row.entry_kind === 'reversal').map(row => row.reverses_payment_id));
  const facilityOf = (id) => facilityMap.get(id);
  const institutionName = (id) => (id && providerNames.get(id)) || 'Instituição não informada';
  const groupBy = (rows, keyOf, label) => {
    const map = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      const e = map.get(k) ?? { totals: emptyTotals(), count: 0 };
      addRow(e.totals, r); e.count += 1; map.set(k, e);
    }
    return [...map.entries()].map(([key, e]) => ({ ...label(key), entries: e.count, ...shapeTotals(e.totals) }));
  };

  const currencies = [...new Set(included.map((r) => r.currency))].sort();
  const byCurrency = currencies.map((currency) => {
    const rows = included.filter((r) => r.currency === currency);
    const totals = emptyTotals();
    for (const r of rows) addRow(totals, r);
    // Só o que alguém ainda pode conferir: o estorno não passa por conferência e o estornado já não vale.
    const unverified = rows.filter((r) => !r.verified && r.entry_kind === 'payment' && !reversedIds.has(r.id)).length;
    return {
      currency, nature: 'realized', entries: rows.length, unverified_entries: unverified, reversed_entries: rows.filter((r) => r.entry_kind === 'payment' && reversedIds.has(r.id)).length,
      ...shapeTotals(totals),
      by_month: groupBy(rows, (r) => monthOf(r.competence), (k) => ({ month: k })).sort((a, b) => a.month.localeCompare(b.month)),
      by_operation: groupBy(rows, (r) => r.facility_id, (k) => ({ facility_id: k, operation: facilityOf(k)?.name || 'Operação sem nome', institution: institutionName(facilityOf(k)?.provider_id), indexer: facilityOf(k)?.indexer || 'não informado' })).sort((a, b) => a.operation.localeCompare(b.operation)),
      by_institution: groupBy(rows, (r) => facilityOf(r.facility_id)?.provider_id || '', (k) => ({ provider_id: k || null, institution: institutionName(k) })).sort((a, b) => a.institution.localeCompare(b.institution)),
      by_indexer: groupBy(rows, (r) => facilityOf(r.facility_id)?.indexer || 'não informado', (k) => ({ indexer: k })).sort((a, b) => a.indexer.localeCompare(b.indexer))
    };
  });

  // Conciliação do principal pago com o cronograma declarado (última versão por operação).
  const latest = new Map();
  const knownRepayments = (repayments ?? []).filter(row => validDay(row.due_on) && knownAt(row, 'recorded_at', knownBefore));
  for (const r of knownRepayments) {
    if (!Number.isInteger(Number(r.schedule_version))) continue;
    const v = Number(r.schedule_version);
    if (!latest.has(r.facility_id) || latest.get(r.facility_id) < v) latest.set(r.facility_id, v);
  }
  const scheduled = new Map(); // `${facility}|${month}` -> { cents, dueOn(last) }
  for (const r of knownRepayments) {
    if (Number(r.schedule_version) !== latest.get(r.facility_id)) continue;
    const c = cents(r.principal_amount);
    if (c === null || Number.isNaN(c)) continue;
    const month = monthOf(r.due_on);
    if (r.due_on < fromMonth || r.due_on > to) continue;
    const key = `${r.facility_id}|${month}`;
    const e = scheduled.get(key) ?? { facility_id: r.facility_id, month, cents: 0, due_on: r.due_on };
    e.cents += c; if (r.due_on > e.due_on) e.due_on = r.due_on; scheduled.set(key, e);
  }
  const paidKey = (r) => `${r.facility_id}|${monthOf(r.competence)}`;
  const rowsByKey = new Map(), undoneByKey = new Map();
  const undone = methodology === PREVIOUS ? new Set() : undonePairs(included);
  for (const r of included) {
    const k = paidKey(r);
    if (!undone.has(r.id)) rowsByKey.set(k, [...(rowsByKey.get(k) ?? []), r]);
    else if (r.entry_kind === 'reversal') undoneByKey.set(k, (undoneByKey.get(k) ?? 0) + 1);
  }
  const reconciliation = [];
  const keys = new Set([...scheduled.keys(), ...rowsByKey.keys()]);
  // `repayments: null` é cronograma não lido: não há conciliação, em vez de principal "sem parcela declarada".
  for (const key of repayments === null ? [] : [...keys].sort()) {
    const [facilityId, month] = key.split('|');
    const f = facilityOf(facilityId);
    if (!f) continue;
    const sched = scheduled.get(key);
    const rows = rowsByKey.get(key) ?? [];
    const sameCurrency = rows.every((r) => r.currency === f.currency);
    const principalRows = rows.filter((r) => r.cents.principal !== null);
    const realized = principalRows.reduce((s, r) => s + r.sign * r.cents.principal, 0);
    const base = { facility_id: facilityId, operation: f.name || 'Operação sem nome', institution: institutionName(f.provider_id), currency: f.currency, month, scheduled_principal: sched ? money(sched.cents) : null, realized_principal: principalRows.length ? money(realized) : null, unverified_entries: rows.filter((r) => !r.verified).length };
    let status, detail;
    if (!sameCurrency) { status = 'currency_mismatch'; detail = 'Moeda do pagamento difere da operação; sem comparação.'; }
    else if (!sched) {
      if (!principalRows.length) continue;
      status = 'principal_without_schedule'; detail = 'Principal pago sem parcela declarada no mês: pode ser amortização extraordinária ou cronograma não registrado; a base não permite concluir.';
    } else if (!rows.length) {
      const due = sched.due_on <= cutoff;
      status = due ? 'no_payment_record' : 'not_yet_due';
      const reversed = undoneByKey.get(key) ?? 0;
      if (reversed) base.reversed_entries = reversed;
      detail = !due ? 'Parcela ainda não vencida no corte.' : reversed ? 'O pagamento lançado foi estornado e não há outro no lugar: ausência de registro não prova inadimplência.'
        : 'Parcela vencida sem pagamento lançado: ausência de registro não prova inadimplência.';
    } else if (!principalRows.length) { status = 'principal_not_informed'; detail = 'Há pagamento no mês, mas sem o componente principal informado.'; }
    else if (realized === sched.cents) {
      const late = Math.max(0, ...principalRows.filter((r) => r.entry_kind === 'payment' && !reversedIds.has(r.id)).map((r) => daysBetween(sched.due_on, r.paid_on)));
      status = late > 0 ? 'matched_paid_late' : 'matched';
      detail = late > 0 ? `Principal igual ao cronograma, pago ${late} dia(s) após o vencimento declarado.` : 'Principal igual ao cronograma declarado.';
      if (late > 0) base.days_late = late;
    } else {
      const diff = realized - sched.cents;
      status = diff < 0 ? 'below_schedule' : 'above_schedule';
      base.difference = (diff < 0 ? '-' : '') + money(Math.abs(diff));
      detail = diff < 0 ? 'Principal pago abaixo do cronograma declarado.' : 'Principal pago acima do cronograma declarado.';
      detail += ' Pode refletir atraso, alteração contratual, amortização extraordinária ou cronograma desatualizado; evidência insuficiente para concluir.';
    }
    reconciliation.push({ ...base, status, detail });
  }
  const counts = {};
  for (const r of reconciliation) counts[r.status] = (counts[r.status] ?? 0) + 1;

  const notes = [];
  if (excluded.rejected) notes.push(`${excluded.rejected} lançamento(s) rejeitado(s) na verificação`);
  if (excluded.invalid) notes.push(`${excluded.invalid} lançamento(s) inválido(s)`);
  if (excluded.after_cutoff) notes.push(`${excluded.after_cutoff} lançamento(s) pago(s) depois do corte, ignorados`);
  const unverifiedTotal = byCurrency.reduce((s, c) => s + c.unverified_entries, 0);
  if (unverifiedTotal) notes.push(`${unverifiedTotal} lançamento(s) ainda sem verificação por outra pessoa`);
  return {
    ok: true, methodology, window: { from, to }, as_of: cutoff, nature: 'realized', by_currency: byCurrency,
    reconciliation: { basis: 'principal_pago_x_cronograma_declarado', rows: reconciliation, counts },
    excluded, notes,
    limitations: ['realizado_nao_substitui_extrato', 'sem_conversao_cambial', 'componente_ausente_nao_e_zero', 'diferenca_nao_e_cobranca_indevida', 'juros_realizados_nao_comparados_com_projecao_de_periodo_passado', 'tarifa_paga_nao_soma_com_tarifa_observada']
  };
}
