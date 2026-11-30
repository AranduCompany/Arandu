#!/usr/bin/env node
// ARA-15: coleta autenticada e promoção do deployment já construído da Demo.
// A escrita está deliberadamente bloqueada até provar que a promoção Vercel não
// reativa auto-assignment (ver docs/DEMO_PROMOTION_ARA15.md).
import { evaluatePromotion } from './policy.mjs';
import { runHostedPreflight } from '../../../lib/demo/hosted-preflight.mjs';
import { pathToFileURL } from 'node:url';

const REPO = 'lucasweber1202/Arandu';
const PROJECT = 'prj_gNlaSRgQ7p6x6518q1fUmfzKNi6U';
const TEAM = 'team_BBpDcLVx5izJjXz5qBEq2cRy';
const DOMAIN = 'arandu-demo.vercel.app';
const GATES = ['database', 'deploy-boundaries', 'validate', 'presentation'];
// No bypass por input, variável, secret ou dispatch. Exige mudança de código revisada.
const NATIVE_PROMOTION_PRESERVES_STAGING = false;
const requireValue = (condition, code) => { if (!condition) throw new Error(code); };

export function createClient({ githubToken, vercelToken, fetchImpl = fetch } = {}) {
  async function request(url, token, { method = 'GET', body } = {}) {
    requireValue(Boolean(token), 'credential_missing');
    const response = await fetchImpl(url, { method, redirect: 'error', signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? {body: JSON.stringify(body)} : {}) });
    if (!response.ok) throw new Error(`api_${response.status}:${new URL(url).pathname}`);
    return response.json();
  }
  const gh = (path) => request(`https://api.github.com/repos/${REPO}${path}`, githubToken);
  const vc = (path, options) => request(`https://api.vercel.com${path}${path.includes('?') ? '&' : '?'}teamId=${TEAM}`, vercelToken, options);
  return { gh, vc, fetchImpl };
}

