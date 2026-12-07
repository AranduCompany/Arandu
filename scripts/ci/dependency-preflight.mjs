#!/usr/bin/env node
// Gate estático antes de qualquer instalação ou job caro (job `classify` em ci.yml).
// Só lê arquivos do checkout: sem npm ci, sem navegador, sem banco. Roda as três
// verificações de compatibilidade e supply chain e reprova com a lista completa,
// para que um candidato inelegível não consuma `full`, `integration` nem `fast`.
//
// Uso: node scripts/ci/dependency-preflight.mjs   (a partir da raiz do repositório)
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const steps = [
  { name: 'supply chain (allowlist de Actions, runtime)', script: 'scripts/check-supply-chain.mjs', args: [] },
  { name: 'governança (imagem Playwright, workflows, docs)', script: 'scripts/check-governance.mjs', args: [] },
  { name: 'sincronização da imagem Playwright × lockfile', script: 'scripts/sync-playwright-image.mjs', args: ['--check'] },
];

const failed = [];
const started = Date.now();
for (const step of steps) {
  const began = Date.now();
  console.log(`\n[preflight] ${step.name}`);
  const result = spawnSync(process.execPath, [path.join(root, step.script), ...step.args], { cwd: root, stdio: 'inherit' });
  const ok = result.status === 0;
  console.log(`[preflight] ${ok ? 'ok' : 'FALHOU'}: ${step.script} (${Date.now() - began} ms)`);
  if (!ok) failed.push(step.script);
}

if (failed.length) {
  const message = `Candidato inelegível antes de instalar dependências (${failed.join(', ')}). `
    + 'Corrija os arquivos listados acima; os jobs de validação, banco e Demo não foram iniciados.';
  if (process.env.GITHUB_ACTIONS) console.log(`::error::${message}`);
  console.error(message);
  process.exit(1);
}
console.log(`\n[preflight] candidato elegível para os jobs caros (${Date.now() - started} ms).`);
