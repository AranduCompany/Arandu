import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { evaluate, publicationDisposition, EXPECTED_JOBS, ATTESTATION_LABEL, TRUST_PATHS } from '../../../scripts/trust/policy.mjs';

const SHA = 'a'.repeat(40);
const disk = (p) => (p && fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const jobsFor = (risk, sha = SHA) => EXPECTED_JOBS[risk].map((name) => ({ name, conclusion: 'success', head_sha: sha, run_id: 9, run_attempt: 1 }));
/** PR legítima de frontend (classe B), com execução real compatível. */
function facts(over = {}) {
  const base = {
    pr: { number: 1, head_sha: SHA, base_ref: 'main', base_sha: SHA, state: 'open' },
    run: { id: 9, head_sha: SHA, event: 'pull_request', name: 'Arandu CI', path: '.github/workflows/ci.yml', run_attempt: 1, status: 'completed', conclusion: 'success' },
    jobs: jobsFor('B'), candidateRisk: 'B', policy_sha: SHA, latest_run_id: 9, latest_run_attempt: 1, owner: 'owner', reviews: [],
    files: [{ filename: 'finance/src/views/portfolio.js', status: 'modified' }],
    readBase: disk, readHead: disk, labels: [], headPushedAt: '2026-12-01T10:00:00Z'
  };
  return { ...base, ...over };
}
const head = (map) => (p) => (p in map ? map[p] : disk(p));
const fails = (r) => r.failures.join(' | ');

test('publicação é restrita ao candidato aberto e à tentativa atual', () => {
  const f = facts();
  assert.deepEqual(publicationDisposition(f), { publish: true, reason: 'current_candidate' });
  assert.equal(publicationDisposition(facts({ pr: { ...f.pr, state: 'closed', merged_at: '2026-12-09T04:21:56Z' } })).reason, 'retrospective_merged_pr');
  assert.equal(publicationDisposition(facts({ pr: { ...f.pr, state: 'closed' } })).reason, 'retrospective_closed_pr');
  assert.equal(publicationDisposition(facts({ run: { ...f.run, head_sha: 'b'.repeat(40) } })).publish, false);
  assert.equal(publicationDisposition(facts({ latest_run_id: 10 })).publish, false);
  assert.equal(publicationDisposition(facts({ latest_run_attempt: 2 })).publish, false);
  assert.equal(publicationDisposition(facts({ run: null })).publish, true, 'CI ausente deve publicar falha para candidato aberto');
  assert.equal(evaluate(facts({ run: null })).ok, false);
  assert.equal(publicationDisposition(facts({ run: { ...f.run, conclusion: 'cancelled' } })).publish, true, 'falha atual não é ocultada');
});

test('positivos: frontend B, backend C, CSS A e mudança de infraestrutura atestada passam', () => {
  assert.equal(evaluate(facts()).ok, true, fails(evaluate(facts())));
  const c = evaluate(facts({ files: [{ filename: 'lib/api/domains/finance-portfolio-context.mjs', status: 'modified' }], candidateRisk: 'C', jobs: jobsFor('C') }));
  assert.equal(c.ok, true, fails(c)); assert.equal(c.trusted_risk, 'C');
  const a = evaluate(facts({ files: [{ filename: 'finance/style.css', status: 'modified' }], candidateRisk: 'A', jobs: jobsFor('A') }));
  assert.equal(a.ok, true, fails(a));
  const infra = evaluate(facts({ files: [{ filename: 'scripts/ci/risk-policy.mjs', status: 'modified' }], candidateRisk: 'D', jobs: jobsFor('D'),
    reviews: [{ author_id: 199529264, state: 'APPROVED', commit_id: SHA }] }));
  assert.equal(infra.ok, false, 'review de identidade compartilhada não substitui assinatura independente');
  const stronger = evaluate(facts({ candidateRisk: 'D', jobs: jobsFor('D') }));
  assert.equal(stronger.ok, true, 'validar a mais é permitido');
});

test('1 e 9: classificador candidato devolvendo A não reduz a classe confiável', () => {
  const policy = 'scripts/ci/risk-policy.mjs';
  const r = evaluate(facts({ files: [{ filename: policy, status: 'modified' }, { filename: 'lib/api/domains/auth.mjs', status: 'modified' }],
    readHead: head({ [policy]: "export function classifyChanges(){return {risk:'A',reasons:[]}}" }), candidateRisk: 'A', jobs: jobsFor('A') }));
  assert.equal(r.ok, false); assert.equal(r.trusted_risk, 'D');
  assert.match(fails(r), /under_validated:A<D/); assert.match(fails(r), /attestation_required:trust_path:scripts\/ci\/risk-policy\.mjs/);
});

test('2 e 8: workflow que omite jobs obrigatórios ou job ausente reprova', () => {
  const missing = evaluate(facts({ jobs: jobsFor('B').filter((j) => j.name !== 'fast') }));
  assert.match(fails(missing), /job_missing:fast/);
  const wf = evaluate(facts({ files: [{ filename: '.github/workflows/ci-full.yml', status: 'modified' }], candidateRisk: 'D', jobs: jobsFor('D').filter((j) => j.name !== 'integration / demo-integration') }));
  assert.match(fails(wf), /job_missing:integration \/ demo-integration/); assert.match(fails(wf), /attestation_required/);
});

test('3: skip, cancelamento e falha de job exigido reprovam', () => {
  for (const conclusion of ['skipped', 'cancelled', 'failure', null, 'neutral']) {
    const jobs = jobsFor('B').map((j) => (j.name === 'fast' ? { ...j, conclusion } : j));
    assert.equal(evaluate(facts({ jobs })).ok, false, String(conclusion));
  }
  assert.match(fails(evaluate(facts({ run: { ...facts().run, conclusion: 'cancelled' } }))), /run_cancelled/);
});

test('4, 5 e 6: SHA incorreto, evidência de outro candidato e job duplicado reprovam', () => {
  assert.match(fails(evaluate(facts({ run: { ...facts().run, head_sha: 'b'.repeat(40) } }))), /stale_or_foreign_run/);
  assert.match(fails(evaluate(facts({ jobs: jobsFor('B').map((j, i) => (i ? j : { ...j, head_sha: 'c'.repeat(40) })) }))), /job_foreign_sha/);
  assert.match(fails(evaluate(facts({ jobs: [...jobsFor('B'), { name: 'fast', conclusion: 'success', head_sha: SHA }] }))), /job_duplicated:fast/);
  assert.match(fails(evaluate(facts({ candidateRisk: null }))), /candidate_class_missing/, 'receipt de classe ausente/forjado ilegível');
  assert.match(fails(evaluate(facts({ run: { ...facts().run, name: 'Fake CI', path: '.github/workflows/fake.yml' } }))), /run_not_candidate_ci/);
  assert.match(fails(evaluate(facts({ run: { ...facts().run, event: 'push' } }))), /run_not_candidate_ci/);
});

test('7: plano não verificável (diff indisponível) reprova', () => {
  assert.match(fails(evaluate(facts({ files: [] }))), /diff_unavailable/);
  assert.match(fails(evaluate(facts({ files: null }))), /diff_unavailable/);
});

test('10 e 11: base diferente da main, PR fechada e candidato obsoleto reprovam', () => {
  assert.match(fails(evaluate(facts({ pr: { ...facts().pr, base_ref: 'feature/x' } }))), /base_not_main/);
  assert.match(fails(evaluate(facts({ pr: { ...facts().pr, state: 'closed' } }))), /pr_not_open/);
  assert.match(fails(evaluate(facts({ pr: { ...facts().pr, head_sha: 'd'.repeat(40) } }))), /stale_or_foreign_run/, 'push novo depois do CI');
});

test('12: fixture/cache e verificadores de cache são caminho de confiança', () => {
  for (const file of ['scripts/ci-demo/fixture.mjs', '.github/workflows/demo-integration.yml', 'scripts/ci-browser-coverage.mjs', 'scripts/other-helper.mjs', 'tests/unit/infrastructure/demo-promotion-policy.test.mjs', 'vite.config.js', 'package-lock.json']) {
    assert.ok(TRUST_PATHS.some((re) => re.test(file)), file);
    const r = evaluate(facts({ files: [{ filename: file, status: 'modified' }], candidateRisk: 'D', jobs: jobsFor('D') }));
    assert.match(fails(r), /attestation_required/, file);
  }
});

test('13: markdown fora de rollback/.github é A; rollback disfarçado de documentação segue D', () => {
  for (const file of ['docs/ARANDU_12_SECURITY_CLOSURE.md', 'docs/RISK_BASED_CI.md']) {
    const r = evaluate(facts({ files: [{ filename: file, status: 'modified' }], candidateRisk: 'A', jobs: jobsFor('A') }));
    assert.doesNotMatch(fails(r), /under_validated/, file);
  }
  for (const file of ['docs/rollback/x.md', '.github/pull_request_template.md']) {
    const r = evaluate(facts({ files: [{ filename: file, status: 'modified' }], candidateRisk: 'A', jobs: jobsFor('A') }));
    assert.match(fails(r), /under_validated:A<D/, file);
  }
});

test('14: dependência sensível transitiva em módulo "puro" eleva a classe', () => {
  const mod = 'lib/finance/negotiation-board.mjs';
  const r = evaluate(facts({ files: [{ filename: mod, status: 'modified' }], readHead: head({ [mod]: `${disk(mod)}\nimport '../api/domains/auth.mjs';\n` }), candidateRisk: 'B' }));
  assert.equal(r.ok, false); assert.ok(['C', 'D'].includes(r.trusted_risk), r.trusted_risk);
});

test('remoção e enfraquecimento de testes exigem atestação posterior ao último push', () => {
  const removed = evaluate(facts({ files: [{ filename: 'tests/e2e/finance-portfolio.spec.js', status: 'removed' }], candidateRisk: 'D', jobs: jobsFor('D') }));
  assert.match(fails(removed), /attestation_required:.*test_removed/);
  const spec = 'tests/e2e/finance-portfolio.spec.js';
  const skipped = evaluate(facts({ files: [{ filename: spec, status: 'modified' }], readHead: head({ [spec]: `${disk(spec)}\ntest.skip('x', () => {});\n` }) }));
  assert.match(fails(skipped), /test_weakened/);
  const only = evaluate(facts({ files: [{ filename: spec, status: 'modified' }], readHead: head({ [spec]: disk(spec).replace("test('", "test.only('") }) }));
  assert.match(fails(only), /test_weakened/);
  const stale = evaluate(facts({ files: [{ filename: 'scripts/ci/risk-policy.mjs', status: 'modified' }], candidateRisk: 'D', jobs: jobsFor('D'),
    labels: [{ name: ATTESTATION_LABEL, created_at: '2026-12-01T09:00:00Z' }] }));
  assert.match(fails(stale), /attestation_required/, 'label anterior ao último push não vale');
  const other = evaluate(facts({ files: [{ filename: 'scripts/ci/risk-policy.mjs', status: 'modified' }], candidateRisk: 'D', jobs: jobsFor('D'),
    labels: [{ name: 'approved', created_at: '2026-12-01T11:00:00Z' }] }));
  assert.match(fails(other), /attestation_required/);
});

test('15: o workflow confiável não executa código do candidato nem pede escrita além de status', () => {
  const wf = fs.readFileSync('.github/workflows/trust.yml', 'utf8');
  assert.match(wf, /workflow_run:\s*\n\s*workflows: \[Arandu CI\]/);
  assert.match(wf, /ref: \$\{\{ github\.sha \}\}/, 'checkout da revisão do workflow confiável');
  for (const ref of wf.matchAll(/^\s*ref: (.+)$/gm)) assert.doesNotMatch(ref[1], /head|merge/i, 'nunca faz checkout do head do candidato');
  assert.equal([...wf.matchAll(/uses: actions\/checkout/g)].length, 1);
  assert.doesNotMatch(wf, /npm (?:ci|install|run)|npx |yarn|pnpm/, 'não instala nem roda scripts do pacote');
  assert.doesNotMatch(wf, /secrets\./, 'sem segredo neste estágio');
  const perms = wf.slice(wf.indexOf('permissions:'), wf.indexOf('concurrency:'));
  assert.deepEqual(perms.trim().split('\n').slice(1).map((l) => l.trim()).sort(), ['actions: read', 'contents: read', 'issues: read', 'pull-requests: read', 'statuses: write']);
  for (const file of fs.readdirSync('.github/workflows')) {
    const src = fs.readFileSync(`.github/workflows/${file}`, 'utf8');
    assert.doesNotMatch(src, /pull_request_target\s*:/, `${file}: pull_request_target proibido`);
    for (const use of src.matchAll(/^\s*(?:-\s*)?uses: (\S+)/gm)) if (!use[1].startsWith('./')) assert.match(use[1], /@[a-f0-9]{40}$/, `${file}: ${use[1]} sem SHA fixo`);
  }
});

test('deriva: jobs exigidos pelo verificador existem com esses nomes nos workflows', () => {
  const ci = fs.readFileSync('.github/workflows/ci.yml', 'utf8');
  const full = fs.readFileSync('.github/workflows/ci-full.yml', 'utf8');
  const browser = fs.readFileSync('.github/workflows/ci-browser.yml', 'utf8');
  const jobsOf = (src) => [...src.matchAll(/^ {2}([a-z][\w-]*):\s*$/gm)].map((m) => m[1]);
  const top = jobsOf(ci), inner = jobsOf(full);
  assert.ok(jobsOf(browser).includes('browser'));
  const matrix = full.slice(full.indexOf('  presentation:'), full.indexOf('\n  deploy-boundaries:')).match(/part: \[([^\]]+)\]/)[1].split(',').map((p) => p.trim());
  const derived = new Set(top.filter((j) => !['full', 'integration'].includes(j)));
  for (const job of inner) {
    if (job === 'presentation') for (const part of matrix) derived.add(`full / presentation (${part})`);
    else if (/uses: \.\/\.github\/workflows\/ci-browser\.yml/.test(full.split(new RegExp(`^  ${job}:`, 'm'))[1].split(/^  [a-z][\w-]*:/m)[0])) derived.add(`full / ${job} / browser`);
    else derived.add(`full / ${job}`);
  }
  derived.add('integration / demo-integration');
  for (const risk of ['A', 'B', 'C', 'D']) for (const name of EXPECTED_JOBS[risk]) assert.ok(derived.has(name), `${risk}: ${name} não existe nos workflows`);
  for (const context of ['database', 'deploy-boundaries', 'validate', 'presentation']) for (const risk of ['A', 'B', 'C', 'D']) assert.ok(EXPECTED_JOBS[risk].includes(context), `${risk} sem ${context}`);
});


