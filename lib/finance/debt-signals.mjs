// Dívida e missões em andamento na fila "Precisa de você" do Painel (ARA-58). Puro: usa as regras e os textos da Central, com as linhas
// que a API já leu como a pessoa. Aqui só se decide o que é passo DELA e o que já está dito em outra linha do Painel.
import { brDay } from './format.mjs';
import { OPERATION_NEXT, operationReason } from './economic-operations-queue.mjs';
import { operationActionHref, portfolioHref } from './intent-actions.mjs';
import { endingAmountText, endingBlock, endingPending, endingUnderway, replacementText } from './operation-endings-copy.mjs';
import { leftoverFact, leftoverLabel } from './operation-leftovers-copy.mjs';
import { missionHref } from './mission-state.mjs';
import { moneyText } from './display-text.mjs';

/** Linhas por assunto; o resto vira uma linha só, que leva à lista completa. */
const SHOWN = 3;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Com menos que isto, trocar uma dívida já é urgente: convite, resposta e contratação levam semanas. */
const SOON_DAYS = 30;
const daysTo = (today, day) => Math.round((Date.parse(day) - Date.parse(today)) / 86400000);
const enc = encodeURIComponent;
/** Tempo decorrido: a data exata já está no texto da linha. */
const elapsed = (event, days) => (days >= 0 ? `${event} hoje` : `${event} há ${plural(-days, 'dia', 'dias')}`);
const capped = (items, more) => (items.length > SHOWN + 1 ? [...items.slice(0, SHOWN), more(items.slice(SHOWN))] : items);
const where = (nameOf, id) => (id ? nameOf(id) ?? null : 'Nível de grupo');
const joined = (...parts) => parts.filter(Boolean).join(' · ');

function endingItem(e, { manage, edits, nameOf }) {
  const block = endingBlock(e), request = e.request ? `/finance/rfq.html?id=${enc(e.request.id)}` : null;
  const base = { source: 'debt', rank: e.days <= SOON_DAYS ? 1 : 2, due: e.days, tone: 'warning', icon: 'clock', kind: 'Vencimento', contract_id: e.contract_id, facility_id: e.facility_id, detail: joined(where(nameOf, e.legal_entity_id), `${endingAmountText(e)} ${replacementText(e)}`),
    record: { type: 'facility', id: e.facility_id }, secondary: e.legal_entity_id ? { label: 'Ver no plano de caixa', href: `/finance/economic-impact.html?entidade=${enc(e.legal_entity_id)}&cenario=liquidity` } : null };
  if (e.state === 'no_contract') return edits ? { ...base, title: `Vincular contrato: ${e.operation}`, cta: 'Vincular', href: operationActionHref('vincular-contrato', e.facility_id) } : null;
  if (!manage || !['request', 'none'].includes(e.state)) return null;
  if (e.state === 'none') return { ...base, title: `Termina sem substituição registrada: ${e.operation}`, cta: 'Preparar solicitação', href: `/finance/new-rfq.html?refinance=${enc(e.facility_id)}` };
  return block ? { ...base, rfq: e.request.id, blocked: true, title: `${block.label}: ${e.operation}`, cta: block.kind === 'offers' ? 'Ver propostas' : 'Ver solicitação', href: block.kind === 'offers' ? `${request}#comparacao` : request }
    : { ...base, rfq: e.request.id, title: `Substituição ainda em rascunho: ${e.operation}`, cta: 'Abrir', href: request };
}

