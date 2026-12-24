// Missões econômicas: estado, quem pode agir e os links. É o que quase toda tela usa; os textos longos (reavaliação,
// divergências, histórico) ficam em economic-mission-copy.mjs e só entram onde aparecem.

export const MISSION_STATE = Object.freeze({
  proposed: { label: 'Aguardando aprovação', tone: 'warning' },
  approved: { label: 'Aprovada, aguardando execução', tone: 'accent' },
  rejected: { label: 'Rejeitada', tone: 'neutral' },
  executing: { label: 'Em execução', tone: 'accent' },
  verifying: { label: 'Verificando o resultado', tone: 'accent' },
  // "Concluída" fala da tarefa criada e verificada pela missão; resultado econômico é outra coisa (economic-mission-outcome).
  completed: { label: 'Concluída: tarefa criada e verificada', tone: 'success' },
  failed: { label: 'Falhou na verificação', tone: 'danger' },
  cancelled: { label: 'Cancelada', tone: 'neutral' },
  expired: { label: 'Aprovação expirada', tone: 'neutral' },
  blocked: { label: 'Bloqueada', tone: 'warning' }
});
export const missionStateLabel = (state) => MISSION_STATE[state]?.label || 'Estado não reconhecido';
export const missionStateTone = (state) => MISSION_STATE[state]?.tone || 'neutral';

export const ALTERNATIVE_LABELS = Object.freeze({
  no_action: 'Não agir agora',
  internal_review_task: 'Tarefa interna de revisão da dívida',
  refinancing_analysis: 'Análise de refinanciamento ou hedge'
});
export const alternativeLabel = (key) => ALTERNATIVE_LABELS[key] || 'Alternativa';

/** Missão de dívida nascida de um acontecimento (dólar, IPCA ou CDI). As anteriores a essa origem são todas de CDI. */
export const INDICATOR_EVENT = 'indicator_change';
export const isIndicatorMission = (mission) => mission?.origin?.event === INDICATOR_EVENT;
export const missionIndicator = (mission) => (!mission || mission.kind === 'payment_divergence_review' ? null : isIndicatorMission(mission) ? mission.origin.indicator : 'cdi');
/** A diferença que a missão estima, com a natureza dela. Parcelas e saldo são leituras distintas da mesma dívida e nunca se somam. */
export function missionEstimate(mission) {
  const e = mission?.plan?.estimates ?? {};
  if (e.delta_installments && e.measured_in !== 'balance') return { value: String(e.delta_installments), label: 'Diferença nas parcelas', where: 'nas parcelas', horizon_months: e.horizon_months ?? null };
  return e.delta_balance ? { value: String(e.delta_balance), label: 'Diferença no saldo em reais', where: 'no saldo em reais', horizon_months: null } : null;
}
export const OPEN_MISSION_STATES = Object.freeze(['proposed', 'approved', 'executing', 'verifying']);

const APPROVERS = ['admin', 'finance_manager'];
const PROPOSERS = ['admin', 'finance_manager', 'analyst'];
export const canPropose = (role) => PROPOSERS.includes(role);

/** Ações que a tela oferece a este usuário; o servidor confere de novo. */
export function missionActions(mission, viewer, now = Date.now()) {
  const role = viewer?.role;
  const approver = APPROVERS.includes(role);
  const isProposer = Boolean(viewer?.id) && viewer.id === mission?.proposed_by;
  switch (mission?.state) {
    case 'proposed': return { approve: approver && !isProposer, reject: approver && !isProposer, cancel: approver || isProposer, revoke: false, execute: false, segregationNote: approver && isProposer };
    case 'approved': {
      // Aprovação vencida: o banco recusaria a execução. A tela não oferece o que já se sabe que falha.
      const expired = Date.parse(mission.approval_expires_at ?? '') <= now;
      return { approve: false, reject: false, cancel: false, revoke: approver, execute: approver && !expired, segregationNote: false, ...(expired ? { expired: true } : {}) };
    }
    case 'executing':
    case 'verifying': return { approve: false, reject: false, cancel: false, revoke: false, execute: approver, segregationNote: false };
    default: return { approve: false, reject: false, cancel: false, revoke: false, execute: false, segregationNote: false };
  }
}

const PRIORITY = Object.freeze({
  alta: { label: 'Prioridade alta', tone: 'danger', rule: 'impacto estimado de 10 vezes o limite da política ou mais' },
  media: { label: 'Prioridade média', tone: 'warning', rule: 'impacto estimado entre 3 e 10 vezes o limite' },
  base: { label: 'Prioridade base', tone: 'neutral', rule: 'impacto estimado acima do limite e abaixo de 3 vezes' }
});
/** Prioridade mission-priority-v1: faixa por múltiplo do limite; fatores exibidos, sem nota composta. */
export function missionPriority(mission) {
  const p = mission?.priority;
  if (!p || !PRIORITY[p.tier]) return null;
  const multiple = p.materiality_multiple != null ? String(p.materiality_multiple).replace('.', ',') : null;
  return { ...PRIORITY[p.tier], multiple, horizonMonths: Number.isInteger(p.horizon_months) ? p.horizon_months : null,
    materialExposures: p.material_exposures ?? null, exposures: p.exposures ?? null, gaps: p.coverage_gaps ?? null };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Endereço da missão na área Missões, com a entidade dela. A tela só abre a missão se ela estiver na lista da
 * entidade lida sob o acesso do usuário; o link não concede nada. Sem identificadores válidos, não há link.
 * O endereço antigo (Cenários com ?missao=) continua abrindo a mesma missão.
 */
export function missionHref(row) {
  const mission = row?.mission_id ?? row?.id;
  const entity = row?.legal_entity_id;
  if (!UUID_RE.test(String(mission ?? '')) || !UUID_RE.test(String(entity ?? ''))) return null;
  return `/finance/missions.html?${new URLSearchParams({ entidade: entity, missao: mission })}`;
}

/**
 * Endereço da investigação na área Investigações, com a entidade dela. Mesmas regras de missionHref: a tela confere
 * a entidade e o acesso; sem identificadores válidos, não há link. A Central com ?investigacao= continua funcionando.
 */
export function investigationHref(row) {
  const investigation = row?.investigation_id ?? row?.id;
  const entity = row?.legal_entity_id;
  if (!UUID_RE.test(String(investigation ?? '')) || !UUID_RE.test(String(entity ?? ''))) return null;
  return `/finance/investigations.html?${new URLSearchParams({ entidade: entity, investigacao: investigation })}`;
}
