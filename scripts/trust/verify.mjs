#!/usr/bin/env node
// Verificador confiável (Foundation 01). Executado pelo workflow trust.yml a
// partir da main; coleta fatos pela API do GitHub e decide com policy.mjs.
// Nunca faz checkout nem executa código do candidato.
//
// Publicação:
//   * com TRUST_APP_ID + TRUST_APP_PRIVATE_KEY (environment `trust`, restrito à
//     main): check run "trust / verify" emitido pela GitHub App — identidade que
//     o candidato não consegue forjar; é este o check a exigir no ruleset;
//   * sem App: status "trust/verify (report-only)" via GITHUB_TOKEN — visível,
//     mas forjável por um candidato da mesma origem; não deve ser exigido.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { evaluate, publicationDisposition, CI_WORKFLOW, POLICY_VERSION } from './policy.mjs';

const API = process.env.GITHUB_API_URL || 'https://api.github.com';
const REPO = process.env.GITHUB_REPOSITORY;

async function gh(path, { token = process.env.GITHUB_TOKEN, method = 'GET', body, raw = false } = {}) {
  const response = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${token}`, Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (raw && response.status === 404) return null;
  if (!response.ok) throw Error(`github_api_${response.status}:${path.split('?')[0]}`);
  return raw ? response.text() : response.json();
}
async function paged(path, key) {
  const out = [];
  for (let page = 1; page <= 30; page += 1) {
    const data = await gh(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    const rows = key ? data[key] : data;
    out.push(...rows);
    if (rows.length < 100) return out;
  }
  throw Error('pagination_limit');
}

function appJwt(appId, key) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: String(appId) })}`;
  return `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url')}`;
}
async function appToken() {
  const id = process.env.TRUST_APP_ID, key = process.env.TRUST_APP_PRIVATE_KEY;
  if (!id || !key) return null;
  const jwt = appJwt(id, key);
  const installation = await gh(`/repos/${REPO}/installation`, { token: jwt });
  return (await gh(`/app/installations/${installation.id}/access_tokens`, { token: jwt, method: 'POST', body: { repositories: [REPO.split('/')[1]], permissions: { checks: 'write' } } })).token;
}

/** Fatos do GitHub para uma PR e a execução de CI correspondente ao seu head. */
export async function collect({ prNumber, runId }) {
  const pr = await gh(`/repos/${REPO}/pulls/${prNumber}`);
  const runs = (await paged(`/repos/${REPO}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${pr.head.sha}`, 'workflow_runs')).filter((r) => r.name === CI_WORKFLOW);
  const latest = runs.sort((a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt)[0] || null;
  const run = runId ? await gh(`/repos/${REPO}/actions/runs/${runId}`) : latest;
  const jobs = run ? await paged(`/repos/${REPO}/actions/runs/${run.id}/jobs?filter=latest`, 'jobs') : [];
  const classify = jobs.find((j) => j.name === 'classify');
  let candidateRisk = null;
  if (classify) {
    try { candidateRisk = (await gh(`/repos/${REPO}/actions/jobs/${classify.id}/logs`, { raw: true }))?.match(/\bClass ([A-D]) \(/)?.[1] ?? null; } catch { candidateRisk = null; }
  }
  const files = await paged(`/repos/${REPO}/pulls/${prNumber}/files`);
  const content = new Map();
  // Arquivos alterados pela PR: conteúdo do ref (API, como dado). Não alterados:
  // checkout confiável da main (idênticos no merge, pois o ruleset exige branch
  // atualizada); usados só pelo fechamento transitivo da política.
  const changed = new Set(files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean));
  const local = (file) => { try { return /^[\w./\[\]-]+$/.test(file) && !file.split('/').includes('..') ? fs.readFileSync(file, 'utf8') : null; } catch { return null; } };
  const read = (ref) => (file) => (!file ? null : changed.has(file) || file === 'package.json' ? content.get(`${ref}:${file}`) ?? null : local(file));
  const wanted = new Set(['package.json', ...files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean)]);
  const keys = [pr.base.sha, pr.head.sha].flatMap((ref) => [...wanted].map((file) => [ref, file]));
  for (let i = 0; i < keys.length; i += 16) {
    await Promise.all(keys.slice(i, i + 16).map(async ([ref, file]) => content.set(`${ref}:${file}`,
      await gh(`/repos/${REPO}/contents/${encodeURIComponent(file).replace(/%2F/g, '/')}?ref=${ref}`, { raw: true }).catch(() => null))));
  }
  for (const file of files) {
    if (file.status !== 'removed' && content.get(`${pr.head.sha}:${file.filename}`) == null) throw Error(`head_content_unavailable:${file.filename}`);
    if (file.status !== 'added' && content.get(`${pr.base.sha}:${file.previous_filename || file.filename}`) == null) throw Error(`base_content_unavailable:${file.filename}`);
  }
  const [reviews, comments, repository] = await Promise.all([
    paged(`/repos/${REPO}/pulls/${prNumber}/reviews`),
    paged(`/repos/${REPO}/issues/${prNumber}/comments`),
    gh(`/repos/${REPO}`)
  ]);
  // Comments are untrusted transport; only an owner-held key can sign a claim.
  const signatures = comments.flatMap(c => [...(c.body || '').matchAll(/<!-- arandu-critical-v1 ([A-Za-z0-9_-]{1,64}) ([A-Za-z0-9_-]{86}) -->/g)]
    .map(m => ({keyId:m[1], signature:m[2]})));
  const latestReviews = new Map();
  for (const review of reviews) if (review.state !== 'COMMENTED' && review.user?.id) latestReviews.set(review.user.id, review);
  const policySha = process.env.GITHUB_SHA || null;
  return {
    pr: { number: pr.number, head_sha: pr.head.sha, base_ref: pr.base.ref, base_sha: pr.base.sha, state: pr.state, merged_at: pr.merged_at || null },
    run: run && { id: run.id, head_sha: run.head_sha, event: run.event, name: run.name, path: run.path, run_attempt: run.run_attempt, status: run.status, conclusion: run.conclusion },
    jobs: jobs.map((j) => ({ name: j.name, conclusion: j.conclusion, head_sha: j.head_sha, run_id: j.run_id, run_attempt: j.run_attempt })),
    candidateRisk, files: files.map((f) => ({ filename: f.filename, status: f.status, previous_filename: f.previous_filename })),
    readBase: read(pr.base.sha), readHead: read(pr.head.sha),
    policy_sha: policySha, latest_run_id: latest?.id, latest_run_attempt: latest?.run_attempt,
    repository_id: repository.id, signatures, reviews: [...latestReviews.values()].map((r) => ({ author_id: r.user.id, state: r.state, commit_id: r.commit_id }))
  };
}

