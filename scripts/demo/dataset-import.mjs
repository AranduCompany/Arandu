#!/usr/bin/env node
// Importador controlado do dataset da demonstração (ARA-12). Ver lib/demo/dataset-importer.mjs.
//
//   node scripts/demo/dataset-import.mjs                    # só planeja (não grava nada)
//   node scripts/demo/dataset-import.mjs --out <arquivo>    # grava o snapshot canônico (arquivo novo, caminho absoluto)
//
// Exige destino descartável: ARANDU_DEMO_IMPORT_TARGET=disposable-local, ARANDU_ENV=demo,
// SUPABASE_URL local e ARANDU_DEMO_CONFIRM=local. Sem isso, sai com 2 e não grava.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as data from './dataset.mjs';
import { buildManifest, MANIFEST_PATH } from './dataset-manifest.mjs';
import { planImport } from '../../lib/demo/dataset-importer.mjs';

export function runImport(argv = process.argv.slice(2), env = process.env, root = process.cwd()) {
  const outIndex = argv.indexOf('--out');
  const out = outIndex >= 0 ? argv[outIndex + 1] : null;
  if (outIndex >= 0 && (!out || !path.isAbsolute(out))) {
    console.error('--out precisa de um caminho absoluto.');
    return 2;
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, MANIFEST_PATH), 'utf8'));
  const current = buildManifest(root);
  const plan = planImport({ data: { ...data }, env, manifest, current });
  if (!plan.ok) {
    console.error('Importação recusada. Nada foi gravado.');
    for (const reason of plan.reasons) console.error(`  - ${reason}`);
    return 2;
  }
  if (!out) {
    console.log(`Plano válido. Digest do snapshot: ${plan.digest}. Use --out para gravar.`);
    return 0;
  }
  if (fs.existsSync(out)) {
    console.error('O arquivo de saída já existe. Escolha um caminho novo.');
    return 2;
  }
  fs.writeFileSync(out, plan.snapshot + '\n', { flag: 'wx' });
  console.log(`Snapshot gravado (digest ${plan.digest}).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = runImport();
