// O que fazer depois que alguém registra o dado que faltava (ARA-31/ARA-53): refazer nesta investigação ou continuar em outra.
// Função pura sobre o que o servidor já devolveu (sinais de registro novo, plano e etapas). Não calcula valor e não decide
// que um resultado mudou: só a nova execução, feita pelo servidor, diz isso.

// Registros da empresa. Coleta nova de mercado não entra: ela muda a cada consulta e não é dado que alguém completou aqui.
const COMPANY_RECORDS = new Set(['facility_updated', 'balance_recorded', 'schedule_recorded', 'payment_recorded', 'contract_version_recorded', 'fee_recorded']);
export const RECORD_LABEL = Object.freeze({ facility_updated: 'cadastro de operação', balance_recorded: 'saldo', schedule_recorded: 'cronograma', payment_recorded: 'pagamento', contract_version_recorded: 'termos de contrato', fee_recorded: 'tarifa' });

export const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v));
const sameAnalysis = (a, b) => a.tool === b.tool && canonical(a.args ?? {}) === canonical(b.args ?? {});

/**
 * @param {{investigation:object, steps:object[], next:object|null, freshness:object|null}} input
 * @returns {{mode:'redo'|'continue', analyses:{tool:string,args:object,seq:number}[], records:string[], plan:object}|null}
 *   `redo`: os registros novos cabem no corte; `continue`: foram feitos depois dele e esta investigação não os enxerga.
 */
export function investigationFollowUp({ investigation: info, steps = [], next = null, freshness = null }) {
  if (info?.state !== 'open' || !next?.planned || next.plan_stale) return null;
  const signals = new Map((freshness?.steps ?? []).map((signal) => [signal.seq, (signal.records_after_step ?? []).filter((kind) => COMPANY_RECORDS.has(kind))]));
  // A última execução de cada análise, com as premissas em vigor. Execução antiga já substituída não pede nada.
  const latest = steps.filter((step) => step.tool !== 'plan_investigation' && (step.premises_version === undefined || step.premises_version === info.premises_version))
    .filter((step, _, all) => !all.some((other) => other.seq > step.seq && sameAnalysis(other, step)));
  const affected = latest.filter((step) => signals.get(step.seq)?.length);
  if (!affected.length) return null;
  const records = [...new Set(affected.flatMap((step) => signals.get(step.seq)))];
  const beyond = new Set(freshness.after_cutoff ?? []);
  const plan = steps.findLast((step) => step.tool === 'plan_investigation' && step.status === 'ok');
  return { mode: records.some((kind) => beyond.has(kind)) ? 'continue' : 'redo', records, plan: plan?.args ?? {},
    analyses: affected.map(({ tool, args, seq }) => ({ tool, args: args ?? {}, seq })) };
}

/** Execução anterior da mesma análise, com os mesmos parâmetros e premissas, para mostrar antes e depois. */
export function previousExecution(steps, step) {
  return steps.findLast((other) => other.seq < step.seq && other.status === 'ok' && other.premises_version === step.premises_version && sameAnalysis(other, step)) ?? null;
}

/** Registros da empresa que não puderam ser conferidos depois das análises. Sem isso, nenhum aviso pareceria nada novo. */
export const uncheckedRecords = (freshness) => (freshness?.unchecked ?? []).filter((kind) => COMPANY_RECORDS.has(kind));

/** Registros em palavras, na ordem em que o servidor os conferiu. */
export const recordNames = (kinds) => new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(kinds.map((kind) => RECORD_LABEL[kind]).filter(Boolean));

/** O que a lista não conseguiu conferir e pode mudar o passo de uma investigação. */
export function investigationsUnread(rows) {
  const steps = (rows ?? []).map((row) => row.progress).filter(Boolean), kinds = [...new Set(steps.flatMap((step) => step.unchecked ?? []))];
  return [kinds.length ? `Não foi possível conferir registros novos de ${recordNames(kinds)}: uma investigação que precisa ser refeita pode aparecer sem isso.` : null,
    steps.some((step) => step.missions_unread) ? 'As missões das investigações não puderam ser lidas agora: uma que já segue numa missão pode aparecer sem ela.' : null].filter(Boolean);
}
