// De onde sai uma missão econômica (ARA-43). As leituras daqui são as que o servidor aceita como origem; a tela usa a mesma
// lista para dizer por onde começar e por que uma investigação ainda não tem o que propor. Puro, sem DOM.
import { startInvestigationHref } from './economic-investigation-copy.mjs';
import { canPropose } from './mission-state.mjs';

const at = (path, entity, hash = '') => `${path}${entity ? `?entidade=${encodeURIComponent(entity)}` : ''}${hash}`;

export const MISSION_ORIGINS = Object.freeze([
  { tool: 'calculate_cdi_impact', title: 'Choque no CDI', short: 'choque no CDI', needs: 'Precisa de uma operação em CDI com os termos completos e do CDI publicado.', action: 'Calcular um choque',
    path: (entity) => at('/finance/economic-impact.html', entity) },
  { tool: 'trace_economic_impact', title: 'Mudança no CDI, no dólar ou no IPCA', short: 'acontecimento com efeito calculado em reais', needs: 'Precisa de uma mudança publicada e de uma operação que dependa dela, com efeito calculado em reais.', action: 'Seguir um acontecimento',
    path: (entity) => at('/finance/twin.html', entity, '#dependencias') },
  { tool: 'get_payment_divergences', title: 'Pagamento diferente do cronograma', short: 'divergência entre pagamento e cronograma', needs: 'Precisa de pagamentos lançados e do cronograma da mesma operação.', action: 'Investigar os custos',
    path: (entity) => startInvestigationHref({ journey: 'costs', entity }) }
]);
export const MISSION_SOURCE_TOOLS = Object.freeze(MISSION_ORIGINS.map((origin) => origin.tool));

/** Se a etapa pode virar proposta. O servidor confere tudo de novo e reproduz o resultado. */
export const stepOriginatesMission = (step, info, role) => originBlock(step, info) === null && ['open', 'consolidated'].includes(info?.state) && canPropose(role);

/** Por que uma etapa não serve de origem: null quando serve. */
function originBlock(step, info) {
  if (!MISSION_SOURCE_TOOLS.includes(step?.tool)) return 'other_tool';
  if (step.status !== 'ok') return 'no_result';
  if (step.premises_version !== info?.premises_version) return 'premises_outdated';
  if (step.tool === 'trace_economic_impact' && step.result?.data?.effect?.status !== 'calculated') return 'no_amount';
  return null;
}

const list = (items) => `${items.slice(0, -1).join(', ')} ou ${items.at(-1)}`;
/** As leituras que originam missão, em uma frase. */
export const MISSION_ORIGINS_TEXT = list(MISSION_ORIGINS.map((origin) => origin.short));

/** Investigação aberta sem nenhuma etapa de origem: a que cabe em qualquer uma é seguir um acontecimento, e a tela leva a ela. */
export const missionNeedsEvent = ({ steps = [], investigation, role } = {}) => canPropose(role) && investigation?.state === 'open' && !steps.some((step) => MISSION_SOURCE_TOOLS.includes(step.tool));

/** Investigação sem missão: o que falta para propor, em uma frase. Vale a etapa de origem mais recente. */
export function missionGapText({ steps = [], investigation, role } = {}) {
  if (!canPropose(role)) return 'Propor missão cabe a quem analisa, gerencia ou administra as finanças do grupo.';
  if (!['open', 'consolidated'].includes(investigation?.state)) return 'Só uma investigação aberta ou consolidada origina missão.';
  const sources = steps.filter((step) => MISSION_SOURCE_TOOLS.includes(step.tool));
  const ready = sources.findLast((step) => originBlock(step, investigation) === null);
  if (ready) return `A etapa ${ready.seq} já pode virar proposta: use “Propor missão”.`;
  const last = sources.at(-1);
  if (!last) return `Nenhuma etapa desta investigação origina missão. O que origina: ${MISSION_ORIGINS_TEXT}.`;
  return { no_result: `A etapa ${last.seq} terminou sem resultado. Complete os dados e execute-a de novo para propor.`,
    premises_outdated: `A etapa ${last.seq} usou premissas anteriores. Execute-a de novo para propor.`,
    no_amount: `A etapa ${last.seq} não chegou a um valor em reais, e a proposta precisa de um.` }[originBlock(last, investigation)];
}
