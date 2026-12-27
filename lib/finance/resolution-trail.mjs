// Trilha da resolução (ARA-51): do problema à verificação, com o ponto em que parou, o motivo e o que destrava. Função pura.
//
//  - não há estado novo: cada passo lê o que a investigação, a missão e a tarefa já registram;
//  - passo sem registro fica pendente e diz isso; leitura que faltou não vira passo feito;
//  - aprovar não é executar, tarefa criada não é resultado, e resultado não apurado não é resultado zero.
import { closedReasonText, isDivergenceMission } from './economic-mission-copy.mjs';
import { alternativeLabel, canPropose, missionActions, missionEstimate, missionStateLabel } from './mission-state.mjs';
import { ownGaps } from './group-level-debt.mjs';
import { SCENARIO_TOOLS } from './saved-scenarios-copy.mjs';
import { missionWorkState, operationReason } from './economic-operations-queue.mjs';
import { reevaluationText } from './economic-mission-reevaluation.mjs';
import { gapText, toolLabel } from './economic-investigation-copy.mjs';
import { eligibleToRun } from './economic-investigation-run.mjs';
import { recordNames } from './investigation-followup.mjs';
import { hasParamForm, PARAM_FORMS } from './economic-investigation-params.mjs';

export const TRAIL_STEPS = Object.freeze([['problem', 'Problema'], ['context', 'Contexto'], ['evidence', 'Evidência'], ['impact', 'Impacto'], ['alternatives', 'Alternativas'],
  ['decision', 'Decisão'], ['execution', 'Execução'], ['verification', 'Verificação']].map(([key, label]) => Object.freeze({ key, label })));
export const TRAIL_STATE = Object.freeze({ done: 'Feito', partial: 'Com lacunas', now: 'Agora', stopped: 'Parado', todo: 'Pendente' });

/** Etapas da investigação que calculam impacto e as que põem alternativas lado a lado. */
const IMPACT_TOOLS = new Set(['trace_economic_impact', 'calculate_cdi_impact', 'compare_cdi_scenarios', 'compare_ipca_scenarios', 'compare_multifactor_scenarios', 'compare_fx_scenarios', 'compare_covenant_ebitda', 'project_liquidity_position', 'get_payment_divergences']);
// A cadeia do acontecimento só é impacto quando chegou a um valor; Meta Selic ou falta de cronograma param antes.
const reachedValue = (step) => step.tool !== 'trace_economic_impact' || (step.effect ?? step.result?.data?.effect?.status) === 'calculated';
const ALTERNATIVE_TOOLS = new Set(['compare_debt_alternatives', 'compare_refinancing_alternative']);
const plain = { money: String, date: String };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const decimal = (value) => String(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '').replace('.', ',');

/** Monta a lista na ordem fixa e marca como atual o passo do título. */
function build(states, headline) {
  const steps = TRAIL_STEPS.map(({ key, label }) => { const [state, text] = states[key] ?? ['todo', null]; return { key, label, state, text }; });
  return { steps, headline, done: steps.filter((s) => s.state === 'done' || s.state === 'partial').length };
}

