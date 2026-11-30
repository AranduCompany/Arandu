import { classifyChanges, PATHS, REQUIRED } from './risk-policy.mjs';
const fallback = () => ({ risk:'D', path:PATHS.D, required:REQUIRED.D, reasons:[{ path:'*', risk:'D', why:'Unverified main push history' }] });
// No equivalence assumptions: calculate a new plan over the exact integrated
// diff and then execute the selected checks again on the new checkout SHA.
export function classifyPush({ event, sha, priorVerified, isAncestor, changes, readBase, readSource }) {
  const before=event?.before,after=event?.after;
  if (priorVerified !== true || !/^[a-f0-9]{40}$/.test(before||'') || /^0+$/.test(before) || !/^[a-f0-9]{40}$/.test(sha||'') || after!==sha) return fallback();
  try {
    if (!isAncestor(before,sha)) return fallback();
    return classifyChanges(changes(before,sha),{readBase,readSource});
  } catch { return fallback(); }
}

// A completed successful run of THIS workflow on the exact previous main SHA
// is required; API failure, permissions, reruns and missing evidence fail shut.
export async function priorMainValidated({ repository, sha, token, fetcher = fetch }) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository || '') || !/^[a-f0-9]{40}$/.test(sha || '') || !token) return false;
  try {
    const url = `https://api.github.com/repos/${repository}/actions/workflows/ci.yml/runs?event=push&head_sha=${sha}&per_page=20`;
    const response = await fetcher(url, { headers: { authorization: `Bearer ${token}`, accept:'application/vnd.github+json', 'x-github-api-version':'2022-11-28' }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) return false;
    const data = await response.json();
    if (!Array.isArray(data.workflow_runs)) return false;
    const run = data.workflow_runs.find(r => r.head_sha === sha && r.event === 'push' && r.head_branch === 'main' && r.path === '.github/workflows/ci.yml');
    return !!run && run.status === 'completed' && run.conclusion === 'success';
  } catch { return false; }
}
