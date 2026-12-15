// Resultado de uma missão econômica (ARA-44): cinco conceitos que NÃO são equivalentes.
//   1. Efeito operacional executado   — a tarefa interna foi criada e verificada pela missão.
//   2. Tarefa interna concluída       — a equipe marcou a tarefa como concluída.
//   3. Resultado declarado pela equipe — registros internos na tarefa (declarações, não medição).
//   4. Resultado econômico observado  — comparação de juros pagos registrados, antes e depois, em períodos iguais.
//   5. Benefício atribuível à missão  — nunca inferido aqui: exige evidência de causa que o Arandu não tem.
// Determinístico. Ausência de dado nunca vira zero; sem comparação válida: "Resultado econômico não apurado".
export const OUTCOME_METHODOLOGY = 'mission-outcome-v1';
export const NOT_MEASURED = 'Resultado econômico não apurado.';
export const MIN_DAYS = 30;
export const MAX_DAYS = 180;

const DAY = 86400000;
const iso = (date) => new Date(date).toISOString().slice(0, 10);
const cents = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const m = String(value).match(/^(\d+)(?:\.(\d{1,2}))?$/);
  return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null;
};
const money = (c) => `${c < 0n ? '-' : ''}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, '0')}`;

/** Períodos iguais antes e depois da aprovação, limitados ao que já passou. */
const EXECUTION_LAG_DAYS = 7;

export function comparisonWindows(anchor, today) {
  if (!anchor) return { ok: false, reason: 'no_anchor' };
  const a = Date.parse(`${iso(anchor)}T00:00:00Z`);
  const t = Date.parse(`${iso(today)}T00:00:00Z`);
  const elapsed = Math.floor((t - a) / DAY);
  if (elapsed < MIN_DAYS) return { ok: false, reason: 'after_period_short', elapsed };
  const days = Math.min(elapsed, MAX_DAYS);
  return { ok: true, days, before: { from: iso(a - days * DAY), to: iso(a - DAY) }, after: { from: iso(a), to: iso(a + (days - 1) * DAY) } };
}

/** Juros pagos num período: pagamentos menos estornos; valor ausente é lacuna, não zero. */
function interestIn(payments, window) {
  let total = 0n; let count = 0; let unverified = 0; const gaps = []; const currencies = new Set(); const facilities = new Set();
  for (const p of payments) {
    if (p.paid_on < window.from || p.paid_on > window.to) continue;
    currencies.add(p.currency);
    if (p.facility_id) facilities.add(p.facility_id);
    const value = cents(p.interest_amount);
    if (value === null) { gaps.push(p.paid_on); continue; }
    total += p.entry_kind === 'reversal' ? -value : value;
    count += 1;
    if (p.verification_status === 'unverified') unverified += 1;
  }
  return { total, count, unverified, gaps, currencies, facilities };
}

const ATTRIBUTION_LIMITS = Object.freeze([
  'variação do CDI no período',
  'amortização do principal',
  'renegociação ou novo aditivo contratual',
  'mudança de cronograma ou carência',
  'entrada ou saída de operações',
  'diferença de calendário entre os períodos'
]);

/**
 * @param {{mission:object, task:object|null, notes:number|null, payments:Array<object>|null, facilities:number|null, truncated?:{facilities?:boolean, payments?:boolean}, today:string|Date}} input
 */
