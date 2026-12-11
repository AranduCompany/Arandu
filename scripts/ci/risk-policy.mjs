import path from 'node:path';
import { PRODUCT_E2E } from '../e2e-suites.mjs';
// Política fechada de CI proporcional ao risco (v6.2).
//
// A — apresentação simples: estática, build e smoke de superfície.
// B — frontend e lógica pura VERIFICADA: build, contratos, testes puros e E2E
//     Chromium desktop/mobile das jornadas alcançadas pelo grafo de imports.
// C — backend não crítico (API/domínio): caminho B ampliado a todas as suítes
//     Chromium + PostgreSQL real (schema, RLS, rollback, transações). Sem
//     Recovery real, Firefox/WebKit integrais e Demo Integration.
// D — crítico: Auth, sessão, permissões, RLS, Storage, Recovery, migrations,
//     integridade econômica, deploy, workflows/CI, governança e QUALQUER
//     caminho desconhecido. Matriz integral + Demo Integration efêmera.
//     Markdown fora de .github/ e docs/rollback/ não é executado e é A.
// A classe mais alta prevalece. Renomes avaliam origem e destino; remoções
// contam. Pureza é verificada no conteúdo do candidato, não presumida pelo nome.
const rank = { A: 0, B: 1, C: 2, D: 3 };

export const PATHS = Object.freeze({ A: 'fast', B: 'fast', C: 'backend', D: 'full' });
export const REQUIRED = Object.freeze({
  A: ['static-build', 'targeted-browser'],
  B: ['static-build', 'pure-tests', 'targeted-browser'],
  C: ['static-build', 'pure-tests', 'targeted-browser', 'database'],
  D: ['static-build', 'database', 'recovery', 'deploy-boundaries', 'validate', 'presentation', 'demo-integration'],
});

// Termos críticos no caminho sempre vencem qualquer allowlist.
const CRITICAL = /(?:auth|session|cookie|permission|rls|recovery|restore|backup|storage|deploy|migration|rollback|economics|product-terms|policy|security|threat|secret|sso|supabase|release|cutover|production|runbook|governance|ruleset|branch[-_]protection|vercel|incident|merge-gate|data-classification|retention)/i;
const CRITICAL_PREFIX = /^(?:\.github\/|scripts\/ci\/|scripts\/ci-demo\/|docs\/rollback\/|supabase\/)/;
const CRITICAL_FILE = /^(?:package(?:-lock)?\.json|\.npmrc|vercel\.json|vite\.config\.[cm]?js|playwright(?:\.[a-z]+)?\.config\.js|CLAUDE\.md|AGENTS\.md|CONTRIBUTING\.md|SECURITY\.md)$/;
const SQL = /\.sql$/i;
const MARKDOWN_DOC = /^(?!\.github\/|docs\/rollback\/)[A-Za-z0-9_./-]+\.md$/;

// Módulos de lib/finance cuja função é organizar/apresentar estados já
// autorizados. Só ficam em B se o conteúdo do candidato passar em isPureModule.
export const PURE_MODULES = Object.freeze(new Set([
  'lib/finance/negotiation-next-step.mjs',
  'lib/finance/negotiation-board.mjs',
  'lib/finance/central-signals.mjs',
  'lib/finance/format.mjs',
  'lib/finance/presentation.mjs',
  'lib/finance/command-center.mjs',
  'lib/finance/navigation.mjs',
]));
export const PRESENTER = /^lib\/finance\/[a-z0-9-]+-presenter\.mjs$/;

