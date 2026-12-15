import { execFileSync } from 'node:child_process';
import { parseChanges } from './changes.mjs';

// Recompute the candidate tree from the exact ordered parents. A merge with
// conflicts, a forged tree or a different checkout fails before classification.
export function candidateChanges({ base, head, sha, expectedSha, cwd = process.cwd() }) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (!/^[a-f0-9]{40}$/.test(sha) || sha !== expectedSha || git('rev-parse', 'HEAD') !== sha) throw Error('Checkout SHA mismatch');
  if (!/^[a-f0-9]{40}$/.test(base) || !/^[a-f0-9]{40}$/.test(head) || base === head) throw Error('Invalid base/head');
  const parents = git('rev-list', '--parents', '-n', '1', sha).split(' ').slice(1);
  if (parents.length !== 2 || parents[0] !== base || parents[1] !== head) throw Error('Merge candidate does not match ordered base/head');
  const expectedTree = git('merge-tree', '--write-tree', base, head).split('\n')[0];
  if (expectedTree !== git('rev-parse', sha + '^{tree}')) throw Error('Merge candidate tree mismatch');
  return parseChanges(execFileSync('git', ['diff', '--name-status', '-z', '--find-renames', base, sha], { cwd, encoding: 'utf8' }));
}
