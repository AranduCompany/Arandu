// Texto e regras de apresentação das investigações econômicas persistentes (ARA-31).
// Só traduz o que o servidor registrou: nada aqui calcula valor, decide cobertura ou escolhe ferramenta.
// O contrato (estados, status, sinais de defasagem, ações) é o de /api/finance/economic-investigations.
import { TOOL_LABEL, readableText } from './tool-labels.mjs';
import { pluralText } from './display-text.mjs';
import { limitationText } from './economic-twin-copy.mjs';

export const OBJECTIVE_LABEL = Object.freeze({
  full_review: 'Revisão completa', risk: 'Riscos', scenario: 'Cenários', concentration: 'Concentração', refinancing: 'Refinanciamento',
  covenants: 'Covenants', event: 'Evento material', mission: 'Missão', inflation: 'Inflação', costs: 'Custos', debt_service: 'Serviço da dívida'
});
export const STATE_LABEL = Object.freeze({ open: ['Aberta', 'info'], paused: ['Interrompida', 'warning'], consolidated: ['Consolidada', 'success'], cancelled: ['Cancelada', 'neutral'] });
export const STATUS_LABEL = Object.freeze({ ok: ['Com resultado', 'success'], no_coverage: ['Sem cobertura', 'warning'], error: ['Não concluída', 'danger'] });
export const VERIFY_LABEL = Object.freeze({ reproduced: ['Reproduzida', 'success'], diverged: ['Resultado diferente', 'warning'], premises_changed: ['Premissas mudaram', 'neutral'] });
const FRESHNESS_LABEL = Object.freeze({
  facility_updated: 'operação alterada', balance_recorded: 'saldo lançado', schedule_recorded: 'cronograma lançado', payment_recorded: 'pagamento lançado',
  contract_version_recorded: 'versão de contrato lançada', fee_recorded: 'tarifa lançada', market_capture_collected: 'nova coleta de mercado'
});

export const toolLabel = (tool) => TOOL_LABEL[tool] || 'Etapa de análise';
/** Lacuna gravada como código, ou com o nome técnico da análise na frente: na tela, vale o texto que a pessoa conhece. */
export const gapText = (gap) => /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(String(gap ?? '')) ? limitationText(gap) : readableText(pluralText(String(gap ?? '')).replace(/^([a-z][a-z0-9_]+): /, (all, tool) => (TOOL_LABEL[tool] ? `${TOOL_LABEL[tool]}: ` : all)));
export const objectiveLabel = (kind) => OBJECTIVE_LABEL[kind] || 'Análise';
export const stateLabel = (state) => STATE_LABEL[state] || ['Em análise', 'neutral'];
export const statusLabel = (status) => STATUS_LABEL[status] || ['Sem situação', 'neutral'];

/** O objetivo da investigação é a meta do plano (plan_investigation): a ferramenta do plano recebe `goal`. */
export const planArgs = (objectiveKind) => ({ goal: objectiveKind });

/** Ações que a pessoa pode pedir em cada estado (o banco revalida; aqui só evita oferecer o que não cabe). */
export function actionsFor(state, { hasResult = false } = {}) {
  if (state === 'open') return [...(hasResult ? ['consolidate'] : []), 'pause', 'cancel'];
  if (state === 'paused') return [...(hasResult ? ['consolidate'] : []), 'resume', 'cancel'];
  return [];
}
export const ACTION_LABEL = Object.freeze({ pause: 'Interromper', resume: 'Retomar', consolidate: 'Consolidar', cancel: 'Cancelar investigação' });

/** Etapas que a pessoa pode disparar com um clique: sem hipótese a escrever e ainda não executadas sob estas premissas. */
export const canRunNext = (step, investigationState) => investigationState === 'open' && !step.done && !step.needs_input;
// Executada ≠ com resultado ≠ suficiente. Consolidar não elimina lacunas: este texto diz o que falta para o objetivo.
export function sufficiencyText(next) {
  const s = next?.sufficiency;
  if (!s) return null;
  if (next.plan_stale) return 'O plano é de premissas anteriores; a suficiência só vale depois de planejar de novo.';
  if (s.complete) return `Todas as ${s.executable} etapas executáveis do plano têm resultado completo nesta versão das premissas.`;
  const parts = [`${s.with_result} de ${s.executable} etapas executáveis com resultado`];
  if (s.partial) parts.push(`${s.partial} ${s.partial > 1 ? 'parciais' : 'parcial'}`);
  if (s.no_coverage) parts.push(`${s.no_coverage} sem dado`);
  if (s.error) parts.push(`${s.error} não concluída${s.error > 1 ? 's' : ''}`);
  if (s.pending) parts.push(`${s.pending} por executar`);
  if (s.uncovered_in_plan) parts.push(`${s.uncovered_in_plan} sem cobertura no plano`);
  return `Ainda não é suficiente para o objetivo: ${parts.join('; ')}.`;
}