/** Parcelas dos próximos dias numa linha só: o valor é o principal do cronograma, e moedas não são somadas. */
function dueItem(rows, { today, nameOf }) {
  const [first] = rows, one = rows.length === 1, amount = (row) => `${moneyText(row.principal, row.currency)} de principal`, entities = new Set(rows.map((row) => row.legal_entity_id));
  const listed = rows.slice(0, 3).map((row) => `${row.operation}, ${amount(row)} em ${brDay(row.due_on)}`), more = rows.length - listed.length;
  const entity = entities.size === 1 ? first.legal_entity_id : null;
  return { source: 'debt', rank: 2, due: daysTo(today, first.due_on), tone: 'neutral', icon: 'calendar', kind: 'Parcela', title: one ? `Parcela a pagar: ${first.operation}` : `${rows.length} parcelas a pagar em 7 dias`,
    detail: joined(entities.size === 1 ? where(nameOf, first.legal_entity_id) : null, one ? `${amount(first)} em ${brDay(first.due_on)}. Os juros não entram neste valor.` : `${listed.join('; ')}${more > 0 ? `; e mais ${more}` : ''}. Os juros não entram nestes valores.`),
    cta: 'Ver no calendário', href: `/finance/calendar.html${entity ? `?entidade=${enc(entity)}` : ''}`, ...(one ? { record: { type: 'facility', id: first.facility_id } } : {}) };
}

/** Exceções pedidas por outra pessoa, para quem pode decidir. A tarefa do mesmo período não aparece à parte. */
export function exceptionSignals({ exceptions, manage, nameOf = () => null }) {
  if (!manage) return [];
  return capped((exceptions ?? []).map((row) => ({ source: 'contract', rank: 1, tone: 'accent', icon: 'checkCircle', kind: 'Decisão', title: `Decidir a exceção: ${row.title}`, why: 'Espera a sua decisão',
    detail: joined(where(nameOf, row.legal_entity_id), 'O pedido é de outra pessoa da equipe. A exceção não muda o resultado medido.'), cta: 'Decidir', href: `/finance/covenants.html?id=${enc(row.id)}`, covers: row.task_id ? [row.task_id] : [] })),
  (rest) => ({ source: 'contract', rank: 1, tone: 'accent', icon: 'checkCircle', kind: 'Decisão', title: `Mais ${plural(rest.length, 'exceção espera', 'exceções esperam')} a sua decisão`, detail: 'Covenants lista cada pedido, com o resultado medido e a justificativa.', cta: 'Ver', href: '/finance/covenants.html' }));
}

/**
 * @param {{ debt:{endings:object[]|null,leftovers:object[]|null,missing:object[]|null,review:object[]|null,due:object[]|null}, manage:boolean, edits:boolean,
 *           today:string, nameOf:(id:string)=>string|null }} input  parte nula = leitura que falhou
 * @returns {{ items:object[], notes:object[], unread:boolean }} `notes`: valor a pagar das operações cuja renovação já pode estar na fila
 */
