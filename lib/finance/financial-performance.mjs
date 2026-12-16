// Desempenho financeiro realizado: custo pago por componente e comparação entre duas janelas iguais.
//
// Entrada: duas saídas de `realizedPaymentsAnalysis` (janela atual e janela anterior de mesma duração).
// Regras (todas determinísticas, sem inferir causa):
//   * principal amortizado NUNCA é custo financeiro; fica em bloco próprio;
//   * componente não informado é `null`, nunca zero; só existe variação quando o componente foi
//     informado, sem lacunas, nas DUAS janelas — senão a linha é `not_comparable` com o motivo;
//   * moedas nunca são somadas nem convertidas;
//   * contribuição por operação é descrição aritmética da variação, não causa: `drivers_not_inferred`;
//   * custo pago (realizado) não se soma a tarifa observada nem a serviço projetado: naturezas separadas.
export const FINANCIAL_PERFORMANCE_METHODOLOGY = 'financial-performance-v1';

const COST = ['interest', 'monetary_correction', 'fees', 'charges'];
const LABEL = { interest: 'Juros pagos', monetary_correction: 'Correção monetária paga', fees: 'Tarifas pagas', charges: 'Encargos pagos', principal: 'Principal amortizado' };

const cents = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 100));
const money = (c) => (c / 100).toFixed(2);
const signed = (c) => (c < 0 ? '-' : '') + money(Math.abs(c));
// Percentual com uma casa, em inteiros: (delta / base) com meio arredondado para longe de zero.
const pct = (delta, base) => {
  if (!base) return null;
  const tenths = Math.round((Math.abs(delta) * 1000) / Math.abs(base));
  return `${delta < 0 ? '-' : ''}${Math.floor(tenths / 10)}.${tenths % 10}`;
};

function sameOperations(a, b) {
  if (!Array.isArray(a?.by_operation) || !Array.isArray(b?.by_operation)) return false;
  const ids = (rows) => rows.map((row) => row.facility_id);
  const x = ids(a.by_operation), y = ids(b.by_operation);
  if (!x.length || x.some((id) => typeof id !== 'string' || !id) || y.some((id) => typeof id !== 'string' || !id)) return false;
  const left = new Set(x), right = new Set(y);
  return left.size === x.length && right.size === y.length && left.size === right.size && [...left].every((id) => right.has(id));
}

function comparable(a, b) {
  const x = a?.components, y = b?.components;
  return (key) => {
    const cx = x?.[key], cy = y?.[key];
    if (!cx || cx.total === null) return { ok: false, reason: 'componente não informado na janela atual' };
    if (!cy || cy.total === null) return { ok: false, reason: 'componente não informado na janela anterior' };
    if (cx.entries_without_component > 0) return { ok: false, reason: 'há lançamentos sem este componente na janela atual' };
    if (cy.entries_without_component > 0) return { ok: false, reason: 'há lançamentos sem este componente na janela anterior' };
    return { ok: true };
  };
}

function operationContribution(curOps = [], prevOps = [], key) {
  const prev = new Map(prevOps.map((o) => [o.facility_id, o]));
  const seen = new Set();
  const rows = [];
  for (const o of curOps) {
    seen.add(o.facility_id);
    const c = o.components?.[key], p = prev.get(o.facility_id)?.components?.[key];
    if (!c || c.total === null || !p || p.total === null || c.entries_without_component > 0 || p.entries_without_component > 0) {
      rows.push({ facility_id: o.facility_id, operation: o.operation, institution: o.institution, status: 'not_comparable' });
      continue;
    }
    rows.push({ facility_id: o.facility_id, operation: o.operation, institution: o.institution, status: 'comparable', delta: signed(cents(c.total) - cents(p.total)), current: c.total, previous: p.total });
  }
  for (const o of prevOps) if (!seen.has(o.facility_id)) rows.push({ facility_id: o.facility_id, operation: o.operation, institution: o.institution, status: 'not_comparable' });
  return rows.sort((a, b) => (a.status === b.status ? Math.abs(Number(b.delta ?? 0)) - Math.abs(Number(a.delta ?? 0)) : a.status === 'comparable' ? -1 : 1));
}

