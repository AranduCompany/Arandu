#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { playwrightImageProblems } from './sync-playwright-image.mjs';

const root = process.cwd();
const problems = [];

const requiredFiles = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  '.github/CODEOWNERS',
  '.github/pull_request_template.md',
  '.github/dependabot.yml',
  '.github/workflows/ci.yml',
  'docs/OPERATIONS_INDEX.md',
  'docs/BRANCH_PROTECTION.md',
  'docs/REPOSITORY_HYGIENE.md',
  'docs/VERSIONING.md',
  'ops/release-evidence.json',
  'package.json',
  'package-lock.json'
];

function exists(relativePath) {
  return fs.existsSync(path.join(root, relativePath));
}

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function readJson(relativePath) {
  return JSON.parse(read(relativePath));
}

for (const file of requiredFiles) {
  if (!exists(file)) problems.push(`${file}: arquivo obrigatório ausente.`);
}

// Imagem Playwright × lockfile: a mensagem nomeia arquivos, versões e o comando de correção.
if (exists('package-lock.json')) problems.push(...playwrightImageProblems(root));

if (exists('package.json') && exists('package-lock.json')) {
  const packageJson = readJson('package.json');
  const packageLock = readJson('package-lock.json');
  const manifestVersion = String(packageJson.version || '');
  const lockVersion = String(packageLock.version || '');
  const rootLockVersion = String(packageLock.packages?.['']?.version || '');

  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifestVersion)) {
    problems.push('package.json: version não segue SemVer.');
  }
  if (manifestVersion !== lockVersion || manifestVersion !== rootLockVersion) {
    problems.push('package.json e package-lock.json possuem versões divergentes.');
  }
  if (!packageJson.scripts?.['check:governance']) {
    problems.push('package.json: script check:governance ausente.');
  }
  if (!String((packageJson.scripts?.['check:all'] === 'node scripts/ci/run-checks.mjs check:all:serial' ? packageJson.scripts?.['check:all:serial'] : packageJson.scripts?.['check:all']) || '').includes('check:governance')) {
    problems.push('package.json: check:all não executa check:governance.');
  }
  // Hierarquia sem ciclo: check:all agrega; nenhum check agregado chama check:all
  // de volta (direta ou indiretamente por outro script npm).
  const scripts = packageJson.scripts || {};
  const invoked = (name) => [...String(scripts[name] || '').matchAll(/npm run ([\w:-]+)/g)].map((match) => match[1]);
  const reachesAll = (name, seen = new Set()) => {
    if (seen.has(name)) return false;
    seen.add(name);
    return invoked(name).some((child) => child === 'check:all' || child === 'check:all:serial' || reachesAll(child, seen));
  };
  // check:all delega a cadeia a check:all:serial (execução paralela).
  for (const child of invoked(scripts['check:all'] === 'node scripts/ci/run-checks.mjs check:all:serial' ? 'check:all:serial' : 'check:all')) {
    if (reachesAll(child)) problems.push(`package.json: ${child} chama check:all de volta (recursão).`);
  }
  if (!packageJson.scripts?.['audit:ci']) {
    problems.push('package.json: script audit:ci ausente.');
  }
}

if (exists('README.md')) {
  const readme = read('README.md');
  const requiredSections = [
    '## Estado operacional',
    '## Validação local',
    '## Governança do repositório',
    '## Critério de lançamento'
  ];
  for (const section of requiredSections) {
    if (!readme.includes(section)) problems.push(`README.md: seção obrigatória ausente: ${section}.`);
  }
  if (readme.includes('Os Sprints 1 a 5 estão implementados no código')) {
    problems.push('README.md: resumo histórico desatualizado voltou a ser publicado.');
  }
  if (!readme.includes('ops/release-evidence.json')) {
    problems.push('README.md: fonte oficial dos gates não está referenciada.');
  }
}

