// Textos e regras de exibição da missão econômica (ARA-43). Função pura, sem DOM.
// Nenhum estado, motivo ou evento sai como enum, UUID ou data ISO. As ações exibidas são
// apenas dica de interface: papel, segregação, versão e prazo são decididos no servidor.
import { methodologyLabel } from './economic-evidence-index.mjs';

export const MISSION_BOUNDARY = 'A missão prepara uma revisão interna. Ela não move dinheiro, não contrata, não renegocia e não fala com instituições. Toda decisão financeira continua humana.';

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

const CLOSED_REASONS = Object.freeze({
  effect_verified: 'A tarefa de revisão foi criada e conferida no registro de tarefas.',
  rejected_by_approver: 'O aprovador rejeitou a proposta.',
  approval_revoked: 'A aprovação foi revogada antes da execução.',
  cancelled_by_user: 'A proposta foi cancelada antes da decisão.',
  approval_expired: 'A aprovação venceu antes da execução. Proponha de novo com a leitura atual.',
  approval_expired_before_effect: 'A aprovação venceu durante a execução, antes da criação da tarefa. Nada foi criado: proponha de novo.',
  economic_context_changed: 'A leitura econômica mudou depois da aprovação (saldos, contratos ou CDI). Nada foi executado: proponha de novo.',
  superseded_by_new_reading: 'Uma leitura mais recente gerou outra proposta para esta entidade.',
  plan_changed_after_approval: 'O plano difere do aprovado. Nada foi executado.',
  effect_not_verified: 'A tarefa não corresponde ao que foi aprovado. A missão não foi dada como concluída.',
  superseded_by_new_event: 'Uma captura oficial mais recente gerou outra proposta para esta entidade. O plano e a aprovação desta missão ficaram preservados e não serão reutilizados.',
  policy_revoked: 'Quem autorizou a política de monitoramento não é mais administrador do grupo. Nada foi executado.',
  policy_changed_after_proposal: 'A política de monitoramento mudou ou foi pausada depois da proposta. Nada foi executado.',
  proposal_authorization_revoked: 'A autorização de propostas automáticas foi revogada ou renovada depois da proposta. Nada foi executado.',
  investigation_changed: 'A investigação de origem ou o resultado da etapa mudou depois da aprovação. Nada foi executado: reproduza a etapa e proponha de novo.'
});
export const closedReasonText = (reason) => (reason ? CLOSED_REASONS[reason] || 'Encerrada sem motivo detalhado.' : null);

const PROPOSE_REASONS = Object.freeze({
  below_materiality: 'O impacto estimado ficou abaixo do limite de materialidade informado. Nenhuma missão foi criada.',
  insufficient_data: 'Faltam dados para uma leitura completa (linha de base, premissas ou totais). Nenhuma missão foi criada: ausência de dado não vira zero.',
  materiality_invalid: 'Informe o limite em reais (ex.: 50000,00) e a fonte da política de materialidade.',
  reading_unavailable_or_out_of_scope: 'A leitura não está disponível para esta entidade.',
  mixed_currency_materiality: 'As divergências confirmadas estão em mais de uma moeda. O limite de materialidade é de uma moeda só: nenhuma missão foi criada e nada foi convertido.'
});
export const proposeReasonText = (reason) => PROPOSE_REASONS[reason] || 'Não foi possível propor a missão.';

const EXECUTE_REASONS = Object.freeze({
  lease_held: 'Outra execução desta missão está em andamento. Aguarde um minuto e tente de novo.',
  not_executable: 'A missão não está aprovada para execução.',
  approval_expired: CLOSED_REASONS.approval_expired,
  economic_context_changed: CLOSED_REASONS.economic_context_changed,
  plan_changed_after_approval: CLOSED_REASONS.plan_changed_after_approval,
  effect_not_verified: CLOSED_REASONS.effect_not_verified,
  policy_revoked: CLOSED_REASONS.policy_revoked,
  policy_changed_after_proposal: CLOSED_REASONS.policy_changed_after_proposal,
  proposal_authorization_revoked: CLOSED_REASONS.proposal_authorization_revoked
});
export const executeReasonText = (reason) => EXECUTE_REASONS[reason] || 'A execução não foi concluída. Recarregue a missão.';

