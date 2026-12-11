import { appendFileSync } from 'node:fs';
import { createHash, sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { TRUST_PATHS } from '../trust/policy.mjs';
import { classifyChanges } from '../ci/risk-policy.mjs';

const quietMs = 3 * 60 * 1000;
// Activation requires a separately authorized change to trusted main.
export const ORDINARY_AUTO_MERGE = false;
const gates = ['database', 'deploy-boundaries', 'validate', 'presentation'];

function eligible(pr, repo) {
  return pr.state === 'open' && !pr.draft && !pr.auto_merge &&
    pr.base?.ref === 'main' && pr.head?.ref !== 'main' &&
    pr.head?.repo?.full_name === repo && Array.isArray(pr.labels) &&
    !pr.labels.some(label => label.name === 'sync:hold');
}

// A human authorizes the exact reviewed diff, not an agent-controlled label.
// The fingerprint survives a non-overlapping branch update, but any change to
// a patch, blob, file identity or status invalidates it. Missing/binary/truncated
// patches, renames and removals fail closed. Scope is deliberately A/B only.
export function approvalFingerprint(repo, number, files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 100) return null;
  const seen = new Set();
  for (const f of files) {
    if (typeof f.filename !== 'string' || seen.has(f.filename) ||
        !['added', 'modified'].includes(f.status) || f.previous_filename ||
        TRUST_PATHS.some(rule => rule.test(f.filename)) ||
        !/^[a-f0-9]{40}$/.test(f.sha || '') || typeof f.patch !== 'string' ||
        !f.patch.startsWith('@@ ') || !Number.isSafeInteger(f.additions) ||
        !Number.isSafeInteger(f.deletions) || f.additions < 0 || f.deletions < 0) return null;
    seen.add(f.filename);
    const lines = f.patch.split('\n');
    if (lines.filter(line => line.startsWith('+')).length !== f.additions ||
        lines.filter(line => line.startsWith('-')).length !== f.deletions) return null;
  }
  if (!['A', 'B'].includes(classifyChanges(files).risk)) return null;
  const records = files.map(f => [f.filename, f.status, f.sha, f.patch, f.additions, f.deletions])
    .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return createHash('sha256').update(JSON.stringify([repo, number, records])).digest('hex');
}

export function parseApprovals(raw = '{}') {
  const value = JSON.parse(raw || '{}');
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.entries(value).some(([n, digest]) => !/^[1-9][0-9]*$/.test(n) ||
        typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))) {
    throw new Error('SYNC_APPROVALS deve mapear número de PR para fingerprint SHA-256');
  }
  return new Map(Object.entries(value));
}

async function verifyNativeProtection(api, ciIntegrationId) {
  const repository = await api('');
  if (repository.allow_auto_merge !== false) throw new Error('Desative auto-merge nativo antes de apply');
  const rules = await api('/rules/branches/main');
  if (!Number.isSafeInteger(ciIntegrationId) || ciIntegrationId <= 0 ||
      !Array.isArray(rules) || !rules.some(rule => rule.type === 'pull_request') ||
      !rules.some(rule => rule.type === 'required_status_checks' &&
        rule.parameters?.strict_required_status_checks_policy === true &&
        gates.every(gate => rule.parameters.required_status_checks?.some(check =>
          check.context === gate && check.integration_id === ciIntegrationId)))) {
    throw new Error('Ruleset atual não comprova PR, base estrita e quatro checks da integração esperada');
  }
}