/** @param {{current:object, previous?:object|null}} input — saídas de realizedPaymentsAnalysis. */
export function financialPerformance({ current, previous = null } = {}) {
  if (!current?.ok) return { ok: false, reason: 'invalid_current_window' };
  if (previous && !previous.ok) return { ok: false, reason: 'invalid_previous_window' };
  if (previous && previous.window.to >= current.window.from) return { ok: false, reason: 'windows_overlap' };
  const months = (w) => (Number(w.to.slice(0, 4)) * 12 + Number(w.to.slice(5, 7))) - (Number(w.from.slice(0, 4)) * 12 + Number(w.from.slice(5, 7))) + 1;
  if (previous && months(previous.window) !== months(current.window)) return { ok: false, reason: 'windows_differ_in_length' };

  const currencies = [...new Set([...current.by_currency.map((c) => c.currency), ...(previous?.by_currency ?? []).map((c) => c.currency)])].sort();
  const by_currency = currencies.map((currency) => {
    const cur = current.by_currency.find((c) => c.currency === currency) ?? null;
    const prev = previous?.by_currency.find((c) => c.currency === currency) ?? null;
    const can = comparable(cur, prev);
    const cost = COST.map((key) => {
      const c = cur?.components[key];
      const row = { component: key, label: LABEL[key], current: c?.total ?? null, informed_entries: c?.informed_entries ?? 0, entries_without_component: c?.entries_without_component ?? 0 };
      if (!previous) return row;
      row.previous = prev?.components[key]?.total ?? null;
      const check = can(key);
      if (!check.ok) return { ...row, comparison: { status: 'not_comparable', reason: check.reason } };
      if (!sameOperations(cur, prev)) return { ...row, comparison: { status: 'not_comparable',
        reason: 'A composição das operações com pagamentos difere entre as janelas ou não está comprovada.',
        contribution_by_operation: operationContribution(cur.by_operation, prev.by_operation, key) } };
      const delta = cents(c.total) - cents(prev.components[key].total);
      return { ...row, comparison: { status: 'comparable', delta: signed(delta), delta_pct: pct(delta, cents(prev.components[key].total)), contribution_by_operation: operationContribution(cur.by_operation, prev.by_operation, key) } };
    });
    const informed = cost.filter((r) => r.current !== null);
    return {
      currency, nature: 'realized',
      cost_components: cost,
      cost_informed_total: informed.length ? money(informed.reduce((s, r) => s + cents(r.current), 0)) : null,
      cost_complete: cost.every((r) => r.current !== null && r.entries_without_component === 0),
      principal_amortized: { label: LABEL.principal, total: cur?.components.principal.total ?? null, note: 'Amortização reduz saldo; não é custo financeiro e não entra no total de custo.' },
      unverified_entries: cur?.unverified_entries ?? 0
    };
  });
  const notes = [];
  if (by_currency.some((c) => !c.cost_complete)) notes.push('O total de custo informado soma só os componentes lançados; componente ausente não é zero e o total não é o custo financeiro completo.');
  if (previous) notes.push('Variação descreve a diferença aritmética entre janelas e a contribuição de cada operação; não identifica causa.');
  return {
    ok: true, methodology: FINANCIAL_PERFORMANCE_METHODOLOGY, nature: 'realized',
    window: current.window, previous_window: previous?.window ?? null, as_of: current.as_of,
    by_currency, drivers_not_inferred: true, notes,
    limitations: ['realizado_nao_substitui_extrato', 'sem_conversao_cambial', 'componente_ausente_nao_e_zero', 'principal_nao_e_custo', 'sem_soma_com_tarifa_observada_ou_projecao', 'variacao_nao_e_causa']
  };
}