/** Passos finais de uma missão: decisão, execução e verificação. `task` nulo = não consultada. */
function missionTail(mission, { task = null, outcome = null, reevaluation = null, viewer = {}, now }) {
  const can = missionActions(mission, viewer, now);
  const work = missionWorkState(mission, now);
  const reason = work ? operationReason(work.reason) : null;
  const decided = Boolean(mission.decided_at);
  const closed = closedReasonText(mission.closed_reason);
  const todo = ['todo', null];
  const approved = ['done', decided ? 'Aprovada por uma pessoa.' : 'Aprovada.'];
  switch (mission.state) {
    case 'proposed': return { decision: ['now', 'Espera aprovação ou rejeição.'], execution: todo, verification: todo,
      headline: { step: 'decision', tone: 'warning', title: can.approve ? 'Falta a sua decisão' : 'Espera decisão', text: can.segregationNote ? 'Você propôs esta missão. Outra pessoa com papel de aprovação precisa decidir.'
        : can.approve ? 'Aprovar autoriza só a tarefa interna. Nada é pago, contratado ou enviado.' : 'A decisão cabe a um administrador ou gestor financeiro que não a propôs.' } };
    case 'approved': {
      const stopped = ['approval_expired', 'approval_without_deadline'].includes(work.reason);
      return { decision: approved, execution: [stopped ? 'stopped' : 'now', reason.label], verification: todo,
        headline: { step: 'execution', tone: stopped ? 'danger' : 'accent', title: reason.label, text: reason.text, until: stopped ? null : work.until ?? null } };
    }
    case 'executing':
    case 'verifying': {
      const running = work.group === 'running';
      const recorded = Boolean(mission.task_id);
      return { decision: approved, execution: recorded ? ['done', 'Tarefa interna criada.'] : [running ? 'now' : 'stopped', reason.label], verification: recorded ? [running ? 'now' : 'stopped', reason.label] : todo,
        headline: { step: recorded ? 'verification' : 'execution', tone: running ? 'accent' : 'danger', title: reason.label, text: reason.text } };
    }
    case 'completed': {
      const status = task?.status ?? null;
      const measured = outcome?.observed?.status === 'measured';
      const verification = measured ? ['done', 'Resultado econômico comparado nos registros. Não prova que a missão o causou.'] : status === 'open' ? ['now', 'A tarefa existe e foi conferida. A revisão da equipe está aberta.']
        : ['partial', status === 'cancelled' ? 'A tarefa foi cancelada pela equipe.' : 'Tarefa conferida. Resultado econômico não apurado.'];
      // Reavaliação devida vem antes do encerramento: há o que reler, e a releitura não muda o que já foi registrado.
      const due = reevaluation?.due ? reevaluationText(reevaluation).replace(/^Reavaliação devida: /, '') : null;
      const headline = due ? { step: 'verification', tone: 'warning', title: 'Reavaliação devida', text: `${due.charAt(0).toUpperCase()}${due.slice(1)}${status === 'open' ? ' A revisão da equipe continua aberta.' : ''}`, reread: true, review: status === 'open' }
        : status === 'open' ? { step: 'verification', tone: 'accent', title: 'Revisão em aberto', text: 'A tarefa interna foi criada e conferida. Falta a equipe concluir a revisão.', review: true }
        : { step: 'verification', tone: 'neutral', title: measured ? 'Resolução encerrada, com resultado comparado' : 'Resolução encerrada', text: measured ? 'A comparação mostra o antes e o depois. Não comprova que a missão causou a diferença.'
          : status === null ? 'A tarefa foi criada e conferida. O estado atual dela não foi lido.' : 'O resultado econômico ainda não foi apurado, e isso não é resultado zero.' };
      return { decision: approved, execution: ['done', 'Tarefa interna criada e conferida.'], verification, headline };
    }
    case 'rejected':
    case 'cancelled': return { decision: ['stopped', closed ?? missionStateLabel(mission.state)], execution: todo, verification: todo,
      headline: { step: 'decision', tone: 'neutral', title: missionStateLabel(mission.state), text: closed ?? 'Encerrada antes da execução.', ended: true } };
    case 'expired':
    case 'blocked': return { decision: decided ? approved : ['stopped', closed], execution: decided ? ['stopped', closed ?? missionStateLabel(mission.state)] : todo, verification: todo,
      headline: { step: decided ? 'execution' : 'decision', tone: 'warning', title: missionStateLabel(mission.state), text: closed ?? 'Nada foi executado.', ended: true, restart: true } };
    case 'failed': return { decision: approved, execution: ['done', 'A execução terminou.'], verification: ['stopped', closed ?? 'A conferência falhou.'],
      headline: { step: 'verification', tone: 'danger', title: missionStateLabel('failed'), text: closed ?? 'A tarefa não corresponde ao que foi aprovado.', ended: true, restart: true } };
    default: return { decision: todo, execution: todo, verification: todo, headline: { step: 'decision', tone: 'neutral', title: 'Estado não reconhecido', text: 'Abra o histórico para conferir o registro.' } };
  }
}

