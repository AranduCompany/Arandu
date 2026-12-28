// Transmissão de impacto (ARA-44): como um acontecimento econômico chega, elo por elo, até uma decisão.
//
//   acontecimento → exposição → contrato → operação → fluxo → risco → alternativa → decisão
//
// Metodologia nomeada e versionada: `economic-transmission-v1`. Pura: recebe leituras prontas e só as liga por identificador.
//   * Nenhum valor nasce aqui. O efeito por operação e por parcela vem dos motores de câmbio, IPCA e CDI (economic-events.mjs); a
//     medição do covenant, o plano de caixa e as missões vêm dos registros.
//   * Cada elo diz em que se apoia: contrato, cadastro, cálculo, hipótese ou nada. O que não foi lido é diferente do que não existe.
//   * Parcelas (fluxo) e saldo (estoque) são naturezas distintas e nunca se somam. O total por mês tem de bater, ao centavo, com o
//     total do motor; se não bater, os meses não aparecem.
//   * O índice do covenant não é recalculado: sem EBITDA nem despesa declarados, só se diz a folga medida e, como hipótese, o lado
//     para onde a mudança empurra. Entram o covenant do contrato da operação e o que mede a dívida de toda a empresa ou do grupo,
//     cada um com o seu vínculo. O vínculo não entra no cálculo nem na conferência das missões.
//   * O plano de caixa guardado não é refeito aqui. Diz-se se ele já conhecia a mudança e quanto as parcelas acumulam até o pior mês.
//   * A cadeia mostra onde para e qual dado falta. Não recomenda operação, instituição nem decisão.

import { covenantsReaching } from './covenant-reach.mjs';

export const TRANSMISSION_METHODOLOGY = 'economic-transmission-v1';
export const TRANSMISSION_STAGES = Object.freeze(['event', 'exposure', 'contract', 'operation', 'flow', 'risk', 'alternative', 'decision']);

const RATIO = 1000000n;
const cents = (text) => {
  if (text === null || text === undefined) return null;
  const negative = String(text).startsWith('-');
  const [whole, fraction = ''] = String(text).replace('-', '').split('.');
  const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
  return negative ? -value : value;
};
const money = (value) => { const size = value < 0n ? -value : value; return `${value < 0n ? '-' : ''}${size / 100n}.${String(size % 100n).padStart(2, '0')}`; };
const units = (text) => {
  const match = /^(-?)(\d{1,18})(?:\.(\d{1,12}))?$/.exec(String(text ?? ''));
  if (!match) return null;
  const value = BigInt(match[2]) * RATIO + BigInt((match[3] ?? '').padEnd(6, '0').slice(0, 6));
  return match[1] ? -value : value;
};
const byMonth = (dues) => {
  const months = new Map();
  for (const { due_on, delta } of dues) months.set(due_on.slice(0, 7), (months.get(due_on.slice(0, 7)) ?? 0n) + cents(delta));
  return months;
};
const listMonths = (months) => [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ month, delta: money(value) }));

/** Quanto o índice medido ainda pode andar até o limite, em % do valor medido. Negativo quando já passou. */
export function covenantRoom(measured, operator, threshold) {
  const value = units(measured), limit = units(threshold);
  if (value === null || limit === null || value <= 0n) return null;
  const gap = ['≤', '<'].includes(operator) ? limit - value : ['≥', '>'].includes(operator) ? value - limit : null;
  if (gap === null) return null;
  const size = gap < 0n ? -gap : gap, tenths = (size * 1000n + value / 2n) / value;
  return `${gap < 0n && tenths ? '-' : ''}${tenths / 10n}.${tenths % 10n}`;
}

/** A pessoa já conhecia a mudança quando guardou isto? `null` quando a data da primeira leitura é só um limite. */
export function sawChange(event, savedAt) {
  if (event?.state !== 'changed' || !savedAt || !event.first_read?.at) return null;
  const saved = new Date(savedAt).toISOString();
  if (saved >= event.first_read.at) return true;
  return event.first_read.exact ? false : null;
}

