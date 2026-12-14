import { PRODUCT_E2E } from '../e2e-suites.mjs';
// Mapa de superfícies da CI proporcional (v6.2).
//
// Seleciona os E2E Chromium a partir das dependências REAIS do candidato:
// o grafo de imports relativos de finance/src e lib/finance é lido do checkout
// e percorrido no sentido "quem importa este arquivo". Cada view alcançada
// contribui com as suítes da sua jornada; qualquer arquivo de interface
// alcançado sem mapeamento explícito (core, ui, shell, shared, view nova) amplia
// para todas as suítes financeiras. Nunca reduz por nome de branch ou label.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { PURE_MODULES, PRESENTER } from './risk-policy.mjs';

const isListedPure = (p) => PURE_MODULES.has(p) || PRESENTER.test(p);

const spec = (name) => `tests/e2e/finance-${name}.spec.js`;

// Jornadas pedidas pelo proprietário (v6.2 §6). Uma view nova sem entrada aqui
// cai em "todas as suítes" até ser mapeada.
const NEGOTIATION = ['procurement', 'external-proposals', 'negotiation-board'];
// Mapped ahead of the concurrently developed frontend module. It only affects
// selection if that file actually exists in the candidate graph.
const OPTIONAL_VIEW_SPECS = Object.freeze({ 'refinancing-intake.js': ['portfolio', ...NEGOTIATION] });
const CRM = ['crm', 'relationship-center', 'central'];
const PORTAL = ['provider-draft', 'external-proposals', 'procurement'];
const FEES = ['fees', 'ingestion', 'contracts'];
export const VIEW_SPECS = Object.freeze({
  'rfq.js': NEGOTIATION,
  'rfqs.js': NEGOTIATION,
  'negotiation-board.js': NEGOTIATION,
  'negotiation-origin.js': NEGOTIATION,
  'external-proposals.js': PORTAL,
  'provider.js': PORTAL,
  'intake.js': ['provider-draft', 'procurement'],
  'crm-workspace.js': CRM,
  'relationship-center.js': CRM,
  'relationship-context.js': CRM,
  'provider-relationship.js': CRM,
  'context-signals.js': CRM,
  'dashboard.js': ['central', 'crm'],
  'economic-center.js': ['economic-center'],
  'fees.js': FEES,
  'fee-import.js': FEES,
  'contract-center.js': ['contracts', 'fees'],
  'contract-registration.js': ['contracts', 'ingestion'],
  'contract-work.js': ['contracts'],
  'documents.js': ['contracts', 'extractions'],
  'extractions.js': ['extractions', 'ingestion'],
  'covenants.js': ['covenants'],
  'entities.js': ['entities', 'procurement'],
  'executive.js': ['executive'],
  'governance.js': ['governance'],
  'implementations.js': ['implementations'],
  'integrations.js': ['integrations'],
  'passport.js': ['passport'],
  'performance.js': ['performance'],
  'policy.js': ['policy'],
  'portfolio.js': ['portfolio'],
  'spend.js': ['spend'],
  'sso.js': ['sso'],
  'value.js': ['value'],
  'opportunities.js': ['opportunities'],
  'opportunity-outcome.js': ['opportunities'],
  'qualifications.js': ['qualifications'],
  'copilot.js': ['copilot'],
  'product-catalog.js': ['product-terms'],
  'product-terms-panel.js': ['product-terms'],
  'graph-context.js': [...NEGOTIATION, ...CRM],
  // Telas da empresa (um módulo por rota): suítes que visitam cada página.
  'company/approvals.js': ['policy', 'procurement'],
  'company/proposals.js': ['procurement'],
  'company/contracts.js': ['contracts', 'central', 'copilot', 'crm', 'entities', 'opportunities', 'portfolio', 'procurement', 'product-terms', 'relationship-center'],
  'company/providers.js': ['central', 'copilot', 'crm', 'portfolio', 'procurement', 'relationship-center'],
  'company/tasks.js': ['contracts', 'procurement'],
  'company/notifications.js': ['procurement'],
  'company/settings.js': ['entities', 'governance', 'ingestion', 'integrations', 'policy', 'procurement', 'sso'],
  // Blocos compartilhados sem página própria: o impacto é o dos importadores
  // reais (o percurso continua por eles); lista vazia não reduz a seleção.
  'company/capabilities.js': [],
  'shared/people.js': [], 'shared/terms.js': [], 'shared/comparison.js': [], 'shared/approvals.js': [],
  'shared/collaboration.js': [], 'shared/tasks.js': [], 'shared/documents.js': [],
  'contract-center/terms.js': [], 'contract-center/import.js': ['contracts', 'relationship-center'],
  'crm/model.js': [], 'crm/form.js': [], 'crm/organization-panel.js': CRM, 'crm/linked-panel.js': CRM,
  'rfq/export.js': [], 'rfq/comparison-tab.js': NEGOTIATION, 'rfq/approvals-tab.js': [...NEGOTIATION, 'policy'], 'rfq/decision-tab.js': [...NEGOTIATION, 'contracts'],
});

const IMPORT = /(?:\bimport\s*\(\s*|\bfrom\s+|^\s*import\s+)['"]([^'"]+)['"]/gm;

function listFiles(root, dir, ext) {
  const abs = path.join(root, dir);
  if (!existsSync(abs)) return [];
  const out = [];
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(root, rel, ext));
    else if (ext.test(entry.name)) out.push(rel);
  }
  return out;
}

