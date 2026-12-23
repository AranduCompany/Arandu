import { moneyIn } from '../../core.js';
import { OBLIGATION_STATES } from '../../../../lib/finance/covenants.mjs';

const TONES = { compliant: 'success', waived: 'info', non_compliant: 'danger', awaiting_data: 'warning', due_soon: 'warning', under_review: 'info' };
export const obligationState = (status) => [OBLIGATION_STATES[status] ?? 'Situação não informada', TONES[status] ?? 'neutral'];

/** O período de cada cláusula que pede atenção agora: o mais antigo ainda sem conclusão ou, sem nenhum, o último. */
const CLOSED = ['compliant', 'waived', 'not_applicable'];
export function currentPeriods(rows) {
  const groups = new Map();
  for (const row of rows) groups.set(row.obligation_id, [...(groups.get(row.obligation_id) ?? []), row]);
  return [...groups.values()].map((list) => { const sorted = [...list].sort((a, b) => a.due_on.localeCompare(b.due_on)); return sorted.find((p) => !CLOSED.includes(p.facts?.status)) ?? sorted.at(-1); })
    .sort((a, b) => a.due_on.localeCompare(b.due_on));
}

const plain = (value) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 }).format(value);
/** Valor medido ou limite na unidade da cláusula. O texto decimal do banco só é formatado. */
export function covenantValue(value, { unit, currency }) {
  if (value === null || value === undefined || value === '') return null;
  if (unit === 'amount') return moneyIn(value, currency || 'BRL');
  return `${plain(Number(value))}${unit === 'ratio' ? 'x' : unit === 'percent' ? '%' : ''}`;
}
