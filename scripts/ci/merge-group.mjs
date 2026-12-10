// Structural validation only: this does not authenticate group membership or authorize a merge.
export function validateMergeGroup({ event, sha, ref, repository, isAncestor }) {
  const group = event?.merge_group;
  const validSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
  if (event?.action !== 'checks_requested' || !group || !repository || event.repository?.full_name !== repository)
    throw Error('Invalid merge group event or repository');
  if (!validSha(sha) || !validSha(group.head_sha) || !validSha(group.base_sha) || sha !== group.head_sha || sha === group.base_sha)
    throw Error('Invalid merge group SHA');
  if (group.base_ref !== 'refs/heads/main' || typeof ref !== 'string' || !ref.startsWith('refs/heads/') || group.head_ref !== ref)
    throw Error('Invalid merge group ref');
  if (isAncestor(group.base_sha, sha) !== true) throw Error('Merge group base is not an ancestor');
}