const EVENTS = Object.freeze({
  mission_proposed: 'Proposta registrada',
  mission_approved: 'Aprovada',
  mission_rejected: 'Rejeitada',
  mission_cancelled: 'Cancelada ou revogada',
  mission_expired: 'Aprovação expirada',
  mission_blocked: 'Bloqueada',
  mission_execution_claimed: 'Execução iniciada',
  mission_recovery_claimed: 'Execução retomada após interrupção',
  mission_effect_recorded: 'Tarefa de revisão registrada',
  mission_completed: 'Resultado verificado e missão concluída',
  mission_failed: 'Verificação falhou'
});
export const eventLabel = (type) => EVENTS[type] || 'Evento registrado';

export const CONFIDENCE = Object.freeze({ moderate: 'Moderada: cobertura do saldo alta e nenhuma exposição pendente.', low: 'Baixa: parte do saldo ficou fora do cálculo ou há exposição pendente.' });
export const confidenceText = (value) => CONFIDENCE[value] || 'Não informada.';

export const ALTERNATIVE_LABELS = Object.freeze({
  no_action: 'Não agir agora',
  internal_review_task: 'Tarefa interna de revisão da dívida',
  refinancing_analysis: 'Análise de refinanciamento ou hedge'
});
export const alternativeLabel = (key) => ALTERNATIVE_LABELS[key] || 'Alternativa';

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

/** Limite de materialidade digitado em formato brasileiro → texto de duas casas. */
export function thresholdFromForm(text) {
  const raw = String(text ?? '').trim().replace(/^R\$\s*/, '').replace(/\./g, '').replace(',', '.');
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(raw)) return { ok: false, error: 'Limite: valor em reais, como 50000,00.' };
  const [whole, fraction = ''] = raw.split('.');
  const value = `${BigInt(whole)}.${fraction.padEnd(2, '0')}`;
  if (value === '0.00') return { ok: false, error: 'Limite: precisa ser maior que zero.' };
  return { ok: true, value };
}

// ------------------------------------------------------------------ motor (Frente A)
/** Origem da proposta: humana (pedido manual) ou do sistema (política autorizada). */
/** Estado da autorização de propostas automáticas para a tela (desligada por padrão). */
export function proposalAuthorizationText(authorization) {
  if (!authorization?.enabled) {
    return { enabled: false, label: 'Propostas automáticas desligadas',
      detail: 'O monitoramento do CDI registra eventos, mas não cria missões. Um administrador do grupo pode autorizar propostas; aprovar continua humano.' };
  }
  return { enabled: true, label: 'Propostas automáticas autorizadas',
    detail: 'Eventos materiais posteriores à autorização viram propostas para decisão humana. A autorização permite só propor; revogar bloqueia as propostas abertas.' };
}

export function missionOrigin(mission) {
  if (mission?.origin_kind === 'policy') {
    return { automatic: true, label: 'Proposta automática',
      detail: 'Criada pelo monitoramento do CDI a partir de evento material, com propostas automáticas autorizadas por administrador do grupo (autorização separada do monitoramento). Propor não autoriza nada.' };
  }
  if (mission?.origin?.investigation) {
    return { automatic: false, investigation: true, label: 'Proposta de investigação',
      detail: 'Preparada por uma pessoa a partir de uma etapa de investigação salva. O servidor conferiu a etapa, reproduziu o resultado com as mesmas premissas e recalculou a leitura. Propor não aprova nem executa nada.' };
  }
  return { automatic: false, label: 'Proposta manual', detail: 'Criada por pedido de um usuário a partir de um cenário.' };
}

const OBJECTIVE_TEXT = Object.freeze({ full_review: 'Diagnóstico financeiro', costs: 'Custos financeiros', debt_service: 'Serviço da dívida', risk: 'Exposição a juros, inflação e câmbio', refinancing: 'Refinanciamento', scenario: 'Cenários', inflation: 'Inflação', concentration: 'Concentração', covenants: 'Covenants', event: 'Evento econômico', mission: 'Missão' });
const COVERAGE_TEXT = Object.freeze({ complete: 'Completa', partial: 'Parcial' });