if (exists('.github/workflows/ci.yml')) {
  const ci = read('.github/workflows/ci.yml');
  if (!/permissions:\s*\n\s+contents:\s*read/.test(ci)) {
    problems.push('.github/workflows/ci.yml: permissões mínimas contents: read ausentes.');
  }
  if (!ci.includes('npm run audit:ci')) {
    problems.push('.github/workflows/ci.yml: auditoria de dependências não é executada.');
  }
  if (!ci.includes('npm run check:all')) {
    problems.push('.github/workflows/ci.yml: suíte completa não é executada.');
  }
  if (!ci.includes('persist-credentials: false')) {
    problems.push('.github/workflows/ci.yml: checkout mantém credenciais sem necessidade.');
  }
  // Otimizar minutos não pode encolher a cobertura final: os dois jobs com
  // navegador instalam os três motores e as duas configs têm os cinco projetos.
  for (const job of ['validate', 'presentation', 'database', 'deploy-boundaries']) {
    if (!new RegExp(`^  ${job}:`, 'm').test(ci)) problems.push(`.github/workflows/ci.yml: job ${job} ausente.`);
  }
  // Evaluate each browser job: setup must run on cache hit and on cache miss.
  for (const job of ['validate', 'validate-firefox', 'validate-webkit', 'validate-safari', 'presentation']) {
    let section = read('.github/workflows/ci-full.yml').split(new RegExp(`^  ${job}:`, 'm'))[1]?.split(/^  [a-z][\w-]*:/m)[0] || '';
    if (job !== 'presentation') {
      const group={'validate':'chromium','validate-firefox':'firefox','validate-webkit':'webkit','validate-safari':'safari'}[job];
      if(!section.includes('uses: ./.github/workflows/ci-browser.yml')||!section.includes('needs: validate-source')||!section.includes('browser_group: '+group))problems.push(`.github/workflows/ci-full.yml: ${job} perdeu o grupo ou preflight obrigatório.`);
      section=exists('.github/workflows/ci-browser.yml')?read('.github/workflows/ci-browser.yml').split(/^  browser:/m)[1]||'':'';
    }
    const steps = section.split(/      - name:/).slice(1);
    const binarySteps = steps.filter((step) => (job==='presentation'?/run: npx playwright install \$\(node --input-type=module -e "import \{browserEngines\} from '\.\/scripts\/ci-browser-groups\.mjs'; console\.log\(browserEngines\(process\.env\.ARANDU_BROWSER_GROUP\)\.join\(' '\)\)"\)/:/run: npx playwright install \$BROWSER_ENGINES/).test(step));
    const depsSteps = steps.filter((step) => (job==='presentation'?/(?:run: |run: \|\n(?:\s+.*\n)*?\s+)npx playwright install-deps \$\(node --input-type=module -e "import \{browserEngines\} from '\.\/scripts\/ci-browser-groups\.mjs'; console\.log\(browserEngines\(process\.env\.ARANDU_BROWSER_GROUP\)\.join\(' '\)\)"\)/:/(?:run: |run: \|\n(?:\s+.*\n)*?\s+)npx playwright install-deps \$BROWSER_ENGINES/).test(step));
    // Job de navegador com imagem oficial do Playwright: as dependências vêm da imagem,
    // que deve ser a versão do lockfile e estar fixada por digest (sem apt por job).
    const pinned = /container:\s*\n\s+image: mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-noble@sha256:[a-f0-9]{64}/.exec(section);
    // Imagem fixada: tag, digest e guarda são conferidos por playwrightImageProblems, com a correção no erro.
    if (pinned) continue;
    if (!binarySteps.length || !depsSteps.length) {
      const file = job === 'presentation' ? 'ci-full.yml' : 'ci-browser.yml';
      problems.push(`.github/workflows/${file}: ${job} sem imagem oficial fixada por digest e sem instalação de dependências e motores exigidos (docs/CI_PLAYWRIGHT_IMAGE.md).`);
    }
    for (const step of new Set([...binarySteps, ...depsSteps])) {
      if (/\n\s+if:|continue-on-error: true/.test(step)) {
        problems.push(`.github/workflows/ci.yml: instalação de ${job} deve ser incondicional e bloquear em falha.`);
      }
    }
  }
  // Apresentação em partes por motor: a união das partes precisa ser os cinco
  // projetos e os três motores (scripts/ci-browser-groups.mjs).
  {
    const presentation = read('.github/workflows/ci-full.yml').split(/^  presentation:/m)[1]?.split(/^  [a-z][\w-]*:/m)[0] || '';
    if (!/part: \[webkit, chromium_firefox\]/.test(presentation) || !/ARANDU_BROWSER_GROUP: presentation_\$\{\{ matrix\.part \}\}/.test(presentation)) problems.push('.github/workflows/ci-full.yml: presentation perdeu as partes por motor.');
  }
  if (/\|\|\s*true/.test(ci)) problems.push('.github/workflows/ci.yml: `|| true` mascara falha.');
  for (const config of ['playwright.config.js', 'playwright.presentation.config.js']) {
    const projects = exists(config) ? read(config) : '';
    for (const name of ['chromium-desktop', 'firefox-desktop', 'webkit-desktop', 'mobile-chrome', 'mobile-safari']) {
      if (!projects.includes(`name: '${name}'`)) problems.push(`${config}: projeto ${name} ausente.`);
    }
  }
}

