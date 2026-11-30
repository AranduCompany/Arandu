#!/usr/bin/env node
// Manifesto declarativo do conjunto de fixtures da demonstração (ARA-12).
//
// Registra o SHA-256 dos arquivos que definem o dado sintético (dataset, personas,
// validador) e de um PDF gerado com entrada fixa (binário determinístico). Qualquer
// alteração desses insumos sem atualizar o manifesto falha o teste — a mudança fica
// explícita no diff, nunca silenciosa.
//
//   node scripts/demo/dataset-manifest.mjs          # confere (sai com 1 se divergir)
//   node scripts/demo/dataset-manifest.mjs --write  # regrava tests/fixtures/demo-dataset/manifest.json
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { demoPdf } from './pdf.mjs';

export const MANIFEST_PATH = 'tests/fixtures/demo-dataset/manifest.json';
export const SOURCE_FILES = Object.freeze([
  'scripts/demo/dataset.mjs',
  'lib/finance/demo-personas.mjs',
  'lib/demo/dataset-validator.mjs'
]);
// Entrada fixa do PDF golden: nada de data ou aleatoriedade.
export const GOLDEN_PDF_INPUT = Object.freeze({
  title: 'Documento de referência (teste)',
  organization: 'Vitta Foods S.A.',
  body: 'Corpo fixo usado para fixar o binário do gerador de PDF da demonstração.'
});

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

/** Monta o manifesto a partir de `root` (diretório do repositório). */
export function buildManifest(root = process.cwd()) {
  const sources = Object.fromEntries(SOURCE_FILES.map((file) => [file, sha256(fs.readFileSync(path.join(root, file)))]));
  return {
    version: 1,
    synthetic_only: true,
    sources,
    binaries: { 'golden-pdf': sha256(demoPdf(GOLDEN_PDF_INPUT)) }
  };
}

function main() {
  const root = process.cwd();
  const current = buildManifest(root);
  const target = path.join(root, MANIFEST_PATH);
  if (process.argv.includes('--write')) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(current, null, 2) + '\n');
    console.log(`Manifesto gravado em ${MANIFEST_PATH}.`);
    return 0;
  }
  const committed = JSON.parse(fs.readFileSync(target, 'utf8'));
  const drift = JSON.stringify(committed) === JSON.stringify(current) ? [] : [
    ...Object.keys(current.sources).filter((k) => committed.sources?.[k] !== current.sources[k]).map((k) => `source:${k}`),
    ...Object.keys(current.binaries).filter((k) => committed.binaries?.[k] !== current.binaries[k]).map((k) => `binary:${k}`)
  ];
  if (drift.length) {
    console.error(`Fixtures divergentes do manifesto: ${drift.join(', ')}. Se a mudança for intencional, rode --write e revise o diff.`);
    return 1;
  }
  console.log('Manifesto de fixtures da demonstração confere.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