/** @param {{mission:object, task?:object|null, outcome?:object|null, reevaluation?:object|null, viewer?:object, now?:number, format?:{money:Function,date:Function}}} input */
export function missionTrail({ mission, task = null, outcome = null, reevaluation = null, viewer = {}, now = Date.now(), format = plain }) {
  const plan = mission.plan ?? {};
  const facts = plan.facts ?? {};
  const from = mission.origin?.investigation;
  const divergence = isDivergenceMission(mission);
  const gaps = Array.isArray(from?.coverage_gaps) ? ownGaps(from.coverage_gaps).length : null;
  const estimate = missionEstimate(mission);
  const count = plan.alternatives?.length ?? 0;
  const { headline, ...tail } = missionTail(mission, { task, outcome, reevaluation, viewer, now });
  return build({
    problem: ['done', plan.problem?.statement ?? plan.objective ?? mission.objective ?? 'Problema registrado na proposta.'],
    context: mission.as_of || facts.as_of ? ['done', [`Corte em ${format.date(facts.as_of ?? mission.as_of)}`, facts.baseline_annual_di_pct ? `CDI de ${decimal(facts.baseline_annual_di_pct)}%` : facts.headline ?? null,
      facts.eligible_outstanding_brl ? `saldo elegível de ${format.money(facts.eligible_outstanding_brl)}` : null].filter(Boolean).join(', ').concat('.')] : ['todo', 'Data de corte não registrada.'],
    evidence: from ? [gaps ? 'partial' : 'done', `${from.reproduced ? 'Etapa da investigação reproduzida pelo servidor' : 'Etapa da investigação registrada'}${gaps ? `, com ${plural(gaps, 'lacuna', 'lacunas')}` : ''}.`]
      : mission.origin_kind === 'policy' ? ['done', 'Captura oficial do CDI, acima do limite da política.'] : [facts.exposures?.incomplete ? 'partial' : 'done', facts.exposures?.incomplete
        ? `Leitura calculada, com ${plural(facts.exposures.incomplete, 'exposição incompleta', 'exposições incompletas')}.` : 'Leitura calculada pelo servidor.'],
    impact: estimate ? ['done', `${format.money(estimate.value)} ${estimate.where}${estimate.horizon_months ? ` em ${estimate.horizon_months} meses` : ''}, estimado.`]
      : ['partial', divergence ? 'Diferença conferida nos registros, sem estimativa de impacto.' : 'Sem estimativa registrada.'],
    alternatives: count ? ['done', `${plural(count, 'registrada', 'registradas')}.${plan.proposal?.alternative ? ` Proposta: ${alternativeLabel(plan.proposal.alternative).toLowerCase()}.` : ''}`] : ['partial', 'Só a revisão interna foi proposta.'],
    ...tail
  }, headline);
}

/** @param {{investigation:object, steps?:object[], next?:object|null, missions?:object[]|null, viewer?:object, now?:number, format?:object}} input */
export function investigationTrail({ investigation: info, steps = [], next = null, missions = [], viewer = {}, now = Date.now(), format = plain, followUp = null, newer = null }) {
  const current = steps.filter((s) => s.status === 'ok' && (s.premises_version === undefined || info.premises_version === undefined || s.premises_version === info.premises_version));
  const has = (tools) => current.filter((s) => tools.has(s.tool));
  const impact = has(IMPACT_TOOLS).filter(reachedValue);
  const options = has(ALTERNATIVE_TOOLS);
  const s = next?.sufficiency ?? null;
  const analyses = current.filter((step) => step.tool !== 'plan_investigation').length;
  const closed = ['consolidated', 'cancelled'].includes(info.state);
  // A missão mais recente desta investigação continua a trilha; as datas e o prazo dela ficam na própria missão.
  const mission = missions?.length ? [...missions].sort((a, b) => String(b.proposed_at ?? '').localeCompare(String(a.proposed_at ?? '')))[0] : null;
  const known = mission && ['proposed', 'rejected', 'cancelled', 'completed'].includes(mission.state);
  const tail = mission ? (known ? missionTail(mission, { viewer, now }) : { decision: ['done', missionStateLabel(mission.state)], execution: ['now', missionStateLabel(mission.state)], verification: ['todo', null] }) : null;
  // Guardado em Cenários: só cálculos de cenário e nenhum plano. Não falta plano, o que a pessoa pediu já está gravado.
  const own = steps.filter((step) => step.tool !== 'plan_investigation');
  const scenario = !next?.planned && own.length && own.every((step) => SCENARIO_TOOLS.includes(step.tool)) ? (analyses ? 'saved' : 'empty') : null;
  const evidence = scenario === 'saved' ? ['done', `${plural(analyses, 'cálculo gravado', 'cálculos gravados')}.`] : next?.planned && s && !next.plan_stale ? [s.complete ? 'done' : s.with_result ? 'partial' : closed ? 'todo' : 'now', `${s.with_result} de ${plural(s.executable, 'análise', 'análises')} com resultado${s.partial ? `, ${plural(s.partial, 'parcial', 'parciais')}` : ''}${s.uncovered_in_plan ? `; ${s.uncovered_in_plan} sem dado` : ''}.`]
    : next?.planned ? ['stopped', 'O plano é de premissas anteriores.'] : [analyses ? 'partial' : closed ? 'todo' : 'now', analyses ? `${plural(analyses, 'análise', 'análises')} com resultado, sem plano registrado.` : 'Nenhuma análise com resultado.'];
  const headline = readerHeadline(investigationHeadline({ info, next, analyses, scenario, mission, tail, followUp, newer, format }), viewer);
  return build({
    problem: ['done', info.title],
    context: ['done', `Corte em ${format.date(info.as_of)}${info.premises_version ? `, premissas na versão ${info.premises_version}` : ''}.`],
    evidence: headline.step === 'evidence' && headline.stopped ? ['stopped', headline.title] : evidence,
    impact: impact.length ? [impact.some((x) => ownGaps(x.coverage_gaps).length) ? 'partial' : 'done', `${toolLabel(impact.at(-1).tool)}.`] : ['todo', 'Nenhum impacto calculado.'],
    alternatives: options.length ? ['done', `${toolLabel(options.at(-1).tool)}.`] : mission ? ['done', 'Registradas na missão.'] : ['todo', 'Nenhuma alternativa comparada.'],
    decision: tail?.decision ?? (missions === null ? ['todo', 'As missões não puderam ser lidas agora.'] : ['todo', 'Nenhuma missão proposta.']), execution: tail?.execution, verification: tail?.verification
  }, headline);
}

