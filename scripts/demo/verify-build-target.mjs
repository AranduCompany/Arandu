#!/usr/bin/env node
// Verificação somente leitura antes de ativar (e depois de cada promoção/rollback) o build automático da Demo.
//
//   node scripts/demo/verify-build-target.mjs --phase=before-hook   antes de criar o Deploy Hook
//   node scripts/demo/verify-build-target.mjs --phase=activation    antes de gravar ARANDU_DEMO_DEPLOY_HOOK
//
// Faz só dois GET na API da Vercel, ambos fixos no projeto e no domínio da Demo; nunca consulta o projeto de
// Production. Usa VERCEL_TOKEN se existir (fora do Git); sem ele, a requisição sai sem Authorization. Não imprime
// ids ou URLs de hook (o id do hook é o segredo) nem campos de bypass. Saída: JSON; código 0 só com PASS.
import { DEMO_BUILD_TARGET, BUILD_TARGET_PHASES, evaluateBuildTarget } from '../../lib/demo/build-target.mjs';

const phase = (process.argv.find((a) => a.startsWith('--phase=')) || '').slice('--phase='.length);
if (!BUILD_TARGET_PHASES.includes(phase)) {
  console.error(`Use --phase=${BUILD_TARGET_PHASES.join('|')}`);
  process.exit(2);
}

const headers = { accept: 'application/json' };
if (String(process.env.VERCEL_TOKEN || '').trim()) headers.authorization = `Bearer ${process.env.VERCEL_TOKEN.trim()}`;
const get = async (path) => {
  const response = await fetch(`https://api.vercel.com${path}`, { headers });
  if (!response.ok) throw new Error(`GET ${path.split('?')[0]} respondeu HTTP ${response.status}`);
  return response.json();
};

try {
  const [project, alias] = await Promise.all([
    get(`/v9/projects/${DEMO_BUILD_TARGET.projectId}`),
    get(`/v4/aliases/${DEMO_BUILD_TARGET.domain}`)
  ]);
  const result = evaluateBuildTarget({ project, alias, phase });
  console.log(JSON.stringify({ observed_at: new Date().toISOString(), project: DEMO_BUILD_TARGET.projectName, ...result }, null, 2));
  process.exit(result.verdict === 'PASS' ? 0 : 1);
} catch (error) {
  console.error(JSON.stringify({ verdict: 'FAIL', phase, error: String(error?.message || error) }));
  process.exit(1);
}
