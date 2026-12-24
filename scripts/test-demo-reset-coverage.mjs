#!/usr/bin/env node
// O reset da Demo (scripts/demo/seed.mjs --reset) e a limpeza dos ambientes de visitante apagam tabela por tabela, das
// filhas para as mães. Se uma tabela alcançada pelo uso ficar de fora, ou sair depois da que ela referencia, a exclusão
// para no meio com 409 e deixa a Demo quebrada. Aconteceu duas vezes: em 19/10, com entidade criada pela tela (referência
// direta à organização), e em 24/12, com proposta externa (referência só à solicitação, por chave composta). Por isso a
// conferência segue QUALQUER cadeia de chaves até a organização e também cobra a ordem.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { APPEND_ONLY_TABLES } from '../lib/demo/reset-blockers.mjs';

const root = process.cwd();
const seed = fs.readFileSync(path.join(root, 'scripts/demo/seed.mjs'), 'utf8');

/** Chaves estrangeiras declaradas nas migrations: `{ from, to, cascade }`. */
export function foreignKeys(sql) {
  const found = [];
  const clean = sql.replace(/--[^\n]*/g, '');
  for (const [, table, body] of clean.matchAll(/\b(?:create|alter)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:only\s+)?(?:public\.)?(fin_\w+)([^;]*);/gi)) {
    for (const [, target, rest] of body.matchAll(/\breferences\s+(?:public\.)?(fin_\w+)\s*(?:\([^)]*\))?([^,]*)/gi)) {
      found.push({ from: table.toLowerCase(), to: target.toLowerCase(), cascade: /on\s+delete\s+(?:cascade|set\s+null)/i.test(rest) });
    }
  }
  return found;
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'docs/supabase-migrations.json'), 'utf8'));
const keys = manifest.cleanInstall.flatMap((file) => foreignKeys(fs.readFileSync(path.join(root, file), 'utf8')));
const reached = new Set(['fin_organizations']);
for (let size = 0; size !== reached.size;) { size = reached.size; for (const key of keys) if (reached.has(key.to)) reached.add(key.from); }
assert(reached.size > 100, `leitor das migrations alcançou só ${reached.size} tabela(s); revise o padrão`);

const list = seed.slice(seed.indexOf('function scopedTables'), seed.indexOf('async function clearAppendOnly'));
const removed = new Map([...list.matchAll(/'(fin_\w+)'/g)].map((match, index) => [match[1], index])); // última ocorrência: é quando a tabela fica vazia
const blocking = keys.filter((key) => !key.cascade && key.from !== key.to && reached.has(key.from) && reached.has(key.to));

const missing = [...new Set(blocking.map((key) => key.from))].filter((table) => !removed.has(table) && !APPEND_ONLY_TABLES.includes(table)).sort();
assert.deepEqual(missing, [], `o reset da Demo não remove: ${missing.join(', ')}. Inclua em scopedTables (scripts/demo/seed.mjs) antes das tabelas que elas referenciam`);
const late = [...new Set(blocking.filter((key) => removed.has(key.from) && removed.has(key.to) && removed.get(key.from) > removed.get(key.to)).map((key) => `${key.from} depois de ${key.to}`))];
assert.deepEqual(late, [], `ordem do reset da Demo: ${late.join('; ')}. A tabela que referencia sai primeiro`);

// O que o banco não deixa o service role apagar não pode estar na lista (a exclusão seria recusada): o reset confere antes de começar.
for (const table of APPEND_ONLY_TABLES) {
  assert(blocking.some((key) => key.from === table), `${table} não bloqueia mais o reset: tire da exceção`);
  assert(!removed.has(table), `${table} já está em scopedTables: tire da exceção`);
}
const reset = seed.slice(seed.indexOf('async function resetDemo'));
assert(reset.indexOf('clearAppendOnly(scope)') > -1 && reset.indexOf('clearAppendOnly(scope)') < reset.indexOf('deleteStorageObjects('), 'a conferência vem antes de apagar arquivos e tabelas');
console.log(`Reset da Demo cobre as ${new Set(blocking.map((key) => key.from)).size} tabelas que alcançam a organização, na ordem das chaves.`);
if (process.argv.includes('--keys')) for (const key of keys) console.log(`${key.from}|${key.to}|${key.cascade ? 'c' : 'a'}`);