if (exists('.github/CODEOWNERS')) {
  const codeowners = read('.github/CODEOWNERS');
  if (!codeowners.includes('@lucasweber1202')) {
    problems.push('.github/CODEOWNERS: proprietário principal ausente.');
  }
}

if (exists('.github/dependabot.yml')) {
  const dependabot = read('.github/dependabot.yml');
  if (!dependabot.includes('package-ecosystem: "npm"')) {
    problems.push('.github/dependabot.yml: ecossistema npm ausente.');
  }
  if (!dependabot.includes('package-ecosystem: "github-actions"')) {
    problems.push('.github/dependabot.yml: ecossistema GitHub Actions ausente.');
  }
  // Cada ecossistema abre PR contra main, a única branch longa de produto
  // (06/10/2026); PR contra a pilot congelada nunca chegaria ao produto.
  const ecosystems = dependabot.split(/^  - package-ecosystem:/m).slice(1);
  for (const block of ecosystems) {
    const name = block.split('\n')[0].trim();
    if (!/^    target-branch: "main"$/m.test(block)) {
      problems.push(`.github/dependabot.yml: ${name} sem target-branch "main" (única branch de produto).`);
    }
  }
}

if (exists('ops/release-evidence.json')) {
  const evidence = readJson('ops/release-evidence.json');
  const gates = evidence.gates && typeof evidence.gates === 'object' ? evidence.gates : {};
  if (Object.keys(gates).length !== 13) {
    problems.push(`ops/release-evidence.json: esperados 13 gates, encontrados ${Object.keys(gates).length}.`);
  }
}

// Merge só com os quatro gates verdes no HEAD exato (incidente da #118).
if (exists('.github/pull_request_template.md')) {
  const template = read('.github/pull_request_template.md');
  for (const required of ['npm run merge:gates', 'HEAD exato', 'database', 'deploy-boundaries', 'validate', 'presentation']) {
    if (!template.includes(required)) problems.push(`.github/pull_request_template.md: regra de merge sem "${required}".`);
  }
}
if (exists('CONTRIBUTING.md') && !read('CONTRIBUTING.md').includes('npm run merge:gates')) problems.push('CONTRIBUTING.md: regra de merge no HEAD exato ausente.');

console.log('Arandu Governance Check');
console.log(`Arquivos obrigatórios: ${requiredFiles.length}`);
console.log(`Problemas: ${problems.length}`);
for (const problem of problems) console.error(`- ${problem}`);
if (problems.length) process.exit(1);
