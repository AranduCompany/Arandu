// Regra de merge: os quatro jobs obrigatórios precisam estar concluídos com
// sucesso no SHA EXATO do HEAD da PR. Run anterior não atesta HEAD posterior;
// pending/in_progress/queued, falha, cancelamento, skip ou ausência bloqueiam.
// Lógica pura (sem rede): scripts/check-merge-gates.mjs busca os dados.
export const REQUIRED_CHECKS = Object.freeze(['database', 'deploy-boundaries', 'validate', 'presentation']);

export function evaluateMergeGates({ headSha, checkRuns = [], required = REQUIRED_CHECKS } = {}) {
  const problems = [];
  if (!/^[0-9a-f]{40}$/.test(String(headSha || ''))) return { ok: false, problems: ['SHA do HEAD da PR ausente ou inválido.'], gates: [] };
  const gates = required.map((name) => {
    const runs = checkRuns.filter((run) => run?.name === name);
    const exact = runs.filter((run) => run.head_sha === headSha);
    // O run mais recente no HEAD exato decide (re-run substitui o anterior).
    const latest = exact.sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')) || Number(b.id || 0) - Number(a.id || 0))[0];
    if (!latest) {
      problems.push(runs.length ? `${name}: só existe run de outro SHA (stale); o HEAD ${headSha.slice(0, 7)} não foi validado.` : `${name}: nenhum run no HEAD ${headSha.slice(0, 7)}.`);
      return { name, state: runs.length ? 'stale' : 'missing' };
    }
    if (latest.status !== 'completed') {
      problems.push(`${name}: ${latest.status} — aguarde a conclusão; não faça merge com gate rodando.`);
      return { name, state: latest.status };
    }
    if (latest.conclusion !== 'success') {
      problems.push(`${name}: ${latest.conclusion} — corrija a causa raiz antes do merge.`);
      return { name, state: latest.conclusion };
    }
    return { name, state: 'success', id: latest.id };
  });
  return { ok: problems.length === 0, problems, gates };
}

// Diferença conhecida de base é risco, não bloqueio: a combinação depende do
// CI da main após o merge. Resposta ausente/desconhecida continua inconclusiva.
export function evaluateBaseFreshness({ compareStatus, baseRef = 'base', behindBy = 0 } = {}) {
  if (compareStatus === 'ahead' || compareStatus === 'identical') return { ok: true, problems: [], warnings: [] };
  if (compareStatus === 'behind' || compareStatus === 'diverged') {
    return { ok: true, problems: [], warnings: [`Base ${baseRef} avançou${behindBy ? ` ${behindBy} commit(s)` : ''} em relação ao HEAD testado; a combinação integrada depende do CI pós-merge da main.`] };
  }
  return { ok: false, problems: [`não foi possível avaliar a diferença de base ${baseRef} (${compareStatus || 'sem resposta'}).`], warnings: [] };
}

// Auditoria depois do merge (detecção, não prevenção): o merge em pilot/main
// precisa vir de uma PR cujo HEAD tinha os quatro gates verdes. A diferença da
// base no primeiro pai é informada; não substitui o CI integrado.
export function auditMerge({ pr, checkRuns = [], compareStatus, behindBy = 0 } = {}) {
  if (!pr) return { ok: false, problems: ['push sem PR associada: pilot/main só recebem merge de PR.'], warnings: [], gates: [] };
  const gates = evaluateMergeGates({ headSha: pr.head?.sha, checkRuns });
  const fresh = evaluateBaseFreshness({ compareStatus, baseRef: pr.base?.ref || 'base', behindBy });
  const problems = [...gates.problems, ...fresh.problems];
  return { ok: problems.length === 0, problems, warnings: fresh.warnings, gates: gates.gates };
}