/** Quem só lê vê onde a investigação está e de quem é o próximo passo, sem uma instrução que não pode seguir. A lista do que falta é leitura e continua aberta. */
const WRITES = new Set(['resume', 'plan', 'redo', 'continue', 'run', 'input', 'data', 'consolidate']);
function readerHeadline(headline, viewer) {
  if (!viewer?.role || canPropose(viewer.role) || !WRITES.has(headline.action)) return headline;
  return { ...headline, title: headline.title.replace(/ seus$/, ''), action: headline.action === 'data' ? 'data' : null,
    text: `${headline.action === 'data' && headline.stopped ? `${headline.text} ` : ''}O próximo passo cabe a quem analisa, gerencia ou administra as finanças do grupo. Você acompanha o que já está gravado.` };
}

/** Onde a investigação está e qual ação a destrava. `action` nomeia uma ação que a página já tem. */
function investigationHeadline({ info, next, analyses, scenario, mission, tail, followUp, newer, format }) {
  const at = (step, tone, title, text, action = null, extra = {}) => ({ step, tone, title, text, action, ...extra });
  if (info.state === 'cancelled') return at('evidence', 'neutral', 'Cancelada', info.cancel_reason || 'O registro continua guardado, sem aceitar etapas.', null, { ended: true });
  if (mission?.state === 'completed') return at('verification', 'neutral', 'Missão concluída', 'A tarefa saiu desta investigação e foi conferida. O acompanhamento do resultado fica na missão.', 'mission', { mission, ended: true });
  if (mission && !['rejected', 'cancelled', 'expired', 'blocked', 'failed'].includes(mission.state)) return at(tail.headline?.step ?? 'execution', 'accent', `Missão: ${missionStateLabel(mission.state).toLowerCase()}`, 'A resolução segue na missão que saiu desta investigação.', 'mission', { mission });
  if (info.state === 'consolidated') return at('decision', 'neutral', 'Consolidada', mission ? 'A missão que saiu daqui foi encerrada sem efeito.' : 'O registro foi fechado sem missão proposta.', null, { ended: true });
  if (info.state === 'paused') return at('evidence', 'warning', 'Interrompida', 'As etapas gravadas continuam valendo. Retomar segue do ponto em que parou.', 'resume', { stopped: true });
  if (scenario === 'saved') return at('decision', 'neutral', 'Cenário guardado', `Calculado com corte em ${format.date(info.as_of)}. Reabra em Cenários para refazer ou comparar com outro.`, 'reopen', { saved: true });
  if (scenario === 'empty') return at('evidence', 'warning', 'Cenário sem resultado', 'O cálculo guardado não chegou a um valor. Reabra em Cenários para ver o que falta.', 'reopen');
  if (!next?.planned) return at('evidence', 'accent', 'Falta o plano', 'O plano diz o que os registros desta entidade já respondem e o que está sem dado.', 'plan');
  if (next.plan_stale) return at('evidence', 'warning', 'Plano desatualizado', 'As premissas mudaram depois do plano. Planeje de novo antes de usar a cobertura.', 'plan', { stopped: true });
  // Continuar esta abriria a mesma análise pela segunda vez: quem segue é a mais recente.
  if (followUp?.mode === 'continue' && newer) return at('evidence', 'neutral', 'Já há uma mais recente', `${newer.as_of > info.as_of ? `A mesma análise já tem corte em ${format.date(newer.as_of)}` : 'A mesma análise, com o mesmo corte, foi atualizada depois em outra investigação'}. Siga por ela; esta fica guardada como está.`, 'newer', { newer });
  if (followUp) {
    const records = recordNames(followUp.records);
    const done = plural(followUp.analyses.length, 'análise foi feita', 'análises foram feitas');
    return followUp.mode === 'redo'
      ? at('evidence', 'accent', 'Há registro novo para usar', `${done} antes de registros novos (${records}). Refazer confere a cobertura e repete só ${followUp.analyses.length === 1 ? 'ela' : 'elas'}, com as mesmas premissas. O resultado anterior fica guardado.`, 'redo')
      : at('evidence', 'accent', 'Os registros novos ficam fora deste corte', `Foram feitos depois de ${format.date(info.as_of)} (${records}). Continue numa investigação com corte de hoje; esta é consolidada e fica como está.`, 'continue');
  }
  const ready = eligibleToRun(next);
  if (ready.length) return at('evidence', 'accent', `${plural(ready.length, 'análise pronta', 'análises prontas')} para executar`, `Usam só os registros da empresa: ${ready.map((s) => toolLabel(s.tool)).slice(0, 3).join(', ')}${ready.length > 3 ? ` e mais ${ready.length - 3}` : ''}.`, 'run');
  // Só pede valores quando há onde informá-los.
  const input = next.steps.find((s) => s.needs_input && hasParamForm(s.tool) && !s.done && s.ready !== false && !['no_coverage', 'blocked_by_dependency'].includes(s.status) && !(s.waiting_on ?? []).length);
  if (input && PARAM_FORMS[input.tool].fields?.[0]?.key === 'series_id') return at('evidence', 'accent', 'Falta escolher a série', `${toolLabel(input.tool)} lê uma série oficial por vez. Escolha qual entra nesta investigação.`, 'input', { tool: input.tool });
  if (input) return at('impact', 'accent', 'Faltam valores seus', `${toolLabel(input.tool)} depende de uma hipótese que só você pode informar.`, 'input', { tool: input.tool });
  const blocked = next.steps.filter((s) => !s.done && (s.ready === false || ['no_coverage', 'blocked_by_dependency'].includes(s.status) || s.outcome === 'no_coverage'));
  if (blocked.length && !analyses) return at('evidence', 'warning', 'Parada por falta de dado', (blocked[0].note && gapText(blocked[0].note)) || 'Os registros da empresa não cobrem as análises do plano.', 'data', { stopped: true });
  // A proposta de missão sai de uma etapa com resultado: ela não é análise que falte.
  if (next.sufficiency?.complete || (!blocked.length && !next.sufficiency?.partial && next.steps.some((s) => s.done) && next.steps.every((s) => s.done || s.tool === 'prepare_mission_proposal'))) return at('decision', 'success', 'Pronta para concluir', 'As análises do plano têm resultado completo. Consolide o registro ou proponha uma missão a partir de uma etapa.', 'consolidate');
  const missing = [next.sufficiency?.partial ? plural(next.sufficiency.partial, 'análise tem resultado parcial', 'análises têm resultado parcial') : null, blocked.length ? plural(blocked.length, 'análise está sem dado', 'análises estão sem dado') : null].filter(Boolean).join(' e ');
  return at('evidence', 'warning', 'Análises feitas, com lacunas', `${missing ? `${missing.charAt(0).toUpperCase()}${missing.slice(1)}. ` : ''}Complete os dados e refaça as análises, ou consolide com as lacunas registradas.`, 'data');
}