export async function reconcile({ api, write, repo, mode, report, approvals = new Map(), ciIntegrationId, ordinaryPolicy = false, allowedPrs = null, now = Date.now, wait = sleep }) {
  if (mode === 'apply') await verifyNativeProtection(api, ciIntegrationId);
  const main = await api('/branches/main');
  const mainSha = main.commit.sha;
  const mainTime = Date.parse(main.commit.commit.committer.date);
  if (!Number.isFinite(mainTime) || now() - mainTime < quietMs) return report('aguardando janela de agrupamento da main');
  const pulls = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await api('/pulls?state=open&base=main&per_page=50&sort=created&direction=asc&page=' + page);
    pulls.push(...batch);
    if (batch.length < 50) break;
    if (page === 3) report('Inventário limitado às 150 PRs abertas mais antigas');
  }
  const candidates = [];
  for (const item of pulls) {
    if (item.draft || item.head?.repo?.full_name !== repo || (allowedPrs && !allowedPrs.has(item.number))) continue;
    const path = '/pulls/' + item.number;
    const pr = await api(path);
    if (!eligible(pr, repo)) continue;
    if (!['behind', 'dirty', 'clean'].includes(pr.mergeable_state)) {
      report('#' + pr.number + ' — ' + (pr.mergeable_state === 'unknown' ? 'aguardando cálculo do GitHub' : 'sem atualização elegível'));
      continue;
    }
    if (pr.changed_files < 1 || pr.changed_files > 100) {
      report('#' + pr.number + ' — escopo do diff não verificável');
      continue;
    }
    const files = await api(path + '/files?per_page=100');
    const digest = files.length === pr.changed_files ? approvalFingerprint(repo, pr.number, files) : null;
    if (!digest) {
      report('#' + pr.number + ' — fora do piloto A/B, Trust ou diff incompleto; revisão manual');
      continue;
    }
    if (!ordinaryPolicy && approvals.get(String(pr.number)) !== digest) {
      report('#' + pr.number + ' — autorização do diff ausente ou desatualizada: ' + digest);
      continue;
    }
    candidates.push({ pr, digest });
  }

  // Prefer already-ready PRs; never update multiple stale branches for one merge.
  candidates.sort((a, b) => Number(b.pr.mergeable_state === 'clean') - Number(a.pr.mergeable_state === 'clean'));
  for (const { pr, digest } of candidates) {
    const path = '/pulls/' + pr.number;
    const head = pr.head.sha;
    const who = pr.assignees?.[0]?.login || pr.user?.login;
    if (pr.mergeable_state === 'dirty') {
      report('#' + pr.number + ' — conflito; responsável: ' + (who || 'não atribuído'));
      if (mode === 'apply' && /^[a-z\d][a-z\d-]{0,38}$/i.test(who || '')) {
        const marker = '<!-- branch-sync-conflict:' + head + ' -->';
        const comments = await api('/issues/' + pr.number + '/comments?per_page=100');
        if (comments.length < 100 && !comments.some(comment => comment.body?.includes(marker))) {
          const current = await api(path);
          if (eligible(current, repo) && current.head.sha === head && current.mergeable_state === 'dirty') {
            await write('/issues/' + pr.number + '/comments', 'POST', {
              body: marker + '\n@' + who + ' o GitHub detectou conflito com a main. Resolva na branch da PR e aguarde o CI do novo SHA.'
            });
            return;
          }
        }
      }
      continue;
    }
    const query = '/actions/workflows/ci.yml/runs?event=pull_request&head_sha=';
    const loadRuns = sha => api(query + sha + '&per_page=30');
    const findRun = (runs, sha) => runs.workflow_runs.find(run => run.event === 'pull_request' &&
      run.head_sha === sha && run.pull_requests.some(pull => pull.number === pr.number));
    const run = findRun(await loadRuns(head), head);
    // The latest ordinary PR run must be green. Never interrupt an active run.
    if (!run || run.status !== 'completed' || run.conclusion !== 'success') {
      report('#' + pr.number + ' — CI do head ausente, ativo ou com falha');
      continue;
    }
    const jobs = await api('/actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs?per_page=100');
    if (!Array.isArray(jobs.jobs) || jobs.total_count > 100 ||
        !gates.every(gate => jobs.jobs.filter(job => job.name === gate).length === 1 &&
          jobs.jobs.some(job => job.name === gate && job.head_sha === head &&
            job.status === 'completed' && job.conclusion === 'success'))) {
      report('#' + pr.number + ' — quatro gates do head não confirmados');
      continue;
    }
    if (mode !== 'apply') {
      report('#' + pr.number + ' — ' + (pr.mergeable_state === 'clean' ? 'integrar' : 'atualizar') + ' em apply (' + head + ')');
      return;
    }
    const current = await api(path);
    if (!eligible(current, repo) || current.head.sha !== head || current.mergeable_state !== pr.mergeable_state ||
      current.changed_files !== pr.changed_files ||
      (await api('/branches/main')).commit.sha !== mainSha) {
      return report('#' + pr.number + ' — head, base ou elegibilidade mudou; reagendado');
    }
    const freshFiles = await api(path + '/files?per_page=100');
    if (freshFiles.length !== current.changed_files ||
        approvalFingerprint(repo, pr.number, freshFiles) !== digest) {
      return report('#' + pr.number + ' — diff mudou; nova autorização necessária');
    }
    const comparison = await api('/compare/' + mainSha + '...' + head);
    if (pr.mergeable_state === 'clean') {
      if (!['ahead', 'identical'].includes(comparison.status) || comparison.behind_by !== 0) {
        return report('#' + pr.number + ' — base não comprovada');
      }
      await verifyNativeProtection(api, ciIntegrationId);
      const latest = await api(path);
      if (!eligible(latest, repo) || latest.head.sha !== head || latest.mergeable_state !== 'clean' ||
          (await api('/branches/main')).commit.sha !== mainSha) {
        return report('#' + pr.number + ' — candidato mudou antes do merge');
      }
      // The server enforces the strict ruleset atomically; SHA prevents a
      // concurrent head update. Do not use the persistent native auto-merge.
      const status = await write(path + '/merge', 'PUT', { sha: head, merge_method: 'squash' });
      return report('#' + pr.number + ' — ' + (status === 200 ? 'merge confirmado' : 'merge não confirmado: HTTP ' + status));
    }
    if (!['behind', 'diverged'].includes(comparison.status) || !(comparison.behind_by > 0)) {
      return report('#' + pr.number + ' — divergência da base não comprovada');
    }
    const accepted = await write(path + '/update-branch', 'PUT', { expected_head_sha: head });
    if (accepted !== 202) return report('#' + pr.number + ' — GitHub retornou ' + accepted + '; próxima janela reavalia');
    report('#' + pr.number + ' — atualização aceita para ' + head);
    for (let attempt = 0; attempt < 6; attempt++) {
      await wait(10000);
      const updated = await api(path);
      if (updated.head.sha !== head) {
        const next = findRun(await loadRuns(updated.head.sha), updated.head.sha);
        if (next) return report('#' + pr.number + ' — CI pull_request do novo head: run ' + next.id + ' / ' + updated.head.sha);
      }
    }
    report('#' + pr.number + ' — CI do novo head ainda não observado; confira em Actions');
    return false;
  }
}

