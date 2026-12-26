// Resultado de uma missão econômica (ARA-44): cinco conceitos que NÃO são equivalentes.
//   1. Efeito operacional executado   — a tarefa interna foi criada e verificada pela missão.
//   2. Tarefa interna concluída       — a equipe marcou a tarefa como concluída.
//   3. Resultado declarado pela equipe — registros internos na tarefa (declarações, não medição).
//   4. Resultado econômico observado  — comparação de juros pagos registrados, antes e depois, em períodos iguais.
//   5. Benefício atribuível à missão  — nunca inferido aqui: exige evidência de causa que o Arandu não tem.
// Determinístico. Ausência de dado nunca vira zero; sem comparação válida: "Resultado econômico não apurado".
import { followUpReview } from './economic-divergence-followup.mjs';
import { missionIndicator } from './mission-state.mjs';

export const OUTCOME_METHODOLOGY = 'mission-outcome-v2';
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
    facilities.add(p.facility_id);
    const value = cents(p.interest_amount);
    if (value === null) { gaps.push(p.paid_on); continue; }
    total += p.entry_kind === 'reversal' ? -value : value;
    count += 1;
    if (p.verification_status === 'unverified') unverified += 1;
  }
  return { total, count, unverified, gaps, currencies, facilities };
}

/** Carteira cujos juros pagos a comparação lê. O dólar fica de fora: juros são registrados na moeda do contrato e não mostram a cotação. */
export const OUTCOME_PORTFOLIO = Object.freeze({ cdi: 'CDI', ipca: 'IPCA' });
const attributionLimits = (name) => Object.freeze([
  `variação do ${name} no período`,
  'amortização do principal',
  'renegociação ou novo aditivo contratual',
  'mudança de cronograma ou carência',
  'entrada ou saída de operações',
  'diferença de calendário entre os períodos'
]);

/**
 * @param {{mission:object, task:object|null, notes:number|null, payments:Array<object>|null, facilities:Array<string>|null, truncated?:{facilities?:boolean, payments?:boolean}, today:string|Date}} input
 */