async function publish(result) {
  const title = result.ok ? `Classe confiável ${result.trusted_risk}: validação compatível` : `Reprovado: ${result.failures.slice(0, 3).join('; ')}`;
  const summary = '```json\n' + JSON.stringify(result, null, 1) + '\n```';
  const token = await appToken();
  if (token) {
    await gh(`/repos/${REPO}/check-runs`, { token, method: 'POST', body: { name: 'trust / verify', head_sha: result.head_sha, status: 'completed', conclusion: result.ok ? 'success' : 'failure', output: { title, summary } } });
    return 'app_check_run';
  }
  await gh(`/repos/${REPO}/statuses/${result.head_sha}`, { method: 'POST', body: { context: 'trust/verify (report-only)', state: result.ok ? 'success' : 'failure', description: title.slice(0, 139) } });
  return 'report_only_status';
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const started = Date.now();
  if (process.env.TRUST_RUN_EVENT === 'merge_group') {
    // A workflow_run does not identify the complete ordered group. Until a
    // trusted source binds membership, current HEADs and authorizations to the
    // exact candidate, never issue a positive decision (including via App).
    console.error('TRUST_GROUP_BLOCKED: ordered membership and authorizations are not independently proven');
    process.exit(1);
  }
  const prNumber = Number(process.env.TRUST_PR_NUMBER);
  if (!REPO || !Number.isInteger(prNumber) || prNumber < 1) { console.error('TRUST_PR_NUMBER e GITHUB_REPOSITORY são obrigatórios'); process.exit(2); }
  const facts = await collect({ prNumber, runId: process.env.TRUST_RUN_ID || null });
  const result = evaluate(facts);
  if (!result.head_sha) { console.log('TRUST_SKIPPED ' + JSON.stringify(result)); process.exit(1); }
  const refreshed = await collect({ prNumber, runId: process.env.TRUST_RUN_ID || null });
  const reevaluated = evaluate(refreshed);
  if (JSON.stringify(result) !== JSON.stringify(reevaluated)) throw Error('candidate_or_evidence_changed_during_verification');
  const disposition = publicationDisposition(refreshed);
  const channel = !disposition.publish ? 'not_published' : process.env.TRUST_DRY_RUN === '1' ? 'dry_run' : await publish(result);
  const line = 'TRUST_RESULT ' + JSON.stringify({ ...result, channel, observation: disposition.reason, observed_at: new Date().toISOString(), pr_state: refreshed.pr.state, merged_at: refreshed.pr.merged_at, base_sha: refreshed.pr.base_sha, policy_sha: refreshed.policy_sha, run_head_sha: refreshed.run?.head_sha ?? null, run_attempt: refreshed.run?.run_attempt ?? null, latest_run_id: refreshed.latest_run_id ?? null, latest_run_attempt: refreshed.latest_run_attempt ?? null, policy: POLICY_VERSION, seconds: (Date.now() - started) / 1000 });
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Trust verify\n\n${line}\n`);
  process.exitCode = result.ok ? 0 : 1;
}