function operationsOf(event, structure, entity) {
  const known = new Map((structure?.operations ?? []).map((row) => [row.facility_id, row]));
  const effects = new Map((event.impact?.operations ?? []).map((row) => [row.facility_id, row]));
  const shape = (row, link) => {
    const registry = known.get(row.facility_id), effect = effects.get(row.facility_id);
    return {
      facility_id: row.facility_id, name: row.name ?? null, link, contract_id: row.contract_id ?? null, contract_basis: link === 'direct' ? (row.contract_id ? row.evidence?.basis ?? 'registry' : 'none') : null,
      contract_version: row.evidence?.contract_version ?? null, institution: registry?.institution ?? null, currency: row.currency ?? null, outstanding: row.outstanding ?? null, balance_as_of: row.balance_as_of ?? null,
      maturity_on: registry?.maturity_on ?? null, next_due_on: registry?.next_due_on ?? null,
      legal_entity_id: registry?.legal_entity_id ?? entity, flow: effect?.flow ?? null, stock: effect?.stock ?? null, reason: link === 'direct' ? effect?.reason ?? null : null, months: effect?.dues ? listMonths(byMonth(effect.dues)) : null
    };
  };
  return [...(event.exposure?.direct ?? []).map((row) => shape(row, 'direct')), ...(event.exposure?.related ?? []).map((row) => shape(row, 'indirect'))];
}

/** Saldo registrado das operações ligadas, por moeda. Nunca converte; operação sem saldo é contada, não vira zero. */
function exposedOf(direct) {
  const totals = new Map();
  for (const row of direct) {
    const held = totals.get(row.currency) ?? { currency: row.currency, sum: null, operations: 0, without_balance: 0 };
    held.operations += 1;
    if (row.outstanding === null) held.without_balance += 1; else held.sum = (held.sum ?? 0n) + cents(row.outstanding);
    totals.set(row.currency, held);
  }
  return [...totals.values()].map(({ sum, ...row }) => ({ ...row, outstanding: sum === null ? null : money(sum) }));
}

/** Total por mês, só quando ele é exatamente o total do motor. */
function flowOf(event, direct) {
  const { impact } = event;
  if (impact?.status !== 'calculated') return { status: 'not_calculated', reason: impact?.reason ?? 'no_reading', months: null, total: null, stock: null };
  const months = new Map();
  let sum = 0n;
  const counted = direct.filter((row) => row.flow !== null);
  for (const row of counted) for (const { month, delta } of row.months ?? []) { months.set(month, (months.get(month) ?? 0n) + cents(delta)); sum += cents(delta); }
  const total = impact.flow?.delta ?? null, dated = total !== null && counted.every((row) => row.months) && sum === cents(total);
  const list = dated ? listMonths(months) : null;
  const size = (value) => { const v = cents(value); return v < 0n ? -v : v; };
  return { status: 'calculated', reason: null, total, stock: impact.stock?.delta ?? null, horizon_months: impact.flow?.horizon_months ?? null, methodology: impact.methodology, hypothesis: impact.hypothesis,
    months: list, peak: list?.length ? list.reduce((top, row) => (size(row.delta) > size(top.delta) ? row : top)) : null, not_counted: direct.length - counted.length };
}

function riskOf(event, direct, flow, covenants, plan) {
  const effect = cents(flow.total ?? flow.stock);
  const push = effect === null || effect === 0n ? null : effect > 0n ? 'toward' : 'away';
  const items = covenants === undefined ? undefined : covenantsReaching(covenants, direct).map((row) => ({
    obligation_id: row.obligation_id, title: row.title, contract_id: row.contract_id, link: row.link, links: row.links, reach: row.reach ?? null, entity: row.entity ?? null, overdue_periods: row.overdue_periods ?? 0, overdue_since: row.overdue_since ?? null, operator: row.operator ?? null, threshold: row.threshold ?? null, unit: row.unit ?? null, currency: row.currency ?? null, attention: row.attention,
    measured: row.last_measurement ? { value: row.last_measurement.value, period_end: row.last_measurement.period_end, within_limit: row.last_measurement.within_limit, concluded: row.last_measurement.concluded ?? null, waived_until: row.last_measurement.waived_until ?? null } : null,
    room_pct: row.last_measurement ? covenantRoom(row.last_measurement.value, row.operator, row.threshold) : null, next_due_on: row.next?.due_on ?? null,
    // Custo ou dívida maior piora índice de cobertura e de alavancagem. É hipótese sobre a fórmula, não cálculo do índice.
    push: row.unit === 'ratio' && ['≤', '<', '≥', '>'].includes(row.operator) ? push : null
  }));
  let liquidity = plan;
  if (plan) {
    const until = plan.lowest?.month ?? null;
    const accumulated = until && flow.months ? flow.months.filter((row) => row.month <= until).reduce((sum, row) => sum + cents(row.delta), 0n) : null;
    liquidity = { ...plan, change: event.kind === 'fx' ? 'outside' : { true: 'included', false: 'before' }[String(sawChange(event, plan.saved_at))] ?? 'unknown', effect_until_lowest: accumulated === null ? null : money(accumulated) };
  }
  return { limit: event.limit ?? { state: 'no_limit', limit: null }, covenants: items, liquidity };
}