export function debtSignals({ debt, manage, edits, today, nameOf = () => null }) {
  const { endings, leftovers, missing, review, due } = debt, items = [], left = new Set((leftovers ?? []).map((row) => row.facility_id));
  if (edits) items.push(...capped((leftovers ?? []).map((l) => ({ source: 'debt', rank: 1, due: daysTo(today, l.since), why: elapsed(l.reason === 'replaced' ? 'Substituta começou' : 'Venceu', daysTo(today, l.since)), tone: 'warning', icon: 'alert', kind: 'Quitação',
    title: `${leftoverLabel(l)}: ${l.operation}`, detail: joined(where(nameOf, l.legal_entity_id), `${leftoverFact(l)} Confirme se foi quitada.`), cta: 'Registrar quitação', href: operationActionHref('encerrar-operacao', l.facility_id), secondary: { label: 'Ver operação', href: `/finance/portfolio.html#facility-${enc(l.facility_id)}` },
    settles: l.reason === 'replaced' ? l.contract_id : null, record: { type: 'facility', id: l.facility_id } })),
  (rest) => ({ source: 'debt', rank: 1, tone: 'warning', icon: 'alert', kind: 'Quitação', title: `Mais ${plural(rest.length, 'operação vencida ou substituída que segue ativa', 'operações vencidas ou substituídas que seguem ativas')}`, detail: 'A Carteira mostra cada uma, com o passo para confirmar a quitação.', cta: 'Ver', href: '/finance/portfolio.html' })));
  // Contratada, em andamento ou com renovação iniciada: o processo já tem a própria linha no Painel.
  const pending = (endings ?? []).filter((e) => endingPending(e) && !left.has(e.facility_id));
  items.push(...capped(pending.filter((e) => !endingUnderway(e)).map((e) => endingItem(e, { manage, edits, nameOf })).filter(Boolean),
    (rest) => ({ source: 'debt', rank: 2, due: rest[0].due, tone: 'warning', icon: 'clock', kind: 'Vencimento', title: `Mais ${plural(rest.length, 'operação termina', 'operações terminam')} em 90 dias`, detail: 'O calendário mostra a data e o valor de cada uma.', cta: 'Ver', href: '/finance/calendar.html' })));
  // A última parcela de uma operação que termina sem substituta contratada já está na linha dela.
  const ends = new Set(pending.map((e) => e.facility_id)), coming = edits ? (due ?? []).filter((row) => !(row.last && ends.has(row.facility_id))) : [];
  if (coming.length) items.push(dueItem(coming, { today, nameOf }));
  const count = (rows) => rows.reduce((sum, row) => sum + row.count, 0), only = (rows) => (new Set(rows.map((row) => row.legal_entity_id)).size === 1 ? rows[0].legal_entity_id : null);
  if (edits && missing?.length) {
    const since = missing.map((row) => row.since).filter(Boolean).sort()[0];
    items.push({ source: 'debt', rank: 3, tone: 'neutral', icon: 'info', kind: 'Dados', title: count(missing) === 1 ? 'Registrar 1 parcela vencida sem pagamento lançado' : `Registrar ${count(missing)} parcelas vencidas sem pagamento lançado`, why: 'Sem o pagamento, o custo fica incompleto',
      detail: joined(plural(missing.length, 'operação', 'operações'), since ? `a mais antiga venceu em ${brDay(since)}` : null, 'falta de registro não prova que a parcela não foi paga'), cta: 'Registrar', href: portfolioHref(only(missing), 'registrar-pagamentos') });
  }
  if (manage && review?.length) items.push({ source: 'debt', rank: 2, tone: 'accent', icon: 'checkCircle', kind: 'Conferência', title: `Conferir ${plural(count(review), 'pagamento lançado', 'pagamentos lançados')} por outra pessoa`, why: 'Quem lançou não confere',
    detail: joined(plural(review.length, 'operação', 'operações'), 'ninguém conferiu ainda contra o comprovante'), cta: 'Conferir', href: portfolioHref(only(review), 'conferir-pagamentos') });
  return { items, unread: endings === null || leftovers === null || missing === null || !due || (manage && review === null) || pending.some((e) => e.state === 'unread'),
    notes: pending.filter((e) => e.contract_id).map((e) => ({ contract_id: e.contract_id, text: `${e.operation}: ${endingAmountText(e).replace(/^[OT]/, (first) => first.toLowerCase())}` })) };
}

/**
 * Missões que já passaram da decisão e esperam alguém: executar ou conferir, reavaliar, comparar e concluir a revisão. A decisão em si vem da fila de decisões.
 * @param {{ groups:object, tasks:object[], viewer:{id?:string}, edits:boolean, executes:boolean, nameOf:(id:string)=>string|null }} input  `tasks`: tarefas abertas que a pessoa lê
 */
export function missionWorkSignals({ groups, tasks = [], viewer = {}, edits, executes, nameOf = () => null }) {
  const seen = new Set(), rows = [], open = new Map(tasks.map((task) => [task.id, task]));
  const add = (m, rank, tone) => {
    const href = missionHref({ id: m.mission_id, legal_entity_id: m.legal_entity_id });
    if (!href || seen.has(m.mission_id)) return;
    seen.add(m.mission_id);
    const reason = operationReason(m.reason);
    rows.push({ source: 'economic', rank, tone, icon: 'flag', kind: 'Missão', title: `${OPERATION_NEXT[m.reason] ?? 'Ver missão'}: ${m.objective}`, detail: joined(where(nameOf, m.legal_entity_id), m.note ?? reason.text), why: reason.label, cta: OPERATION_NEXT[m.reason] ?? 'Ver missão', href, covers: m.task_id ? [m.task_id] : [], record: { type: 'economic_mission', id: m.mission_id } });
  };
  if (executes) for (const m of groups.act_now ?? []) add(m, 1, 'danger');
  if (edits) {
    for (const m of [...groups.reevaluate ?? [], ...groups.comparable ?? []]) add(m, 2, 'warning');
    // A revisão é de quem tem a tarefa. Sem responsável, é de quem puder assumir; com outra pessoa, não entra aqui.
    for (const m of groups.review_open ?? []) { const task = open.get(m.task_id); if (task && (!task.assignee_id || task.assignee_id === viewer.id)) add(m, 2, 'accent'); }
  }
  return capped(rows, (rest) => ({ source: 'economic', rank: Math.min(...rest.map((row) => row.rank)), tone: 'accent', icon: 'flag', kind: 'Missão', title: `Mais ${plural(rest.length, 'missão pede', 'missões pedem')} um passo`, detail: 'Missões lista cada uma, com o que falta.', cta: 'Ver', href: '/finance/missions.html' }));
}