export function missionOutcome({ mission, task = null, notes = null, payments = null, facilities = null, truncated = {}, today = new Date() }) {
  const executed = mission?.state === 'completed' && Boolean(mission?.evidence?.task_id);
  const operational = { done: executed, text: executed ? 'Tarefa interna criada e verificada pela missão.' : 'Nenhum efeito executado pela missão.' };
  const taskDone = task?.status === 'done';
  const taskCancelled = task?.status === 'cancelled';
  const taskState = { done: taskDone, status: task?.status ?? null, text: !task ? 'Sem tarefa.' : taskDone ? 'Tarefa marcada como concluída pela equipe.' : taskCancelled ? 'Tarefa cancelada pela equipe.' : 'Tarefa ainda aberta.' };
  const declared = { count: notes, text: notes === null ? 'Registros da equipe não consultados.' : notes ? `${notes} registro(s) da equipe na tarefa. São declarações; não medem resultado.` : 'Nenhum registro da equipe na tarefa.' };

  const observed = { status: 'not_measured', text: NOT_MEASURED, methodology: OUTCOME_METHODOLOGY, component: 'juros pagos registrados', reasons: [] };
  const windows = comparisonWindows(mission?.decided_at, today);
  if (!executed) observed.reasons.push('A missão não executou efeito; não há intervenção a acompanhar.');
  // Os períodos se ancoram na aprovação; execução muito depois misturaria dias sem intervenção no período posterior.
  const lagDays = executed && mission?.closed_at && mission?.decided_at ? Math.floor((Date.parse(mission.closed_at) - Date.parse(mission.decided_at)) / DAY) : 0;
  if (lagDays > EXECUTION_LAG_DAYS) observed.reasons.push(`Execução ${lagDays} dia(s) após a aprovação; o período posterior misturaria dias antes e depois da intervenção.`);
  if (!windows.ok) observed.reasons.push(windows.reason === 'no_anchor' ? 'Sem data de aprovação para separar antes e depois.' : `Passaram ${windows.elapsed} dia(s) desde a aprovação; a comparação exige ao menos ${MIN_DAYS}.`);
  if (payments === null) observed.reasons.push('Pagamentos realizados não consultados.');
  // Tarefa cancelada: a intervenção foi abandonada; comparar antes e depois não acompanha nada.
  if (executed && taskCancelled) observed.reasons.push('A tarefa da missão foi cancelada; não há intervenção concluída a acompanhar.');
  // Leitura cortada no limite não é leitura completa: a soma parcial nunca vira resultado medido.
  if (truncated?.facilities) observed.reasons.push('A entidade tem mais operações CDI do que a leitura cobre; a soma ficaria incompleta.');
  if (truncated?.payments) observed.reasons.push('Há mais pagamentos no período do que a leitura cobre; a soma ficaria incompleta.');
  if (executed && windows.ok && Array.isArray(payments)) {
    const before = interestIn(payments, windows.before);
    const after = interestIn(payments, windows.after);
    const currencies = new Set([...before.currencies, ...after.currencies]);
    observed.period = { days: windows.days, before: windows.before, after: windows.after };
    if (!before.count || !after.count) observed.reasons.push(`Sem pagamentos de juros registrados ${!before.count && !after.count ? 'nos dois períodos' : !before.count ? 'no período anterior' : 'no período posterior'}; ausência não é zero.`);
    if (currencies.size > 1) observed.reasons.push('Pagamentos em moedas diferentes não são somados.');
    // Operação com pagamentos num só período (contratada ou liquidada no meio): a carteira mudou e a diferença mediria isso.
    const oneSided = [...new Set([...before.facilities, ...after.facilities])].filter((f) => !before.facilities.has(f) || !after.facilities.has(f)).length;
    if (oneSided) observed.reasons.push(`${oneSided} operação(ões) com pagamentos em só um dos períodos; a carteira mudou entre eles.`);
    if (before.gaps.length || after.gaps.length) observed.reasons.push(`${before.gaps.length + after.gaps.length} pagamento(s) sem valor de juros informado.`);
    if (!observed.reasons.length) {
      const delta = after.total - before.total;
      Object.assign(observed, { status: 'measured', currency: [...currencies][0] ?? 'BRL', facilities,
        before: { ...windows.before, interest: money(before.total), payments: before.count },
        after: { ...windows.after, interest: money(after.total), payments: after.count },
        delta: money(delta), unverified: before.unverified + after.unverified, scope: 'entity_cdi_portfolio',
        text: `Juros pagos registrados nas operações CDI da entidade: ${money(before.total)} nos ${windows.days} dias antes da aprovação e ${money(after.total)} nos ${windows.days} dias depois.` });
    }
  }
  const attribution = { status: 'not_established', text: observed.status === 'measured'
    ? 'Benefício atribuível à missão não comprovado. A diferença observada pode decorrer de outros fatores.'
    : NOT_MEASURED, limits: ATTRIBUTION_LIMITS };
  return { methodology: OUTCOME_METHODOLOGY, operational, task: taskState, declared, observed, attribution };
}

const brl = (value) => {
  const [whole, frac = '00'] = String(value).replace('-', '').split('.');
  return `${String(value).startsWith('-') ? '-' : ''}R$ ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${frac.padEnd(2, '0')}`;
};
const br = (isoDate) => String(isoDate).split('-').reverse().join('/');

/** Linhas da seção "Resultado da missão", na ordem dos cinco conceitos. Sem número inventado. */
export function outcomeRows(outcome) {
  if (!outcome) return [];
  const o = outcome.observed;
  const observed = o.status === 'measured'
    ? `${o.currency === 'BRL' ? '' : `${o.currency} `}${brl(o.before.interest)} de ${br(o.before.from)} a ${br(o.before.to)} (${o.before.payments} pagamento(s)); ${brl(o.after.interest)} de ${br(o.after.from)} a ${br(o.after.to)} (${o.after.payments} pagamento(s)). Diferença observada: ${brl(o.delta)}. Escopo: toda a carteira CDI da entidade, não só a exposição tratada pela missão.${o.unverified ? ` Inclui ${o.unverified} pagamento(s) ainda não verificado(s) pela equipe.` : ''}`
    : `${o.text} ${o.reasons.join(' ')}`.trim();
  return [
    ['Efeito operacional', outcome.operational.text],
    ['Tarefa interna', outcome.task.text],
    ['Resultado declarado pela equipe', outcome.declared.text],
    ['Resultado econômico observado', observed],
    ['Benefício atribuível à missão', `${outcome.attribution.text}${o.status === 'measured' ? ` Fatores não isolados: ${outcome.attribution.limits.join(', ')}.` : ''}`]
  ];
}