const WAITING = ['proposed', 'approved', 'executing', 'verifying'];
/** Investigação aberta ou missão que espera é trabalho em curso; só o que terminou conta como decidido. Cancelar não decide. */
function decisionState({ investigation, missions }) {
  if (investigation === undefined) return 'unread';
  if (investigation?.active || missions?.some((row) => WAITING.includes(row.state))) return 'active';
  return investigation?.state === 'consolidated' || missions?.some((row) => row.state === 'completed') ? 'done' : 'todo';
}
/** Sem medição em dia o covenant existe, mas a folga dele não é conhecida. */
const unmeasured = (row) => ['awaiting_data', 'not_measured'].includes(row.attention);
const worst = (states) => ['missing', 'partial', 'done'].find((state) => states.includes(state)) ?? 'missing';

/** Estado de cada elo. `na`: o elo não se aplica porque a cadeia parou antes. */
function stagesOf({ event, direct, related, undetermined, flow, risk, alternatives, decision }) {
  const out = {};
  out.event = ['unavailable', 'unreadable'].includes(event.state) ? 'missing' : event.state === 'stale' ? 'partial' : 'done';
  out.exposure = direct.length ? (undetermined.length ? 'partial' : 'done') : related.length ? 'hypothesis' : undetermined.length ? 'missing' : 'empty';
  if (!direct.length) return { ...out, contract: 'na', operation: 'na', flow: 'na', risk: 'na', alternative: 'na', decision: decision.investigation || decision.missions?.length ? decisionState(decision) : 'na' };
  const contract = direct.map((row) => ({ contract: 'done', registry: 'partial', conflict: 'partial' })[row.contract_basis] ?? 'missing');
  out.contract = contract.every((state) => state === contract[0]) ? contract[0] : 'partial';
  out.operation = direct.every((row) => row.outstanding !== null) ? 'done' : direct.some((row) => row.outstanding !== null) ? 'partial' : 'missing';
  out.flow = flow.status === 'calculated' ? (flow.not_counted || flow.total === null ? 'partial' : 'done') : ['no_change', 'stale_reading'].includes(flow.reason) ? 'idle' : 'missing';
  const seen = [risk.covenants === undefined ? 'missing' : risk.covenants.some(unmeasured) ? 'partial' : 'done', risk.liquidity === undefined || risk.liquidity === null ? 'partial' : ['before', 'unknown'].includes(risk.liquidity.change) ? 'partial' : 'done'];
  out.risk = risk.covenants === undefined && risk.liquidity === undefined ? 'unread' : worst(seen) === 'missing' ? 'partial' : worst(seen);
  const { saved, renegotiations } = alternatives;
  out.alternative = saved === undefined && renegotiations === undefined ? 'unread' : renegotiations?.length || saved?.some((row) => row.saw_change !== false) ? 'done' : saved?.length ? 'partial' : 'todo';
  out.decision = decisionState(decision);
  return out;
}

