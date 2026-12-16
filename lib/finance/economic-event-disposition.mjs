// O que o motor de missões fez com um evento material do CDI (ARA-55). Função pura, sem DOM.
// A fonte é o registro de processamento (fin_economic_mission_intake), lido sob o acesso da própria pessoa.
// Regras de exibição:
//  - nenhum resultado, motivo ou código sai como enum, UUID, SQLSTATE ou data ISO;
//  - "sem proposta" nunca é "sem risco": o evento continua válido e a decisão de investigar é humana;
//  - leitura que falhou é "não consultado", nunca "nada aconteceu";
//  - evento sem registro ainda não foi processado: não se infere resultado.

const COMMON_LIMIT = 'Sem proposta não significa sem risco: investigue o evento para ver a exposição.';

export const EVENT_DISPOSITION = Object.freeze({
  proposed: { label: 'Missão proposta', tone: 'accent',
    text: 'O motor propôs uma missão de revisão para este evento. Ela aguarda decisão humana e nada foi executado.' },
  duplicate: { label: 'Proposta já existente', tone: 'neutral',
    text: 'Já existia uma missão equivalente para esta leitura do CDI. Nenhuma nova missão foi criada.' },
  deferred: { label: 'Adiado', tone: 'warning',
    text: 'Há uma missão desta entidade em execução. O motor tenta de novo sozinho, sem criar nada enquanto ela não terminar.' },
  skipped_policy_inactive: { label: 'Monitor pausado', tone: 'warning',
    text: `O monitor do CDI estava pausado quando o evento foi processado, então nenhuma proposta foi feita. ${COMMON_LIMIT}` },
  skipped_policy_changed: { label: 'Política alterada', tone: 'warning',
    text: `A política de monitoramento mudou depois do evento, então nenhuma proposta foi feita. ${COMMON_LIMIT}` },
  skipped_policy_revoked: { label: 'Política sem responsável', tone: 'warning',
    text: `Quem autorizou o monitoramento deixou de ser administrador do grupo, então nenhuma proposta foi feita. ${COMMON_LIMIT}` },
  skipped_not_authorized: { label: 'Sem autorização de propostas', tone: 'warning',
    text: `Não há autorização vigente de um administrador para o motor propor missões a partir deste evento. O evento continua válido. ${COMMON_LIMIT}` },
  rejected_evidence: { label: 'Evidência não confirmada', tone: 'danger',
    text: `O banco não confirmou a evidência do evento (exposições ou entidade), então nenhuma proposta foi feita. ${COMMON_LIMIT}` },
  failed: { label: 'Falha ao processar', tone: 'danger',
    text: 'O motor não conseguiu processar este evento. Ele tenta de novo sozinho, com intervalos maiores a cada falha.' },
  dead: { label: 'Processamento encerrado', tone: 'danger',
    text: `O motor desistiu deste evento depois de falhas repetidas e não vai tentar de novo. Peça a um operador para revisar. ${COMMON_LIMIT}` }
});

const PENDING = Object.freeze({ label: 'Ainda não processado', tone: 'neutral',
  text: 'O motor ainda não registrou o processamento deste evento. Isso não indica ausência de risco.' });
const UNAVAILABLE = Object.freeze({ label: 'Processamento não consultado', tone: 'neutral',
  text: 'Não foi possível consultar o que o motor fez com este evento. Tente de novo; isso não indica que nada aconteceu.' });
const UNKNOWN = Object.freeze({ label: 'Resultado não reconhecido', tone: 'neutral',
  text: 'O registro de processamento tem um resultado que esta tela não reconhece. Isso não indica ausência de risco.' });

// Linha do registro -> disposição para a Central. Só colunas já legíveis sob RLS; nada além disso é inferido.
// `available: false` marca leitura que falhou; linha ausente com leitura ok marca evento ainda não processado.
export function eventDisposition(row, { available = true } = {}) {
  if (!available) return { status: 'unavailable', ...UNAVAILABLE, outcome: null, attempts: null, next_attempt_at: null, processed_at: null, mission_id: null };
  if (!row || typeof row !== 'object') return { status: 'pending', ...PENDING, outcome: null, attempts: null, next_attempt_at: null, processed_at: null, mission_id: null };
  const known = EVENT_DISPOSITION[row.outcome];
  const copy = known || UNKNOWN;
  return {
    status: known ? 'recorded' : 'unrecognized', ...copy,
    outcome: known ? row.outcome : null,
    attempts: Number.isInteger(row.attempts) && row.attempts > 0 ? row.attempts : null,
    next_attempt_at: row.next_attempt_at ?? null,
    processed_at: row.processed_at ?? null,
    mission_id: typeof row.mission_id === 'string' ? row.mission_id : null
  };
}

// Mensagem de tentativas, só para as saídas que voltam à fila ou foram encerradas. Contagem em palavras, sem código.
export function attemptsNote(disposition) {
  const n = disposition?.attempts;
  if (!Number.isInteger(n) || n < 1) return null;
  if (disposition.outcome === 'dead') return `${n} ${n === 1 ? 'tentativa' : 'tentativas'} até encerrar.`;
  if (disposition.outcome === 'failed' || disposition.outcome === 'deferred') return `${n} ${n === 1 ? 'tentativa' : 'tentativas'} até agora.`;
  return null;
}

// Investigação ligada a um evento (vínculo persistido em fin_economic_investigations.origin_event_id, lido sob RLS).
// Regras: ativa (aberta ou interrompida) tem prioridade; sem ativa, vale a consolidada mais recente; cancelada não
// conta. Leitura que falhou é "não consultada", nunca "sem investigação". Sem investigação não significa sem risco.
const INVESTIGATION_STATE = Object.freeze({
  open: { label: 'Investigação aberta', tone: 'info', text: 'Há uma investigação deste evento em andamento. Abra para ver as etapas executadas e as pendentes.' },
  paused: { label: 'Investigação interrompida', tone: 'warning', text: 'A investigação deste evento foi interrompida. Abra para retomar ou consolidar.' },
  consolidated: { label: 'Investigação concluída', tone: 'success', text: 'A investigação deste evento foi consolidada. Abra para ver as conclusões, lacunas e fontes registradas.' }
});
const NO_INVESTIGATION = Object.freeze({ label: 'Sem investigação', tone: 'neutral',
  text: 'Ninguém abriu uma investigação deste evento. Abrir não decide nada: analisa o impacto na carteira com a data do evento. Sem investigação não significa sem risco.' });
const INVESTIGATION_UNAVAILABLE = Object.freeze({ label: 'Investigação não consultada', tone: 'neutral',
  text: 'Não foi possível consultar se há investigação deste evento. Tente de novo; isso não indica que não haja.' });

export function eventInvestigation(rows, { available = true } = {}) {
  if (!available || !Array.isArray(rows)) return { status: 'unavailable', ...INVESTIGATION_UNAVAILABLE, investigation: null };
  const ranked = rows.filter((r) => r && INVESTIGATION_STATE[r.state])
    .sort((a, b) => Number(b.state !== 'consolidated') - Number(a.state !== 'consolidated') || String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  const chosen = ranked[0];
  if (!chosen) return { status: 'none', ...NO_INVESTIGATION, investigation: null };
  return { status: 'linked', ...INVESTIGATION_STATE[chosen.state], investigation: { id: chosen.id, legal_entity_id: chosen.legal_entity_id, state: chosen.state, title: chosen.title } };
}
