import { appendFileSync } from 'node:fs';
import { sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { TRUST_PATHS } from '../trust/policy.mjs';
import { classifyChanges } from '../ci/risk-policy.mjs';

const quietMs = 3 * 60 * 1000;
const gates = ['database', 'deploy-boundaries', 'validate', 'presentation'];

function eligible(pr, repo) {
  return pr.state === 'open' && !pr.draft && pr.auto_merge &&
    pr.base?.ref === 'main' && pr.head?.ref !== 'main' &&
    pr.head?.repo?.full_name === repo && !pr.labels.some(label => label.name === 'sync:hold');
}

export async function reconcile({ api, write, repo, mode, report, now = Date.now, wait = sleep }) {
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
    if (item.draft || item.head?.repo?.full_name !== repo) continue;
    const path = '/pulls/' + item.number;
    const pr = await api(path);
    if (!eligible(pr, repo)) continue;
    if (!['behind', 'dirty'].includes(pr.mergeable_state)) {
      report('#' + pr.number + ' — ' + (pr.mergeable_state === 'unknown' ? 'aguardando cálculo do GitHub' : 'sem atualização elegível'));
      continue;
    }
    if (pr.changed_files < 1 || pr.changed_files > 100) {
      report('#' + pr.number + ' — escopo do diff não verificável');
      continue;
    }
    const files = await api(path + '/files?per_page=100');
    if (files.length !== pr.changed_files || files.some(file => [file.filename, file.previous_filename]
      .filter(Boolean).some(name => TRUST_PATHS.some(rule => rule.test(name)))) ||
      classifyChanges(files).risk === 'D') {
      report('#' + pr.number + ' — mudança crítica ou diff incompleto; revisão pelo responsável');
      continue;
    }
    candidates.push(pr);
  }

  for (const pr of candidates) {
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
    if (!gates.every(gate => jobs.jobs.some(job => job.name === gate && job.head_sha === head && job.conclusion === 'success'))) {
      report('#' + pr.number + ' — quatro gates do head não confirmados');
      continue;
    }
    if (mode !== 'apply') {
      report('#' + pr.number + ' — atualizar em apply (' + head + ')');
      return;
    }
    const current = await api(path);
    if (!eligible(current, repo) || current.head.sha !== head || current.mergeable_state !== 'behind' ||
      (await api('/branches/main')).commit.sha !== mainSha) {
      return report('#' + pr.number + ' — head, base ou elegibilidade mudou; reagendado');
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
    !['dry-run', 'apply'].includes(mode)) throw new Error('Contexto inválido de sincronização');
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
    return result.status;
  };
  try {
    if (await reconcile({ api, write, repo, mode, report }) === false) process.exitCode = 1;
  } finally {
    if (appToken && !(await request('/installation/token', appToken, 'DELETE')).ok) report('A revogação imediata do token não foi confirmada');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run().catch(error => { console.error(error.message); process.exitCode = 1; });
}
