// Acompanhamento de covenants e obrigações (ARA-51): uma linha por cláusula, com o período que pede atenção agora, a última
// medição contra o limite, as anteriores e o próximo passo. Função pura.
//
//  - os fatos e os estados vêm do banco (fin_obligation_monitor); aqui só se agrupa e se diz o que falta fazer;
//  - medição dentro do limite não é conformidade: enquanto ninguém revisar, o próximo passo é revisar;
//  - período sem dado não vira valor, e cláusula nunca medida diz isso.
import { covenantHeadroom } from './covenant-panel.mjs';

const CLOSED = new Set(['compliant', 'waived', 'not_applicable']);
const HISTORY = 8;
export const BOARD_GROUPS = Object.freeze([
  { key: 'act', label: 'Pedem ação' }, { key: 'watch', label: 'Em acompanhamento' }, { key: 'done', label: 'Concluídos' }]);
export const BOARD_STEPS = Object.freeze({
  decide: { label: 'Decidir exceção', text: 'Há um pedido de exceção à espera de decisão.' },
  measure: { label: 'Registrar medição', text: 'Falta a medição deste período.' },
  deliver: { label: 'Registrar entrega', text: 'Falta a evidência de entrega deste período.' },
  review: { label: 'Revisar período', text: 'Os dados foram registrados. Falta a revisão de quem não os registrou.' },
  treat: { label: 'Tratar descumprimento', text: 'A revisão concluiu que o limite não foi cumprido.' }
});

/** O próximo passo do período. Medição só entra depois do fim do período; antes disso não há o que registrar. */
export function periodStep(period, requested, today) {
  const f = period.facts ?? {};
  if (requested) return 'decide';
  if (f.status === 'non_compliant') return 'treat';
  if (CLOSED.has(f.status)) return null;
  // Medir de novo devolve o período para revisão no banco, mesmo com uma revisão anterior registrada: vale o estado, não o vínculo.
  if (f.has_data) return 'review';
  // Antes da janela do prazo não há o que registrar.
  if (f.status === 'not_due' || (f.metric && today && String(period.period_end) > today)) return null;
  return f.metric ? 'measure' : 'deliver';
}

/**
 * @param {{rows?:object[], waivers?:object[]|null, recorders?:Map<string,string>, today:string}} input `waivers` nulo = pedidos de exceção
 *   não lidos; `recorders`: de cada medição ou evidência em revisão, quem a registrou.
 */
export function covenantBoard({ rows = [], waivers = [], recorders = new Map(), today }) {
  const requested = new Map((waivers ?? []).filter((w) => w.status === 'requested').map((w) => [w.period_id, w.requested_by ?? null]));
  const clauses = new Map();
  for (const row of rows) if (!row.cancellation_reason) clauses.set(row.obligation_id, [...(clauses.get(row.obligation_id) ?? []), row]);
  const items = [...clauses.values()].map((periods) => {
    const byDue = [...periods].sort((a, b) => String(a.due_on).localeCompare(String(b.due_on)));
    const current = byDue.find((p) => requested.has(p.id)) ?? byDue.find((p) => !CLOSED.has(p.facts?.status)) ?? byDue.at(-1);
    const measured = byDue.filter((p) => p.facts?.measured_value !== null && p.facts?.measured_value !== undefined);
    const last = measured.at(-1) ?? null;
    const f = current.facts ?? {};
    const step = periodStep(current, requested.has(current.id), today);
    const terms = last?.facts ?? f;
    // Quem pediu a exceção não a decide, e quem registrou os dados não os revisa: o passo é de outra pessoa.
    const by = step === 'decide' ? requested.get(current.id) : step === 'review' ? recorders.get(f.measurement_id ?? f.evidence_id) ?? null : null;
    return {
      obligation_id: current.obligation_id, period_id: current.id, title: current.title, kind: current.kind, contract_id: current.contract_id ?? null, provider_id: current.provider_id ?? null,
      legal_entity_id: current.legal_entity_id ?? null, owner_id: current.owner_id ?? null, source_clause: current.source_clause ?? null,
      metric: terms.metric ?? null, operator: terms.operator ?? null, threshold: terms.threshold ?? null, unit: terms.unit ?? null, currency: terms.currency ?? null,
      status: f.status ?? null, period_start: current.period_start, period_end: current.period_end, due_on: current.due_on, grace_until: f.grace_until ?? null, waiver_until: f.waiver_until ?? null,
      // O prazo do período é o de entregar os dados: concluído como não cumprido, ele já ficou para trás, com ou sem exceção pedida.
      late: Boolean(step) && f.status !== 'non_compliant' && String(current.due_on) < today,
      last: last ? { period_id: last.id, value: last.facts.measured_value, period_end: last.period_end, within_limit: last.facts.factual_result ?? null, status: last.facts.status, waiver_until: last.facts.waiver_until ?? null, headroom: covenantHeadroom(last.facts.measured_value, last.facts.operator, last.facts.threshold) } : null,
      history: measured.slice(-HISTORY).map((p) => ({ period_end: p.period_end, value: p.facts.measured_value, threshold: p.facts.threshold ?? null, within_limit: p.facts.factual_result ?? null })),
      periods: periods.length, step, by, group: step ? 'act' : f.status === 'compliant' || f.status === 'not_applicable' ? 'done' : 'watch'
    };
  });
  const rank = { decide: 0, treat: 1, measure: 2, deliver: 2, review: 3 };
  items.sort((a, b) => BOARD_GROUPS.findIndex((g) => g.key === a.group) - BOARD_GROUPS.findIndex((g) => g.key === b.group)
    || Number(b.late) - Number(a.late) || (rank[a.step] ?? 9) - (rank[b.step] ?? 9) || String(a.due_on).localeCompare(String(b.due_on)) || a.title.localeCompare(b.title, 'pt-BR'));
  return { items, counts: Object.fromEntries(BOARD_GROUPS.map((g) => [g.key, items.filter((i) => i.group === g.key).length])), late: items.filter((i) => i.late).length,
    outside: items.filter((i) => i.last?.within_limit === false).length, waivers_read: waivers !== null };
}

/** Posição do medido e do limite numa régua comum, em % da largura. Sem os dois números, ou com valor negativo, não há régua. */
export function gaugeScale(value, threshold) {
  const [v, t] = [value, threshold].map((x) => (x === null || x === undefined || x === '' ? NaN : Number(x)));
  if (!Number.isFinite(v) || !Number.isFinite(t) || v < 0 || t <= 0) return null;
  const top = Math.max(v, t) * 1.25;
  return { value: Math.round((v / top) * 1000) / 10, threshold: Math.round((t / top) * 1000) / 10 };
}
