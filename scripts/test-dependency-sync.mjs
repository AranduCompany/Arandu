// Regressão dos incidentes das PRs #414 (Playwright 1.65.2 sem imagem sincronizada) e
// #415 (setup-node SHA fora da allowlist), e das defesas de fail-fast e fail-closed.
// Fixtures temporárias; sem rede (o digest real é lido pelo --apply, não aqui).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { applyPlaywrightImage, playwrightImageProblems, FIX_COMMAND } from './sync-playwright-image.mjs';
import { expandScript } from './ci/run-checks.mjs';

const repo = process.cwd();
const OLD_DIGEST = '1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579';
const NEW_DIGEST = 'd25b33f3d4d72b7cdc149823ebe8ced8df5d9cd2ceb543cfc92e1bfac071d2e5';
const SETUP_NODE_NEW = '8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce';
const SETUP_NODE_APPROVED = '949feb2413d6458794dcd2491c4babbbce0c15c1';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arandu-dependency-sync-'));
const write = (root, relative, text) => {
  fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  fs.writeFileSync(path.join(root, relative), text);
};
const runScript = (root, script, args = []) => spawnSync(process.execPath, [path.join(repo, script), ...args], { cwd: root, encoding: 'utf8' });

// Forma do workflow real: container.image e a guarda PLAYWRIGHT_IMAGE_VERSION.
const workflow = (version, digest) => `jobs:
  browser:
    container:
      image: mcr.microsoft.com/playwright:v${version}-noble@sha256:${digest}
    env:
      PLAYWRIGHT_IMAGE_VERSION: '${version}'
`;

