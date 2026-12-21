// Verificação somente leitura do alvo do build automático da Demo (ARA-15).
//
// O workflow .github/workflows/demo-build.yml chama um Deploy Hook e não tem token da Vercel: um token de equipe
// alcançaria também o projeto de Production (`arandu`). Por isso a configuração que impede o build de assumir o
// domínio público (`autoAssignCustomDomains=false`) é conferida aqui, fora do workflow, antes de ativá-lo e depois de
// cada promoção ou rollback manual. O workflow ainda observa o alias público como alarme a cada execução.
//
// Funções puras: o script scripts/demo/verify-build-target.mjs busca os dados e imprime o veredito.

export const DEMO_BUILD_TARGET = Object.freeze({
  projectId: 'prj_gNlaSRgQ7p6x6518q1fUmfzKNi6U',
  projectName: 'arandu-demo',
  domain: 'arandu-demo.vercel.app',
  org: 'AranduCompany',
  repo: 'Arandu',
  branch: 'main'
});

export const BUILD_TARGET_PHASES = Object.freeze(['before-hook', 'activation']);

/**
 * @param {{ project: object, alias: object, phase: 'before-hook'|'activation' }} input
 *   project: GET /v9/projects/:id; alias: GET /v4/aliases/:domain.
 * @returns {{ phase: string, verdict: 'PASS'|'FAIL', checks: {name: string, ok: boolean, detail: string}[], alias_deployment: string|null, hooks_on_main: number }}
 */
export function evaluateBuildTarget({ project, alias, phase }) {
  if (!BUILD_TARGET_PHASES.includes(phase)) throw new Error(`fase desconhecida: ${phase}`);
  const t = DEMO_BUILD_TARGET;
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });
  const p = project && typeof project === 'object' ? project : {};
  const link = p.link && typeof p.link === 'object' ? p.link : {};
  const hooks = Array.isArray(link.deployHooks) ? link.deployHooks : [];
  const onMain = hooks.filter((h) => h?.ref === t.branch).length;
  const otherRefs = hooks.length - onMain;

  add('project_identity', p.id === t.projectId && p.name === t.projectName,
    p.id === t.projectId && p.name === t.projectName ? `${t.projectName}` : 'resposta não é o projeto da Demo');
  add('git_link', link.type === 'github' && link.org === t.org && link.repo === t.repo && link.productionBranch === t.branch,
    `${link.type ?? '?'}:${link.org ?? '?'}/${link.repo ?? '?'}@${link.productionBranch ?? '?'}`);
  // Estrito: ausente ou qualquer valor diferente de false reprova.
  add('auto_assign_off', p.autoAssignCustomDomains === false,
    p.autoAssignCustomDomains === false ? 'autoAssignCustomDomains=false' : `autoAssignCustomDomains=${JSON.stringify(p.autoAssignCustomDomains ?? null)}`);
  if (phase === 'activation') {
    add('deploy_hook', onMain === 1 && otherRefs === 0, `${onMain} hook(s) na ${t.branch}, ${otherRefs} em outra branch (esperado 1 e 0)`);
  } else {
    add('deploy_hook', otherRefs === 0, `${onMain} hook(s) na ${t.branch}, ${otherRefs} em outra branch`);
  }
  const a = alias && typeof alias === 'object' ? alias : {};
  const aliasOk = a.alias === t.domain && a.projectId === t.projectId && /^dpl_[A-Za-z0-9]+$/.test(String(a.deploymentId || ''));
  add('public_alias', aliasOk, aliasOk ? `${t.domain} → ${a.deploymentId}` : 'alias público ausente ou de outro projeto');

  return {
    phase,
    verdict: checks.every((c) => c.ok) ? 'PASS' : 'FAIL',
    checks,
    alias_deployment: aliasOk ? a.deploymentId : null,
    hooks_on_main: onMain
  };
}