/**
 * Sinal de defasagem de uma etapa. É um aviso, não prova que o resultado mudou: só a reexecução (verificar) compara.
 * Devolve null quando não há sinal.
 */
export function freshnessText(signal) {
  if (!signal || !signal.possibly_stale) return null;
  const parts = [];
  if (signal.premises_changed) parts.push('as premissas declaradas mudaram depois desta etapa');
  const records = (signal.records_after_step || []).map((kind) => FRESHNESS_LABEL[kind]).filter(Boolean);
  if (records.length) parts.push(`houve registro novo depois dela (${records.join(', ')})`);
  if (!parts.length) return null;
  const text = parts.join('; ');
  return `${text[0].toUpperCase()}${text.slice(1)}. É um sinal de possível defasagem: o resultado só é conferido ao verificar a etapa.`;
}

/** Fontes de registro que não puderam ser conferidas na leitura (aparece como lacuna, nunca como "sem novidade"). */
export function uncheckedText(freshness) {
  const kinds = (freshness?.unchecked || []).map((kind) => FRESHNESS_LABEL[kind]).filter(Boolean);
  return kinds.length ? `Não foi possível conferir registros novos de: ${kinds.join(', ')}. A ausência de aviso não prova que nada mudou.` : null;
}

/** Resumo da consolidação gravada pelo servidor. */
export function consolidationText(consolidation) {
  if (!consolidation || typeof consolidation !== 'object') return null;
  const parts = [`${consolidation.ok} de ${consolidation.steps} etapas com resultado`];
  if (consolidation.no_coverage) parts.push(`${consolidation.no_coverage} sem cobertura`);
  if (consolidation.error) parts.push(consolidation.error === 1 ? '1 não concluída' : `${consolidation.error} não concluídas`);
  if (consolidation.stale_premises) parts.push(`${consolidation.stale_premises} sob premissas anteriores`);
  return `${parts.join('; ')}.`;
}

/** Hash curto para a área de evidência: identifica o registro sem ocupar a tela. */
export const shortHash = (hash) => (typeof hash === 'string' && hash.length >= 12 ? `${hash.slice(0, 12)}…` : hash || '—');

/** Erros do servidor que pedem recarregar a investigação antes de qualquer nova ação. */
export const needsReload = (error) => ['investigation_version_conflict', 'investigation_state_conflict'].includes(error?.code);

