// Gatilho determinístico de reavaliação de missões concluídas (contrato mission-reevaluation-v1, ARA-58 Frente 3).
//
// O contrato decide QUANDO uma missão concluída deve ser relida. Nunca decide O QUE ela produziu:
// - o resultado observado continua sendo de mission-outcome-v2 (economic-mission-outcome.mjs, PR 534) e a comparação de
//   divergências de payment-divergence-followup-v1 (economic-divergence-followup.mjs, PR 553). Este módulo não lê
//   pagamentos, não compara valores e não devolve número econômico;
// - nada é reescrito: a leitura original, a evidência da execução e as observações já gravadas ficam como estão. Uma
//   reavaliação só acrescenta uma observação nova (divergência: registrada por uma pessoa, append-only) ou refaz a
//   leitura temporária (serviço da dívida: recalculada a cada abertura, nunca gravada);
// - benefício atribuível continua "não comprovado": o gatilho não muda a atribuição;
// - nada é executado por ele. Ele não grava, não agenda job e não muda estado; quem o usa mostra "reavaliação devida".
//
// Determinístico: mesma missão, mesma data e mesmas observações dão a mesma resposta, com a mesma chave de idempotência.
import { MIN_DAYS, MAX_DAYS, OUTCOME_METHODOLOGY } from './economic-mission-outcome.mjs';
import { DIVERGENCE_FOLLOWUP_METHODOLOGY } from './economic-divergence-followup.mjs';

export const REEVALUATION_CONTRACT = 'mission-reevaluation-v1';
/** Marcos em dias corridos a partir da âncora. O primeiro é o mínimo de mission-outcome-v2 e o último, o máximo. */
export const CHECKPOINT_DAYS = Object.freeze([MIN_DAYS, 60, 90, MAX_DAYS]);

/** Leitura que não se grava não tem como ser dada por vista: o aviso do marco vale por estes dias e some sozinho. */
export const REACHED_DAYS = 14;