/** Grafo reverso: arquivo -> conjunto de arquivos que o importam. */
export function buildImportGraph(root = '.') {
  const files = [...listFiles(root, 'finance/src', /\.js$/), ...listFiles(root, 'lib/finance', /\.mjs$/)];
  const importers = new Map();
  for (const file of files) {
    const source = readFileSync(path.join(root, file), 'utf8');
    for (const match of source.matchAll(IMPORT)) {
      if (!match[1].startsWith('.')) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
      if (!importers.has(target)) importers.set(target, new Set());
      importers.get(target).add(file);
    }
  }
  return { root, files: new Set(files), importers };
}

export function allFinanceSuites(root = '.') {
  const suites = PRODUCT_E2E.filter(file => file.startsWith('tests/e2e/finance-')).slice().sort();
  for (const suite of suites) if (!existsSync(path.join(root, suite))) throw new Error(`Missing canonical suite: ${suite}`);
  return suites;
}

/**
 * Suites para um caminho alterado. Retorna `null` quando o impacto não pode
 * ser delimitado (deve ampliar para todas).
 */
export function suitesForPath(file, graph) {
  if (/^tests\/e2e\/finance-[a-z0-9-]+\.spec\.js$/.test(file)) return [file];
  // Teste de lógica pura herda as jornadas dos módulos de lib/finance que importa.
  if (/^scripts\/test-[a-z0-9-]+\.mjs$/.test(file)) {
    const abs = path.join(graph.root, file);
    if (!existsSync(abs)) return null;
    // Import dinâmico: alvo não delimitável estaticamente → todas as suítes.
    if (/\bimport\s*\(/.test(readFileSync(abs, 'utf8'))) return null;
    // Módulos sob teste = os da allowlist pura/presenters; demais imports de
    // lib/finance (ex.: catálogo de produtos) são fixtures inalteradas pelo diff.
    const targets = [...readFileSync(abs, 'utf8').matchAll(IMPORT)].map((x) => x[1])
      .filter((x) => x.startsWith('../finance/src/') || x.startsWith('../lib/finance/') && isListedPure(path.posix.normalize(path.posix.join('scripts', x))));
    if (!targets.length) return null;
    const union = new Set();
    for (const target of targets) {
      const suites = suitesForPath(path.posix.normalize(path.posix.join('scripts', target)), graph);
      if (!suites) return null;
      for (const s of suites) union.add(s);
    }
    return [...union].sort();
  }
  if (!/^(?:finance\/src\/.+\.js|lib\/finance\/.+\.mjs)$/.test(file) || !graph.files.has(file)) return null;
  const seen = new Set([file]);
  const queue = [file];
  const suites = new Set();
  while (queue.length) {
    const current = queue.shift();
    if (current.startsWith('finance/src/')) {
      const view = current.startsWith('finance/src/views/') ? current.slice('finance/src/views/'.length) : null;
      const mapped = view && (VIEW_SPECS[view] || OPTIONAL_VIEW_SPECS[view]);
      if (!mapped) return null; // core/ui/shell/shared ou view não mapeada
      for (const name of mapped) suites.add(spec(name));
    }
    for (const importer of graph.importers.get(current) || []) {
      if (!seen.has(importer)) { seen.add(importer); queue.push(importer); }
    }
  }
  // Módulo de lib sem nenhuma view alcançada: impacto não visível por interface.
  return suites.size ? [...suites].sort() : null;
}

const SMOKE = ['tests/e2e/finance-procurement.spec.js'];
// Browser suites run against scripts/serve-dist.mjs, which has no backend
// (every /api/finance route answers 401; suites mock responses). Server-only
// code that no frontend file imports is therefore never executed by them; its
// coverage is check:all (API contract tests) and the C database job.
export function serverOnly(file, graph) {
  return /^(?:lib\/api\/[a-z0-9/_-]+\.mjs|api\/[\w./\[\]-]+\.js)$/.test(file) && !(graph.importers.get(file)?.size);
}

export function selectSuites(plan, { graph, all }) {
  if (plan.risk === 'A') return SMOKE;
  if (plan.risk === 'C') {
    const names = new Set();
    for (const reason of plan.reasons) {
      if (reason.risk === 'A') continue;
      if (reason.status === 'removed' || reason.previous) return all;
      if (reason.risk === 'C' && serverOnly(reason.path, graph)) continue;
      const suites = suitesForPath(reason.path, graph);
      if (!suites) return all;
      for (const s of suites) names.add(s);
    }
    const selected = [...names].filter((s) => all.includes(s)).sort();
    return selected.length ? selected : SMOKE;
  }
  if (plan.risk !== 'B') return all;
  const names = new Set();
  for (const reason of plan.reasons) {
    if (reason.risk === 'A' || (reason.path === 'docs/IMPLEMENTATION_MATRIX.md' && reason.why === 'append-only M1 implementation inventory; existing claims unchanged')) continue;
    if (reason.status === 'removed' || reason.previous) return all;
    const suites = suitesForPath(reason.path, graph);
    if (!suites) return all;
    for (const s of suites) names.add(s);
  }
  const selected = [...names].filter((s) => all.includes(s)).sort();
  return selected.length ? selected : all;
}