/** Linhas de proveniência de uma missão originada por investigação; só o que o servidor gravou na origem. */
export function investigationProvenance(link, { formatDate = (v) => v, formatDateTime = (v) => v, who = () => 'Pessoa da equipe' } = {}) {
  if (!link) return [];
  const gaps = Array.isArray(link.coverage_gaps) ? link.coverage_gaps.length : 0;
  const rows = [
    ['Investigação', link.title || 'Sem título'],
    ['Objetivo', OBJECTIVE_TEXT[link.objective_kind] || 'Não informado'],
    ['Data de corte', formatDate(link.as_of)],
    ['Versão da investigação e das premissas', `investigação v${link.version}; premissas v${link.premises_version}`],
    ['Etapa de origem', link.tool === 'get_payment_divergences'
      ? `Etapa ${link.step_seq}: divergências entre pagamentos registrados e cronograma declarado`
      : `Etapa ${link.step_seq}: impacto de choque de ${String(link.args?.shock_pp ?? '—').replace('.', ',')} p.p. no CDI`],
    ['Natureza da origem', link.tool === 'get_payment_divergences'
      ? 'Divergência observada nos pagamentos e no cronograma registrados'
      : 'Cenário: o choque é hipótese declarada sobre a taxa oficial registrada; não é evento observado'],
    ['Cobertura da etapa', `${COVERAGE_TEXT[link.coverage] || (gaps ? 'Parcial' : 'Não informada')}${gaps ? `; ${gaps} ${gaps === 1 ? 'lacuna registrada' : 'lacunas registradas'}` : ''}`],
    ['Resultado calculado em', formatDateTime(link.computed_at)],
    ['Reprodução no servidor', link.reproduced ? 'Mesmo resultado com os mesmos parâmetros, corte e premissas' : 'Não reproduzido'],
    // Nome legível de cada metodologia (catálogo de evidências); o identificador técnico fica na trilha da investigação.
    ['Metodologias', (link.methodologies || []).length ? [...new Set(link.methodologies.map(methodologyLabel))].join('; ') : 'Não informadas'],
    ['Proposta confirmada por', who(link.confirmed_by)]
  ];
  // A origem de divergência grava só identidade, versão, etapa e reprodução: o resto não é exibido como "não informado".
  if (link.tool !== 'get_payment_divergences') return rows;
  const omitted = new Set(['Objetivo', 'Cobertura da etapa', 'Resultado calculado em', 'Metodologias', 'Proposta confirmada por']);
  return rows.filter(([label]) => !omitted.has(label) || (label === 'Objetivo' && link.objective_kind) || (label === 'Proposta confirmada por' && link.confirmed_by));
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

/**
 * As sete etapas, sempre distintas na tela: o que foi detectado não é risco; risco não é
 * recomendação; proposta não é aprovação; aprovação não é efeito; efeito não é resultado verificado.
 */
export const isDivergenceMission = (mission) => mission?.kind === 'payment_divergence_review';

export function missionStages(mission) {
  const automatic = mission?.origin_kind === 'policy';
  const divergence = isDivergenceMission(mission);
  const done = {
    detected: automatic ? Boolean(mission?.source_event_id) : Boolean(mission?.origin),
    estimated: divergence ? Number.isInteger(mission?.plan?.facts?.confirmed_count) : Boolean(mission?.plan?.estimates),
    recommended: Boolean(mission?.plan?.proposal),
    proposed: Boolean(mission?.proposed_at),
    approved: Boolean(mission?.approved_plan_hash && mission?.decided_at),
    executed: Boolean(mission?.task_id),
    verified: mission?.state === 'completed' && Boolean(mission?.evidence)
  };
  return [
    { key: 'detected', label: automatic ? 'Evento detectado' : divergence ? 'Divergência identificada' : 'Cenário pedido', done: done.detected },
    { key: 'estimated', label: divergence ? 'Diferença conferida (sem estimativa de impacto)' : 'Risco estimado', done: done.estimated },
    { key: 'recommended', label: divergence ? 'Revisão interna sugerida' : 'Recomendação', done: done.recommended },
    { key: 'proposed', label: 'Missão proposta', done: done.proposed },
    { key: 'approved', label: 'Ação aprovada por pessoa', done: done.approved },
    { key: 'executed', label: 'Efeito executado', done: done.executed },
    { key: 'verified', label: 'Resultado verificado', done: done.verified }
  ];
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

// Reavaliação econômica da missão concluída (mission-outcome-v2, calculada no servidor a partir de registros canônicos).
// A Central só mostra o sinal: ele indica que uma pessoa pode examinar a decisão, não que o resultado melhorou ou piorou,
// não reclassifica o resultado econômico e não decide nada. O texto vem do próprio cálculo, para não haver duas versões.
const REVIEW_TAG = Object.freeze({
  new_investigation_suggested: { label: 'Nova investigação sugerida', tone: 'warning' },
  review_candidate: { label: 'Candidata à reavaliação', tone: 'warning' },
  verify_records: { label: 'Conferir registros antes', tone: 'warning' },
  no_observed_change: { label: 'Sem mudança observada', tone: 'neutral' },
  insufficient_evidence: { label: 'Evidência insuficiente para reavaliar', tone: 'neutral' }
});
const REVIEW_UNAVAILABLE = Object.freeze({ label: 'Reavaliação não consultada', tone: 'neutral',
  text: 'Não foi possível consultar a reavaliação desta missão. Isso não indica que nada precise ser reavaliado.' });
export function missionReviewNote(row) {
  const tag = REVIEW_TAG[row?.review_status];
  if (!tag) return { status: null, ...REVIEW_UNAVAILABLE };
  const text = typeof row.review_text === 'string' && row.review_text.trim() ? row.review_text.trim() : REVIEW_UNAVAILABLE.text;
  return { status: row.review_status, label: tag.label, tone: tag.tone, text };
}

const OBSERVED_TEXT = Object.freeze({
  measured: 'Resultado econômico observado: medido nos juros pagos registrados.',
  not_measured: 'Resultado econômico observado: ainda não medido.'
});

/**
 * Linha curta do resultado de uma missão concluída para o resumo: tarefa, resultado observado e benefício atribuível
 * ficam separados. Leitura que falhou diz "não consultado", nunca zero ou "nenhum".
 */
export function missionResultSummary(row) {
  const task = { open: 'Tarefa interna aberta.', done: 'Tarefa interna concluída pela equipe.', cancelled: 'Tarefa interna cancelada.' }[row?.task_status] ?? 'Estado da tarefa não consultado.';
  const observed = OBSERVED_TEXT[row?.observed_status] ?? 'Resultado econômico: não consultado.';
  const reviews = Number.isInteger(row?.review_notes) ? (row.review_notes ? `${row.review_notes} ${row.review_notes === 1 ? 'registro' : 'registros'} de revisão.` : 'Sem registro de revisão.') : null;
  return [task, reviews, observed, 'Benefício atribuível à missão: não comprovado.'].filter(Boolean).join(' ');
}

/**
 * Linhas da missão de divergência de pagamento. Só o que o servidor gravou no plano: contagens e limite.
 * Diferença contábil a revisar não é irregularidade comprovada, cobrança indevida, fraude nem economia.
 */
export function divergenceMissionRows(mission, { formatDate = (v) => v, money = (v, c) => `${c ? `${c} ` : ''}${v}` } = {}) {
  const plan = mission?.plan || {};
  const facts = plan.facts || {};
  const count = (n) => (Number.isInteger(n) ? String(n) : 'Não informado');
  const m = plan.materiality || {};
  return [
    ['Data de corte', formatDate(facts.as_of)],
    ['Diferenças confirmadas', count(facts.confirmed_count)],
    ['Diferenças acima do limite', count(facts.material_count)],
    ['Limite de materialidade', m.threshold_amount ? `${money(m.threshold_amount, m.currency)} por diferença (${m.threshold_source || 'fonte não informada'})` : 'Não informado'],
    ['Natureza da leitura', 'Principal pago registrado comparado ao cronograma declarado. Não é apuração de cobrança, inadimplência nem economia.']
  ];
}
export const DIVERGENCE_OUTCOME_NOTE = 'Tarefa concluída e registros da equipe não comprovam resultado econômico. O efeito econômico da revisão de divergências ainda não possui metodologia de medição; reavalie a investigação depois da revisão humana.';

// Acompanhamento da revisão de divergências (economic-divergence-followup): só o que a releitura comparável mostra.
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthText = (month) => (/^\d{4}-\d{2}$/.test(month ?? '') ? `${MONTHS[Number(month.slice(5)) - 1]}/${month.slice(0, 4)}` : 'competência não informada');
const FOLLOWUP_IMPOSSIBLE = Object.freeze({
  origin_missing: 'A missão não guarda a evidência de origem.',
  scope_mismatch: 'A investigação de origem não corresponde à entidade ou ao corte da missão.',
  evidence_unavailable: 'A evidência original não está mais disponível.',
  evidence_tampered: 'A evidência original não confere mais com o registro atestado; ela não serve de base.',
  current_reading_unavailable: 'A leitura atual dos pagamentos e do cronograma não está disponível.',
  not_comparable: 'As duas leituras não são comparáveis (metodologia, completude ou valores).',
  items_incomplete: 'Há mais divergências do que as guardadas na evidência; a comparação por item é impossível.',
  window_differs: 'As leituras cobrem cortes ou janelas diferentes.',
  coverage_differs: 'A cobertura das leituras difere.',
  ambiguous_operation: 'Duas operações com o mesmo nome, moeda e competência não se distinguem nesta evidência.',
  inconsistent_reading: 'Registros idênticos deram leituras diferentes; nada é afirmado.',
  not_consulted: 'O acompanhamento não foi consultado agora.'
});
const FOLLOWUP_ITEM = Object.freeze({
  persistent: 'Divergência persistente',
  reduced: 'Divergência reduzida',
  enlarged: 'Divergência ampliada',
  changed: 'Diferença com sinal oposto ao original',
  reclassified: 'Reclassificada, ainda na leitura',
  no_longer_observed: 'Não mais observada em leitura comparável (não prova resolução da causa)',
  insufficient_evidence: 'Ausência de evidência suficiente para comparar',
  new_difference: 'Nova diferença confirmada'
});
export function divergenceFollowUpView(followup, { money = (v, c) => `${c} ${v}`, formatDate = (v) => v } = {}) {
  if (!followup) return null;
  if (!followup.ok) return { impossible: true, text: `Comparação impossível. ${FOLLOWUP_IMPOSSIBLE[followup.reason] || FOLLOWUP_IMPOSSIBLE.not_comparable} Nada é afirmado sobre a divergência.` };
  const diff = (value, currency) => (value === null || value === undefined ? 'não listada' : money(value, currency));
  return {
    impossible: false,
    summary: [
      ['Corte e janela', `${formatDate(followup.as_of)}${followup.months ? `, ${followup.months} meses` : ''}, as mesmas da investigação original`],
      ['Registros de pagamentos e cronograma', followup.records === 'changed' ? 'Alterados desde a investigação' : 'Iguais aos da investigação'],
      ['Operações da carteira', ({ unchanged: 'Mesmas operações da investigação', changed: 'Alteradas desde a investigação: itens ausentes não são tratados como resolvidos' })[followup.portfolio] || 'Sem registro da carteira na investigação original: não é possível afirmar que seja a mesma'],
      ['Linhas de conciliação', followup.rows_comparable ? 'Mesmo conjunto de competências' : 'Conjunto diferente: itens ausentes não são tratados como resolvidos'],
      ['Nova investigação', followup.new_investigation.suggested ? 'Sugerida: há divergência nova, ampliada ou com sinal alterado' : 'Não sugerida pela releitura']
    ],
    items: followup.items.map((item) => ({
      label: `${item.operation} · ${monthText(item.month)}`,
      detail: `${FOLLOWUP_ITEM[item.status] || 'Estado não reconhecido'}: original ${diff(item.original_difference, item.currency)}, atual ${diff(item.current_difference, item.currency)}`
    })),
    newInvestigation: followup.new_investigation.suggested,
    boundary: 'Deixar de ser observada não prova que a causa foi resolvida. Esta leitura não comprova benefício financeiro nem economia: a resolução é confirmada por uma pessoa, com evidência.'
  };
}

const OBSERVATION_REVIEW = Object.freeze({
  new_investigation_suggested: 'Nova investigação sugerida', insufficient_evidence: 'Evidência insuficiente ou comparação impossível',
  no_observed_change: 'Sem mudança observada', review_candidate: 'Candidata a reavaliação humana'
});
const STATE_TEXT = Object.freeze({
  outcome: ['Comparação', { compared: 'possível', impossible: 'impossível' }],
  records: ['Registros de pagamentos e cronograma', { unchanged: 'iguais aos da investigação', changed: 'alterados' }],
  portfolio: ['Operações da carteira', { unchanged: 'as mesmas', changed: 'alteradas', unknown: 'sem registro para comparar' }],
  new_investigation: ['Nova investigação', { suggested: 'sugerida', not_suggested: 'não sugerida' }],
  operation_identity: ['Identidade das operações', { indeterminate: 'indeterminada (nomes repetidos sem referência estável); mudanças dessas operações não foram afirmadas' }]
});
const ITEM_LABEL = (status) => (status ? (FOLLOWUP_ITEM[status] || 'estado não reconhecido').split(':')[0].split(' (')[0] : 'não listada');
/** Texto de uma mudança entre duas observações registradas. Sem identificadores internos. */
export function followUpChangeText(change) {
  if (!change || typeof change !== 'object') return null;
  if (change.kind === 'state') {
    const [label, values] = STATE_TEXT[change.field] || [];
    return label ? `${label}: ${values[change.from] ?? 'não informado'} → ${values[change.to] ?? 'não informado'}` : null;
  }
  if (change.kind === 'item') return `${change.operation} · ${monthText(change.month)}: ${ITEM_LABEL(change.from)} → ${ITEM_LABEL(change.to)}`;
  return null;
}
// Operações homônimas na mesma competência ficam distintas na tela por uma letra estável (ordem da referência opaca), sem mostrá-la.
function followUpChangeLines(changes) {
  const list = Array.isArray(changes) ? changes : [];
  const groups = new Map();
  for (const change of list) {
    if (change?.kind !== 'item' || typeof change.operation_ref !== 'string') continue;
    const key = `${change.operation}|${change.currency}|${change.month}`;
    groups.set(key, [...(groups.get(key) ?? []), change.operation_ref].sort());
  }
  return list.map((change) => {
    const text = followUpChangeText(change);
    if (!text || change?.kind !== 'item' || typeof change.operation_ref !== 'string') return text;
    const refs = groups.get(`${change.operation}|${change.currency}|${change.month}`) ?? [];
    return refs.length > 1 ? text.replace(change.operation, `${change.operation} (operação ${String.fromCharCode(65 + refs.indexOf(change.operation_ref))})`) : text;
  }).filter(Boolean);
}
/** Observações PERSISTIDAS do acompanhamento (memória da missão); a releitura de agora é outra coisa e não está aqui. */
export function followUpHistoryView(rows, { formatDateTime = (v) => v, who = () => 'Pessoa da equipe' } = {}) {
  if (!Array.isArray(rows)) return null;
  return rows.map((row) => ({
    title: `Observação ${row.seq} · ${formatDateTime(row.observed_at)}`,
    detail: `${OBSERVATION_REVIEW[row.review_status] || 'Situação não reconhecida'} · registrada por ${who(row.recorded_by)}`,
    changes: followUpChangeLines(row.changes),
    first: row.seq === 1
  }));
}
export const FOLLOWUP_TEMPORARY_NOTE = 'Esta releitura é uma consulta temporária: abrir a missão não grava nada. Só o registro pedido por uma pessoa vira observação preservada, comparável com as seguintes.';
export const FOLLOWUP_DEDUP_NOTE = 'Se a leitura for igual à última observação registrada, nada novo é gravado.';
