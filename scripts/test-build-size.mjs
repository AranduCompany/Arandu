#!/usr/bin/env node
// Tamanho do build é informativo (ARA-14): excessos viram AVISO, nunca reprovam.
// Reprovam apenas evidência ausente/inválida (perfil do build), que falha fechado.
import assert from 'node:assert/strict';
import { assessBuildSize, routeSizes, sandboxChunk, LIMITS, CAPACITY } from './build-size.mjs';

// Referências históricas preservadas (não são mais condições de reprovação).
assert.equal(CAPACITY.javascript, 800000, 'indicador histórico de JS preservado');
assert.equal(LIMITS.largestRouteJavascript, 250000, 'referência por rota preservada');
assert.equal(LIMITS.css, 650000); assert.equal(LIMITS.largestCss, 170000); assert.equal(LIMITS.largestImage, 750000); assert.equal(LIMITS.total, 3000000);
assert.equal(LIMITS.largestJavascript, 100000);
assert.equal(LIMITS.sandboxJavascript, 382400);

const chunk = (file, bytes, sources, imports = []) => ({ file, bytes, imports, modules: sources.map((source) => ({ source, renderedLength: bytes })) });
const profile = { chunks: [
  chunk('assets/app.js', 60000, ['finance/app.js', 'finance/src/shell.js'], ['assets/core.js']),
  chunk('assets/core.js', 20000, ['finance/src/core.js']),
  chunk('assets/company.js', 90000, ['finance/src/views/company.js'], ['assets/core.js']),
  chunk('assets/spend.js', 2000, ['finance/src/views/spend.js'], ['assets/core.js']),
  chunk('assets/engine.js', 50000, ['finance/demo/engine.js', 'finance/demo/seed.js']),
  chunk('assets/mixed.js', 1000, ['finance/demo/workspace/x.js', 'finance/src/ui.js'])
] };
const files = profile.chunks.map((item) => ({ name: item.file, size: item.bytes })).concat([{ name: 'financial-auth.js', size: 4000 }, { name: 'finance/style.css', size: 1000 }]);
const filesOf = (p) => p.chunks.map((item) => ({ name: item.file, size: item.bytes }));

assert.equal(sandboxChunk(profile.chunks[4]), true);
assert.equal(sandboxChunk(profile.chunks[5]), false, 'chunk com código de produto conta como produto');
const routes = routeSizes(profile);
assert.equal(routes.company, 60000 + 20000 + 90000, 'core compartilhado contado uma vez');
assert.equal(routes.spend, 60000 + 20000 + 2000);

// Build regular: ok, sem avisos.
const ok = assessBuildSize({ files, profile });
assert.equal(ok.ok, true, ok.problems.join('; '));
assert.equal(ok.warnings.length, 0, 'build abaixo das referências não avisa');
assert.equal(ok.metrics.sandboxJavascript, 50000);
assert.equal(ok.metrics.javascript, 60000 + 20000 + 90000 + 2000 + 1000 + 4000, 'asset copiado depois do Vite conta como produto');
assert.equal(ok.largestRoute, 'company');

// Crescimento acima de qualquer referência: AVISO, sem falha.
const grow = (file, bytes) => ({ chunks: profile.chunks.map((item) => (item.file === file ? { ...item, bytes } : item)) });
let p = grow('assets/company.js', 801000);
let result = assessBuildSize({ files: filesOf(p), profile: p });
assert.equal(result.ok, true, 'arquivo acima da referência não reprova');
assert.ok(result.warnings.some((w) => /largestJavascript/.test(w)), 'arquivo grande gera aviso');

p = { chunks: [...profile.chunks, ...Array.from({ length: 9 }, (_, i) => chunk(`assets/lazy${i}.js`, 80000, [`finance/src/views/lazy${i}.js`]))] };
const total = assessBuildSize({ files: filesOf(p), profile: p }).metrics.javascript;
assert.ok(total > 800000);
result = assessBuildSize({ files: filesOf(p), profile: p, growthLog: { entries: [{ date: '2026-11-05', reason: 'Histórico de crescimento registrado para justificar o aviso.' }] } });
assert.equal(result.ok, true, 'agregado acima do indicador não reprova');
assert.ok(result.warnings.some((w) => /indicador de capacidade/.test(w) && w.includes('Histórico de crescimento')), 'agregado gera aviso com último registro');

p = grow('assets/engine.js', LIMITS.sandboxJavascript + 1);
result = assessBuildSize({ files: filesOf(p), profile: p });
assert.equal(result.ok, true, 'sandbox acima da referência não reprova');
assert.ok(result.warnings.some((w) => /sandboxJavascript/.test(w)), 'sandbox acima gera aviso');

p = { chunks: [...profile.chunks, chunk('assets/policy.js', 99000, ['finance/src/views/policy.js'], ['assets/company.js'])] };
result = assessBuildSize({ files: filesOf(p), profile: p });
assert.equal(result.ok, true, 'rota acima da referência não reprova');
assert.ok(result.warnings.some((w) => /largestRouteJavascript/.test(w)), 'rota acima gera aviso');

// Evidência ausente continua reprovando (falha fechada).
const missing = assessBuildSize({ files, profile: null });
assert.equal(missing.ok, false, 'sem perfil o check falha fechado');
assert.match(missing.problems.join(), /ausente/);
const invalid = assessBuildSize({ files, profile: { chunks: 'x' } });
assert.equal(invalid.ok, false, 'perfil inválido falha fechado');

console.log('Build size: tamanho informativo com avisos e referências históricas preservadas; evidência ausente falha fechado.');