function request(route, token, method = 'GET', body) {
  return fetch('https://api.github.com' + route, {
    method, redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json',
      'content-type': 'application/json', 'x-github-api-version': '2022-11-28' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function run() {
  const env = process.env;
  const repo = env.GITHUB_REPOSITORY;
  const mode = env.SYNC_MODE;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '') || env.GITHUB_REF !== 'refs/heads/main' ||
    mode !== 'dry-run') throw new Error('Contexto inválido de sincronização');
  const report = message => {
    console.log(message);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, '- ' + message + '\n');
  };
  const prefix = '/repos/' + repo;
  const api = async route => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await request(prefix + route, env.GITHUB_TOKEN);
      if (result.ok) return result.json();
      if (result.status >= 500 && attempt === 0) { await sleep(1500); continue; }
      throw new Error('Leitura GitHub falhou: HTTP ' + result.status);
    }
  };
  let appToken;
  const write = async (route, method, payload) => {
    if (!appToken) {
      if (!/^\d+$/.test(env.SYNC_APP_ID || '') || !/^\d+$/.test(env.SYNC_APP_INSTALLATION_ID || '') ||
        !env.SYNC_APP_PRIVATE_KEY) throw new Error('Configure a GitHub App dedicada');
      const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
      const time = Math.floor(Date.now() / 1000);
      const jwt = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iat: time - 60, exp: time + 300, iss: env.SYNC_APP_ID });
      const signature = sign('RSA-SHA256', Buffer.from(jwt), env.SYNC_APP_PRIVATE_KEY).toString('base64url');
      const response = await request('/app/installations/' + env.SYNC_APP_INSTALLATION_ID + '/access_tokens',
        jwt + '.' + signature, 'POST', {
          repositories: [repo.split('/')[1]], permissions: { contents: 'write', pull_requests: 'write' }
        });
      if (!response.ok) throw new Error('GitHub App token: HTTP ' + response.status);
      appToken = (await response.json()).token;
    }
    const result = await request(prefix + route, appToken, method, payload);
    if (!result.ok && ![409, 422].includes(result.status)) throw new Error('Escrita GitHub falhou: HTTP ' + result.status);
    if (route.endsWith('/merge') && result.ok && !(await result.json()).merged) {
      throw new Error('GitHub não confirmou integração');
    }
    return result.status;
  };
  try {
    const approvals = parseApprovals(env.SYNC_APPROVALS);
    const ciIntegrationId = Number(env.SYNC_CI_INTEGRATION_ID);
    if (await reconcile({ api, write, repo, mode, report, approvals, ciIntegrationId }) === false) process.exitCode = 1;
  } finally {
    if (appToken && !(await request('/installation/token', appToken, 'DELETE')).ok) report('A revogação imediata do token não foi confirmada');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run().catch(error => { console.error(error.message); process.exitCode = 1; });
}