// Documentação funcional/explicativa (A). Normativos, CI, release, Recovery,
// Production, segurança e governança não estão aqui e caem em D.
const FUNCTIONAL_DOCS = new Set([
  'FINANCIAL_NEGOTIATION_BOARD', 'FINANCIAL_NEGOTIATION_CONTINUITY_V2', 'FINANCIAL_CENTRAL_360_SIGNALS',
  'FINANCIAL_CRM_WORKSPACE_UI', 'FINANCIAL_CRM_V1', 'FINANCIAL_COVENANTS', 'FINANCIAL_FEE_INTELLIGENCE',
  'FINANCIAL_GRAPH', 'FINANCIAL_IMPLEMENTATION', 'FINANCIAL_OPPORTUNITY_ENGINE', 'FINANCIAL_PROVIDER_PERFORMANCE',
  'FINANCIAL_PROVIDER_QUALIFICATION', 'FINANCIAL_SPEND_INTELLIGENCE', 'FINANCIAL_VALUE_INTELLIGENCE_EXECUTIVE',
  'FINANCIAL_VALUE_REALIZATION', 'FINANCIAL_PROCUREMENT_PRODUCT', 'FINANCIAL_DOCUMENT_INTELLIGENCE',
  'FINANCIAL_UI_ARCHITECTURE', 'FINANCIAL_DEMO_EXPERIENCE', 'EXTERNAL_FINANCIAL_PROPOSALS_V37',
  'FINANCIAL_INSTITUTIONAL_DECLINE_V2', 'FINANCIAL_PASSPORT_ENTITIES', 'FINANCIAL_EMAIL_TEMPLATES',
  'PUBLIC_TOUR', 'DEMO_WORK_OS_V3', 'DEMO_WORK_OS_V3_REVIEW', 'DEMO_WORKSPACE_V2_REVIEW',
]);
const FUNCTIONAL_DOC = /^docs\/(?:(?:guides|help)\/[a-z0-9-]+\.md|integration\/[A-Z0-9_]+\.md|claude-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.md)$/;