async function allPages(get, path, key) {
  const rows = [];
  for (let page = 1; page <= 30; page++) {
    const data = await get(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    const batch = key ? data[key] : data;
    requireValue(Array.isArray(batch), 'pagination_invalid');
    rows.push(...batch);
    if (batch.length < 100) return rows;
  }
  throw Error('pagination_limit');
}

export async function githubEvidence(client, expectedSha) {
  requireValue(/^[a-f0-9]{40}$/.test(expectedSha || ''), 'sha_invalid');
  const main = await client.gh('/git/ref/heads/main');
  requireValue(main.object?.sha === expectedSha, 'main_changed');
  const runs = await allPages(client.gh, `/actions/workflows/ci.yml/runs?event=push&head_sha=${expectedSha}`, 'workflow_runs');
  const run = runs.filter(r => r.path === '.github/workflows/ci.yml' && r.event === 'push' && r.head_branch === 'main' && r.head_sha === expectedSha && r.repository?.full_name === REPO).sort((a,b) => b.run_number - a.run_number)[0];
  requireValue(run?.status === 'completed' && run.conclusion === 'success', 'official_ci_not_success');
  const jobs = await allPages(client.gh, `/actions/runs/${run.id}/jobs?filter=latest`, 'jobs');
  const checks = await Promise.all(GATES.map(async name => {
    const matches = jobs.filter(j => j.name === name);
    requireValue(matches.length === 1, `job_ambiguous:${name}`);
    const job = matches[0];
    requireValue(job.run_id === run.id && job.head_sha === expectedSha && job.status === 'completed' && job.conclusion === 'success' && Number.isInteger(job.run_attempt) && job.run_attempt <= run.run_attempt, `job_invalid:${name}`);
    const check = await client.gh(`/check-runs/${job.id}`);
    requireValue(check.id === job.id && check.name === name && check.head_sha === expectedSha && check.app?.id === 15368 && check.status === 'completed' && check.conclusion === 'success' && check.details_url === `https://github.com/${REPO}/actions/runs/${run.id}/job/${job.id}`, `check_identity:${name}`);
    return { name, sha: check.head_sha, appId: check.app.id, status: check.status, conclusion: check.conclusion };
  }));
  return {sha: expectedSha, runId: run.id, runAttempt: run.run_attempt, checks};
}

function deployment(d) {
  const m = d.meta || {};
  return { id: d.id, projectId: d.projectId, target: d.target, state: d.readyState, repo: `${m.githubOrg}/${m.githubRepo}`, ref: m.githubCommitRef, sha: m.githubCommitSha, url: d.url };
}
async function alias(client) {
  const a = await client.vc(`/v4/aliases/${DOMAIN}`);
  requireValue(a.projectId === PROJECT && /^dpl_[A-Za-z0-9]+$/.test(a.deploymentId || ''), 'alias_identity');
  return a.deploymentId;
}
async function smoke(client, candidate) {
  requireValue(/^[a-z0-9-]+\.vercel\.app$/.test(candidate.url || ''), 'deployment_url_invalid');
  const origin = `https://${candidate.url}`;
  for (const path of ['/api/health', '/api/health?probe=ready']) {
    const response = await client.fetchImpl(origin + path, {redirect: 'error', signal: AbortSignal.timeout(30000)});
    requireValue(response.ok, 'candidate_health_http');
    const body = await response.json();
    requireValue(body.ok === true && body.release?.commit === candidate.sha && body.release?.environment === 'demo' && body.release?.datasource === 'supabase' && !body.release?.misconfigured, 'candidate_health_identity');
  }
  return {deploymentId: candidate.id, sha: candidate.sha, passed: true};
}
export async function inspect({client, expectedSha, deploymentId, env = process.env}) {
  requireValue(/^dpl_[A-Za-z0-9]+$/.test(deploymentId || ''), 'deployment_id_invalid');
  const gh = await githubEvidence(client, expectedSha);
  const project = await client.vc(`/v9/projects/${PROJECT}`);
  requireValue(project.id === PROJECT && project.name === 'arandu-demo', 'project_identity');
  const candidate = deployment(await client.vc(`/v13/deployments/${deploymentId}`));
  requireValue(candidate.id === deploymentId && candidate.projectId === PROJECT && candidate.sha === expectedSha && candidate.target === 'production' && candidate.state === 'READY' && candidate.ref === 'main' && candidate.repo === REPO, 'candidate_identity');
  const currentId = await alias(client);
  const previous = deployment(await client.vc(`/v13/deployments/${currentId}`));
  requireValue(previous.id === currentId && previous.projectId === PROJECT && previous.target === 'production' && previous.state === 'READY', 'previous_identity');
  const smokeResult = await smoke(client, candidate);
  const preflight = await runHostedPreflight({env: {...env, ARANDU_DEMO_APP_URL: `https://${candidate.url}`}, expectedSha, phase: 'status', fetchImpl: client.fetchImpl});
  requireValue(preflight.verdict === 'READY' && preflight.schema?.state === 'compatible' && preflight.schema?.schema_version, 'hosted_schema_or_readiness');
  const result = evaluatePromotion({candidate, mainSha: gh.sha, checks: gh.checks, schema: {sha: expectedSha, compatible: true}, smoke: smokeResult, current: {id: previous.id, projectId: previous.projectId, state: previous.state, rollbackEligible: true}, lockHeld: env.GITHUB_ACTIONS === 'true' && env.ARANDU_PROMOTION_SERIALIZED === 'true'});
  // rollback eligibility requires a prior public production deployment, not a mutable boolean supplied by dispatch.
  return {result, candidate, previous, runId: gh.runId, runAttempt: gh.runAttempt, autoAssignCustomDomains: project.autoAssignCustomDomains ?? null, schema: preflight.schema.schema_version};
}
export async function promote({client, expectedSha, deploymentId, env = process.env}) {
  requireValue(NATIVE_PROMOTION_PRESERVES_STAGING, 'promotion_disabled_native_auto_assignment_unproven');
  const first = await inspect({client, expectedSha, deploymentId, env});
  requireValue(first.result.eligible && first.autoAssignCustomDomains === false && first.previous.id !== first.candidate.id, 'promotion_ineligible');
  const final = await inspect({client, expectedSha, deploymentId, env});
  requireValue(final.result.eligible && final.previous.id === first.previous.id && final.autoAssignCustomDomains === false, 'promotion_state_changed');
  await client.vc(`/v10/projects/${PROJECT}/promote/${deploymentId}`, {method:'POST', body:{}});
  try {
    requireValue(await alias(client) === deploymentId, 'promotion_alias_not_confirmed');
    await smoke(client, final.candidate);
  } catch (error) {
    // Não sobrepor outro operador ou promoção concorrente.
    if (await alias(client) === deploymentId) await client.vc(`/v1/projects/${PROJECT}/rollback/${first.previous.id}`, {method:'POST', body:{description:'ARA-15: post-promotion verification failed'}});
    throw error;
  }
  return final;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const client = createClient({githubToken: process.env.GITHUB_TOKEN || process.env.GH_TOKEN, vercelToken: process.env.VERCEL_DEMO_TOKEN});
    if (process.argv[2] === 'github') console.log(JSON.stringify(await githubEvidence(client, process.env.EXPECTED_SHA)));
    else if (process.argv[2] === 'inspect') console.log(JSON.stringify(await inspect({client, expectedSha: process.env.EXPECTED_SHA, deploymentId: process.env.DEPLOYMENT_ID})));
    else if (process.argv[2] === 'promote') console.log(JSON.stringify(await promote({client, expectedSha: process.env.EXPECTED_SHA, deploymentId: process.env.DEPLOYMENT_ID})));
    else throw Error('usage: github|inspect|promote');
  } catch (error) { console.error(`DEMO_PROMOTION_NO_GO ${error.message}`); process.exitCode = 1; }
}