const DAY = 86400000;
const DIVERGENCE = 'payment_divergence_review';
const dayOf = (value) => {
  if (!value) return null;
  const time = Date.parse(String(value).length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : null;
};
const plusDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

const KINDS = Object.freeze({
  // Juros pagos antes e depois da APROVAÇÃO (mesma âncora de comparisonWindows). Leitura refeita a cada abertura.
  debt_service_review: { anchor: 'decided_at', method: OUTCOME_METHODOLOGY, persisted: false },
  // Releitura das mesmas competências depois da REVISÃO HUMANA concluída. Observação gravada por uma pessoa.
  [DIVERGENCE]: { anchor: 'closed_at', method: DIVERGENCE_FOLLOWUP_METHODOLOGY, persisted: true }
});

const notApplicable = (reason, method = null) => ({ contract: REEVALUATION_CONTRACT, applicable: false, reason, method, anchor: null,
  checkpoints: [], due: null, reached: null, next_on: null, closed: false, writes: 'none' });

/**
 * @param {{ mission: object, today: string|Date, observations?: Array<{observed_at: string}>|null,
 *           taskStatus?: string|null, recordsChangedAt?: string|null, recordsRead?: boolean }} input
 *   observations: observações já gravadas (só divergência); null = histórico não consultado.
 *   recordsChangedAt: instante do registro mais recente das mesmas competências, feito depois da leitura que originou a missão
 *     (divergence-evidence.mjs prova a data; null = nenhum ou não lido).
 *   recordsRead: os registros foram conferidos; só assim a falta de `recordsChangedAt` quer dizer que nada mudou.
 */
export function reevaluationSchedule({ mission, today, observations = [], taskStatus = null, recordsChangedAt = null, recordsRead = false }) {
  const kind = KINDS[mission?.kind];
  if (!kind) return notApplicable('kind_without_method');
  if (mission.state !== 'completed') return notApplicable('not_completed', kind.method);
  if (!mission.evidence?.task_id) return notApplicable('no_executed_effect', kind.method);
  if (taskStatus === 'cancelled') return notApplicable('task_cancelled', kind.method);
  const anchor = dayOf(mission[kind.anchor]);
  if (!anchor) return notApplicable('no_anchor', kind.method);
  const now = dayOf(today);
  if (!now) return notApplicable('no_today', kind.method);
  if (kind.persisted && observations === null) return { ...notApplicable('history_unavailable', kind.method), anchor };

  // Uma observação cobre um marco quando foi feita no dia do marco ou depois. Observação anterior ao marco não o cobre.
  const observedDays = kind.persisted ? (observations || []).map((row) => dayOf(row?.observed_at)).filter(Boolean).sort() : [];
  const lastObservedAt = kind.persisted ? Math.max(-Infinity, ...(observations || []).map((row) => Date.parse(row?.observed_at ?? '')).filter(Number.isFinite)) : -Infinity;
  const checkpoints = CHECKPOINT_DAYS.map((days) => {
    const on = plusDays(anchor, days);
    const covered = kind.persisted ? observedDays.some((day) => day >= on) : on <= now;
    return { days, on, state: on > now ? 'future' : covered ? 'covered' : 'due', covered };
  });
  // Vários marcos vencidos sem observação: uma reavaliação cobre todos; vale o mais recente (chave estável).
  const pending = checkpoints.filter((c) => c.state === 'due');
  let due = pending.length ? { trigger: 'checkpoint', days: pending.at(-1).days, since: pending.at(-1).on } : null;
  // Registro das mesmas competências feito ou corrigido depois da última observação: há o que reler, em qualquer dia. Os marcos servem
  // para lembrar de olhar quando nada chegou; evidência nova não espera por eles.
  const changed = kind.persisted && Date.parse(recordsChangedAt ?? '') > lastObservedAt ? dayOf(recordsChangedAt) : null;
  if (changed && changed <= now) {
    // `first`: ainda não há observação; a comparação é com a leitura que originou a missão.
    due = due ? { ...due, records_changed_on: changed } : { trigger: 'records_changed', days: null, since: changed, ...(lastObservedAt > -Infinity ? {} : { first: true }) };
  }
  // Nada mudou desde a última observação: a releitura tende a sair igual, e leitura igual não é gravada de novo. O marco ainda lembra de
  // conferir, mas ninguém teria como dá-lo por visto: vale o prazo do aviso que não se grava.
  if (due?.trigger === 'checkpoint' && !changed && recordsRead && lastObservedAt > -Infinity) {
    const until = plusDays(due.since, REACHED_DAYS);
    if (until > now) due = { ...due, unchanged_since: dayOf(new Date(lastObservedAt).toISOString()), until };
    else { due = null; for (const row of pending) row.state = 'unchanged'; }
  }
  if (due) due.key = `${mission.id}:${REEVALUATION_CONTRACT}:${due.trigger === 'checkpoint' ? `d${due.days}` : `r${due.since}`}`;
  const next = checkpoints.find((c) => c.state === 'future');
  // Juros pagos: a comparação se refaz a cada abertura e nada fica devido, mas alguém precisa saber que ela já é possível.
  const passed = kind.persisted ? null : checkpoints.filter((c) => c.state === 'covered').at(-1) ?? null;
  const reached = passed && plusDays(passed.on, REACHED_DAYS) > now ? { days: passed.days, on: passed.on, key: `${mission.id}:${REEVALUATION_CONTRACT}:c${passed.days}` } : null;
  const closed = !next && !due;
  return { contract: REEVALUATION_CONTRACT, applicable: true, reason: null, method: kind.method, anchor, anchor_kind: kind.anchor,
    persisted: kind.persisted, checkpoints, due: due ?? null, reached, next_on: next?.on ?? null, closed, writes: 'none' };
}

const br = (iso) => String(iso).split('-').reverse().join('/');

/** Aviso de que a comparação já é possível. Diz o que se compara em cada indicador; não antecipa resultado nem promete que há registro. */
export function reachedText(schedule, indicator) {
  if (!schedule?.reached) return null;
  const compares = indicator === 'fx' ? 'a cotação suposta com a publicada desde então' : 'os juros pagos antes e depois, e a taxa suposta com a publicada';
  return `${schedule.reached.days} dias da aprovação completados em ${br(schedule.reached.on)}. A missão já compara ${compares}, ou diz o que falta para comparar. A diferença não prova efeito da missão.`;
}

/** Frase para a tela, sem número econômico. Diz o próximo marco, a reavaliação devida ou o fim do acompanhamento. */
export function reevaluationText(schedule) {
  if (!schedule?.applicable) {
    return { not_completed: null, kind_without_method: null, no_executed_effect: null,
      task_cancelled: 'Sem reavaliação: a tarefa da missão foi cancelada.',
      no_anchor: 'Sem reavaliação: falta a data que separa antes e depois.',
      no_today: null,
      history_unavailable: 'Não foi possível ler as observações registradas; a agenda de reavaliação não é mostrada.' }[schedule?.reason] ?? null;
  }
  const anchorText = schedule.anchor_kind === 'decided_at' ? 'da aprovação' : 'da conclusão da revisão';
  if (schedule.due?.trigger === 'records_changed') {
    return schedule.due.first
      ? `Reavaliação devida: registros destas competências mudaram em ${br(schedule.due.since)}, depois da leitura que originou a missão. Confira a releitura e registre a observação.`
      : `Reavaliação devida: registros alterados em ${br(schedule.due.since)}, depois da última observação. Registre uma nova observação; a anterior continua como está.`;
  }
  // Só a divergência tem marco "devido": no serviço da dívida a leitura é refeita a cada abertura e cobre o marco.
  if (schedule.due?.until) {
    return `Reavaliação devida: marco de ${schedule.due.days} dias ${anchorText} em ${br(schedule.due.since)}. Nenhum registro destas competências mudou desde a última observação, em ${br(schedule.due.unchanged_since)}. Se a leitura continuar igual, nada novo é gravado e este aviso sai em ${br(schedule.due.until)}.`;
  }
  if (schedule.due) {
    return `Reavaliação devida: marco de ${schedule.due.days} dias ${anchorText} em ${br(schedule.due.since)}, sem observação registrada desde então.${schedule.due.records_changed_on ? ` Registros destas competências mudaram em ${br(schedule.due.records_changed_on)}.` : ''} Registrar a observação não muda as anteriores.`;
  }
  if (!schedule.persisted && schedule.next_on) {
    const passed = schedule.checkpoints.filter((c) => c.state === 'covered').at(-1);
    return passed
      ? `Marco de ${passed.days} dias ${anchorText} atingido em ${br(passed.on)}; a leitura acima é refeita a cada abertura. Próximo marco em ${br(schedule.next_on)}.`
      : `Primeira comparação possível em ${br(schedule.next_on)} (${CHECKPOINT_DAYS[0]} dias ${anchorText}).`;
  }
  if (schedule.next_on) return `Próxima reavaliação em ${br(schedule.next_on)}.`;
  return `Acompanhamento automático encerrado: ${CHECKPOINT_DAYS.at(-1)} dias ${anchorText}. Uma nova reavaliação pode ser pedida por uma pessoa.`;
}
