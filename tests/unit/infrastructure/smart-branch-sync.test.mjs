import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { approvalFingerprint, parseApprovals, reconcile } from '../../../scripts/branch-sync/run.mjs';

const repo = 'owner/Arandu';
const oldHead = 'a'.repeat(40);
const newHead = 'b'.repeat(40);
const main = { commit: { sha: 'c'.repeat(40), commit: { committer: { date: '2026-01-01T00:00:00Z' } } } };

test('workflow manual e dry-run não recebem credencial de escrita', () => {
  const source = readFileSync('.github/workflows/smart-branch-sync.yml', 'utf8');
  const dry = source.split('- name: Reconcile open pull requests (dry-run)')[1]?.split('- name: Reconcile open pull requests (apply)')[0];
  const apply = source.split('- name: Reconcile open pull requests (apply)')[1];
  assert.ok(dry && apply);
  assert.match(dry, /github\.event_name == 'workflow_dispatch' \|\| vars\.ARANDU_BRANCH_SYNC_MODE == 'dry-run'/);
  assert.match(dry, /SYNC_MODE: dry-run/);
  assert.doesNotMatch(dry, /SYNC_APP_|secrets\./);
  assert.match(apply, /github\.event_name == 'schedule' && vars\.ARANDU_BRANCH_SYNC_MODE == 'apply'/);
  assert.match(apply, /SYNC_APP_PRIVATE_KEY: \$\{\{ secrets\.SYNC_APP_PRIVATE_KEY \}\}/);
});

function harness({ state = 'behind', status = 'completed', stale = false, file = 'finance/style.css',
  existingComment = false, mode = 'apply', approved = true, native = false, strict = true,
  wrongCi = false, now = () => Date.parse('2026-01-01T00:10:00Z') } = {}) {
  const calls = [], reports = [];
  let written = false;
  let details = 0;
  const change = { filename: file, status: 'modified', sha: 'd'.repeat(40),
    patch: '@@ -1 +1 @@\n-old\n+new', additions: 1, deletions: 1 };
  const digest = approvalFingerprint(repo, 12, [change]);
  const pr = { number: 12, state: 'open', draft: false, auto_merge: null, labels: [],
    head: { ref: 'feature', repo: { full_name: repo }, sha: oldHead }, base: { ref: 'main' },
    changed_files: 1, mergeable_state: state, assignees: [{ login: 'responsavel' }] };
  const run = { id: 9, run_attempt: 2, head_sha: oldHead, pull_requests: [{ number: 12 }],
    event: 'pull_request', status, conclusion: 'success' };
  return {
    calls, reports,
    execute: () => reconcile({ repo, mode, now, ciIntegrationId: 42,
      approvals: approved && digest ? new Map([['12', digest]]) : new Map(),
      wait: async () => {}, report: message => reports.push(message),
      api: async route => {
        if (route === '') return { allow_auto_merge: native };
        if (route === '/rules/branches/main') return [
          { type: 'pull_request' },
          { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: strict,
            required_status_checks: ['database', 'deploy-boundaries', 'validate', 'presentation']
              .map(context => ({ context, integration_id: wrongCi ? 99 : 42 })) } }
        ];
        if (route.startsWith('/compare/')) return state === 'clean'
          ? { status: 'ahead', behind_by: 0 } : { status: 'diverged', behind_by: 1 };
        if (route === '/branches/main') return main;
        if (route.startsWith('/pulls?')) return [pr];
        if (route === '/pulls/12') {
          details++;
          return written || (stale && details > 1) ? { ...pr, head: { ...pr.head, sha: newHead } } : pr;
        }
        if (route.includes('/files?')) return [change];
        if (route.includes('/comments?')) return existingComment ? [{ body: '<!-- branch-sync-conflict:' + oldHead + ' -->' }] : [];
        if (route.includes('/jobs?')) return { jobs: ['database', 'deploy-boundaries', 'validate', 'presentation']
          .map(name => ({ name, status: 'completed', conclusion: 'success', head_sha: oldHead })) };
        if (route.includes('/runs?')) return { workflow_runs: [written ? { ...run, id: 10, head_sha: newHead } : run] };
        throw Error('Rota inesperada: ' + route);
      },
      write: async (...args) => { calls.push(args); written = true; return args[0].endsWith('/merge') ? 200 : 202; }
    })
  };
}

test('usa o SHA esperado e confirma CI pull_request do novo SHA', async () => {
  const h = harness();
  await h.execute();
  assert.deepEqual(h.calls, [['/pulls/12/update-branch', 'PUT', { expected_head_sha: oldHead }]]);
  assert.match(h.reports.at(-1), /run 10/);
});

test('adiamento, dry-run, CI ativo, alteração concorrente e caminho Trust não escrevem', async () => {
  for (const options of [
    { now: () => Date.parse('2026-01-01T00:01:00Z') },
    { mode: 'dry-run' }, { status: 'in_progress' }, { stale: true }, { file: 'tests/changed.js' }, { approved: false }
  ]) {
    const h = harness(options);
    await h.execute();
    assert.deepEqual(h.calls, [], JSON.stringify(options));
  }
});

test('conflito encaminha uma vez ao responsável, sem atualizar branch', async () => {
  const first = harness({ state: 'dirty' });
  await first.execute();
  assert.equal(first.calls[0][0], '/issues/12/comments');
  assert.match(first.calls[0][2].body, /@responsavel/);
  const next = harness({ state: 'dirty', existingComment: true });
  await next.execute();
  assert.deepEqual(next.calls, []);
});

test('integra somente o SHA verde, atualizado e autorizado; não arma auto-merge nativo', async () => {
  const h = harness({ state: 'clean' });
  await h.execute();
  assert.deepEqual(h.calls, [['/pulls/12/merge', 'PUT', { sha: oldHead, merge_method: 'squash' }]]);
  assert.match(h.reports.at(-1), /merge confirmado/);
});

test('apply bloqueia auto-merge nativo, base não estrita ou integração CI divergente', async () => {
  for (const options of [{ native: true }, { strict: false }, { wrongCi: true }]) {
    const h = harness(options);
    await assert.rejects(h.execute());
    assert.deepEqual(h.calls, []);
  }
});

test('fingerprint é restrito ao diff exato, à PR e ao escopo ordinário', () => {
  const f = { filename: 'finance/style.css', status: 'modified', sha: 'd'.repeat(40),
    patch: '@@ -1 +1 @@\n-old\n+new', additions: 1, deletions: 1 };
  const digest = approvalFingerprint(repo, 12, [f]);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, approvalFingerprint(repo, 13, [f]));
  assert.notEqual(digest, approvalFingerprint(repo, 12, [{ ...f, sha: 'e'.repeat(40) }]));
  assert.equal(approvalFingerprint(repo, 12, [{ ...f, patch: undefined }]), null);
  assert.equal(approvalFingerprint(repo, 12, [{ ...f, additions: 2 }]), null);
  assert.equal(approvalFingerprint(repo, 12, [{ ...f, filename: 'tests/a.js' }]), null);
  assert.equal(approvalFingerprint(repo, 12, [{ ...f, status: 'removed' }]), null);
  assert.equal(parseApprovals(JSON.stringify({ 12: digest })).get('12'), digest);
  assert.throws(() => parseApprovals('{"12":"approved"}'));
});
