import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcile } from '../../../scripts/branch-sync/run.mjs';

const repo = 'owner/Arandu';
const oldHead = 'a'.repeat(40);
const newHead = 'b'.repeat(40);
const main = { commit: { sha: 'c'.repeat(40), commit: { committer: { date: '2026-01-01T00:00:00Z' } } } };

function harness({ state = 'behind', status = 'completed', stale = false, file = 'lib/finance/example.mjs',
  existingComment = false, mode = 'apply', now = () => Date.parse('2026-01-01T00:10:00Z') } = {}) {
  const calls = [], reports = [];
  let written = false;
  let details = 0;
  const pr = { number: 12, state: 'open', draft: false, auto_merge: {}, labels: [],
    head: { ref: 'feature', repo: { full_name: repo }, sha: oldHead }, base: { ref: 'main' },
    changed_files: 1, mergeable_state: state, assignees: [{ login: 'responsavel' }] };
  const run = { id: 9, run_attempt: 2, head_sha: oldHead, pull_requests: [{ number: 12 }],
    event: 'pull_request', status, conclusion: 'success' };
  return {
    calls, reports,
    execute: () => reconcile({ repo, mode, now, wait: async () => {}, report: message => reports.push(message),
      api: async route => {
        if (route === '/branches/main') return main;
        if (route.startsWith('/pulls?')) return [pr];
        if (route === '/pulls/12') {
          details++;
          return written || (stale && details > 1) ? { ...pr, head: { ...pr.head, sha: newHead } } : pr;
        }
        if (route.includes('/files?')) return [{ filename: file, status: 'modified' }];
        if (route.includes('/comments?')) return existingComment ? [{ body: '<!-- branch-sync-conflict:' + oldHead + ' -->' }] : [];
        if (route.includes('/jobs?')) return { jobs: ['database', 'deploy-boundaries', 'validate', 'presentation']
          .map(name => ({ name, conclusion: 'success', head_sha: oldHead })) };
        if (route.includes('/runs?')) return { workflow_runs: [written ? { ...run, id: 10, head_sha: newHead } : run] };
        throw Error('Rota inesperada: ' + route);
      },
      write: async (...args) => { calls.push(args); written = true; return 202; }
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
    { mode: 'dry-run' }, { status: 'in_progress' }, { stale: true }, { file: 'tests/changed.js' }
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
