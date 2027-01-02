// Fila de resolução da Central (ARA-51): uma lista só do que precisa de alguém, montada com o que as leituras existentes já
// devolvem (briefing, fila de operações, estrutura da dívida, investigações e tarefas). Função pura, sem DOM.
//
//  - não calcula valor, não pontua, não recomenda e não grava: organiza registros que já existem;
//  - cada problema aparece uma vez: a proposta nascida de um evento carrega o evento como origem, e a investigação aberta
//    sobre um fato fica no próprio fato;
//  - leitura que falhou vira aviso de leitura, nunca "nada a fazer";
//  - a ordem é explicável: o que está travado ou vencendo, o que só espera pela pessoa que lê, o que passou do limite, o que
//    passou do prazo, o que espera decisão, o que tem prazo, o que já está em andamento e, por fim, os dados que faltam.
import { missingPayoff } from './balance-reconciliation.mjs';
import { differenceLine, movementLines, pendingMovement, reconciliationTaskTitle } from './balance-reconciliation-copy.mjs';
import { COMMITMENT_DAYS, windowPrincipal } from './central-brief.mjs';
import { agreementLine, agreementTaskTitle, BLOCKED, differenceText, TO_CONFIRM } from './record-agreement-copy.mjs';
import { guaranteeDue, guaranteeNote } from './debt-guarantees.mjs';
import { endingAmountText, endingBlock, endingLine, endingPending, endingUnderway, replacementLabel, replacementText } from './operation-endings-copy.mjs';
import { LEFTOVER_UNREAD, leftoverContract, leftoverEffect, leftoverFact, leftoverLabel, leftoverStep } from './operation-leftovers-copy.mjs';
import { canRole } from './permissions.mjs';
import { moneyText } from './display-text.mjs';
import { canSimulateClause, clauseScenarioHref } from './covenant-scenario-link.mjs';
import { covenantConclusion, covenantOverdue, covenantValue } from './covenant-panel-copy.mjs';
import { afterMeasurementText } from './debt-since-measurement.mjs';
import { brDay } from './format.mjs';
import { OPERATION_NEXT, operationReason, operationGapText } from './economic-operations-queue.mjs';
import { missionHref, investigationHref } from './mission-state.mjs';
import { journeyForFact, objectiveLabel } from './economic-investigation-copy.mjs';
import { BATCH_INDEXERS, operationActionHref, portfolioHref } from './intent-actions.mjs';
import { materialEventSummary } from './material-event-summary.mjs';
import { reopenScenarioHref } from './saved-scenarios-copy.mjs';
import { investigationsUnread } from './investigation-followup.mjs';
import { leftCountLine, leftCounts } from './maturity-only.mjs';

export const RESOLUTION_GROUPS = Object.freeze([
  { key: 'act', label: 'Executar e verificar' },
  { key: 'decide', label: 'Decidir' },
  { key: 'investigate', label: 'Investigar' },
  { key: 'data', label: 'Completar dados' }
]);

const RANK = { blocked: 0, yours: 1, limit: 2, late: 3, decide: 4, due: 5, open: 6, data: 7 };
const RANK_TEXT = Object.freeze({ blocked: 'Parado ou vencendo agora', yours: 'Espera a sua decisão', late: 'Prazo vencido', limit: 'Fora do esperado e ainda sem tratamento', decide: 'Espera decisão de uma pessoa', due: 'Tem prazo ou marco previsto',
  open: 'Trabalho já começado', data: 'Falta dado para responder' });
const URGENT = new Set(['effect_unknown', 'effect_not_verified_yet', 'approval_expired', 'approval_without_deadline', 'approval_expiring', 'approved_not_executed']);
const APPROVERS = ['admin', 'finance_manager'];
const OPEN_INVESTIGATION = ['open', 'paused'];
/** Missão encerrada por decisão ou efeito: o evento foi tratado. Falha ou prazo vencido não trata nada: o evento volta. */
const SETTLED_MISSION = ['completed', 'rejected', 'cancelled'];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const NOBODY = 'Sem responsável';
const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 10) : null);
const signed = (amount) => ({ amount: amount.replace(/^-/, ''), sign: amount.startsWith('-') ? 'down' : 'up' });

/** Quem precisa agir numa proposta, visto por quem está lendo. A API confere de novo papel e segregação. */
function decider(proposedBy, viewer) {
  if (!APPROVERS.includes(viewer?.role)) return { who: 'Quem tem papel de aprovação', mine: false };
  if (proposedBy && proposedBy === viewer.id) return { who: 'Outra pessoa com papel de aprovação: a proposta é sua', mine: false };
  return { who: 'Você ou outra pessoa com papel de aprovação', mine: true };
}

/** Tarefa interna do Arandu ligada ao contrato e com o mesmo título: é como a fila reconhece o que já foi atribuído. */
const taskFor = (tasks, option) => (tasks ?? []).find((t) => t.related_type === 'contract' && t.related_id === option.contract_id && t.title === option.title) ?? null;

export const contractHref = (id) => `/finance/contracts.html?abrir=contrato#contract-${encodeURIComponent(id)}`;
/** O contrato com o formulário de termos já aberto. */
const termsHref = (id) => `/finance/contracts.html?abrir=termos#contract-${encodeURIComponent(id)}`;
const DATA_NEXT = {
  balance: { verb: 'Registrar saldo', action: 'registrar-saldo' }, indexer: { verb: 'Informar indexador', action: 'completar-operacao' }, maturity: { verb: 'Informar vencimento', action: 'completar-operacao' }, dates: { verb: 'Conferir datas', action: 'completar-operacao' },
  schedule: { verb: 'Conferir cronograma', action: 'registrar-cronograma' }, schedule_missing: { verb: 'Registrar cronograma', action: 'registrar-cronograma' }, contract: { verb: 'Vincular contrato', action: 'vincular-contrato' }, terms: { verb: 'Registrar termos', contract: termsHref }, conflict: { verb: 'Conferir contrato', contract: contractHref }
};
/** A tarefa é a mesma, venha do vencimento ou do fim da operação: quem já criou uma não vê a outra pedida de novo. */
const maturityTaskTitle = (operation) => `Preparar próximo vencimento: ${operation}`.slice(0, 200);
export const facilityHref = (id) => `/finance/portfolio.html#facility-${encodeURIComponent(id)}`;
/** Onde completar um dado que falta (chave de cobertura do Twin) numa operação, com o formulário já aberto. Quem só consulta chega ao registro. */
export function dataStep(gap, operation, from = null, edits = true) {
  const wanted = DATA_NEXT[gap] ?? { verb: 'Completar', action: 'completar-operacao' };
  const toContract = wanted.contract && operation?.contract_id;
  if (!edits) return toContract ? { verb: 'Ver contrato', href: contractHref(operation.contract_id) } : { verb: 'Ver operação', href: facilityHref(operation.facility_id) };
  // Termos ficam no contrato: sem contrato vinculado, o passo é vincular um.
  const step = wanted.contract && !toContract ? DATA_NEXT.contract : wanted;
  return { verb: step.verb, href: toContract ? wanted.contract(operation.contract_id) : operationActionHref(step.action ?? 'completar-operacao', operation.facility_id, from) };
}
/**
 * Lacunas de uma operação que são pendência de verdade. A que só existe por causa de outra não é contada junto: cronograma sem
 * saldo com que conferir, e termos sem contrato em que registrar.
 */
export const rootGaps = (gaps) => gaps.filter((g) => !(g.id === 'schedule' && gaps.some((x) => x.id === 'balance')) && !(g.id === 'terms' && gaps.some((x) => x.id === 'contract')));
const twinHref = (entity, tab) => `/finance/twin.html?entidade=${encodeURIComponent(entity)}#${tab}`;
const scheduleHref = (entity) => `/finance/spend.html?entidade=${encodeURIComponent(entity)}#cronograma`;
/** Quem não abre investigação recebe a leitura do mesmo assunto. */
const factReading = (kind, entity) => (kind === 'payment_divergence' ? ['Ver cronograma pago', scheduleHref(entity)]
  : ['maturity', 'commitment_concentration'].includes(kind) ? ['Ver vencimentos', twinHref(entity, 'vencimentos')] : ['Ver custos', twinHref(entity, 'custos')]);

