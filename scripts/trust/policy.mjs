// Foundation 01 — Trust: avaliação independente da aprovação de um candidato.
//
// Roda SEMPRE a partir da main (workflow_run / pull_request_target usam a
// definição da branch padrão): a política aqui e o classificador importado são
// os confiáveis. Nada do candidato é executado; seus arquivos entram só como
// texto (dados) para a classificação.
//
// Fronteira: para PRs que não tocam TRUST_PATHS, workflows, classificador e
// verificadores executados no CI são idênticos aos da main, logo confiáveis; o
// verificador confere que a classe usada pelo candidato não é menor que a
// confiável e que todos os jobs exigidos por ela terminaram em success no SHA
// exato, na última tentativa. PRs que tocam TRUST_PATHS, removem testes ou
// adicionam skip/only/fixme exigem assinatura humana do SHA exato.
import { classifyChanges } from '../ci/risk-policy.mjs';
import { verifyCriticalAuthorization } from './authorization.mjs';


export const POLICY_VERSION = 'trust-1';
export const CI_WORKFLOW = 'Arandu CI';
export const ATTESTATION_LABEL = 'trust/infra-approved';
const RANK = { A: 0, B: 1, C: 2, D: 3 };

/** Código que decide ou executa a aprovação: mudança aqui nunca é ordinária. */
export const TRUST_PATHS = Object.freeze([
  /^\.github\//, /^scripts\//, /^tests\//, /^vite\.config\.[cm]?js$/, /^vercel\.json$/, /^scripts\/ci\//, /^scripts\/trust\//, /^scripts\/ci-[a-z0-9-]+\.mjs$/, /^scripts\/run-ci-browser-group\.mjs$/,
  /^scripts\/verify-ci-browsers\.mjs$/, /^scripts\/check-governance\.mjs$/, /^scripts\/e2e-suites\.mjs$/, /^playwright(?:\.[a-z]+)?\.config\.js$/,
  /^scripts\/ci-demo\//, /^scripts\/test-database\.sh$/, /^\.npmrc$/, /^package(?:-lock)?\.json$/
]);
const AGGREGATORS = ['database', 'deploy-boundaries', 'validate', 'presentation'];
/** Jobs que precisam ter terminado em success, por classe confiável. */
export const EXPECTED_JOBS = Object.freeze({
  A: ['classify', 'fast', ...AGGREGATORS],
  B: ['classify', 'fast', ...AGGREGATORS],
  C: ['classify', 'fast', 'backend', ...AGGREGATORS],
  D: ['classify', 'full / validate-source', 'full / supply-chain-audit', 'full / database', 'full / deploy-boundaries',
    'full / validate / browser', 'full / validate-firefox / browser', 'full / validate-webkit / browser', 'full / validate-safari / browser',
    'full / browser-coverage', 'full / presentation (webkit)', 'full / presentation (chromium_firefox)', 'integration / demo-integration', ...AGGREGATORS]
});
const TEST_FILE = /^(?:tests\/.+\.(?:spec\.js|test\.mjs|sql|sh|mjs)|scripts\/test-[a-z0-9-]+\.mjs)$/;
const WEAKENING = /\b(?:test|it|describe)\.(?:skip|only|fixme)\s*\(|\btest\.describe\.(?:skip|only|fixme)\s*\(|process\.exit\s*\(\s*0\s*\)/g;

const count = (text, re) => (typeof text === 'string' ? (text.match(re) || []).length : 0);

/** A avaliação usa fatos atuais; uma execução antiga não deve publicar no candidato atual. */
export function publicationDisposition(i) {
  if (i.pr?.state !== 'open') return { publish: false, reason: i.pr?.merged_at ? 'retrospective_merged_pr' : 'retrospective_closed_pr' };
  if (!i.run) return { publish: true, reason: 'current_candidate_without_run' };
  if (i.run.head_sha !== i.pr.head_sha || i.run.id !== i.latest_run_id || i.run.run_attempt !== i.latest_run_attempt)
    return { publish: false, reason: 'superseded_or_unidentified_run' };
  return { publish: true, reason: 'current_candidate' };
}

/** Mudanças que nenhuma classificação automática pode aprovar sozinha. */
export function attestationReasons(files, { readBase, readHead }) {
  const reasons = [];
  for (const f of files) {
    const paths = [f.filename, f.previous_filename].filter(Boolean);
    if (paths.some((p) => TRUST_PATHS.some((re) => re.test(p)))) reasons.push(`trust_path:${f.filename}`);
    if (TEST_FILE.test(f.filename) && (f.status === 'removed' || (f.status === 'renamed' && !TEST_FILE.test(f.filename)))) reasons.push(`test_removed:${f.filename}`);
    if (f.previous_filename && TEST_FILE.test(f.previous_filename) && !TEST_FILE.test(f.filename)) reasons.push(`test_removed:${f.previous_filename}`);
    if (TEST_FILE.test(f.filename) && f.status !== 'removed') {
      const before = count(readBase(f.previous_filename || f.filename), WEAKENING);
      if (count(readHead(f.filename), WEAKENING) > before) reasons.push(`test_weakened:${f.filename}`);
    }
  }
  return [...new Set(reasons)];
}

/** Classe confiável: política da main sobre o diff real; caminho de confiança força D. */
export function trustedPlan(files, { readBase, readHead }) {
  const plan = classifyChanges(files.map((f) => ({ filename: f.filename, status: f.status, previous_filename: f.previous_filename })), { readSource: readHead, readBase });
  const attest = attestationReasons(files, { readBase, readHead });
  const risk = attest.some((r) => r.startsWith('trust_path:')) ? 'D' : plan.risk;
  return { risk, attest, policyRisk: plan.risk };
}

/**
 * Decide a aprovação a partir de fatos do GitHub (nunca de declarações do candidato).
 * @param {object} i
 *   pr: {number, head_sha, base_ref, state}
 *   run: {id, head_sha, event, name, run_attempt, conclusion, status, path}
 *   jobs: [{name, conclusion, head_sha, run_attempt}]
 *   candidateRisk: classe registrada pelo job classify do candidato ('A'..'D' ou null)
 *   files, readBase, readHead: diff real e conteúdo (texto) para a política
 *   labels: [{name, created_at}] eventos de label; headPushedAt: ISO do último push
 */
export function evaluate(i) {
  const fail = [];
  const sha = /^[a-f0-9]{40}$/;
  if (!i.pr || i.pr.state !== 'open' || !sha.test(i.pr.head_sha || '')) fail.push('pr_not_open_or_invalid');
  if (i.pr?.base_ref !== 'main') fail.push('base_not_main');
  if (!i.run || i.run.name !== CI_WORKFLOW || i.run.event !== 'pull_request' || i.run.path !== '.github/workflows/ci.yml') fail.push('run_not_candidate_ci');
  if (i.run?.head_sha !== i.pr?.head_sha) fail.push('stale_or_foreign_run');
  if (i.run?.status !== 'completed' || i.run?.conclusion !== 'success') fail.push(`run_${i.run?.conclusion || i.run?.status || 'missing'}`);
  if (!Array.isArray(i.files) || !i.files.length) fail.push('diff_unavailable');
  let plan = { risk: 'D', attest: [], policyRisk: null };
  if (!fail.includes('diff_unavailable')) {
    try { plan = trustedPlan(i.files, i); } catch (error) { fail.push(`policy_error:${error.message}`); }
  }
  if (!RANK.hasOwnProperty(i.candidateRisk)) fail.push('candidate_class_missing');
  else if (RANK[i.candidateRisk] < RANK[plan.risk]) fail.push(`under_validated:${i.candidateRisk}<${plan.risk}`);
  const executedRisk = RANK.hasOwnProperty(i.candidateRisk) && RANK[i.candidateRisk] > RANK[plan.risk] ? i.candidateRisk : plan.risk;
  if (i.pr?.base_sha !== i.policy_sha) fail.push('policy_base_mismatch');
  if (!i.run?.run_attempt || !i.run?.id || i.run.id !== i.latest_run_id || i.run.run_attempt !== i.latest_run_attempt) fail.push('run_not_latest');
  const jobs = new Map();
  for (const job of i.jobs || []) {
    if (!Number.isInteger(job.run_attempt) || job.run_attempt < 1 || job.run_attempt > i.run?.run_attempt || job.run_id !== i.run?.id) fail.push(`job_wrong_attempt:${job.name}`);
    if (!job.head_sha || job.head_sha !== i.pr?.head_sha) fail.push(`job_foreign_sha:${job.name}`);
    if (jobs.has(job.name)) fail.push(`job_duplicated:${job.name}`);
    jobs.set(job.name, job);
  }
  for (const name of EXPECTED_JOBS[executedRisk]) {
    const job = jobs.get(name);
    if (!job) fail.push(`job_missing:${name}`);
    else if (job.conclusion !== 'success') fail.push(`job_${job.conclusion || 'incomplete'}:${name}`);
  }
  if (plan.attest.length) {
    const approved = verifyCriticalAuthorization({ repositoryId:i.repository_id, pr:i.pr?.number, headSha:i.pr?.head_sha, policySha:i.policy_sha, signatures:i.signatures });
    if (!approved) fail.push(`attestation_required:${plan.attest.slice(0, 5).join(',')}`);
  }
  return { ok: fail.length === 0, policy: POLICY_VERSION, trusted_risk: plan.risk, policy_risk: plan.policyRisk, candidate_risk: i.candidateRisk ?? null,
    executed_risk: executedRisk, auto_merge_eligible: false, attestation: plan.attest, failures: [...new Set(fail)], head_sha: i.pr?.head_sha ?? null, run_id: i.run?.id ?? null };
}
