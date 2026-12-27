// Leitura da Carteira na tela: linhas, filtros, grupos e meses a partir do que a API já devolveu. Só organiza e soma em
// centavos por moeda; saldo que falta é contado à parte e nunca vira zero.
import { startsLater } from './operation-start.mjs';

export const OPERATION_FILTERS = Object.freeze(['todas', 'vencem', 'sem-saldo', 'confirmar-quitacao', 'revisar']);
export const OPERATION_GROUPS = Object.freeze(['', 'instituicao', 'entidade', 'indexador']);

const known = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const toCents = (value) => Math.round(Number(value) * 100);
const fold = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Fotografias de cada operação, da mais nova para a mais antiga; no mesmo dia vale a gravada por último, como no servidor. */
export function snapshotsByOperation(balances = []) {
  const map = new Map();
  for (const row of balances) { if (!map.has(row.facility_id)) map.set(row.facility_id, []); map.get(row.facility_id).push(row); }
  for (const list of map.values()) list.sort((a, b) => String(b.as_of).localeCompare(String(a.as_of)) || String(b.recorded_at ?? '').localeCompare(String(a.recorded_at ?? '')));
  return map;
}

/**
 * Uma linha por operação, com o que pede atenção nela. Ativas primeiro, pela ordem em que vencem. `maturing` e `review`
 * vêm das leituras do servidor (janela de vencimento e revisão), para a tela não ter outra regra de data. `today` separa a operação
 * que ainda não começou da que está sem saldo. `leftovers`: as que já venceram ou já foram substituídas e seguem ativas.
 */
export function operationRows({ facilities = [], balances = [], windows = [], reviewDue = [], leftovers = [], today = '' } = {}) {
  const history = snapshotsByOperation(balances);
  const maturing = new Set(windows.map((row) => row.id));
  const review = new Set(reviewDue.map((row) => row.id));
  const leftover = new Map((leftovers ?? []).map((row) => [row.facility_id, row]));
  return facilities.map((facility) => {
    const snapshots = history.get(facility.id) ?? [];
    const last = snapshots[0] ?? null;
    const active = facility.status === 'active', begins = active && today ? startsLater(facility.starts_on, today, Boolean(last)) : null;
    return { id: facility.id, facility, snapshots, last, active, outstanding: known(last?.outstanding_amount) ? last.outstanding_amount : null, used: known(last?.used_limit_amount) ? last.used_limit_amount : null,
      begins, no_balance: active && !begins && !known(last?.outstanding_amount), maturing: active && maturing.has(facility.id), review: active && review.has(facility.id),
      leftover: active ? leftover.get(facility.id) ?? null : null };
  }).sort((a, b) => Number(b.active) - Number(a.active));
}

const FLAG = { vencem: 'maturing', 'sem-saldo': 'no_balance', 'confirmar-quitacao': 'leftover', revisar: 'review' };
export const filterCount = (rows, filter) => (FLAG[filter] ? rows.filter((row) => row[FLAG[filter]]).length : rows.length);

/** Filtro e busca por nome, instituição, tipo ou referência; acento e caixa não importam. `extra` acrescenta textos da tela. */
export function visibleOperations(rows, { filter = 'todas', q = '', extra = () => [] } = {}) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (FLAG[filter] && !row[FLAG[filter]]) return false;
    if (!words.length) return true;
    const text = fold([row.facility.name, row.facility.provider_name, row.facility.source_reference, ...extra(row)].join(' '));
    return words.every((word) => text.includes(word));
  });
}

/** Grupos com o saldo conhecido por moeda e quantas operações ativas ficaram fora da soma. Ordem alfabética, sem destaque. */
export function groupOperations(rows, labelOf) {
  const groups = new Map();
  for (const row of rows) {
    const label = labelOf(row);
    if (!groups.has(label)) groups.set(label, { label, rows: [], cents: new Map(), unknown: 0 });
    const group = groups.get(label);
    group.rows.push(row);
    if (!row.active) continue;
    if (row.outstanding === null) group.unknown += 1;
    else group.cents.set(row.facility.currency, (group.cents.get(row.facility.currency) ?? 0) + toCents(row.outstanding));
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
    .map(({ cents, ...group }) => ({ ...group, totals: [...cents].sort((a, b) => a[0].localeCompare(b[0])).map(([currency, value]) => ({ currency, amount: value / 100 })) }));
}

/** Principal declarado por mês e moeda. Só entram operações com projeção disponível; as outras são explicadas à parte. */
export function monthlyPrincipal(items = [], facilities = new Map()) {
  const currencies = new Map();
  for (const item of items) {
    const facility = facilities.get(item.facility_id);
    if (item.status !== 'available' || !facility) continue;
    if (!currencies.has(item.currency)) currencies.set(item.currency, new Map());
    const months = currencies.get(item.currency);
    for (const flow of item.cashflows) {
      const month = flow.due_on.slice(0, 7);
      if (!months.has(month)) months.set(month, { month, cents: 0, payments: [] });
      const entry = months.get(month);
      entry.cents += Number.isInteger(flow.principal_cents) ? flow.principal_cents : toCents(flow.principal);
      entry.payments.push({ due_on: flow.due_on, principal: flow.principal, as_of: item.as_of, facility });
    }
  }
  return [...currencies].filter(([, months]) => months.size).sort((a, b) => a[0].localeCompare(b[0])).map(([currency, months]) => {
    const rows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
    const max = Math.max(...rows.map((row) => row.cents));
    return { currency, months: rows.map(({ cents, ...row }) => ({ ...row, total: cents / 100, share: max ? cents / max : 0, payments: row.payments.sort((a, b) => a.due_on.localeCompare(b.due_on)) })) };
  });
}

/**
 * Limite de uma moeda (portfolioViews), sem misturar o que se sabe com o que falta: uso e disponível só existem para operações com
 * os dois dados, então o uso é comparado ao limite DESSAS operações. O resto do limite aprovado fica à parte, com o valor.
 */
export function limitPosition(view) {
  const measured = Math.round((view.used_limit + view.available_limit) * 100) / 100;
  const rest = Math.max(0, Math.round((view.approved_limit - measured) * 100) / 100);
  return { state: !view.approved_limit ? 'none' : view.limit_without_usage && measured <= 0 ? 'unmeasured' : 'measured', measured, share: measured > 0 ? Math.min(100, Math.max(0, Math.round((view.used_limit / measured) * 100))) : null,
    without_usage: view.limit_without_usage, without_usage_limit: view.limit_without_usage ? rest : 0 };
}