/**
 * @param {{ entity:string, briefing:object, operations:object|null, structure:object|null, investigations:object[]|null,
 *           tasks:object[]|null, viewer:{id?:string,role?:string}, work?:{items:object[],unread:string[]} }} input
 *   `work` traz solicitações, aprovações, cláusulas e renovações (resolution-work.mjs).
 *   `agreement` é a comparação entre documento, contrato e cadastro; `balances`, a conferência de saldo e pagamentos; ausente = não pedida.
 *   `diRows` vem de `cdiRows` (central-brief.mjs): zero operações em CDI, e o monitor do CDI não é pendência.
 *   `manage`: a pessoa pode criar solicitações; sem isso, a operação que termina leva ao contrato.
 *   `savedChanges` é o que mudou desde cada cenário guardado (saved-scenario-changes.mjs): só então o cenário pede alguém.
 *   `pending` são as parcelas vencidas sem lançamento e os pagamentos que esperam a conferência da pessoa (payment-review.mjs).
 *   Leitura nula significa que ela falhou: entra em `unread`, nunca como ausência de pendência.
 */
export function buildResolutionQueue({ entity, briefing, operations = null, structure = null, investigations = null, tasks = null, tasksPartial = false, viewer = {}, work = null, agreement, balances, savedChanges, diRows = null, pending, manage = false }) {
  const items = [];
  const unread = [...(work?.unread ?? [])];
  const facilities = new Map((structure?.structure?.operations ?? []).map((o) => [o.facility_id, o]));
  // O verbo do passo é de quem pode dá-lo. Para os outros, o registro continua a um clique, só para ler.
  const edits = !viewer?.role || canRole(viewer.role, 'edit_profile'), executes = !viewer?.role || canRole(viewer.role, 'create_rfq');
  const push = (item) => items.push({ figures: [], why: null, when: null, who: null, gaps: [], origin: [], operations: [], links: [], assign: [], task: null, href: null, investigation: null, record: null, approval: null, mine: false, order: 1e6, ...item, reason: RANK_TEXT[item.rank] });

  // ── Missões: propostas, execuções, reavaliações e revisões (todas as entidades que a pessoa lê).
  const missions = new Map();
  const reference = new Map([...(briefing?.pending_decisions ?? []), ...(briefing?.in_flight ?? []), ...(briefing?.recent_results ?? [])].map((m) => [m.mission_id, m]));
  const estimateFigure = (estimate) => (estimate?.delta_installments ? [{ ...signed(estimate.delta_installments), currency: 'BRL', label: 'nas parcelas', basis: 'Calculado na proposta', horizon_months: estimate.horizon_months ?? null }] : []);
  let order = 0;
  const addMission = (m, group, rank, fields) => {
    const known = reference.get(m.mission_id);
    const reason = operationReason(m.reason ?? 'awaiting_decision');
    const item = { key: `mission:${m.mission_id}:${fields.suffix ?? m.reason ?? 'awaiting_decision'}`, group, kind: 'mission', mission_id: m.mission_id, entity_id: m.legal_entity_id, title: m.objective, status: { label: reason.label, tone: reason.tone }, rank, order: order++,
      what: m.note ?? reason.text, figures: estimateFigure(m.estimate), href: missionHref(m),
      origin: known?.investigation_title ? [`Da investigação "${known.investigation_title}"`] : known?.origin_label ? [known.origin_label] : [], ...fields };
    push(item);
    missions.set(m.mission_id, items.at(-1));
  };
  const queue = operations?.groups ?? null;
  const decide = queue ? queue.decide ?? [] : briefing?.pending_decisions ?? [];
  if (queue) {
    for (const m of queue.act_now ?? []) addMission(m, 'act', URGENT.has(m.reason) ? 'blocked' : 'due', { when: m.until ? { at: m.until, label: 'Vale até' } : m.since ? { at: m.since, label: 'Desde' } : null, who: 'Quem tem papel de aprovação', next: (executes && OPERATION_NEXT[m.reason]) || 'Ver missão' });
    for (const m of queue.reevaluate ?? []) addMission(m, 'act', 'due', { when: m.since ? { at: m.since, label: 'Devida desde' } : null, who: 'Quem edita missões', next: edits ? OPERATION_NEXT.reevaluation_due : 'Ver missão' });
    for (const m of queue.comparable ?? []) addMission(m, 'act', 'due', { when: m.since ? { at: m.since, label: 'Possível desde' } : null, who: 'Quem acompanha a missão', next: edits ? OPERATION_NEXT.comparison_ready : 'Ver missão' });
    for (const m of queue.review_open ?? []) {
      // Uma missão, um item: a reavaliação ou a comparação já está na fila e diz que a revisão continua aberta.
      const same = missions.get(m.mission_id);
      if (same) { same.what = `${same.what} A revisão da equipe continua aberta.`; continue; }
      addMission(m, 'act', 'due', { when: m.since ? { at: m.since, label: 'Aberta desde' } : null, who: 'Responsável pela tarefa interna', next: edits ? OPERATION_NEXT.review_task_open : 'Ver missão' });
    }
    for (const gap of operations.gaps ?? []) unread.push(operationGapText(gap));
  } else unread.push('Execuções e reavaliações não puderam ser verificadas agora. Isso não indica que não existam.');
  for (const m of decide) {
    const { who, mine } = decider(m.proposed_by, viewer);
    const since = m.since ?? m.proposed_at ?? null;
    addMission(m, 'decide', 'decide', { when: since ? { at: since, label: 'Proposta em' } : null, who, mine, next: mine ? 'Decidir' : 'Ver proposta' });
  }

  // ── Mudanças materiais do CDI. Com missão ainda na fila, o evento vira a origem dela; encerrada, já foi tratado.
  const settledEvents = [];
  for (const e of briefing?.material_events ?? []) {
    const summary = materialEventSummary(e.metadata);
    const origin = summary?.rate ? { kind: 'rate', before: summary.rate.before, after: summary.rate.after, at: e.happened_at } : { kind: 'event', at: e.happened_at };
    const mission = e.disposition?.mission;
    if (mission?.mission_id && missions.has(mission.mission_id)) { missions.get(mission.mission_id).event = { ...origin, id: e.id, summary }; continue; }
    const inv = e.investigation;
    if ((mission && SETTLED_MISSION.includes(mission.state)) || (inv?.status === 'linked' && inv.investigation?.state === 'consolidated')) { settledEvents.push(e.id); continue; }
    const linked = inv?.status === 'linked' ? inv.investigation : null;
    // Missão ligada que a fila não trouxe (outra leitura falhou ou o estado não foi lido): o caminho é a própria missão.
    const waiting = mission && ['proposed', 'approved', 'executing', 'verifying', null].includes(mission.state) ? missionHref(mission) : null;
    const reads = !edits && !linked && !waiting;
    push({ key: `event:${e.id}`, group: 'investigate', kind: 'event', event_id: e.id, disposition: e.disposition ?? null, entity_id: entity, title: 'O CDI mudou acima do limite da empresa', event: { ...origin, id: e.id, summary }, rank: linked ? 'open' : 'limit',
      status: linked ? { label: inv.label, tone: inv.tone } : { label: e.disposition?.label ?? 'Evento material', tone: e.disposition?.tone ?? 'warning' },
      what: e.disposition?.text ?? 'O monitor detectou uma mudança do CDI acima do limiar da política.', when: { at: e.happened_at, label: 'Detectado em' },
      figures: (summary?.exposures ?? []).slice(0, 1).map((x) => ({ ...signed(x.delta), currency: 'BRL', label: x.name, basis: 'Calculado pelo monitor', horizon_months: x.horizon_months })),
      gaps: summary?.not_calculated ? [`${plural(summary.not_calculated, 'operação ficou', 'operações ficaram')} fora do cálculo por falta de dado.`] : [],
      operations: (summary?.exposures ?? []).map((x) => x.facility_id).filter((id) => facilities.has(id)),
      investigation: linked ? { ...linked, legal_entity_id: linked.legal_entity_id ?? entity } : null, href: linked ? investigationHref({ id: linked.id, legal_entity_id: linked.legal_entity_id ?? entity }) : reads ? twinHref(entity, 'cdi') : waiting,
      next: linked ? (edits ? 'Continuar investigação' : 'Ver investigação') : waiting ? 'Ver missão' : reads ? 'Ver exposição ao CDI' : inv?.status === 'unavailable' ? null : 'Abrir investigação', action: linked || waiting || reads ? null : inv ? 'start-event' : 'ask-event' });
  }

  // ── Covenants medidos fora do limite ou com medição atrasada. Fora do limite é fato para revisão, não descumprimento.
  // Cláusula que o acompanhamento de covenants também traz aparece uma vez, com o prazo e o próximo passo dele.
  const covenants = structure?.covenants;
  const simulate = (c) => (canSimulateClause({ ...c, kind: 'financial_covenant' }) ? [{ label: 'Simular em um cenário', href: clauseScenarioHref({ obligation_id: c.obligation_id, legal_entity_id: c.legal_entity_id ?? entity }) }] : []);
  const clauses = new Map((work?.items ?? []).filter((i) => i.kind === 'clause').map((i) => [i.obligation_id, i]));
  for (const c of covenants?.status === 'available' ? covenants.items ?? [] : []) {
    // A dívida que começou depois do período medido não está no número: a medição boa de antes não fala dela.
    const since = afterMeasurementText(c, structure?.structure?.operations);
    if (!['outside_limit', 'awaiting_data', 'not_measured'].includes(c.attention)) {
      const own = work?.clauses?.get(c.obligation_id) ?? null, room = Number(c.last_measurement?.headroom) ? `, com folga de ${covenantValue(c, c.last_measurement.headroom)}` : '';
      if (since && !clauses.has(c.obligation_id)) push({ key: `covenant:${c.obligation_id}`, group: 'investigate', kind: 'covenant', covenant: c, entity_id: c.legal_entity_id === undefined ? entity : c.legal_entity_id, title: c.title, rank: 'data',
        status: { label: 'Dívida nova depois da medição', tone: 'neutral' }, what: `O índice medido ficou dentro do limite${room}. ${since}`, when: c.next?.due_on ? { at: c.next.due_on, label: 'Próximo prazo' } : null,
        assign: c.contract_id ? [{ contract_id: c.contract_id, title: `Conferir covenant depois da dívida nova: ${c.title}`.slice(0, 200), due_on: null }] : [], who: own && own.who !== NOBODY ? own.who : null,
        href: own?.href ?? twinHref(entity, 'covenants'), record: own?.record ?? null, next: 'Ver covenant', links: simulate(c) });
      continue;
    }
    const outside = c.attention === 'outside_limit';
    // Exceção em vigor é tratamento já dado: o item segue na fila, com a data em que o limite volta a valer.
    const waived = outside ? c.last_measurement?.waived_until ?? null : null;
    const clause = clauses.get(c.obligation_id) ?? null;
    clauses.delete(c.obligation_id);
    // Sem passo pendente (exceção em vigor), a cláusula continua tendo responsável e endereço próprios.
    const known = clause ?? work?.clauses?.get(c.obligation_id) ?? null;
    // Quem revisou já concluiu: a linha repete a conclusão e fica com o passo que o acompanhamento de covenants aponta.
    const concluded = outside && c.last_measurement?.concluded === 'non_compliant';
    // Período já vencido: o próximo prazo do contrato é de outra medição, e não serve de prazo para esta.
    const option = c.contract_id ? [{ contract_id: c.contract_id, title: `${concluded ? 'Tratar covenant não cumprido' : outside ? 'Revisar covenant' : 'Registrar medição do covenant'}: ${c.title}`.slice(0, 200), due_on: outside || c.attention === 'awaiting_data' ? null : c.next?.due_on ?? null }] : [];
    push({ key: `covenant:${c.obligation_id}`, group: concluded && clause ? clause.group : outside ? 'investigate' : 'data', kind: 'covenant', covenant: c, entity_id: c.legal_entity_id === undefined ? entity : c.legal_entity_id, title: c.title, rank: waived ? 'due' : outside ? 'limit' : clause?.rank ?? (c.attention === 'awaiting_data' ? 'late' : 'data'),
      status: waived ? { label: 'Fora do limite, com exceção', tone: 'warning' } : concluded ? { label: covenantConclusion(c), tone: 'danger' } : outside ? { label: 'Fora do limite', tone: 'danger' } : clause ? clause.status : c.attention === 'awaiting_data' ? { label: 'Medição atrasada', tone: 'warning' } : { label: 'Sem medição', tone: 'neutral' },
      what: [waived ? 'A última medição registrada ficou fora do limite do contrato, e há uma exceção registrada em vigor. Quando ela acabar, o limite volta a valer.'
        : concluded ? `A revisão concluiu que o limite não foi cumprido${clause?.group === 'decide' ? `. ${clause.what}` : ', e não há exceção em vigor.'}`
        : outside ? 'A última medição registrada ficou fora do limite do contrato. É um fato para revisão, não uma conclusão de descumprimento.'
        : c.attention === 'awaiting_data' ? `${covenantOverdue(c, brDay)}. Falta de medição não é conformidade.` : 'Nenhuma medição foi registrada. Falta de medição não é conformidade.', since].filter(Boolean).join(' '),
      when: waived ? { at: waived, label: 'Exceção até' } : clause ? clause.when : c.attention === 'awaiting_data' && c.overdue_since ? { at: c.overdue_since, label: 'Venceu em' } : c.next?.due_on ? { at: c.next.due_on, label: 'Próximo prazo' } : null, assign: option, who: known && known.who !== NOBODY ? known.who : null, ...(work && !work.clauses ? { nobody: 'Responsável não lido' } : {}),
      href: known?.href ?? twinHref(entity, 'covenants'), record: known?.record ?? null, next: clause?.next ?? (outside || !edits ? 'Ver covenant' : 'Registrar medição'),
      links: [...simulate(c),
        { label: 'Covenants no Twin', href: twinHref(entity, 'covenants') }, ...(c.contract_id ? [{ label: 'Contrato', href: contractHref(c.contract_id) }] : [])] });
  }

  // ── Garantia vencida que segue ativa, ou que termina em breve com a dívida ainda em aberto. Não avalia se ela basta.
  const guarantees = structure?.guarantees;
  if (guarantees?.status === 'unavailable' && guarantees.reason === 'source_unavailable') unread.push('As garantias não puderam ser lidas agora.');
  for (const g of guarantees?.status === 'available' ? guarantees.items ?? [] : []) {
    const due = guaranteeDue(g, structure.as_of);
    if (!due) continue;
    const held = g.facility_ids.map((id) => facilities.get(id)).filter(Boolean), later = held.filter((o) => g.ends_before.includes(o.facility_id));
    push({ key: `guarantee:${g.id}`, group: 'act', kind: 'guarantee', entity_id: entity, title: g.title, rank: due === 'expired' ? 'late' : 'due',
      status: due === 'expired' ? { label: 'Garantia vencida', tone: 'warning' } : { label: 'Termina antes da dívida', tone: 'warning' },
      what: guaranteeNote(g, { date: brDay, maturities: later.map((o) => [o.operation, o.maturity_on]) }), when: { at: g.ends_on, label: due === 'expired' ? 'Venceu em' : 'Vale até' }, operations: held.map((o) => o.facility_id),
      assign: held.filter((o) => o.contract_id).slice(0, 1).map((o) => ({ contract_id: o.contract_id, title: `Conferir garantia: ${g.title}`.slice(0, 200), due_on: due === 'expired' ? null : g.ends_on })),
      href: '/finance/portfolio.html#garantias', next: edits ? 'Atualizar garantia' : 'Ver garantias', links: [{ label: 'Garantias no Twin', href: twinHref(entity, 'dependencias') }] });
  }

  // ── Aprovações, cláusulas e renovações: valem para a organização inteira, como as missões.
  for (const item of work?.items ?? []) if (item.kind !== 'clause' || clauses.has(item.obligation_id)) push(item);

  // ── Duas operações que parecem a mesma dívida: vem antes de completar ou encerrar, porque um dos registros pode sair.
  const twins = new Set();
  for (const t of structure?.structure?.repeated ?? []) {
    const o = facilities.get(t.facility_id), named = o && o.operation !== t.first.operation ? `“${o.operation}” e “${t.first.operation}”` : 'Dois registros';
    if (!o) continue;
    twins.add(t.facility_id);
    push({ key: `repeated:${t.facility_id}`, group: 'data', kind: 'repeated', entity_id: o.legal_entity_id ?? entity, title: o.operation, rank: 'limit', status: { label: 'Parece repetida', tone: 'warning' },
      what: `${named} têm a mesma instituição, moeda e valor. ${o.outstanding === null || o.outstanding === undefined ? 'Se for a mesma dívida, ela vai contar duas vezes quando tiver saldo.' : `Se for a mesma dívida, ${moneyText(o.outstanding, o.currency)} contam duas vezes no total.`}`,
      operations: [t.facility_id, t.first.facility_id].filter((id) => facilities.has(id)),
      href: edits ? operationActionHref('comparar-operacao', t.facility_id, 'central') : facilityHref(t.facility_id), next: edits ? 'Comparar registros' : 'Ver operação' });
  }

  // ── Dívida que já venceu, ou cuja substituta já começou, e continua ativa. Só a pessoa diz se foi quitada.
  if (structure?.leftovers && structure.leftovers.status !== 'available') unread.push(LEFTOVER_UNREAD);
  const leftovers = new Map();
  for (const l of structure?.leftovers?.status === 'available' ? structure.leftovers.items ?? [] : []) {
    if (twins.has(l.facility_id)) continue;
    // Quem só consulta a carteira chega à operação; o registro é de quem pode fazê-lo.
    const other = l.reason === 'replaced' ? { label: l.shared ? 'Registrar o saldo atual' : 'Registrar o saldo que ficou', action: 'registrar-saldo' } : { label: 'Corrigir o vencimento', action: 'completar-operacao' };
    // A linha da dívida já pergunta o que ficou da antiga, e a do contrato diria a mesma coisa. Quando a vigência dele também
    // acabou, o fim do contrato é o passo seguinte ao desta linha: fica dito nela, com o caminho e o responsável dele.
    const same = l.contract_id ? items.findIndex((i) => i.key === `renewal:${l.contract_id}` && ['close', 'expired', 'ended'].includes(i.swap)) : -1;
    const contract = same >= 0 ? items.splice(same, 1)[0] : null, over = contract && contract.swap !== 'close' ? contract : null;
    push({ key: `leftover:${l.facility_id}`, group: 'act', kind: 'leftover', entity_id: l.legal_entity_id, title: l.operation, rank: l.reason === 'replaced' ? 'limit' : 'late', status: { label: leftoverLabel(l), tone: 'warning' },
      what: `${leftoverFact(l)} ${leftoverStep(l)}${over ? ` ${leftoverContract(l, over.when.at)}` : ''}`, ...(over && over.who !== NOBODY ? { nobody: over.who } : {}), origin: [leftoverEffect(l).replace(/\.$/, '')], when: { at: l.since, label: l.reason === 'replaced' ? 'Substituta começou em' : 'Venceu em' }, operations: facilities.has(l.facility_id) ? [l.facility_id] : [],
      assign: l.contract_id ? [{ contract_id: l.contract_id, title: `Confirmar se foi quitada: ${l.operation}`.slice(0, 200), due_on: null }] : [],
      href: edits ? operationActionHref('encerrar-operacao', l.facility_id, 'central') : facilityHref(l.facility_id), next: edits ? 'Registrar quitação' : 'Ver operação',
      links: [edits ? { label: other.label, href: operationActionHref(other.action, l.facility_id, 'central') } : null, l.successor ? { label: 'Ver a substituta', href: facilityHref(l.successor.facility_id) } : null, over ? { label: over.next, href: over.href } : null].filter(Boolean) });
    leftovers.set(l.facility_id, items.at(-1));
  }

  // ── Operações que terminam em 90 dias e em que pé está a substituição. O contrato que já está na fila pela renovação recebe o
  // valor e o estado; as demais entram com linha própria. Quitar com o próprio caixa também é possível: o plano de caixa mostra.
  if (structure?.endings && structure.endings.status !== 'available') unread.push('Não foi possível ler quais operações terminam em 90 dias. Isso não indica que nenhuma termine.');
  const endings = structure?.endings?.status === 'available' ? structure.endings.items ?? [] : [];
  // A que já foi substituída pede uma coisa só: confirmar o que ficou dela.
  // A solicitação que substitui a operação é o mesmo assunto: a linha da operação diz também o passo da empresa, com a urgência dele.
  const joinRequest = (id, target) => {
    const at = items.findIndex((i) => i.kind === 'rfq' && i.rfq_id === id);
    if (at < 0) return;
    const [own] = items.splice(at, 1);
    target.what = `${target.what} ${own.turn}`;
    if (RANK[own.rank] < RANK[target.rank]) Object.assign(target, { rank: own.rank, reason: RANK_TEXT[own.rank] });
  };
  for (const e of endings.filter((row) => endingPending(row) && !leftovers.has(row.facility_id))) {
    const renewal = e.contract_id ? items.find((i) => i.key === `renewal:${e.contract_id}`) : null;
    const own = facilities.has(e.facility_id) ? [e.facility_id] : [], block = endingBlock(e);
    const contract = e.contract_id ? { label: 'Ver contrato', href: contractHref(e.contract_id) } : null;
    const page = e.request ? `/finance/rfq.html?id=${encodeURIComponent(e.request.id)}` : null;
    const request = !page ? null : block?.kind === 'offers' || (!block && e.request.status === 'comparing' && e.request.offers?.received) ? { label: 'Ver propostas', href: `${page}#comparacao` } : { label: block?.kind === 'response' && manage ? 'Rever prazo de resposta' : 'Ver solicitação', href: page };
    if (renewal) {
      // O próximo passo continua no painel do contrato, que abre a solicitação de renovação já existente ou cria o rascunho.
      renewal.what = `${renewal.what} ${renewal.title === e.operation ? `${endingAmountText(e)} ${replacementText(e, { renewal: true })}` : endingLine(e, { renewal: true })}`;
      renewal.operations = [...renewal.operations, ...own];
      // Renovação em curso que não termina antes do vencimento: o que resolve está na solicitação, não no contrato. Aviso prévio
      // vencido continua sendo a situação da linha.
      if (block) Object.assign(renewal, renewal.status.tone === 'info' ? { rank: 'due', reason: RANK_TEXT.due, status: { label: block.label, tone: 'warning' } } : {}, { record: null, href: request.href, next: request.label, links: [...renewal.links, contract] });
      else if (request) renewal.links = [...renewal.links, request];
      if (e.request) joinRequest(e.request.id, renewal);
      continue;
    }
    const prepare = manage && ['none', 'renewing'].includes(e.state) ? { label: 'Preparar solicitação', href: `/finance/new-rfq.html?refinance=${encodeURIComponent(e.facility_id)}` } : null;
    const cash = e.legal_entity_id ? { label: 'Ver no plano de caixa', href: `/finance/economic-impact.html?entidade=${encodeURIComponent(e.legal_entity_id)}&cenario=liquidity` } : null;
    const link = dataStep('contract', { facility_id: e.facility_id }, 'central', edits), step = request ?? prepare ?? (e.state === 'no_contract' ? { label: link.verb, href: link.href } : contract);
    push({ key: `ending:${e.facility_id}`, group: e.state === 'none' ? 'decide' : e.state === 'no_contract' || e.state === 'unread' ? 'data' : 'act', kind: 'ending', entity_id: e.legal_entity_id, title: e.operation, rank: endingUnderway(e) || e.state === 'renewing' ? 'open' : 'due',
      status: { request: endingUnderway(e) ? { label: 'Substituição em andamento', tone: 'info' } : { label: block?.label ?? replacementLabel(e), tone: 'warning' }, renewing: { label: 'Renovação em andamento', tone: 'info' }, unread: { label: 'Substituição não verificada', tone: 'neutral' } }[e.state] ?? { label: 'Termina sem substituição registrada', tone: 'warning' },
      what: `${endingAmountText(e)} ${replacementText(e)}`, when: { at: e.maturity_on, label: 'Termina em' }, operations: own,
      assign: e.contract_id ? [{ contract_id: e.contract_id, title: maturityTaskTitle(e.operation), due_on: e.maturity_on }] : [],
      href: step.href, next: step.label, links: [contract, prepare, cash].filter((l) => l && l.href !== step.href) });
    if (e.request) joinRequest(e.request.id, items.at(-1));
  }

  // ── Fatos dos registros: principal a vencer (com o mês de maior compromisso junto) e divergência de pagamento.
  // ── Parcela vencida sem lançamento e pagamento sem conferência: cada um tem um passo próprio, que não é investigar.
  if (pending === null || pending?.missing === null) unread.push('As parcelas vencidas sem pagamento lançado não puderam ser lidas agora. Isso não indica que não existam.');
  if (manage && (pending === null || pending?.review === null)) unread.push('Os pagamentos que esperam conferência não puderam ser lidos agora. Isso não indica que não existam.');
  // A dívida que já venceu e continua ativa tem linha própria, que pergunta se ela foi quitada.
  const missing = (pending?.missing ?? []).filter((row) => !leftovers.has(row.facility_id) && !twins.has(row.facility_id));
  const review = manage ? pending?.review ?? [] : [];
  // Só falta de lançamento, já dita na linha dela, não vira também um fato a investigar.
  const onlyMissing = (f) => f.kind === 'payment_divergence' && f.counts?.confirmed === 0 && f.counts.missing === f.counts.insufficient && missing.some((row) => row.legal_entity_id === entity);
  const facts = (briefing?.facts ?? []).filter((f) => !onlyMissing(f));
  const context = [];
  const open = (investigations ?? []).filter((i) => OPEN_INVESTIGATION.includes(i.state));
  const currencyOf = (f) => String(f.id ?? '').split(':')[1] ?? null;
  const attached = new Set();
  // Saldo que acompanha o cronograma é a terceira ponta de uma divergência de pagamento que a pessoa já vê: entra nela, sem repetir.
  // Quitação sem lançamento fica à parte: o passo dela é registrar o pagamento, não conferir a parcela.
  const unsettled = (balances?.operations ?? []).filter((o) => pendingMovement(o));
  const tells = (f, o) => f.kind === 'payment_divergence' && o.legal_entity_id === entity && pendingMovement(o).reading === 'schedule' && !missingPayoff(o);
  const waits = (o) => pendingMovement(o).reading === 'schedule' && !missingPayoff(o) && missing.some((row) => row.facility_id === o.facility_id);
  const told = new Set([...facts.flatMap((f) => unsettled.filter((o) => tells(f, o))), ...unsettled.filter(waits)].map((o) => o.facility_id));
  const byEntity = (rows) => { const groups = new Map(); for (const row of rows) groups.set(row.legal_entity_id, [...(groups.get(row.legal_entity_id) ?? []), row]); return groups; };
  const perOperation = (rows, text) => [...rows.slice(0, 3).map((row) => `${row.operation}: ${text(row)}.`), ...(rows.length > 3 ? [`Mais ${plural(rows.length - 3, 'operação', 'operações')}.`] : [])];
  const totalOf = (rows) => rows.reduce((sum, row) => sum + row.count, 0), known = (rows) => rows.map((row) => row.facility_id).filter((id) => facilities.has(id));
  for (const [owner, rows] of byEntity(missing)) {
    push({ key: `payments:missing:${owner ?? 'group'}`, group: 'data', kind: 'data', entity_id: owner, title: 'Parcelas vencidas sem pagamento lançado', rank: 'data', status: { label: plural(totalOf(rows), 'parcela', 'parcelas'), tone: 'warning' },
      what: 'Sem o lançamento, o custo pago e a comparação com o cronograma ficam incompletos. Falta de registro não prova que a parcela não foi paga.', gaps: perOperation(rows, (row) => `${plural(row.count, 'parcela', 'parcelas')}${row.since ? `, desde ${brDay(row.since)}` : ''}`),
      origin: unsettled.filter((o) => waits(o) && rows.some((row) => row.facility_id === o.facility_id)).map((o) => `${o.operation}: ${movementLines(pendingMovement(o), o.currency)[1]}`.replace(/\.$/, '')),
      when: rows[0].since ? { at: rows[0].since, label: 'A mais antiga venceu em' } : null, operations: known(rows),
      href: edits ? portfolioHref(owner, 'registrar-pagamentos') : `/finance/spend.html${owner ? `?entidade=${encodeURIComponent(owner)}` : ''}#cronograma`, next: edits ? 'Registrar pagamentos' : 'Ver contra o cronograma' });
  }
  for (const [owner, rows] of byEntity(review)) {
    push({ key: `payments:review:${owner ?? 'group'}`, group: 'act', kind: 'data', entity_id: owner, title: 'Pagamentos à espera da sua conferência', rank: 'open', status: { label: plural(totalOf(rows), 'pagamento', 'pagamentos'), tone: 'info' },
      what: 'Outra pessoa lançou e ninguém conferiu ainda. Quem lançou não confere o próprio lançamento.', gaps: perOperation(rows, (row) => plural(row.count, 'pagamento', 'pagamentos')), operations: known(rows),
      who: 'Você ou outra pessoa que administra a equipe', href: portfolioHref(owner, 'conferir-pagamentos'), next: 'Conferir pagamentos' });
  }
  for (const f of facts) {
    if (['observed_cost', 'paid_cost'].includes(f.kind)) { context.push(f); continue; }
    const maturity = facts.find((x) => x.kind === 'maturity' && currencyOf(x) === currencyOf(f));
    if (f.kind === 'commitment_concentration' && maturity) continue;
    const journey = journeyForFact(f.kind);
    const related = journey ? open.filter((i) => i.objective_kind === journey.kind && i.title.startsWith(journey.title)) : [];
    const investigation = related.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] ?? null;
    if (investigation) attached.add(investigation.id);
    const currency = currencyOf(f);
    const entries = f.kind === 'maturity' ? (structure?.structure?.by_currency ?? []).filter((c) => c.currency === currency)
      .flatMap((c) => (c.ladder?.buckets ?? []).filter((b) => ['d30', 'd90'].includes(b.key)).flatMap((b) => b.entries ?? [])) : [];
    // O topo da Central soma o principal dos próximos 90 dias; a fila repete essa conta, em vez de mostrar outra de 3 meses ao lado.
    const block = f.kind === 'maturity' ? (structure?.structure?.by_currency ?? []).find((c) => c.currency === currency) : null, principal = windowPrincipal(block), near = principal !== null && principal !== '0.00';
    const whole = new Set(entries.filter((x) => x.basis === 'final_maturity').map((x) => x.facility_id)).size;
    const left = near ? leftCountLine(leftCounts((block.ladder.unallocated ?? []).map((u) => ({ id: u.facility_id, reason: u.reason, amount: u.amount })))) : '';
    const title = near ? `Principal a vencer em ${COMMITMENT_DAYS} dias (${currency})` : f.title, value = near ? moneyText(principal, currency) : f.value;
    const detail = near ? ['Só principal, sem juros.', whole ? `${plural(whole, 'operação sem cronograma entra', 'operações sem cronograma entram')} com o saldo inteiro no vencimento final.` : null, left ? `Fora da conta: ${left}.` : null].filter(Boolean).join(' ') : f.detail;
    const next = entries.map((x) => x.due_on).sort()[0] ?? null;
    const operationsIn = [...new Set(entries.map((x) => x.facility_id))].filter((id) => facilities.has(id));
    const last = f.kind === 'maturity' ? endings.filter((e) => operationsIn.includes(e.facility_id) && Number(e.last_principal)) : [];
    // Sem diferença confirmada não há exceção a investigar: falta dado para comparar, e o quadro diz qual.
    const unsure = !investigation && f.kind === 'payment_divergence' && f.counts?.confirmed === 0;
    const [readLabel, readHref] = edits || investigation || unsure ? [] : factReading(f.kind, entity);
    push({ key: `fact:${f.id}`, group: unsure ? 'data' : 'investigate', kind: 'fact', fact: f, entity_id: entity, title, rank: unsure ? 'data' : f.kind === 'payment_divergence' && !investigation ? 'limit' : investigation ? 'open' : 'due',
      status: investigation ? { label: investigation.state === 'paused' ? 'Investigação interrompida' : investigation.progress?.group === 'mission' ? 'Segue numa missão' : 'Investigação aberta', tone: 'info' } : unsure ? { label: 'Falta dado', tone: 'neutral' } : { label: f.kind === 'payment_divergence' ? 'Conferir' : 'Compromisso à frente', tone: f.kind === 'payment_divergence' ? 'warning' : 'accent' },
      what: [detail, last.length ? `Inclui o fim de ${last.slice(0, 2).map((e) => `${e.operation}, ${moneyText(e.last_principal, e.currency)} em ${brDay(e.maturity_on)}`).join('; ')}${last.length > 2 ? `; e de mais ${last.length - 2}` : ''}.` : null].filter(Boolean).join(' '), origin: unsettled.filter((o) => tells(f, o)).map((o) => `${o.operation}: ${movementLines(pendingMovement(o), o.currency)[1]}`.replace(/\.$/, '')), value, basis: f.basis === 'observed' ? 'Observado' : 'Declarado', when: next ? { at: next, label: 'Primeira parcela' } : null,
      supporting: f.kind === 'maturity' ? facts.filter((x) => x.kind === 'commitment_concentration' && currencyOf(x) === currency) : [], entries, operations: operationsIn,
      assign: operationsIn.map((id) => facilities.get(id)).filter((o) => o.contract_id).map((o) => ({ contract_id: o.contract_id, title: maturityTaskTitle(o.operation), due_on: entries.filter((x) => x.facility_id === o.facility_id).map((x) => x.due_on).sort()[0] ?? null })),
      investigation, href: investigation ? investigationHref({ id: investigation.id, legal_entity_id: entity }) : unsure ? scheduleHref(entity) : readHref ?? null, next: investigation ? (edits ? 'Continuar investigação' : 'Ver investigação') : unsure ? 'Ver o que falta' : readLabel ?? 'Investigar', action: investigation || unsure || readHref ? null : 'investigate-fact',
      links: f.kind === 'maturity' || f.kind === 'commitment_concentration' ? (readHref ? [] : [{ label: 'Vencimentos no Twin', href: twinHref(entity, 'vencimentos') }]) : [{ label: 'Carteira e pagamentos', href: '/finance/portfolio.html' }] });
  }

  // ── Investigações abertas que ainda não apareceram junto de um fato ou evento.
  const eventInvestigations = new Set((briefing?.material_events ?? []).map((e) => e.investigation?.investigation?.id).filter(Boolean));
  if (savedChanges === null) unread.push('Não foi possível conferir se os registros mudaram desde os cenários guardados.');
  if (investigations === null) unread.push('As investigações desta entidade não puderam ser lidas agora. Isso não indica que não existam.');
  for (const text of investigationsUnread(open)) unread.push(text);
  const repeated = new Map(), again = (i, more = {}) => ({ id: i.id, updated_at: i.updated_at ?? null, href: investigationHref({ id: i.id, legal_entity_id: entity }), ...more });
  // Já há uma mais recente com a mesma análise: a pendência é ela, e estas ficam ao alcance na linha dela.
  const earlier = open.filter((i) => i.progress?.group === 'older');
  // Refazer porque o registro mudou é o mesmo pedido para todas: a partir de duas, uma linha que leva à lista delas.
  const outdated = { scenario: [], investigation: [] };
  for (const i of [...open].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))) {
    if (attached.has(i.id) || eventInvestigations.has(i.id)) continue;
    const step = i.progress ?? null;
    if (step?.group === 'older') continue;
    // Já virou missão que esta fila acompanha: a pendência é a missão, não a investigação de novo.
    if (step?.group === 'mission' && (operations || reference.has(step.mission?.id))) continue;
    // Cenário guardado não é trabalho pendente. Volta quando os registros mudaram depois do cálculo.
    if (step?.group === 'saved') {
      const change = (savedChanges ?? []).find((row) => row.id === i.id), changed = change ? [...change.operations, ...change.covenants] : [];
      if (!changed.length) continue;
      const investigation = investigationHref({ id: i.id, legal_entity_id: entity });
      const count = [change.operations.length ? plural(change.operations.length, 'operação', 'operações') : null, change.covenants.length ? plural(change.covenants.length, 'covenant', 'covenants') : null].filter(Boolean).join(' e ');
      outdated.scenario.push({ title: i.title, detail: `${count} ${changed.length === 1 ? 'mudou' : 'mudaram'}`, since: change.since, item: { key: `scenario:${i.id}`, group: 'investigate', kind: 'scenario', entity_id: entity, title: i.title, rank: 'open', status: { label: 'Registros mudaram', tone: 'warning' },
        what: `${count} ${changed.length === 1 ? 'mudou' : 'mudaram'} desde este cenário. O resultado pode ou não mudar.`, origin: changed.map((row) => `${row.name}: ${row.lines.join(' ')}`.replace(/\.$/, '')),
        operations: change.operations.map((row) => row.facility_id).filter((id) => facilities.has(id)), when: { at: change.since, label: 'Calculado com os registros de' },
        href: change.reopens ? reopenScenarioHref({ id: i.id, legal_entity_id: entity }) : investigation, next: change.reopens ? 'Calcular de novo' : 'Abrir investigação', links: change.reopens ? [{ label: 'Investigação', href: investigation }] : [] } });
      continue;
    }
    const waiting = decide.some((m) => reference.get(m.mission_id)?.investigation_title === i.title);
    // Mesmo tipo, nome, corte e passo: uma linha só, a mais recente, com as outras ditas e ao alcance.
    const same = JSON.stringify([i.objective_kind, i.title, i.as_of ?? null, i.state, step?.title ?? null]), first = repeated.get(same);
    if (first) { first.push(again(i)); continue; }
    const repeats = earlier.filter((other) => other.progress.newer?.id === i.id).map((other) => again(other, { earlier: true }));
    repeated.set(same, repeats);
    const item = { key: `investigation:${i.id}`, repeats, group: 'investigate', kind: 'investigation', entity_id: entity, title: i.title, rank: 'open', investigation: i,
      status: { label: i.state === 'paused' ? 'Interrompida' : step?.title ?? 'Em andamento', tone: i.state === 'paused' || step?.tone === 'warning' ? 'warning' : 'info' },
      what: `${objectiveLabel(i.objective_kind)}. ${step?.text ?? (waiting ? 'Há uma proposta aguardando decisão com esta origem.' : 'Falta concluir as etapas ou consolidar o resultado.')}`,
      when: i.updated_at ? { at: i.updated_at, label: 'Atualizada em' } : null, href: investigationHref({ id: i.id, legal_entity_id: entity }), next: !edits ? 'Ver investigação' : i.state === 'paused' ? 'Retomar' : 'Continuar' };
    if (step?.redo && i.state !== 'paused') outdated.investigation.push({ title: i.title, detail: null, since: day(i.updated_at), item }); else push(item);
  }
  const nameLines = (rows) => [...rows.slice(0, 5).map((row) => [row.title, row.detail].filter(Boolean).join(': ')), ...(rows.length > 5 ? [`Mais ${rows.length - 5}`] : [])];
  const oldestOf = (rows) => rows.map((row) => row.since).filter(Boolean).sort()[0] ?? null;
  const grouped = (rows, shared) => {
    if (rows.length < 2) { for (const row of rows) push(row.item); return; }
    push({ group: 'investigate', entity_id: entity, rank: 'open', origin: nameLines(rows), operations: [...new Set(rows.flatMap((row) => row.item.operations ?? []))], when: oldestOf(rows) ? { at: oldestOf(rows), label: shared.kind === 'investigation' ? 'A mais antiga é de' : 'O mais antigo é de' } : null, ...shared });
  };
  grouped(outdated.scenario, { key: `scenarios:${entity}`, kind: 'scenario', title: 'Cenários guardados', status: { label: 'Registros mudaram', tone: 'warning' },
    what: `${outdated.scenario.length} cenários foram calculados antes de os registros mudarem. O resultado de cada um pode ou não mudar.`, href: `/finance/economic-impact.html?entidade=${encodeURIComponent(entity)}#guardados`, next: 'Ver cenários' });
  grouped(outdated.investigation, { key: `investigations:redo:${entity}`, kind: 'investigation', title: 'Investigações com registro novo', status: { label: `${outdated.investigation.reduce((sum, row) => sum + 1 + row.item.repeats.filter((r) => !r.earlier).length, 0)} investigações`, tone: 'info' },
    what: 'Foram feitas antes de registros novos. Refazer repete só as análises afetadas, com as mesmas premissas, e o resultado anterior fica guardado.', href: `/finance/investigations.html?entidade=${encodeURIComponent(entity)}`, next: 'Ver investigações' });

  // O motivo já diz de que dado se trata: o nome do dado na frente repetiria a frase.
  const gapLine = (g) => `${g.reason.charAt(0).toUpperCase()}${g.reason.slice(1)}.`;
  // ── Dados que faltam, por operação: uma linha por operação, com tudo o que falta nela.
  if (structure?.structure?.status === 'available') {
    const byFacility = new Map(), qualityHref = `/finance/data-quality.html?entidade=${encodeURIComponent(entity)}`;
    for (const c of structure.structure.coverage ?? []) for (const m of c.missing ?? []) byFacility.set(m.facility_id, [...(byFacility.get(m.facility_id) ?? []), { id: c.id, step: m.fix ?? c.id, label: c.label, reason: m.reason, operation: m.operation, facility_id: m.facility_id }]);
    // Completar os dados do registro que pode sair só aumentaria o que será retirado.
    for (const id of twins) byFacility.delete(id);
    // Com duas ou mais operações esperando o mesmo passo, a pendência é uma só: a mesma tela registra o de todas.
    const loose = [...byFacility].filter(([id]) => !leftovers.has(id)).flatMap(([, gaps]) => rootGaps(gaps)), batched = new Set();
    const together = (step, name, say, { fits = () => true, can = edits, action, label }) => {
      const rows = loose.filter((g) => g.step === step && fits(facilities.get(g.facility_id)));
      if (rows.length < 2) return;
      for (const g of rows) batched.add(g);
      const names = rows.length > 4 ? `${rows.slice(0, 3).map((g) => g.operation).join(', ')} e mais ${rows.length - 3}` : rows.map((g) => g.operation).join(', ').replace(/, ([^,]*)$/, ' e $1');
      const fields = say(rows, names);
      push({ key: `${name}:${entity}`, group: 'data', kind: 'data', entity_id: entity, rank: 'data', operations: rows.map((g) => g.facility_id).filter((id) => facilities.has(id)),
        // O título é o que a linha da operação já usava: a tarefa aberta antes continua reconhecida.
        assign: rows.map((g) => [g, facilities.get(g.facility_id)]).filter(([, o]) => o?.contract_id).map(([g, o]) => ({ contract_id: o.contract_id, title: `${dataStep(g.id, o).verb}: ${o.operation}`.slice(0, 200), due_on: null })),
        href: can ? portfolioHref(entity, action) : qualityHref, next: can ? label : 'Ver o que falta', links: can ? [{ label: 'Qualidade dos dados', href: qualityHref }] : [],
        title: fields.title, status: { label: plural(rows.length, 'operação', 'operações'), tone: fields.tone ?? 'neutral' }, what: fields.what, when: fields.when ?? null });
    };
    together('balance', 'balances', (rows, names) => {
      const stale = rows.every((g) => g.id === 'schedule'), oldest = rows.map((g) => facilities.get(g.facility_id)?.balance_as_of).filter(Boolean).sort()[0] ?? null;
      return { title: stale ? 'Saldos a atualizar' : 'Saldos a registrar', tone: stale ? 'warning' : 'neutral', when: oldest ? { at: oldest, label: 'O mais antigo é de' } : null,
        what: stale ? `Há parcelas vencidas depois do último saldo de ${names}. Até o saldo novo entrar, o que vence fica fora da conta.` : `Falta um saldo que se possa usar em ${names}. Sem ele, ficam fora da dívida total ou do que vence. Nada é estimado no lugar.` };
    }, { action: 'atualizar-saldos', label: 'Atualizar saldos' });
    together('contract', 'contracts', (rows, names) => ({ title: 'Contratos a registrar', what: `Sem contrato vinculado: ${names}. Os termos ficam no contrato, e sem eles não dá para calcular o efeito do CDI e do IPCA. Nada é presumido.` }),
      { fits: (o) => BATCH_INDEXERS.includes(o?.indexer), can: edits && manage, action: 'registrar-contratos', label: 'Registrar contratos' });
    together('schedule_missing', 'schedules', (rows, names) => ({ title: 'Cronogramas a registrar', what: `Sem cronograma de principal: ${names}. O que vence nelas fica fora do calendário e do plano de caixa.` }),
      { action: 'registrar-cronogramas', label: 'Registrar cronogramas' });
    for (const [id, gaps] of byFacility) {
      const o = facilities.get(id);
      const own = rootGaps(gaps).filter((g) => !batched.has(g));
      if (!own.length) continue;
      // Quitada, a operação sai e leva as lacunas junto: elas acompanham a confirmação em vez de virar outra linha.
      if (leftovers.has(id)) { leftovers.get(id).gaps = own.map(gapLine); continue; }
      const target = { facility_id: id, contract_id: o?.contract_id ?? null }, first = dataStep(own[0].step, target, 'central', edits);
      push({ key: `data:${id}`, group: 'data', kind: 'data', entity_id: o?.legal_entity_id ?? entity, title: own[0].operation, rank: 'data', status: { label: own.length === 1 ? 'Falta 1 dado' : `Faltam ${own.length} dados`, tone: 'neutral' },
        what: 'Sem isto, a operação fica fora dos cálculos que dependem do dado. Nada é estimado no lugar.', gaps: own.map(gapLine), operations: o ? [id] : [],
        // O título é da lacuna, não do passo: a tarefa já aberta continua reconhecida quando o passo muda.
        assign: o?.contract_id ? [{ contract_id: o.contract_id, title: `${dataStep(own[0].id, target).verb}: ${o.operation}`.slice(0, 200), due_on: null }] : [],
        href: first.href, next: first.verb,
        links: [{ label: 'Qualidade dos dados', href: qualityHref }] });
    }
    // Lacuna contada pelo servidor sem a lista das operações: a contagem não some.
    for (const c of structure.structure.coverage ?? []) {
      const hidden = c.missing_total - (c.missing ?? []).length;
      if (hidden > 0) push({ key: `coverage:${c.id}`, group: 'data', kind: 'data', entity_id: entity, title: c.label, rank: 'data', status: { label: `Falta em ${c.missing_total} de ${c.total}`, tone: 'neutral' },
        what: `${plural(c.missing_total, 'operação', 'operações')} de ${c.total} sem este dado. Nada é estimado no lugar.`, href: twinHref(entity, 'cobertura'), next: 'Ver quais' });
    }
  } else unread.push('A cobertura dos dados da dívida não pôde ser lida agora.');
  // ── Registros que não concordam: uma linha por contrato, com cada condição. Leitura sem confirmação não é divergência.
  if (agreement === null) unread.push('A comparação entre documento, contrato e cadastro não pôde ser lida agora.');
  else if (agreement?.documents_read === false) unread.push('Os documentos dos contratos não puderam ser lidos agora: o que eles dizem de diferente não aparece aqui.');
  const byContract = new Map();
  for (const i of agreement?.items ?? []) byContract.set(i.contract_id, [...(byContract.get(i.contract_id) ?? []), i]);
  for (const [id, own] of byContract) {
    const conflicts = own.filter((i) => i.state === 'conflict'), first = own[0], owner = first.legal_entity_id ?? null;
    push({ key: `agreement:${id}`, group: 'data', kind: 'data', entity_id: owner, title: first.contract, rank: 'data',
      status: conflicts.length ? { label: 'Registros não concordam', tone: 'warning' } : { label: 'Conferir a leitura', tone: 'neutral' },
      what: conflicts.some((i) => i.blocks_scenarios) ? BLOCKED : conflicts.length ? 'Documento, contrato e cadastro dizem coisas diferentes sobre a mesma condição.' : TO_CONFIRM,
      gaps: own.map((i) => [`${i.label}: ${agreementLine(i).replace(/\.$/, '')}.`, differenceText(i)].filter(Boolean).join(' ')), operations: first.facility_id ? [first.facility_id] : [],
      assign: own.map((i) => ({ contract_id: id, title: agreementTaskTitle(i), due_on: null })),
      href: `/finance/data-quality.html${owner ? `?entidade=${encodeURIComponent(owner)}` : ''}#divergencias`, next: 'Comparar registros', links: [{ label: 'Abrir contrato', href: contractHref(id) }] });
  }
  // ── Saldo novo que não fecha com o anterior menos o que foi pago.
  if (balances === null) unread.push('A conferência entre saldos e pagamentos não pôde ser lida agora.');
  const checkHref = (owner) => `/finance/data-quality.html${owner ? `?entidade=${encodeURIComponent(owner)}` : ''}#saldos`, checkTask = (o) => (o.contract_id ? [{ contract_id: o.contract_id, title: reconciliationTaskTitle(o), due_on: null }] : []);
  const apart = unsettled.filter((row) => !told.has(row.facility_id)), alike = (o) => pendingMovement(o).state === 'open' && !missingPayoff(o), joined = new Set();
  // Duas ou mais na mesma empresa são a mesma conferência, na mesma tela. Quitação sem pagamento e saldo em conflito têm outro passo e ficam à parte.
  for (const [owner, rows] of byEntity(apart.filter(alike))) {
    if (rows.length < 2) continue;
    for (const o of rows) joined.add(o.facility_id);
    push({ key: `balances:open:${owner ?? 'group'}`, group: 'data', kind: 'data', entity_id: owner ?? null, title: 'Saldos que não fecham', rank: 'data', status: { label: plural(rows.length, 'operação', 'operações'), tone: 'warning' },
      what: 'O saldo novo não é o anterior menos o que foi pago. A diferença é mostrada; a causa, quem confere no extrato decide.',
      gaps: [...rows.slice(0, 3).map(differenceLine), ...(rows.length > 3 ? [`Mais ${plural(rows.length - 3, 'operação', 'operações')}.`] : [])],
      operations: known(rows), assign: rows.flatMap(checkTask), href: checkHref(owner), next: 'Conferir saldos' });
  }
  for (const o of apart.filter((row) => !joined.has(row.facility_id))) {
    const move = pendingMovement(o), lines = movementLines(move, o.currency), payoff = missingPayoff(o), pays = payoff && edits;
    push({ key: `balance:${o.facility_id}`, group: 'data', kind: 'data', entity_id: o.legal_entity_id ?? null, title: o.operation, rank: 'data', status: { label: payoff ? 'Quitação sem pagamento lançado' : move.state === 'conflict' ? 'Saldos em conflito' : 'Saldo não fecha', tone: 'warning' },
      what: lines[1] ?? lines[0], gaps: lines, operations: [o.facility_id], assign: checkTask(o),
      href: pays ? operationActionHref('registrar-pagamento', o.facility_id, 'central') : checkHref(o.legal_entity_id), next: pays ? 'Registrar pagamento' : 'Conferir saldo', links: o.contract_id ? [{ label: 'Abrir contrato', href: contractHref(o.contract_id) }] : [] });
  }
  // Só as que ainda não têm linha própria nesta fila, pelo acompanhamento de covenants ou pelo Twin.
  const shown = new Set(items.map((i) => (i.kind === 'covenant' ? i.covenant.obligation_id : i.kind === 'clause' ? i.obligation_id : null)).filter(Boolean));
  const rest = covenants?.status === 'available' ? (covenants.counts?.not_measured ?? 0) - (covenants.items ?? []).filter((c) => !c.last_measurement && shown.has(c.obligation_id)).length : 0;
  if (rest > 0) {
    push({ key: 'covenants:not-measured', group: 'data', kind: 'data', entity_id: entity, title: 'Covenants sem medição', rank: 'data', status: { label: `${rest} sem medição`, tone: 'neutral' },
      what: `${plural(rest, 'covenant sem', 'covenants sem')} medição registrada. Falta de medição não é conformidade.`, href: twinHref(entity, 'covenants'), next: 'Ver covenants' });
  }
  // Sem nada em CDI, nem a pausa nem um feriado que falta no monitor pedem alguém.
  const monitor = diRows === 0 ? null : briefing?.monitor;
  if (monitor && !monitor.enabled) {
    push({ key: 'monitor', group: 'data', kind: 'monitor', entity_id: entity, title: 'Monitor do CDI pausado', rank: 'data', status: { label: 'Pausado', tone: 'neutral' },
      what: monitor.note ?? 'O monitor está pausado, então mudanças recentes do CDI podem não aparecer aqui.', who: 'Administrador do grupo', href: `/finance/economic-impact.html?entidade=${encodeURIComponent(entity)}#monitoramento`, next: 'Ver monitor' });
  } else if (monitor?.calendar_gap) {
    push({ key: 'monitor', group: 'data', kind: 'monitor', entity_id: entity, title: monitor.calendar_gap === 'now' ? 'Monitor do CDI sem avaliar' : 'Calendário do monitor do CDI', rank: 'data', status: { label: 'Falta feriado', tone: 'warning' },
      what: monitor.note, who: 'Administrador do grupo', href: `/finance/economic-impact.html?entidade=${encodeURIComponent(entity)}#monitoramento`, next: viewer?.role && viewer.role !== 'admin' ? 'Ver monitor' : 'Atualizar feriados' });
  }

  // Responsável já definido: tarefa interna aberta do mesmo contrato, com o mesmo título.
  if (tasks === null) unread.push('As tarefas da equipe não puderam ser lidas agora: um item já atribuído pode aparecer sem responsável.');
  else if (tasksPartial) unread.push('Há mais tarefas abertas do que as lidas aqui: um item já atribuído pode aparecer sem responsável.');
  for (const item of items) {
    item.assign = item.assign.map((option) => ({ ...option, task: taskFor(tasks, option) }));
    const assigned = item.assign.map((o) => o.task).filter(Boolean);
    if (assigned.length) item.task = assigned[0];
    if (!item.who && item.assign.length) item.who = assigned.length ? (assigned[0].assignee_name ?? (assigned[0].assignee_id ? 'Responsável fora da sua leitura' : 'Tarefa aberta, sem responsável')) : item.nobody ?? NOBODY;
  }

  const when = (item) => day(item.when?.at) ?? '9999-12-31';
  // Entre missões da mesma urgência vale a ordem da fila de operações do servidor (execução interrompida antes de prazo perto).
  items.sort((a, b) => RANK[a.rank] - RANK[b.rank] || Number(b.entity_id === entity) - Number(a.entity_id === entity) || (a.rank === 'blocked' ? a.order - b.order : 0) || when(a).localeCompare(when(b)) || a.title.localeCompare(b.title, 'pt-BR'));
  return {
    items, unread, context, settled_events: settledEvents,
    counts: Object.fromEntries(RESOLUTION_GROUPS.map((g) => [g.key, items.filter((i) => i.group === g.key).length])),
    other_entities: items.filter((i) => i.entity_id !== entity).length,
    running: queue?.running?.length ?? 0, scheduled: queue?.scheduled?.[0] ?? null
  };
}