// `followUp`: acompanhamento das divergências (economic-divergence-followup). undefined = não se aplica ou não foi lido;
// null = consulta falhou; objeto = resultado da comparação (ok ou comparação impossível).
export function missionOutcome({ mission, task = null, notes = null, payments = null, facilities = null, truncated = {}, today = new Date(), followUp = undefined }) {
  const executed = mission?.state === 'completed' && Boolean(mission?.evidence?.task_id);
  const operational = { done: executed, text: executed ? 'Tarefa interna criada e verificada pela missão.' : 'Nenhum efeito executado pela missão.' };
  const taskDone = task?.status === 'done';
  const taskCancelled = task?.status === 'cancelled';
  const taskState = { done: taskDone, status: task?.status ?? null, text: !task ? 'Sem tarefa.' : taskDone ? 'Tarefa marcada como concluída pela equipe.' : taskCancelled ? 'Tarefa cancelada pela equipe.' : 'Tarefa ainda aberta.' };
  const declared = { count: notes, text: notes === null ? 'Registros da equipe não consultados.' : notes ? `${notes} registro(s) da equipe na tarefa. São declarações; não medem resultado.` : 'Nenhum registro da equipe na tarefa.' };

  const observed = { status: 'not_measured', text: NOT_MEASURED, methodology: OUTCOME_METHODOLOGY, component: mission?.kind === 'payment_divergence_review' ? 'divergências de principal' : 'juros pagos registrados', reasons: [] };
  const windows = comparisonWindows(mission?.decided_at, today);
  const indicator = missionIndicator(mission), portfolioName = OUTCOME_PORTFOLIO[indicator] ?? 'CDI';
  if (!executed) observed.reasons.push('A missão não executou efeito; não há intervenção a acompanhar.');
  // Os períodos se ancoram na aprovação; execução muito depois misturaria dias sem intervenção no período posterior.
  const lagDays = executed && mission?.closed_at && mission?.decided_at ? Math.floor((Date.parse(mission.closed_at) - Date.parse(mission.decided_at)) / DAY) : 0;
  if (lagDays > EXECUTION_LAG_DAYS) observed.reasons.push(`Execução ${lagDays} dia(s) após a aprovação; o período posterior misturaria dias antes e depois da intervenção.`);
  if (!windows.ok) observed.reasons.push(windows.reason === 'no_anchor' ? 'Sem data de aprovação para separar antes e depois.' : `${windows.elapsed === 1 ? 'Passou 1 dia' : `Passaram ${windows.elapsed} dias`} desde a aprovação; a comparação exige ao menos ${MIN_DAYS}.`);
  if (mission?.kind === 'payment_divergence_review') observed.reasons.push('O resultado econômico desta revisão de divergências ainda não possui metodologia de medição.');
  else if (indicator && !OUTCOME_PORTFOLIO[indicator]) observed.reasons.push('Os juros pagos são registrados na moeda do contrato e não mostram o efeito da cotação.');
  else if (payments === null) observed.reasons.push('Pagamentos realizados não consultados.');
  // Tarefa cancelada: a intervenção foi abandonada; comparar antes e depois não acompanha nada.
  if (executed && taskCancelled) observed.reasons.push('A tarefa da missão foi cancelada; não há intervenção concluída a acompanhar.');
  // Leitura cortada no limite não é leitura completa: a soma parcial nunca vira resultado medido.
  if (truncated?.facilities) observed.reasons.push(`A entidade tem mais operações ${portfolioName} do que a leitura cobre; a soma ficaria incompleta.`);
  if (truncated?.payments) observed.reasons.push('Há mais pagamentos no período do que a leitura cobre; a soma ficaria incompleta.');
  if (executed && windows.ok && Array.isArray(payments)) {
    const before = interestIn(payments, windows.before);
    const after = interestIn(payments, windows.after);
    const currencies = new Set([...before.currencies, ...after.currencies]);
    observed.period = { days: windows.days, before: windows.before, after: windows.after };
    if (!before.count || !after.count) observed.reasons.push(`Sem pagamentos de juros registrados ${!before.count && !after.count ? 'nos dois períodos' : !before.count ? 'no período anterior' : 'no período posterior'}; ausência não é zero.`);
    if ([...currencies].some((currency) => typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))) observed.reasons.push('Moeda dos pagamentos não comprovada.');
    if (currencies.size > 1) observed.reasons.push('Pagamentos em moedas diferentes não são somados.');
    // Operação com pagamentos num só período (contratada ou liquidada no meio): a carteira mudou e a diferença mediria isso.
    const oneSided = [...new Set([...before.facilities, ...after.facilities])].filter((f) => !before.facilities.has(f) || !after.facilities.has(f)).length;
    if (oneSided) observed.reasons.push(`${oneSided} operação(ões) com pagamentos em só um dos períodos; a cobertura por operação mudou entre eles.`);
    const portfolio = new Set(facilities ?? []);
    if (!Array.isArray(facilities) || portfolio.size !== facilities.length || portfolio.has(null) || portfolio.has(undefined)
      || [...before.facilities, ...after.facilities].some((id) => !portfolio.has(id))) {
      observed.reasons.push(`Identidade das operações ${portfolioName} da entidade não comprovada.`);
    } else if ([...portfolio].some((id) => !before.facilities.has(id) || !after.facilities.has(id))) {
      observed.reasons.push(`A carteira ${portfolioName} consultada inclui operações sem pagamentos registrados nos dois períodos.`);
    }
    if (before.gaps.length || after.gaps.length) observed.reasons.push(`${before.gaps.length + after.gaps.length} pagamento(s) sem valor de juros informado.`);
    if (!observed.reasons.length) {
      const delta = after.total - before.total;
      Object.assign(observed, { status: 'measured', currency: [...currencies][0], facilities: portfolio.size,
        before: { ...windows.before, interest: money(before.total), payments: before.count },
        after: { ...windows.after, interest: money(after.total), payments: after.count },
        delta: money(delta), direction: delta > 0n ? 'increase' : delta < 0n ? 'decrease' : 'unchanged', unverified: before.unverified + after.unverified, scope: `entity_${indicator ?? 'cdi'}_portfolio`,
        text: `Juros pagos registrados nas operações ${portfolioName} da entidade: ${money(before.total)} nos ${windows.days} dias antes da aprovação e ${money(after.total)} nos ${windows.days} dias depois.` });
    }
  }
  const attribution = { status: 'not_established', text: observed.status === 'measured'
    ? 'Benefício atribuível à missão não comprovado. A diferença observada pode decorrer de outros fatores.'
    : NOT_MEASURED, limits: attributionLimits(indicator === 'fx' ? 'dólar' : portfolioName) };
  const review = mission?.kind === 'payment_divergence_review'
    ? (followUp === undefined
      ? { status: 'insufficient_evidence', text: 'Reavalie a investigação e os pagamentos registrados após a revisão humana; o efeito econômico ainda não foi medido.' }
      : followUpReview(followUp, { taskDone }))
    : observed.status !== 'measured'
    ? { status: 'insufficient_evidence', text: 'Os registros disponíveis ainda não sustentam uma reavaliação econômica.' }
    : observed.direction === 'unchanged'
      ? { status: 'no_observed_change', text: 'Os juros registrados foram iguais nos dois períodos.' }
      : observed.unverified
        ? { status: 'verify_records', text: 'Confira os pagamentos pendentes de verificação antes de reavaliar a decisão.' }
        : { status: 'review_candidate', text: 'A diferença observada pode ser examinada em revisão humana. Materialidade e atribuição permanecem em aberto.' };
  return { methodology: OUTCOME_METHODOLOGY, operational, task: taskState, declared, observed, attribution, review,
    ...(mission?.kind === 'payment_divergence_review' && followUp !== undefined ? { followup: followUp ?? { ok: false, reason: 'not_consulted' } } : {}) };
}

