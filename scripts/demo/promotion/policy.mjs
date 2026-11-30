// ARA-15: decisão pura, ainda não ligada a nenhuma operação Vercel.
// O coletor deve obter estes fatos de fontes autenticadas imediatamente antes da promoção.
const SHA = /^[a-f0-9]{40}$/;
const GATES = ['database', 'deploy-boundaries', 'validate', 'presentation'];
export function evaluatePromotion({ candidate, mainSha, checks, schema, smoke, current, lockHeld } = {}) {
  const failures = [];
  if (!candidate || candidate.projectId !== 'prj_gNlaSRgQ7p6x6518q1fUmfzKNi6U' || candidate.target !== 'production' || candidate.state !== 'READY' || candidate.repo !== 'lucasweber1202/Arandu' || candidate.ref !== 'main' || !SHA.test(candidate.sha || '') || candidate.sha !== mainSha) failures.push('candidate_identity_or_stale');
  for (const gate of GATES) {
    const matches = (checks || []).filter(c => c.name === gate);
    if (matches.length !== 1 || matches[0].sha !== candidate?.sha || matches[0].appId !== 15368 || matches[0].status !== 'completed' || matches[0].conclusion !== 'success') failures.push(`gate:${gate}`);
  }
  if (schema?.sha !== candidate?.sha || schema?.compatible !== true) failures.push('schema');
  if (smoke?.deploymentId !== candidate?.id || smoke?.sha !== candidate?.sha || smoke?.passed !== true) failures.push('smoke');
  if (!current?.id || current.projectId !== candidate?.projectId || current.state !== 'READY' || current.rollbackEligible !== true) failures.push('rollback_target');
  if (lockHeld !== true) failures.push('concurrency');
  return { eligible: failures.length === 0, failures };
}