// Jornadas dos trabalhos completos (ARA-31). Cada uma vira investigação salva com objetivo próprio; o plano e as
// etapas são executados de novo pelo servidor, no caminho atestado. A resposta da conversa não é copiada.
export const JOURNEYS = Object.freeze([
  { id: 'diagnosis', text: 'Faça um diagnóstico financeiro da empresa.', kind: 'full_review', title: 'Diagnóstico financeiro' },
  { id: 'costs', text: 'Investigue a evolução dos custos financeiros.', kind: 'costs', title: 'Custos financeiros' },
  { id: 'commitments', text: 'Identifique os principais compromissos dos próximos 12 meses.', kind: 'debt_service', title: 'Compromissos dos próximos 12 meses' },
  { id: 'exposure', text: 'Analise a exposição da empresa a juros, inflação e câmbio.', kind: 'risk', title: 'Exposição a juros, inflação e câmbio' },
  { id: 'refinancing', text: 'Prepare uma análise de refinanciamento.', kind: 'refinancing', title: 'Análise de refinanciamento' }
]);
// Pontos de partida contextuais (Twin, cenários, sinais): além das jornadas da Central, objetivos com um só tema.
const CONTEXT_STARTS = Object.freeze([
  { id: 'concentration', kind: 'concentration', title: 'Concentração da dívida' },
  { id: 'covenants', kind: 'covenants', title: 'Covenants e folgas' },
  { id: 'inflation', kind: 'inflation', title: 'Exposição à inflação' }
]);
/** Jornada pedida por link (?iniciar=). Desconhecida devolve null: a tela só mostra a lista. */
export const journeyById = (id) => [...JOURNEYS, ...CONTEXT_STARTS].find((j) => j.id === id) ?? null;
/** Endereço que PREPARA uma investigação. Abrir o link não grava: a pessoa confirma entidade, data e criação na página. */
export const startInvestigationHref = ({ journey, entity = null, asOf = null }) => `/finance/investigations.html?${new URLSearchParams({ ...(entity ? { entidade: entity } : {}), ...(asOf ? { corte: asOf } : {}), iniciar: journey })}`;
// Fato do briefing → jornada salva que o investiga sem modelo (mesmas ferramentas determinísticas do plano).
// Fato de tipo desconhecido não tem jornada: a tela não inventa uma.
const FACT_JOURNEY = Object.freeze({ maturity: 'commitments', commitment_concentration: 'commitments', observed_cost: 'costs', paid_cost: 'costs', payment_divergence: 'costs' });
export const journeyForFact = (kind) => JOURNEYS.find((j) => j.id === FACT_JOURNEY[kind]) ?? null;
export const journeyFor = (question) => JOURNEYS.find((j) => j.text === String(question ?? '').trim()) ?? null;
export const journeyTitle = (journey, asOf) => `${journey.title} · corte em ${String(asOf).split('-').reverse().join('/')}`;

// Identidade da análise que originou a ação: jornada + organização + entidade + corte + premissas declaradas (forma
// canônica). Mesma identidade → mesma chave de idempotência; qualquer diferença econômica → investigação nova.
const canonicalJson = (v) => (Array.isArray(v) ? `[${v.map(canonicalJson).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
export const journeyIdentity = (journey, scope, premises) =>
  [journey.id, scope.organization_id, scope.legal_entity_id, scope.as_of, canonicalJson(premises ?? {})].join('|');

// Origem por evento econômico (persistida pelo banco na criação; imutável). Só o que o registro contém:
// sem origem válida, nenhuma linha. Detectar o evento não estabelece impacto na carteira; as etapas estabelecem.
const centsText = (cents) => {
  if (typeof cents !== 'number' && typeof cents !== 'string') return null;
  if (!/^\d+$/.test(String(cents))) return null;
  const c = BigInt(cents);
  return `R$ ${(c / 100n).toLocaleString('pt-BR')},${String(c % 100n).padStart(2, '0')}`;
};
const dayOf = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : null);
export const EVENT_ORIGIN_LIMIT = 'O evento mostra que o CDI mudou acima do limiar da política; o impacto sobre a carteira só fica estabelecido pelas etapas desta investigação.';
export function originLines(investigation) {
  const o = investigation?.origin;
  if (!investigation?.origin_event_id || !o || typeof o !== 'object' || o.kind !== 'economic_event' || o.event_id !== investigation.origin_event_id) return [];
  const day = dayOf(o.reference_date);
  const threshold = centsText(o.threshold_cents);
  // O evento lista todas as exposições avaliadas; o monitor o marca material quando ao menos uma atinge o limiar.
  const exposures = Number.isInteger(o.exposures) && o.exposures > 0
    ? `${o.exposures} ${o.exposures === 1 ? 'exposição avaliada' : 'exposições avaliadas'}, ao menos uma com variação ${threshold ? `de ${threshold} ou mais (limiar da política)` : 'no limiar da política ou acima'}` : null;
  return [
    `Origem: evento material do CDI detectado pelo monitor${day ? `, com data de referência ${day}` : ''}. A análise usa a carteira registrada nessa data.`,
    `Evidência do evento: publicação do CDI ${shortHash(o.capture)} comparada à anterior ${shortHash(o.baseline_capture)}${exposures ? `; ${exposures}` : ''}. Registro do evento ${shortHash(o.evidence_hash)}.`,
    EVENT_ORIGIN_LIMIT
  ];
}
