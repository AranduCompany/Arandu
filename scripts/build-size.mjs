// Avaliação de tamanho do build (lógica pura; o CLI é scripts/check-build-size.mjs).
//
// Política (ARA-14, decisão do proprietário em 30/11/2026): tamanho NÃO reprova.
// Os valores abaixo são referências históricas: quando excedidos, o check emite
// AVISO com a medição, para acompanhamento e otimização posterior. Só reprovam
// ausência ou corrupção de evidência (perfil do build), que é o que este módulo
// falha de forma fechada. Build inválido, erro funcional, segurança e integridade
// continuam sendo verificados pelos demais gates, não por este arquivo.
//
// Superfícies medidas separadamente:
//   * produto  — o que é publicado para Oficial, Staging/Pilot e Demo canônica.
//   * sandbox  — chunks 100% de `finance/demo/**` (motor, seed e Work OS).
// Mantidas para histórico e diagnóstico (docs/perf/*.json não são alterados).

export const LIMITS = Object.freeze({
  total: 3000000,
  sandboxJavascript: 382400,
  css: 650000,
  largestJavascript: 100000,
  largestRouteJavascript: 250000,
  largestCss: 170000,
  largestImage: 750000
});
/** Indicador de capacidade histórico do agregado de JS do produto (referência, não reprova). */
export const CAPACITY = Object.freeze({ javascript: 800000 });

const SANDBOX_PREFIX = 'finance/demo/';
const ext = (name) => (name.match(/\.[^./]+$/)?.[0] || '').toLowerCase();

export function sandboxChunk(chunk) {
  return Array.isArray(chunk?.modules) && chunk.modules.length > 0 && chunk.modules.every((module) => String(module.source).startsWith(SANDBOX_PREFIX));
}

/** Fechamento estático (união) de um conjunto de chunks pelo grafo de imports. */
function closure(byFile, files) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file) || !byFile.has(file)) return;
    seen.add(file);
    for (const imported of byFile.get(file).imports || []) visit(imported);
  };
  for (const file of files) visit(file);
  return seen;
}

/** Rotas do produto: cada tela `finance/src/views/*.js` somada ao app que a carrega. */
export function routeSizes(profile) {
  const chunks = Array.isArray(profile?.chunks) ? profile.chunks : [];
  const byFile = new Map(chunks.map((chunk) => [chunk.file, chunk]));
  const chunkOf = new Map();
  for (const chunk of chunks) for (const module of chunk.modules || []) chunkOf.set(module.source, chunk.file);
  const app = chunkOf.get('finance/app.js');
  const routes = {};
  for (const [source, file] of chunkOf) {
    const match = /^finance\/src\/views\/([a-z0-9-]+)\.js$/.exec(source);
    if (!match || !app) continue;
    routes[match[1]] = [...closure(byFile, [app, file])].reduce((sum, name) => sum + byFile.get(name).bytes, 0);
  }
  return routes;
}

/**
 * Avalia o build. `problems` reprova (somente evidência ausente/inválida);
 * `warnings` informa medições acima das referências históricas.
 * @param {{ files: {name: string, size: number}[], profile: object|null }} input
 */
export function assessBuildSize({ files, profile, growthLog = null, journeyBaseline = null, envelope = null }) {
  const problems = [];
  const warnings = [];
  if (!profile || !Array.isArray(profile.chunks)) problems.push('reports/bundle-profile.json ausente ou inválido: rode o build antes do check (evidência obrigatória).');
  const profileChunks = Array.isArray(profile?.chunks) ? profile.chunks : [];
  const sandboxFiles = new Set(profileChunks.filter(sandboxChunk).map((chunk) => chunk.file));
  const js = files.filter((file) => ['.js', '.mjs'].includes(ext(file.name)));
  const css = files.filter((file) => ext(file.name) === '.css');
  const images = files.filter((file) => ['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg'].includes(ext(file.name)));
  const sum = (items) => items.reduce((n, item) => n + item.size, 0);
  const max = (items) => items.reduce((n, item) => Math.max(n, item.size), 0);
  const sandbox = js.filter((file) => sandboxFiles.has(file.name));
  const product = js.filter((file) => !sandboxFiles.has(file.name));
  const routes = routeSizes(profile);
  const largestRoute = Object.entries(routes).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
  const metrics = {
    total: sum(files),
    javascript: sum(product),
    sandboxJavascript: sum(sandbox),
    css: sum(css),
    largestJavascript: max(js),
    largestRouteJavascript: largestRoute[1],
    largestCss: max(css),
    largestImage: max(images)
  };
  for (const key of Object.keys(LIMITS)) {
    if (metrics[key] > LIMITS[key]) warnings.push(`${key}: ${metrics[key]} B acima da referência histórica ${LIMITS[key]} B (aviso, não reprova).`);
  }
  const capacity = assessCapacity(metrics, growthLog, envelope);
  warnings.push(...capacity.warnings);
  return { metrics, limits: LIMITS, capacity: CAPACITY, accepted: capacity.accepted, routes, largestRoute: largestRoute[0], problems, warnings, ok: problems.length === 0 };
}

/**
 * Agregado de JS: acima do indicador histórico gera aviso com o envelope e o
 * último registro de crescimento, para acompanhamento. Não reprova.
 */
export function assessCapacity(metrics, growthLog, envelope = null) {
  const warnings = [];
  const value = metrics.javascript;
  const cap = CAPACITY.javascript;
  if (value <= cap) return { warnings, accepted: null };
  const limit = Number.isSafeInteger(envelope?.javascript_bytes) ? envelope.javascript_bytes : null;
  const latest = (Array.isArray(growthLog?.entries) ? growthLog.entries : []).at(-1);
  const ref = limit ? `, envelope de referência ${limit} (${envelope.approved_on})` : '';
  warnings.push(`javascript: ${value} B acima do indicador de capacidade ${cap} B${ref}${latest?.reason ? `; último registro histórico: ${String(latest.reason).trim()}` : ''}. Aviso, não reprova.`);
  return { warnings, accepted: limit };
}