// Conteúdo proibido num módulo puro: rede, ambiente, DOM, armazenamento,
// escrita, avaliação dinâmica. Import só relativo e dentro de lib/finance.
const IMPURE_TOKENS = /\b(?:global|Function|Reflect|Proxy|WebAssembly)\b|\bfetch\s*\(|\bprocess\b|\bglobalThis\b|\bwindow\b|\bdocument\.|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|\beval\s*\(|\bnew\s+Function\b|\bimport\s*\(|\brequire\s*\(|supabase|\.rpc\s*\(|\.insert\s*\(|\.upsert\s*\(|\.from\s*\(\s*['"`]/;
const IMPORT_SPEC = /(?:\bfrom\s+|^\s*import\s+|\bexport\s+\*\s+from\s+)['"]([^'"]+)['"]/gm;

// The lightweight scanner is deliberately fail-closed for syntax it cannot
// tokenize reliably (comments around import/from, adjacent quoted specifiers,
// import.meta and side-effect imports). It is not a general JavaScript parser.
const AMBIGUOUS_MODULE_SYNTAX = /\bimport\s*(?:\/|\.|\()|\bfrom(?=['"`\/])|(?:^|[;}]|\n)\s*import\s*['"]/;
export function isPureModule(source) {
  if (typeof source !== 'string') return false;
  if (IMPURE_TOKENS.test(source) || AMBIGUOUS_MODULE_SYNTAX.test(source)) return false;
  for (const [, spec] of source.matchAll(IMPORT_SPEC)) {
    if (!/^\.\/[a-z0-9-]+\.mjs$/.test(spec)) return false;
    if (CRITICAL.test(spec)) return false;
  }
  return true;
}

// Follow every statically recognized relative import/re-export. A missing,
// critical or impure transitive module prevents pure-path classification.
export function isPureDependencyClosure(file, readSource) {
  const seen = new Set();
  function visit(name) {
    if (seen.has(name)) return true;
    if (!/^lib\/finance\/[a-z0-9-]+\.mjs$/.test(name) || CRITICAL.test(name)) return false;
    seen.add(name);
    const source = readSource(name);
    if (!isPureModule(source)) return false;
    for (const [, spec] of source.matchAll(IMPORT_SPEC)) {
      if (!spec.startsWith('./') || !visit(path.posix.normalize(path.posix.join(path.posix.dirname(name), spec)))) return false;
    }
    return true;
  }
  return visit(file);
}

// Teste de lógica pura: só asserções, leitura de arquivo e módulos de
// lib/finance não críticos. Processos, rede, ambiente e escrita ficam fora.
const TEST_IMPURE = /child_process|\bspawn|\bexec(?:File)?(?:Sync)?\s*\(|writeFile|appendFile|\brmSync|\bunlink|mkdir|\bfetch\s*\(|process\.env|node:(?:net|http|https|dns|worker_threads|child_process)|supabase|playwright/;
const ALLOWED_TEST_IMPORT = /^(?:node:assert(?:\/strict)?|node:test|node:fs|\.\.\/lib\/finance\/[a-z0-9-]+\.mjs)$/;
export function isPureTest(source) {
  if (typeof source !== 'string' || TEST_IMPURE.test(source) || AMBIGUOUS_MODULE_SYNTAX.test(source)) return false;
  let libImports = 0;
  for (const [, spec] of source.matchAll(IMPORT_SPEC)) {
    if (!ALLOWED_TEST_IMPORT.test(spec) || CRITICAL.test(spec)) return false;
    if (spec.startsWith('../lib/')) libImports++;
  }
  const fsImport = source.match(/import\s*\{([^}]*)\}\s*from\s*['"]node:fs['"]/);
  if (/from\s*['"]node:fs['"]/.test(source) && (!fsImport || fsImport[1].split(',').some((n) => !/^\s*(?:readFileSync|existsSync)?\s*$/.test(n)))) return false;
  return libImports > 0;
}

// Package scripts remain critical except a strictly additive registration of
// new, independently classified test files. No existing command can change,
// disappear, move, or acquire shell syntax. The fast path runs check:finance.
export function isAdditiveTestRegistration(before, after, changes) {
  try {
    const base = JSON.parse(before), candidate = JSON.parse(after);
    const old = base.scripts?.['check:finance'], next = candidate.scripts?.['check:finance'];
    if (typeof old !== 'string' || typeof next !== 'string' || old === next) return false;
    delete base.scripts['check:finance']; delete candidate.scripts['check:finance'];
    const stable = v => Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
    if (JSON.stringify(stable(base)) !== JSON.stringify(stable(candidate))) return false;
    const oldCommands = old.split(' && '), newCommands = next.split(' && ');
    let index = 0, added = 0;
    const newFiles = new Set(changes.filter(c => c.status === 'added').map(c => c.filename));
    const seen = new Set(oldCommands);
    for (const command of newCommands) {
      if (command === oldCommands[index]) { index++; continue; }
      const match = /^node (scripts\/test-[a-z0-9-]+\.mjs)$/.exec(command);
      if (!match || !newFiles.has(match[1]) || seen.has(command)) return false;
      seen.add(command); added++;
    }
    return added > 0 && index === oldCommands.length;
  } catch { return false; }
}

// Only new implementation inventory rows, not edits to existing maturity
// claims or normative sections. All unfamiliar formats remain critical.
export function isAppendOnlyImplementationRecord(before, after) {
  if (typeof before !== 'string' || typeof after !== 'string' || !after.startsWith(before)) return false;
  const lines = after.slice(before.length).trim().split('\n');
  if (lines.length < 4 || lines.length > 24 || !/^## [^<>\n]{1,160}\(M1[^<>\n]*\)$/.test(lines[0])) return false;
  const rest = lines.slice(1).filter(Boolean);
  if (rest[0] !== '| Capability | Estado | Evidência local | Limites |' || rest[1] !== '|---|---|---|---|') return false;
  const rows = rest.slice(2);
  return rows.length > 0 && rows.every(row => {
    const cells = row.split('|');
    return cells.length === 6 && cells[0] === '' && cells[5] === '' && cells.slice(1, 5).every(c => c.trim() && c.length < 2000 && !/[<>\\]/.test(c.replaceAll('<facility>', ''))) && /^\s*M1\b/.test(cells[2]) && !/\bM[3-6]\b/.test(cells[2]);
  });
}

// New unit/interface tests are run by the existing full fast-path check. Resolve
// every static import, including transitively; unknown, dynamic and sensitive
// dependencies do not receive a reduced class merely because of their path.
export function testDependencyRisk(file, readSource) {
  const seen = new Set(); let hasTarget = false;
  function visit(name, test = false) {
    if (seen.has(name)) return true;
    seen.add(name);
    if (CRITICAL.test(name) || !/^(?:tests\/unit\/[a-z0-9-]+\/[a-z0-9-]+\.test\.mjs|scripts\/test-[a-z0-9-]+\.mjs|finance\/src\/[a-z0-9\/-]+\.js|lib\/finance\/[a-z0-9-]+\.mjs)$/.test(name)) return false;
    const raw = readSource(name);
    if (name.startsWith('lib/finance/') && !isPureModule(raw)) return false;
    // `await import('./literal.mjs')` with a string literal is resolved like a
    // static import (same allowlist and closure); any other import() stays
    // unverifiable and fails closed below.
    const dynamic = typeof raw === 'string' ? [...raw.matchAll(/\bimport\s*\(\s*(['"])(\.{1,2}\/[A-Za-z0-9_./-]+\.mjs)\1\s*\)/g)].map((m) => m[2]) : [];
    const src = typeof raw === 'string' ? raw.replace(/\bimport\s*\(\s*(['"])\.{1,2}\/[A-Za-z0-9_./-]+\.mjs\1\s*\)/g, 'undefined') : raw;
    if (typeof src !== 'string' || AMBIGUOUS_MODULE_SYNTAX.test(src) || /\b(?:global|Function|Reflect|Proxy|WebAssembly)\b|\bimport\s*\(|\brequire\s*\(|\beval\s*\(|\bprocess\b|\bglobalThis\b|child_process|node:(?:net|http|https|fs|dns|worker_threads)/.test(src)) return false;
    const imports = [...[...src.matchAll(IMPORT_SPEC)].map(m => m[1]), ...dynamic];
    for (const spec of imports) {
      if (test && /^(?:node:assert(?:\/strict)?|node:test)$/.test(spec)) continue;
      if (!spec.startsWith('.')) return false;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(name), spec));
      if (target.startsWith('lib/finance/') || target.startsWith('finance/src/')) hasTarget = true;
      if (!visit(target)) return false;
    }
    return true;
  }
  return visit(file, true) && hasTarget;
}

// Legacy API contract test: the test file itself is executed by check:all on
// every path; it only reaches non-critical lib/api|lib/finance modules (by
// literal path) and node:assert/node:stream, mocking fetch/env through
// globalThis/process. Network, filesystem, child processes, eval, require and
// non-literal import() stay D. The class is C (database + all suites).
export function apiContractTest(file, readSource) {
  const raw = readSource(file);
  if (typeof raw !== 'string') return false;
  const literal = /\bimport\s*\(\s*(['"])(\.{1,2}\/[A-Za-z0-9_./-]+\.mjs)\1\s*\)/g;
  const dynamic = [...raw.matchAll(literal)].map((m) => m[2]);
  const src = raw.replace(literal, 'undefined');
  if (AMBIGUOUS_MODULE_SYNTAX.test(src) || /\bimport\s*\(|\brequire\s*\(|\beval\s*\(|\b(?:Function|Reflect|Proxy|WebAssembly)\b|child_process|node:(?:net|http|https|fs|dns|worker_threads|vm|os)\b|\bprocess\s*\.\s*(?:exit|kill|chdir|binding|dlopen|setuid)/.test(src)) return false;
  const imports = [...[...src.matchAll(IMPORT_SPEC)].map((m) => m[1]), ...dynamic];
  let reachesApi = false;
  for (const spec of imports) {
    if (/^node:(?:assert(?:\/strict)?|stream|test)$/.test(spec)) continue;
    if (!spec.startsWith('.')) return false;
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    if (CRITICAL.test(target) || !/^lib\/(?:api\/domains|api|finance)\/[a-z0-9-]+\.mjs$/.test(target) || readSource(target) === null) return false;
    if (target.startsWith('lib/api/')) reachesApi = true;
  }
  return reachesApi;
}

const NARRATIVE_DOC = /^docs\/(?:experience\/[A-Za-z0-9_/-]+\.md|ARANDU_\d+(?:_\d+)*_[A-Z0-9_]+\.md)$/;
function registeredInFinanceCheck(file, readSource) {
  try {
    const pkg = JSON.parse(readSource('package.json'));
    return typeof pkg.scripts?.['check:finance'] === 'string' && pkg.scripts['check:finance'].split(' && ').includes(`node ${file}`);
  } catch { return false; }
}

function classifyPath(path, { status, readSource }) {
  // Markdown não é executado: qualquer .md (inclusive instruções de agente,
  // guideline, runbooks e remoções) é A não passivo, que ainda roda check:all,
  // build e smoke. Exceções: .github/ e docs/rollback/ seguem críticos.
  if (/^(?:README|CHANGELOG)\.md$/.test(path)) return { risk: 'A', why: 'explanatory doc' };
  if (MARKDOWN_DOC.test(path)) return { risk: 'A', why: 'markdown documentation (not executed)' };
  if (CRITICAL_PREFIX.test(path) || CRITICAL_FILE.test(path) || SQL.test(path) || CRITICAL.test(path)) {
    return { risk: 'D', why: 'critical surface' };
  }
  const removed = status === 'removed';
  // Passive raster test evidence is not a contract or executable document.
  // Critical path terms above still win. SVG/HTML/JSON/Markdown stay closed.
  if (/^docs\/[a-z0-9_./-]+\.(?:png|jpg|webp)$/i.test(path)) return { risk: 'A', why: 'passive raster test evidence' };
  if (/^(?:README|CHANGELOG)\.md$/.test(path)) return { risk: 'A', why: 'explanatory doc' };
  // Histórico de crescimento do bundle: só justificativa. O limite efetivo vem
  // de docs/perf/bundle-capacity-envelope.json, que segue crítico (default D).
  if (path === 'docs/perf/bundle-growth-log.json' && status !== 'removed') return { risk: 'A', why: 'bundle growth history (does not set the effective limit)' };
  const doc = path.match(/^docs\/([A-Za-z0-9_]+)\.md$/);
  if ((doc && FUNCTIONAL_DOCS.has(doc[1])) || FUNCTIONAL_DOC.test(path)) return { risk: 'A', why: 'functional doc' };
  // Product/experience narrative docs (allowlist): not executed, not a release
  // claim or norm. Still A non-passive (check:all, build, smoke). Guidelines,
  // runbooks, security, evidence and CI docs are not in the allowlist and stay
  // D; critical terms in the path already returned D above.
  if (NARRATIVE_DOC.test(path) && status !== 'removed') return { risk: 'A', why: 'product narrative doc (check:all + build)' };
  if (/^finance\/(?:style\.css|src\/icons\.svg)$/.test(path)) return { risk: 'A', why: 'style/asset' };
  if (/^finance\/(?:styles|assets)\/.+\.(?:css|svg|png|jpg|webp)$/.test(path)) return { risk: 'A', why: 'style/asset' };
  if (/^finance\/src\/.+\.js$/.test(path) || path === 'finance/app.js') return { risk: 'B', why: 'view/component' };
  if (path === 'tests/e2e/public-tour.spec.js' || (/^tests\/e2e\/finance-[a-z0-9-]+\.spec\.js$/.test(path) && PRODUCT_E2E.includes(path))) return { risk: 'B', why: 'browser test executed by the fast path' };
  if (path.startsWith('tests/e2e/')) return { risk: 'D', why: 'browser suite outside verified fast-path selection' };
  if (PURE_MODULES.has(path) || PRESENTER.test(path)) {
    if (removed) return { risk: 'B', why: 'pure module removed (build + all suites)' };
    return isPureDependencyClosure(path, readSource)
      ? { risk: 'B', why: 'verified pure module' }
      : { risk: 'D', why: 'listed pure module violates purity contract' };
  }
  if (/^tests\/unit\/[a-z0-9-]+\/[a-z0-9-]+\.test\.mjs$/.test(path)) {
    if (!removed && testDependencyRisk(path, readSource)) return { risk: 'C', why: 'discovered unit test with verified dependency closure' };
    return { risk: 'D', why: 'unit test removal or unverified dependencies' };
  }
  if (/^scripts\/test-[a-z0-9-]+\.mjs$/.test(path)) {
    if (!removed && registeredInFinanceCheck(path, readSource) && testDependencyRisk(path, readSource)) return { risk: 'B', why: 'registered pure-logic test' };
    if (!removed && registeredInFinanceCheck(path, readSource) && apiContractTest(path, readSource)) return { risk: 'C', why: 'registered API contract test (mocked fetch/env)' };
    return { risk: 'D', why: 'test script with side effects or unknown scope' };
  }
  if (/^lib\/(?:api|finance)\/.+\.mjs$/.test(path) || /^api\/.+\.js$/.test(path)) return { risk: 'C', why: 'API/domain' };
  return { risk: 'D', why: 'unknown path (closed policy)' };
}

export function classifyChanges(changes, { readSource = () => null, readBase = () => null } = {}) {
  if (!Array.isArray(changes) || changes.length === 0) throw new Error('Changes unavailable');
  let risk = 'A';
  const reasons = [];
  for (const change of changes) {
    if (!['added', 'modified', 'removed', 'renamed'].includes(change.status)) throw new Error('Unknown change status');
    const paths = change.status === 'renamed' ? [change.filename, change.previous_filename] : [change.filename];
    paths.forEach((path, index) => {
      if (typeof path !== 'string' || !path || path.startsWith('/') || path.split('/').includes('..')) throw new Error('Invalid change path');
      const previous = change.status === 'renamed' && index === 1;
      const result = path === 'package.json' && change.status === 'modified' && isAdditiveTestRegistration(readBase(path), readSource(path), changes)
        ? { risk: 'A', why: 'additive registration of independently classified new tests' }
        : classifyPath(path, { status: previous ? 'removed' : change.status, readSource });
      reasons.push({ path, status: change.status, ...(previous ? { previous: true } : {}), risk: result.risk, why: result.why });
      if (rank[result.risk] > rank[risk]) risk = result.risk;
    });
  }
  const plan = { risk, path: PATHS[risk], reasons, required: REQUIRED[risk] };
  if (isPassivePlan(plan)) {
    plan.required = ['passive-diff'];
    if (reasons.some(r => ['README.md','CHANGELOG.md'].includes(r.path))) plan.required.push('secret-exposure');
    if (reasons.some(r => r.path === 'README.md')) plan.required.push('governance');
  }
  return plan;
}

export function evaluateGate({ plan, results, expectedSha, actualSha }) {
  if (!/^[a-f0-9]{40}$/.test(expectedSha || '') || expectedSha !== actualSha) throw new Error('Candidate SHA mismatch');
  if (!plan || !Array.isArray(plan.required) || !plan.required.length) throw new Error('Risk plan unavailable');
  const failed = plan.required.filter((name) => results?.[name] !== 'success');
  if (failed.length) throw new Error(`Required checks incomplete: ${failed.join(', ')}`);
  return true;
}

// Only these passive files bypass installation/build/browser. Semantic evidence,
// styles, scripts, removals and unknown records never enter this path.
export function isPassivePlan(plan) {
  return plan?.risk === 'A' && Array.isArray(plan.reasons) && plan.reasons.length > 0 && plan.reasons.every(r =>
    ['added','modified'].includes(r.status) && !r.previous &&
    ((/^(?:README|CHANGELOG)\.md$/.test(r.path) && r.why === 'explanatory doc') ||
     (/^docs\/[a-z0-9_./-]+\.(?:png|jpg|webp)$/i.test(r.path) && r.why === 'passive raster test evidence')));
}