test('evidência e aprovação ficam vinculadas à execução e ao commit', () => {
  const critical = { files: [{ filename: 'package.json', status: 'modified' }], candidateRisk: 'D', jobs: jobsFor('D') };
  for (const reviews of [[], [{ author_id: 1, state: 'APPROVED', commit_id: SHA }], [{ author_id: 199529264, state: 'APPROVED', commit_id: 'b'.repeat(40) }], [{ author_id: 199529264, state: 'DISMISSED', commit_id: SHA }]]) {
    assert.match(fails(evaluate(facts({ ...critical, reviews }))), /attestation_required/);
  }
  assert.match(fails(evaluate(facts({ latest_run_attempt: 2 }))), /run_not_latest/);
  assert.match(fails(evaluate(facts({ jobs: jobsFor('B').map(j => ({ ...j, run_attempt: 2 })) }))), /job_wrong_attempt/);
  assert.match(fails(evaluate(facts({ policy_sha: 'b'.repeat(40) }))), /policy_base_mismatch/);
  assert.equal(evaluate(facts()).auto_merge_eligible, false);
});


test('tentativa anterior do mesmo run e SHA pode ser herdada em rerun parcial', () => {
  const current = facts();
  const inherited = evaluate(facts({run:{...current.run,run_attempt:2}, latest_run_attempt:2}));
  assert.equal(inherited.ok, true, fails(inherited));
  const foreign = evaluate(facts({jobs:jobsFor('B').map((j,i)=>i ? j : {...j,run_id:10})}));
  assert.match(fails(foreign), /job_wrong_attempt/);
});
