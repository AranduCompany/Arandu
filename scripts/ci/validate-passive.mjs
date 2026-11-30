import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseChanges } from './changes.mjs';
import { classifyChanges, isPassivePlan } from './risk-policy.mjs';
const git = (...args) => execFileSync('git',args,{encoding:'utf8'});
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
const sha = git('rev-parse','HEAD').trim();
if (sha !== process.env.GITHUB_SHA || !/^[a-f0-9]{40}$/.test(sha)) throw Error('candidate SHA mismatch');
if (process.env.GITHUB_EVENT_NAME === 'push' && event.after !== sha) throw Error('push candidate mismatch');
if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
  const parents = git('rev-list','--parents','-n','1',sha).trim().split(' ').slice(1);
  if (parents.length !== 2 || parents[0] !== event.pull_request?.base?.sha || parents[1] !== event.pull_request?.head?.sha || parents[0] === parents[1]) throw Error('pull request candidate mismatch');
}
const before = process.env.GITHUB_EVENT_NAME === 'pull_request' ? event.pull_request?.base?.sha : process.env.GITHUB_EVENT_NAME === 'push' ? event.before : null;
if (!/^[a-f0-9]{40}$/.test(before || '') || /^0+$/.test(before)) throw Error('missing base SHA');
git('merge-base','--is-ancestor',before,sha);
const changes = parseChanges(git('diff','--name-status','-z','--find-renames',before,sha));
const plan = classifyChanges(changes,{readSource:p=>existsSync(p)?readFileSync(p,'utf8'):null});
if (!isPassivePlan(plan)) throw Error('non-passive change in passive validation');
git('diff','--check',before,sha);
// Markdown is also covered by the existing shared-credential scanner.
if (changes.some(change => ['README.md','CHANGELOG.md'].includes(change.filename))) {
  execFileSync(process.execPath, ['scripts/check-secret-exposure.mjs'], { stdio: 'inherit' });
}
// README is checked by the canonical governance gate. Preserve those
// assertions without installing dependencies or running unrelated suites.
if (changes.some(change => change.filename === 'README.md')) {
  execFileSync(process.execPath, ['scripts/check-governance.mjs'], { stdio: 'inherit' });
}
console.log(`Passive diff validated on ${sha}; ${changes.length} changed paths`);