const formatMoney = (value, currency) => {
  const [whole, frac = '00'] = String(value).replace('-', '').split('.');
  return `${String(value).startsWith('-') ? '-' : ''}${currency === 'BRL' ? 'R$' : currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${frac.padEnd(2, '0')}`;
};
const br = (isoDate) => String(isoDate).split('-').reverse().join('/');

/** Linhas da seção "Resultado da missão", na ordem dos cinco conceitos. Sem número inventado. */
export function outcomeRows(outcome) {
  if (!outcome) return [];
  const o = outcome.observed;
  const observed = o.status === 'measured'
    ? `${formatMoney(o.before.interest, o.currency)} de ${br(o.before.from)} a ${br(o.before.to)} (${o.before.payments} pagamento(s)); ${formatMoney(o.after.interest, o.currency)} de ${br(o.after.from)} a ${br(o.after.to)} (${o.after.payments} pagamento(s)). Diferença observada: ${formatMoney(o.delta, o.currency)}. Escopo: carteira CDI consultada da entidade, conforme a composição acessível na leitura.${o.unverified ? ` Inclui ${o.unverified} pagamento(s) ainda não verificado(s) pela equipe.` : ''}`
    : `${o.text} ${o.reasons.join(' ')}`.trim();
  return [
    ['Efeito operacional', outcome.operational.text],
    ['Tarefa interna', outcome.task.text],
    ['Resultado declarado pela equipe', outcome.declared.text],
    ['Resultado econômico observado', observed],
    ...(outcome.review ? [['Reavaliação econômica', outcome.review.text]] : []),
    ['Benefício atribuível à missão', `${outcome.attribution.text}${o.status === 'measured' ? ` Fatores não isolados: ${outcome.attribution.limits.join(', ')}.` : ''}`]
  ];
}
