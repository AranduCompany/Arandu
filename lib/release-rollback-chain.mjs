// Encadeamento dos rollbacks do ensaio de release da Demo (scripts/demo/remote-release.mjs).
// Puro: sem I/O. A execução recebe as operações por injeção, para teste real.
//
// Contrato de cada rollback, derivado do próprio SQL:
//   - versionado: grava o marcador anterior (UPDATE em fin_settings.schema_version);
//   - legado: não toca o marcador (ex.: invite-integrity e demo-pool-integrity).
// O estado esperado é previsto antes de qualquer escrita, e o marcador observado é
// conferido depois de cada arquivo. Divergência interrompe a cadeia (fail-closed).
// Nenhum marcador divergente é sobrescrito: a única escrita de volta à origem é
// condicional ao estado previsto e ocorre na mesma transação, sob advisory lock.

export const MARKER_PATTERN = /^financial-[a-z0-9-]+$/;
// Único padrão aceito para gravar o marcador num rollback versionado.
const MARKER_WRITE = /update\s+public\.fin_settings\s+set\s+value\s*=\s*'([^']+)'[^;]*?\bwhere\s+key\s*=\s*'schema_version'[^;]*;/gi;

export class RollbackChainError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Valor de marcador exibido em erro/evidência: só passa o que tem o formato do marcador.
export const shownMarker = (value) => (MARKER_PATTERN.test(String(value ?? '')) ? String(value) : '[valor fora do padrão]');

/** Classifica um rollback pelo SQL. Rejeita qualquer escrita em schema_version fora do padrão. */
export function rollbackContract(sql, file) {
  const text = String(sql || '').replace(/--[^\n]*/g, '');
  const writes = [...text.matchAll(MARKER_WRITE)];
  if (writes.length > 1) throw new RollbackChainError('ROLLBACK_CONTRACT_UNKNOWN', `${file} grava o marcador mais de uma vez.`);
  const rest = writes.length ? text.replace(MARKER_WRITE, '') : text;
  if (/schema_version/i.test(rest)) throw new RollbackChainError('ROLLBACK_CONTRACT_UNKNOWN', `${file} altera schema_version fora do contrato.`);
  if (!writes.length) return { mode: 'legacy', target: null };
  const target = writes[0][1];
  if (!MARKER_PATTERN.test(target)) throw new RollbackChainError('ROLLBACK_CONTRACT_UNKNOWN', `${file} grava um marcador inválido.`);
  return { mode: 'versioned', target };
}

/**
 * Prevê o encadeamento completo, em ordem inversa, sem tocar o banco.
 * pending: migrations em ordem direta (file, rollback, expectedBefore, expectedAfter).
 * rollbackSql(migration): texto do rollback (lança se ausente).
 */
export function planRollbackChain({ pending, origin, rollbackSql }) {
  if (!MARKER_PATTERN.test(String(origin || ''))) throw new RollbackChainError('PLAN_INVALID', 'Marcador de origem inválido.');
  if (!Array.isArray(pending) || pending.length === 0) throw new RollbackChainError('ROLLBACK_CHAIN_INVALID', 'Nenhuma migration pendente para reverter.');
  if (pending[0].expectedBefore !== origin) throw new RollbackChainError('ROLLBACK_CHAIN_INVALID', 'A primeira migration pendente não parte da origem.');
  for (let i = 1; i < pending.length; i += 1) {
    if (pending[i].expectedBefore !== pending[i - 1].expectedAfter) throw new RollbackChainError('ROLLBACK_CHAIN_INVALID', `Encadeamento direto quebrado em ${pending[i].file}.`);
  }
  // Marcadores conhecidos: origem e os produzidos pelas migrations pendentes.
  const known = new Set([origin, ...pending.map((p) => p.expectedAfter)]);
  let state = pending.at(-1).expectedAfter;
  const steps = [];
  for (const migration of [...pending].reverse()) {
    const contract = rollbackContract(rollbackSql(migration), migration.rollback);
    if (contract.mode === 'versioned') {
      // Rollback versionado só roda sobre o estado que a própria migration produziu.
      if (state !== migration.expectedAfter) throw new RollbackChainError('ROLLBACK_CHAIN_DIVERGENT', `${migration.file} exige ${shownMarker(migration.expectedAfter)}; previsto ${shownMarker(state)}.`);
      if (contract.target !== migration.expectedBefore) throw new RollbackChainError('ROLLBACK_TARGET_MISMATCH', `${migration.rollback} grava ${shownMarker(contract.target)}; a migration anterior é ${shownMarker(migration.expectedBefore)}.`);
    } else if (!known.has(state)) {
      throw new RollbackChainError('ROLLBACK_CHAIN_DIVERGENT', `${migration.file} encontraria marcador desconhecido ${shownMarker(state)}.`);
    }
    const after = contract.mode === 'versioned' ? contract.target : state;
    steps.push({ file: migration.file, rollback: migration.rollback, mode: contract.mode, before: state, after });
    state = after;
  }
  return { steps, origin, predicted_final: state, reset_required: state !== origin };
}

/**
 * Executa o plano. Operações injetadas:
 *   rollbackAtomic(step): guard(step.before) + rollback, na mesma transação com advisory lock.
 *   resetAtomic(from, to): guard(from) + UPDATE para to, na mesma transação com advisory lock.
 *   readMarker(): marcador atual do banco.
 * Cada passo é conferido: o marcador observado precisa ser exatamente o previsto.
 */
export function executeRollbackChain({ plan, rollbackAtomic, resetAtomic, readMarker, now = () => new Date() }) {
  const trace = [];
  for (const step of plan.steps) {
    const started_at = now().toISOString();
    rollbackAtomic(step);
    const observed = readMarker();
    if (observed !== step.after) throw new RollbackChainError('ROLLBACK_MARKER_MISMATCH', `${step.rollback}: esperado ${shownMarker(step.after)}, observado ${shownMarker(observed)}.`);
    trace.push({ migration: step.file, rollback: step.rollback, mode: step.mode, expected_before: step.before, expected_after: step.after,
      observed_after: observed, started_at, finished_at: now().toISOString(), result: 'PASS' });
  }
  if (plan.reset_required) {
    const started_at = now().toISOString();
    resetAtomic(plan.predicted_final, plan.origin);
    const observed = readMarker();
    if (observed !== plan.origin) throw new RollbackChainError('ROLLBACK_MARKER_MISMATCH', `reset: esperado ${shownMarker(plan.origin)}, observado ${shownMarker(observed)}.`);
    trace.push({ migration: 'copy-reset-to-origin', rollback: null, mode: 'copy_only', expected_before: plan.predicted_final, expected_after: plan.origin,
      observed_after: observed, started_at, finished_at: now().toISOString(), result: 'PASS' });
  }
  return trace;
}