/** Dados que faltam ou não conferem, na ordem da cadeia, com o registro que resolve cada um. */
function gapsOf({ event, direct, undetermined, unsupported, flow, risk }) {
  const at = (stage, code, row = null) => ({ stage, code, facility_id: row?.facility_id ?? null, contract_id: row?.contract_id ?? null, name: row?.name ?? null });
  return [
    ...(event.state === 'unavailable' ? [at('event', 'event_unavailable')] : event.state === 'unreadable' ? [at('event', 'event_unreadable')] : event.state === 'stale' ? [at('event', 'event_stale')] : []),
    ...undetermined.map((row) => at('exposure', event.kind === 'fx' ? 'currency_missing' : 'indexer_missing', row)),
    ...unsupported.map((row) => at('exposure', 'currency_unsupported', row)),
    ...direct.filter((row) => row.contract_basis !== 'contract').map((row) => at('contract', { none: 'contract_missing', conflict: 'contract_conflict' }[row.contract_basis] ?? 'contract_silent', row)),
    ...direct.filter((row) => row.outstanding === null).map((row) => at('operation', 'balance_missing', row)),
    ...(['no_change', 'stale_reading', 'no_reading'].includes(flow.reason) ? [] : direct.filter((row) => row.reason && row.reason !== 'no_principal_in_horizon' && !(row.reason === 'balance_missing')).map((row) => ({ ...at('flow', 'not_calculated', row), reason: row.reason }))),
    ...(direct.length && flow.status === 'not_calculated' && !['no_change', 'stale_reading', 'no_reading', 'no_exposure'].includes(flow.reason) && !direct.some((row) => row.reason) ? [{ ...at('flow', 'engine_unavailable'), reason: flow.reason }] : []),
    ...(direct.length && risk.liquidity === null ? [at('risk', 'plan_missing')] : []),
    ...(risk.liquidity?.change === 'before' ? [at('risk', 'plan_before_change')] : []),
    ...(risk.covenants ?? []).filter(unmeasured).map((row) => ({ ...at('risk', 'covenant_unmeasured'), obligation_id: row.obligation_id, name: row.title, measured: Boolean(row.measured) }))
  ];
}

/** O próximo passo na cadeia, por regra: decisão pendente, trabalho começado, mudança sem tratamento. Não mede gravidade. */
function nextStep({ event, direct, related, decision }) {
  const waiting = (decision.missions ?? []).find((row) => WAITING.includes(row.state) && row.relation === 'investigation') ?? (decision.missions ?? []).find((row) => WAITING.includes(row.state));
  if (waiting) return { kind: 'mission', mission_id: waiting.id };
  if (decision.investigation === undefined) return { kind: 'unread' };
  if (decision.investigation?.active) return { kind: 'continue', investigation_id: decision.investigation.id };
  if (event.state === 'changed' && decisionState(decision) === 'todo' && (direct.length || related.length)) return { kind: 'investigate' };
  return { kind: 'none' };
}

/**
 * @param {{ event:object, entity?:string|null, structure?:object, covenants?:object[], plan?:object|null, saved?:object[], renegotiations?:object[], missions?:object[] }} input
 *   event: acontecimento de `readEconomicEvents` com `dues`. Nas demais leituras, `undefined` é "não lido" e lista vazia é "não há".
 */
export function impactTransmission({ event, entity = null, structure, covenants, plan, saved, renegotiations, missions }) {
  const operations = operationsOf(event, structure, entity);
  const direct = operations.filter((row) => row.link === 'direct'), related = operations.filter((row) => row.link === 'indirect');
  const undetermined = event.exposure?.undetermined ?? [], unsupported = event.exposure?.unsupported ?? [];
  const flow = flowOf(event, direct);
  const risk = riskOf(event, direct, flow, covenants, plan);
  const alternatives = { saved: saved?.map((row) => ({ ...row, saw_change: sawChange(event, row.saved_at) })), renegotiations };
  const decision = { investigation: event.investigation, missions };
  const states = stagesOf({ event, direct, related, undetermined, flow, risk, alternatives, decision });
  const { exposure: _exposure, impact: _impact, limit: _limit, investigation: _investigation, ...fact } = event;
  return {
    methodology: TRANSMISSION_METHODOLOGY, event: fact, stages: TRANSMISSION_STAGES.map((key) => ({ key, state: states[key] })),
    // Onde a cadeia para: o primeiro elo sem o qual os seguintes não têm o que dizer.
    stops_at: TRANSMISSION_STAGES.find((key) => ['missing', 'empty', 'idle'].includes(states[key])) ?? null,
    operations, exposed: exposedOf(direct), undetermined, unsupported, active_operations: event.exposure?.active ?? 0,
    flow, risk, alternatives, decision, gaps: gapsOf({ event, direct, undetermined, unsupported, flow, risk }), next: nextStep({ event, direct, related, decision })
  };
}
