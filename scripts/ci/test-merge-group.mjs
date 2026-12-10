import assert from 'node:assert/strict';
import { validateMergeGroup } from './merge-group.mjs';
import { readFileSync } from 'node:fs';

const base = '1'.repeat(40), head = '2'.repeat(40);
const valid = { event: { action: 'checks_requested', repository: { full_name: 'owner/repo' }, merge_group: {
  base_sha: base, head_sha: head, base_ref: 'refs/heads/main', head_ref: 'refs/heads/queue/candidate' } },
  sha: head, ref: 'refs/heads/queue/candidate', repository: 'owner/repo', isAncestor: (a, b) => a === base && b === head };
validateMergeGroup(valid); // base may itself be an earlier synthetic candidate.
for (const mutate of [
  x => x.event.action = 'destroyed', x => x.event.repository.full_name = 'other/repo',
  x => x.event.merge_group.base_ref = 'refs/heads/other', x => x.event.merge_group.head_ref = 'refs/heads/other',
  x => x.event.merge_group.head_sha = '3'.repeat(40), x => x.event.merge_group.base_sha = 'invalid',
  x => x.event.merge_group.base_sha = head, x => x.isAncestor = () => false,
]) {
  const input = { ...valid, event: structuredClone(valid.event) };
  mutate(input);
  assert.throws(() => validateMergeGroup(input));
}
console.log('merge group structural validation: ok');
// A structurally valid group is not yet authorized: the rollout guard must
// reject it before any candidate-produced aggregation can report success.
const classifier = readFileSync(new URL('./classify-event.mjs', import.meta.url), 'utf8');
assert.match(classifier, /throw Error\('merge_group_authorization_unavailable:/);
