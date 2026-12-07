#!/usr/bin/env node
// Sincroniza a imagem oficial do Playwright com @playwright/test do package-lock.json.
//
// Por que existe: o lockfile muda sozinho (Dependabot), mas a tag, o digest e a guarda
// PLAYWRIGHT_IMAGE_VERSION nos workflows e a nota em docs/CI_PLAYWRIGHT_IMAGE.md não mudam.
// O ecossistema docker do Dependabot não atualiza `container.image` de workflow, então a
// preparação é um passo local/versionado, revisado em PR, sem token nem permissão admin.
//
//   node scripts/sync-playwright-image.mjs --check   offline; reprova listando o comando exato
//   node scripts/sync-playwright-image.mjs --apply   lê o digest da tag no MCR e reescreve os arquivos
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const IMAGE_REPOSITORY = 'mcr.microsoft.com/playwright';
export const LOCK_PACKAGE = 'node_modules/@playwright/test';
export const WORKFLOW_FILES = ['.github/workflows/ci-browser.yml', '.github/workflows/ci-full.yml'];
export const DOC_FILE = 'docs/CI_PLAYWRIGHT_IMAGE.md';
export const FIX_COMMAND = 'node scripts/sync-playwright-image.mjs --apply';
const IMAGE = /mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-noble@sha256:([a-f0-9]{64})/g;
const GUARD = /PLAYWRIGHT_IMAGE_VERSION: '(\d+\.\d+\.\d+)'/g;
const DOC_TAG = /tag `v(\d+\.\d+\.\d+)-noble`/g;
const SEMVER = /^\d+\.\d+\.\d+$/;

function read(root, relative) {
  const file = path.join(root, relative);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

export function lockPlaywrightVersion(root) {
  const lock = JSON.parse(read(root, 'package-lock.json') || '{}');
  return String(lock.packages?.[LOCK_PACKAGE]?.version || '');
}

// Lista de problemas (vazia = sincronizado). Cada mensagem nomeia arquivo, versões e a correção.
export function playwrightImageProblems(root) {
  const version = lockPlaywrightVersion(root);
  if (!SEMVER.test(version)) return ['package-lock.json: @playwright/test sem versão exata no lockfile.'];
  const problems = [];
  for (const relative of WORKFLOW_FILES) {
    const text = read(root, relative);
    if (text === null) {
      problems.push(`${relative}: arquivo ausente; a imagem oficial do Playwright não pode ser conferida.`);
      continue;
    }
    const images = [...text.matchAll(IMAGE)];
    const guards = [...text.matchAll(GUARD)];
    if (!images.length) problems.push(`${relative}: imagem oficial ${IMAGE_REPOSITORY} ausente ou sem digest sha256 de 64 caracteres.`);
    if (!guards.length) problems.push(`${relative}: PLAYWRIGHT_IMAGE_VERSION ausente; a guarda contra o lockfile não roda.`);
    for (const match of images) {
      if (match[1] !== version) {
        problems.push(`${relative}: imagem ${IMAGE_REPOSITORY}:v${match[1]}-noble diverge de @playwright/test ${version} em package-lock.json. Corrija com: ${FIX_COMMAND}`);
      }
    }
    for (const match of guards) {
      if (match[1] !== version) {
        problems.push(`${relative}: PLAYWRIGHT_IMAGE_VERSION '${match[1]}' diverge de @playwright/test ${version} em package-lock.json. Corrija com: ${FIX_COMMAND}`);
      }
    }
  }
  const doc = read(root, DOC_FILE);
  if (doc === null) {
    problems.push(`${DOC_FILE}: arquivo ausente.`);
  } else {
    const tags = [...doc.matchAll(DOC_TAG)].map((match) => match[1]);
    if (!tags.includes(version)) problems.push(`${DOC_FILE}: nenhuma tag \`v${version}-noble\` citada; a nota do digest está desatualizada. Corrija com: ${FIX_COMMAND}`);
    for (const tag of tags) {
      if (tag !== version) problems.push(`${DOC_FILE}: tag \`v${tag}-noble\` diverge de @playwright/test ${version}. Corrija com: ${FIX_COMMAND}`);
    }
  }
  return problems;
}

// Reescreve tag, digest e guarda. Idempotente: retorna só os arquivos que mudaram.
export function applyPlaywrightImage(root, { version, digest }) {
  if (!SEMVER.test(version)) throw new Error(`versão inválida: ${version}`);
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error(`digest inválido: ${digest}`);
  const changed = [];
  for (const relative of [...WORKFLOW_FILES, DOC_FILE]) {
    const file = path.join(root, relative);
    const before = fs.readFileSync(file, 'utf8');
    const after = relative === DOC_FILE
      ? before.replace(DOC_TAG, `tag \`v${version}-noble\``)
      : before
        .replace(IMAGE, `${IMAGE_REPOSITORY}:v${version}-noble@sha256:${digest}`)
        .replace(GUARD, `PLAYWRIGHT_IMAGE_VERSION: '${version}'`);
    if (after !== before) {
      fs.writeFileSync(file, after);
      changed.push(relative);
    }
  }
  return changed;
}

// Digest do índice multi-arquitetura da tag, como o Docker-Content-Digest do registro.
export async function fetchDigest(version, fetchImpl = fetch) {
  const url = `https://mcr.microsoft.com/v2/playwright/manifests/v${version}-noble`;
  const response = await fetchImpl(url, {
    method: 'HEAD',
    headers: { Accept: 'application/vnd.oci.image.index.v1+json' },
    redirect: 'follow',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`MCR respondeu HTTP ${response.status} para v${version}-noble; a tag existe?`);
  const digest = (response.headers.get('docker-content-digest') || '').replace(/^sha256:/, '');
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error(`MCR sem Docker-Content-Digest válido para v${version}-noble`);
  return digest;
}

async function main(argv, root) {
  const version = lockPlaywrightVersion(root);
  const problems = playwrightImageProblems(root);
  if (!argv.includes('--apply')) {
    console.log('Sincronização da imagem Playwright');
    console.log(`@playwright/test no lockfile: ${version || 'ausente'}`);
    console.log(`Problemas: ${problems.length}`);
    for (const problem of problems) console.error(`- ${problem}`);
    return problems.length ? 1 : 0;
  }
  if (!problems.length) {
    console.log(`Imagem Playwright já sincronizada com @playwright/test ${version}. Nada a aplicar.`);
    return 0;
  }
  const digest = await fetchDigest(version);
  const changed = applyPlaywrightImage(root, { version, digest });
  console.log(`Tag aplicada: ${IMAGE_REPOSITORY}:v${version}-noble@sha256:${digest}`);
  console.log(`Arquivos alterados: ${changed.join(', ') || 'nenhum'}`);
  const remaining = playwrightImageProblems(root);
  for (const problem of remaining) console.error(`- ${problem}`);
  return remaining.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.cwd()).then((code) => process.exit(code), (error) => {
    console.error(`sync-playwright-image: ${error.message}`);
    process.exit(1);
  });
}
