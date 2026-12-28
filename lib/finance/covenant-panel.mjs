// Painel de covenants financeiros do Digital Twin (ARA-58). Lê os períodos já avaliados pelo banco
// (fin_obligation_monitor, fatos na data atual) e resume cada covenant: limite, última medição, folga e próximo prazo.
// Não conclui conformidade: medição fora do limite é fato para revisão humana, e falta de medição não é conformidade.
import { OBLIGATION_STATES, OPERATORS } from './covenants.mjs';

const DECIMAL = /^(-?)(\d{1,30})(?:\.(\d{1,12}))?$/;
const parse = (value) => {
  const m = DECIMAL.exec(String(value ?? ''));
  return m ? { units: BigInt(`${m[2]}${(m[3] ?? '').padEnd(12, '0')}`) * (m[1] ? -1n : 1n) } : null;
};
const text = (units) => {
  const abs = units < 0n ? -units : units;
  const fraction = String(abs % 10n ** 12n).padStart(12, '0').replace(/0+$/, '');
  return `${units < 0n ? '-' : ''}${abs / 10n ** 12n}${fraction ? `.${fraction}` : ''}`;
};

/** Distância até o limite, positiva quando a medição está dentro dele. Igualdade exata não tem folga definida. */
export function covenantHeadroom(measured, operator, threshold) {
  const value = parse(measured), limit = parse(threshold);
  if (!value || !limit) return null;
  if (operator === 'le' || operator === 'lt') return text(limit.units - value.units);
  if (operator === 'ge' || operator === 'gt') return text(value.units - limit.units);
  return null;
}

// O que uma pessoa concluiu na revisão deste período. Sem conclusão, a medição é só um número contra o limite.
const CONCLUDED = new Set(['compliant', 'non_compliant']);
const ATTENTION = { outside_limit: 0, awaiting_data: 1, not_measured: 2, due_soon: 3, ok: 4 };

export function covenantPanel({ rows = [], entityNames = new Map(), today } = {}) {
  const groups = new Map();
  for (const row of rows) {
    if (row.cancellation_reason || row.facts?.status === 'not_applicable') continue;
    groups.set(row.obligation_id, [...(groups.get(row.obligation_id) ?? []), row]);
  }
  const items = [...groups.values()].map((periods) => {
    const byDue = [...periods].sort((a, b) => a.due_on.localeCompare(b.due_on));
    const current = byDue.find((p) => p.due_on >= today && !p.facts.has_data) ?? byDue.at(-1);
    const measured = byDue.filter((p) => p.facts.measured_value != null).at(-1) ?? null;
    const overdue = byDue.filter((p) => p.facts.status === 'awaiting_data');
    const facts = (measured ?? current).facts;
    // Período já medido cujo prazo passou não é um próximo prazo: sem outro período criado, não há prazo a mostrar.
    const open = !current.facts.has_data || current.due_on >= today;
    const attention = measured?.facts.factual_result === false ? 'outside_limit' : overdue.length ? 'awaiting_data'
      : current.facts.status === 'due_soon' ? 'due_soon' : measured ? 'ok' : 'not_measured';
    return {
      obligation_id: current.obligation_id, title: current.title, legal_entity_id: current.legal_entity_id ?? null, entity: current.legal_entity_id ? entityNames.get(String(current.legal_entity_id).toLowerCase()) ?? 'Empresa não identificada' : 'Nível de grupo', contract_id: current.contract_id ?? null,
      metric: facts.metric ?? null, operator: OPERATORS[facts.operator] ?? null, threshold: facts.threshold ?? null, unit: facts.unit ?? null, currency: facts.currency ?? null,
      next: open ? { due_on: current.due_on, state: OBLIGATION_STATES[current.facts.status] ?? 'Situação não reconhecida' } : null,
      last_measurement: measured ? { period_end: measured.period_end, value: measured.facts.measured_value, within_limit: measured.facts.factual_result, headroom: covenantHeadroom(measured.facts.measured_value, measured.facts.operator, measured.facts.threshold),
        state: OBLIGATION_STATES[measured.facts.status] ?? 'Situação não reconhecida', concluded: CONCLUDED.has(measured.facts.status) ? measured.facts.status : null, waived_until: measured.facts.waiver_until ?? null } : null,
      overdue_periods: overdue.length, overdue_since: overdue[0]?.due_on ?? null, attention
    };
  }).sort((a, b) => ATTENTION[a.attention] - ATTENTION[b.attention] || (a.next?.due_on ?? '9999').localeCompare(b.next?.due_on ?? '9999') || a.title.localeCompare(b.title, 'pt-BR'));
  return { items, counts: { total: items.length, outside_limit: items.filter((i) => i.attention === 'outside_limit').length, awaiting_data: items.filter((i) => i.overdue_periods > 0).length, not_measured: items.filter((i) => !i.last_measurement).length } };
}