/** Tarefa que a missão já mostra não conta de novo entre as sem responsável. */
function stillUnassigned(row, shown) {
  const left = row.unassignedIds.filter((id) => !shown.has(id)).length;
  return left === row.unassignedIds.length ? row : left ? { ...row, title: row.titleOf(left) } : null;
}

/**
 * Um assunto, uma linha: a dívida entra na renovação que já está na lista, a quitação responde pelo contrato substituído, e a missão, pela tarefa dela.
 * @param {object[]} items linhas que o Painel já tem  @param {{items:object[],notes?:object[]}} debt  @param {object[]} work missões em andamento
 */
export function withDebt(items, debt = { items: [], notes: [] }, work = []) {
  const settled = new Set(debt.items.map((row) => row.settles).filter(Boolean)), tasks = new Set(work.flatMap((row) => row.covers ?? []));
  const renewing = new Map(items.filter((row) => row.kind === 'Renovação').map((row) => [row.renews, row]));
  // Preparar a troca é o mesmo passo de decidir a renovação que já está na lista.
  const owed = debt.items.filter((row) => row.kind !== 'Vencimento' || row.blocked || !row.contract_id || !renewing.has(row.contract_id)), drafts = new Set(owed.map((row) => row.rfq).filter(Boolean));
  // Troca em curso que não chega a tempo já diz em que pé estão a solicitação e a dívida: o prazo de resposta que passou, a
  // avaliação e o aviso prévio do mesmo contrato entram nela, com o prazo mais antigo.
  const taken = new Set();
  for (const row of owed.filter((item) => item.blocked)) {
    const same = items.filter((item) => !taken.has(item) && (item.settledBy === 'comparison' && item.rfq === row.rfq || item.kind === 'Renovação' && item.settledBy === 'request' && item.renews === row.contract_id));
    for (const item of same) {
      taken.add(item);
      if (item.fact) row.detail = `${row.detail} ${item.fact}`;
      if (item.covers) row.covers = [...(row.covers ?? []), ...item.covers];
    }
    const first = same.filter((item) => item.due < 0).sort((a, b) => a.due - b.due)[0];
    if (same.some((item) => item.tone === 'danger')) row.tone = 'danger';
    if (first) { row.due = first.due; row.why = elapsed(first.late, first.due); }
  }
  const kept = items.map((row) => (row.unassignedIds ? stillUnassigned(row, tasks) : row)).filter((row) => row && !taken.has(row) && !(row.kind === 'Contrato' && settled.has(row.renews)) && !(row.taskId && tasks.has(row.taskId)) && !(row.kind === 'Rascunho' && drafts.has(row.rfq)));
  for (const contract of new Set((debt.notes ?? []).map((note) => note.contract_id))) {
    if (taken.has(renewing.get(contract))) continue;
    const row = renewing.get(contract), notes = debt.notes.filter((note) => note.contract_id === contract);
    if (row) row.detail = `${row.detail} · ${notes[0].text}${notes.length > 1 ? ` Mais ${plural(notes.length - 1, 'operação', 'operações')} no mesmo contrato.` : ''}`;
  }
  return [...kept, ...owed, ...work];
}