try {
  // ── #414: lockfile em 1.65.2, workflows e nota ainda em 1.65.1 ──
  const pr414 = path.join(tmp, 'pr414');
  write(pr414, 'package-lock.json', JSON.stringify({ packages: { 'node_modules/@playwright/test': { version: '1.65.2' } } }));
  write(pr414, '.github/workflows/ci-browser.yml', workflow('1.65.1', OLD_DIGEST));
  write(pr414, '.github/workflows/ci-full.yml', workflow('1.65.1', OLD_DIGEST));
  write(pr414, 'docs/CI_PLAYWRIGHT_IMAGE.md', 'O digest foi lido do registro para a tag `v1.65.1-noble`.\n');

  const problems = playwrightImageProblems(pr414);
  assert.ok(problems.some((p) => p.startsWith('.github/workflows/ci-browser.yml: imagem') && p.includes('diverge de @playwright/test 1.65.2')), problems.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('.github/workflows/ci-full.yml: imagem') && p.includes('diverge de @playwright/test 1.65.2')), problems.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('.github/workflows/ci-browser.yml: PLAYWRIGHT_IMAGE_VERSION')), problems.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('docs/CI_PLAYWRIGHT_IMAGE.md: tag `v1.65.1-noble`')), problems.join('\n'));
  for (const problem of problems) assert.ok(problem.includes(FIX_COMMAND), `sem correção explícita: ${problem}`);
  // A mensagem antiga, que mentia sobre "instalar dependências" em ci.yml, não volta.
  assert.ok(!problems.some((p) => /precisa instalar dependências|ci\.yml: validate/.test(p)), 'mensagem enganosa de governança voltou');

  const cli = runScript(pr414, 'scripts/sync-playwright-image.mjs', ['--check']);
  assert.equal(cli.status, 1, 'o --check precisa reprovar a divergência');
  assert.ok(cli.stderr.includes(FIX_COMMAND), cli.stderr);

  // Correção: aplica digest e guarda; a segunda execução é idempotente.
  assert.deepEqual(applyPlaywrightImage(pr414, { version: '1.65.2', digest: NEW_DIGEST }), [
    '.github/workflows/ci-browser.yml', '.github/workflows/ci-full.yml', 'docs/CI_PLAYWRIGHT_IMAGE.md',
  ]);
  assert.deepEqual(playwrightImageProblems(pr414), []);
  assert.ok(fs.readFileSync(path.join(pr414, '.github/workflows/ci-full.yml'), 'utf8').includes(`v1.65.2-noble@sha256:${NEW_DIGEST}`));
  assert.deepEqual(applyPlaywrightImage(pr414, { version: '1.65.2', digest: NEW_DIGEST }), []);
  assert.throws(() => applyPlaywrightImage(pr414, { version: '1.65.2', digest: 'abc' }), /digest inválido/);
  assert.throws(() => applyPlaywrightImage(pr414, { version: 'latest', digest: NEW_DIGEST }), /versão inválida/);

  // ── #415: SHA do setup-node fora da allowlist ──
  const pkg = { engines: { node: '24.x' }, scripts: { 'sbom:ci': 'node scripts/create-sbom.mjs', 'check:all': 'npm run check:supply-chain' } };
  const pr415 = path.join(tmp, 'pr415');
  write(pr415, 'package.json', JSON.stringify(pkg));
  write(pr415, '.nvmrc', '24\n');
  write(pr415, 'package-lock.json', '{}');
  const ciWithSha = (sha) => `permissions:\n  contents: read\njobs:\n  validate:\n    steps:\n      - uses: actions/setup-node@${sha} # v7.2.0\n`;
  write(pr415, '.github/approved-actions.json', JSON.stringify({ actions: { 'actions/setup-node': { [SETUP_NODE_APPROVED]: 'v7.1.0' } } }));
  write(pr415, '.github/workflows/ci.yml', ciWithSha(SETUP_NODE_NEW));
  const refused = runScript(pr415, 'scripts/check-supply-chain.mjs');
  assert.equal(refused.status, 1, 'SHA fora da allowlist precisa reprovar');
  assert.ok(refused.stderr.includes(`actions/setup-node@${SETUP_NODE_NEW} não é um SHA aprovado`), refused.stderr);
  assert.ok(refused.stderr.includes('.github/workflows/ci.yml:6:'), 'a mensagem precisa apontar arquivo e linha');
  assert.ok(refused.stderr.includes('docs/CI_DEPENDENCY_SYNC.md'), 'a mensagem precisa apontar o procedimento');
  // Após a entrada revisada na allowlist, o mesmo uso passa.
  write(pr415, '.github/approved-actions.json', JSON.stringify({ actions: { 'actions/setup-node': { [SETUP_NODE_APPROVED]: 'v7.1.0', [SETUP_NODE_NEW]: 'v7.2.0' } } }));
  assert.equal(runScript(pr415, 'scripts/check-supply-chain.mjs').status, 0, 'SHA aprovado na allowlist deve passar');

  // ── Repositório real: a entrega precisa estar consistente ──
  assert.deepEqual(playwrightImageProblems(repo), [], 'imagem Playwright dessincronizada no repositório');
  assert.equal(runScript(repo, 'scripts/check-supply-chain.mjs').status, 0, 'supply chain do repositório reprovada');
  assert.equal(runScript(repo, 'scripts/check-governance.mjs').status, 0, 'governança do repositório reprovada');

  // ── Fail-fast: o gate fica no classify, antes de full, integration, fast e backend ──
  const ci = fs.readFileSync(path.join(repo, '.github/workflows/ci.yml'), 'utf8');
  const jobSection = (name) => ci.split(new RegExp(`^  ${name}:`, 'm'))[1]?.split(/^  [a-z][\w-]*:/m)[0] ?? '';
  const classify = jobSection('classify');
  const preflightAt = classify.indexOf('node scripts/ci/dependency-preflight.mjs');
  assert.ok(preflightAt > 0 && preflightAt < classify.indexOf('id: policy'), 'preflight precisa rodar no classify, antes da classificação');
  assert.doesNotMatch(classify, /continue-on-error/, 'o gate do classify não pode ser opcional');
  for (const job of ['fast', 'backend', 'full', 'integration']) {
    assert.match(jobSection(job), /needs: classify/, `${job} precisa depender de classify (o gate o protege)`);
  }
  assert.ok(fs.existsSync(path.join(repo, 'scripts/ci/dependency-preflight.mjs')), 'gate do classify ausente');
  const preflight = spawnSync(process.execPath, ['scripts/ci/dependency-preflight.mjs'], { cwd: repo, encoding: 'utf8' });
  assert.equal(preflight.status, 0, preflight.stdout + preflight.stderr);

  // ── Fail-closed: agregadores reprovam quando classify não termina em success ──
  for (const job of ['database', 'deploy-boundaries', 'validate', 'presentation']) {
    const section = jobSection(job);
    assert.match(section, /if: \$\{\{ always\(\) \}\}/, `${job} precisa rodar sempre para falhar fechado`);
    assert.match(section, /scripts\/ci\/check-result\.mjs/, `${job} precisa verificar resultados`);
  }
  const verdict = (classifyResult) => spawnSync(process.execPath, ['scripts/ci/check-result.mjs'], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      CLASSIFY_RESULT: classifyResult,
      RISK: 'D',
      DEEP: 'true',
      ANALYZED_SHA: 'a'.repeat(40),
      GITHUB_SHA: 'a'.repeat(40),
      FAST_RESULT: 'skipped',
      BACKEND_RESULT: 'skipped',
      FULL_RESULT: 'skipped',
      DEMO_RESULT: 'skipped',
    },
  });
  assert.notEqual(verdict('failure').status, 0, 'classify reprovado não pode passar no agregador');
  assert.match(verdict('failure').stderr, /Classification failed/);
  assert.notEqual(verdict('skipped').status, 0, 'classify pulado não pode passar no agregador');

  // ── Duplicatas: a cadeia de check:all não repete comandos (a cobertura é a mesma) ──
  const scripts = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).scripts;
  const leaves = expandScript(scripts, 'check:all:serial');
  const counts = new Map();
  for (const leaf of leaves) counts.set(leaf, (counts.get(leaf) || 0) + 1);
  const duplicated = [...counts].filter(([, n]) => n > 1).map(([leaf]) => leaf);
  assert.deepEqual(duplicated, [], `check:all:serial repete: ${duplicated.join(', ')}`);
  assert.equal(counts.get('node scripts/test-email-outbox.mjs'), 1, 'test-email-outbox deve continuar coberto uma vez (via check:platform)');

  console.log('Dependency sync: Playwright image × lockfile (#414), Actions allowlist (#415), fail-fast no classify, fail-closed nos agregadores e cadeia check:all sem duplicatas PASS.');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
