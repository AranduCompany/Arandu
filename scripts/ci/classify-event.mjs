import { parseChanges } from './changes.mjs';
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { classifyChanges, PATHS, REQUIRED, isPassivePlan } from './risk-policy.mjs';
import { buildImportGraph, allFinanceSuites, selectSuites } from './surfaces.mjs';
import { classifyPush, priorMainValidated } from './classify-push.mjs';
import { validateMergeGroup } from './merge-group.mjs';

const started = Date.now();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH));
const sha = git('rev-parse', 'HEAD');
if (sha !== process.env.GITHUB_SHA) throw Error('Checkout SHA mismatch');

let plan = { risk: 'D', path: PATHS.D, required: REQUIRED.D, reasons: [{ path: '*', risk: 'D', why: 'Unverified event, scheduled or manual full validation' }] };
if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
  const { base, head } = event.pull_request;
  const parents = git('rev-list', '--parents', '-n', '1', 'HEAD').split(' ').slice(1);
  if (parents.length !== 2 || parents[0] !== base.sha || parents[1] !== head.sha || base.sha === head.sha) throw Error('Merge candidate does not match ordered base/head');
  // Strict branch freshness: the candidate must already contain the current base.
  git('merge-base', '--is-ancestor', base.sha, head.sha);
  const changes = parseChanges(execFileSync('git', ['diff', '--name-status', '-z', '--find-renames', `${base.sha}...${head.sha}`], { encoding: 'utf8' }));
  // Purity is verified on the analysed candidate checkout (merge result).
  plan = classifyChanges(changes, { readSource: (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null), readBase: (p) => { try { return execFileSync('git', ['show', `${base.sha}:${p}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } } });
} else if (process.env.GITHUB_EVENT_NAME === 'merge_group') {
  validateMergeGroup({ event, sha, ref: process.env.GITHUB_REF, repository: process.env.GITHUB_REPOSITORY,
    isAncestor: (base, head) => { git('merge-base', '--is-ancestor', base, head); return true; } });
  // The candidate can modify this workflow. This is a rollout guard, not an
  // independent authorization boundary. Do not enable the queue until a
  // trusted, independently enforced verifier is installed and tested.
  throw Error('merge_group_authorization_unavailable: independent Trust enforcement is required');
} else if (process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF === 'refs/heads/main') {
  plan = classifyPush({ event, sha, priorVerified: await priorMainValidated({ repository: process.env.GITHUB_REPOSITORY, sha: event.before, token: process.env.GITHUB_TOKEN }),
    isAncestor: (before, after) => { git('merge-base', '--is-ancestor', before, after); return true; },
    changes: (before, after) => parseChanges(execFileSync('git', ['diff', '--name-status', '-z', '--find-renames', before, after], { encoding:'utf8' })),
    readSource: p => existsSync(p) ? readFileSync(p, 'utf8') : null,
    readBase: p => { try { return execFileSync('git', ['show', `${event.before}:${p}`], { encoding:'utf8', stdio:['ignore','pipe','ignore'] }); } catch { return null; } }
  });
}

const all = allFinanceSuites();
const suites = selectSuites(plan, { graph: buildImportGraph('.'), all });
if (!suites.length) throw Error('No browser suites selected');
const out = {
  risk: plan.risk,
  passive: String(isPassivePlan(plan)),
  path: plan.path,
  deep: String(plan.risk === 'D'),
  sha,
  suites: JSON.stringify(suites),
};
appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
const rows = plan.reasons.map((r) => `| \`${r.path}\` | ${r.status || ''} | ${r.risk} | ${r.why || ''} |`).join('\n');
appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Risk policy v6.2\nAnalyzed checkout: \`${sha}\`\n\n**Class ${plan.risk} → ${plan.path} path** · required: ${plan.required.join(', ')}\n\nChromium suites: ${isPassivePlan(plan) ? 'not applicable (passive diff)' : `${suites.length}/${all.length}: ${suites.map((s) => `\`${s.replace('tests/e2e/', '')}\``).join(', ')}`}\n\n| Path | Status | Class | Reason |\n|---|---|---|---|\n${rows}\n\nClassification time: ${Date.now() - started} ms\n`);
console.log(`Class ${plan.risk} (${plan.path}); ${isPassivePlan(plan) ? 'passive diff, no browser' : `${suites.length} Chromium suites`}; ${Date.now() - started} ms`);

console.log('ARANDU_RISK_RECEIPT '+JSON.stringify({sha,risk:plan.risk,passive:isPassivePlan(plan),reasons:plan.reasons,required:plan.required,suites:isPassivePlan(plan)?[]:suites}));
