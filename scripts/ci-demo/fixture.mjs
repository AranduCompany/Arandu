#!/usr/bin/env node
// Fixture efêmera da Demo canônica (somente CI/local descartável).
//
// capture: depois de um seed oficial REAL (API, JWT das personas, quotas e
//   Retry-After intactos), copia os dados de public, auth.users/identities e
//   storage.buckets/objects + os binários e xattrs do Storage, com hash de
//   conteúdo por tabela e proveniência. auth.users sai SANITIZADO (senha e
//   tokens vazios) e o conjunto inteiro passa por varredura de segredos antes
//   de ser gravado: o cache do Actions é legível por código de PR e não guarda
//   segredo algum.
// restore: num stack local recém-criado com as MESMAS migrations, valida
//   destino, proveniência, conjunto exato de arquivos, tamanhos, hashes e o tar
//   ANTES de qualquer operação destrutiva; substitui os dados, prova
//   equivalência por tabela, todas as chaves estrangeiras e os metadados do
//   Storage, e só então grava as senhas fictícias do stack. Não é evidência de
//   operação real: check pela API, pool, recovery, E2E, jornadas e ataques
//   continuam rodando sobre este estado; main, agenda, execução manual e cache
//   ausente rodam o seed real.
// key: chave do cache (dia UTC + hash de migrations, api/, lib/, seed, stack e
//   deste script): só reaproveita o que as mesmas entradas produziriam hoje.
//
//   node scripts/ci-demo/fixture.mjs key | capture <dir> | restore <dir>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isDemoEmail } from '../../lib/finance/demo-guard.mjs';
import { workspacePassword, workspaceSlugFromEmail } from '../../lib/finance/demo-workspaces.mjs';
import { localViolations } from './assert-local.mjs';

export const KEY_INPUTS = Object.freeze(['api', 'lib', 'docs/supabase-migrations.json', 'scripts/demo', 'scripts/pilot-local/up.sh',
  'scripts/pilot-local/docker-compose.yml', 'scripts/ci-demo/run.sh', 'scripts/ci-demo/seed-pool.mjs', 'scripts/ci-demo/seed-coordination.mjs',
  'scripts/ci-demo/fixture.mjs', 'scripts/ci-demo/assert-local.mjs', 'package-lock.json']);
export const FILES = Object.freeze({ 'data.sql': 64 << 20, 'storage.tar': 256 << 20, 'storage-xattrs.json': 8 << 20 });
const MANIFEST_MAX = 1 << 20;
const PROJECT = 'arandu-pilot-local';
const DB = `${PROJECT}-db-1`;
const STORAGE = `${PROJECT}-storage-1`;
// Colunas de auth.users que nunca saem do stack: credencial e tokens de uso único.
export const AUTH_SECRET_COLUMNS = Object.freeze(['encrypted_password', 'confirmation_token', 'recovery_token', 'email_change_token_current',
  'email_change_token_new', 'phone_change_token', 'reauthentication_token']);
// O backend de arquivos do Storage guarda content-type e cache-control em
// xattrs (fs-xattr); o tar do contêiner não os preserva, então vão à parte.
const XATTRS_READ = `const x=require('/app/node_modules/fs-xattr'),fs=require('fs'),p=require('path');const out={};
const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)){const f=p.join(d,e.name);if(e.isDirectory())walk(f);else{const a={};
for(const k of x.listSync(f).sort())a[k]=x.getSync(f,k).toString('base64');out[p.relative('/var/lib/storage',f)]=a;}}};walk('/var/lib/storage');process.stdout.write(JSON.stringify(out));`;
const XATTRS_WRITE = `const x=require('/app/node_modules/fs-xattr'),p=require('path');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
for(const [f,a] of Object.entries(JSON.parse(s)))for(const [k,v] of Object.entries(a))x.setSync(p.join('/var/lib/storage',f),k,Buffer.from(v,'base64'));});`;
const AUX = [['auth', 'identities'], ['storage', 'buckets'], ['storage', 'objects']];

function files(entry) {
  if (!fs.existsSync(entry)) throw Error(`fixture_key_input_missing:${entry}`);
  if (fs.statSync(entry).isFile()) return [entry];
  return fs.readdirSync(entry, { withFileTypes: true }).filter((d) => !d.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name)).flatMap((d) => files(path.join(entry, d.name)));
}

/** Arquivos SQL das migrations registradas também entram na chave. */
export function fixtureKey({ day = new Date().toISOString().slice(0, 10), root = '.' } = {}) {
  const cwd = process.cwd(); process.chdir(root);
  try {
    const registry = JSON.parse(fs.readFileSync('docs/supabase-migrations.json', 'utf8'));
    const sql = JSON.stringify(registry).match(/docs\/[\w./-]+\.sql/g) || [];
    if (!sql.length) throw Error('fixture_key_without_migrations');
    const hash = crypto.createHash('sha256');
    for (const file of [...new Set([...KEY_INPUTS.flatMap(files), ...sql])].sort()) hash.update(`${file}\0`).update(fs.readFileSync(file)).update('\0');
    const images = fs.readFileSync('scripts/ci-demo/run.sh', 'utf8').match(/sha256:[a-f0-9]{64}/g);
    hash.update(images.join(','));
    return `demo-fixture-v2-${day}-${hash.digest('hex').slice(0, 32)}`;
  } finally { process.chdir(cwd); }
}

/** Chave do job (CI_DEMO_FIXTURE_KEY) recalculada para o mesmo dia: entradas iguais. */
export function jobKey() {
  const given = process.env.CI_DEMO_FIXTURE_KEY;
  if (!given) return fixtureKey();
  const day = given.match(/^demo-fixture-v2-(\d{4}-\d{2}-\d{2})-[a-f0-9]{32}$/)?.[1];
  if (!day || fixtureKey({ day }) !== given) throw Error('fixture_job_key_mismatch');
  return given;
}

/** Quem produziu: só a main ou a própria ref podem ser reaproveitadas. */
export function provenance(env = process.env) {
  return { event: env.GITHUB_EVENT_NAME || 'local', ref: env.GITHUB_REF || 'local', sha: env.GITHUB_SHA || 'local', run_id: env.GITHUB_RUN_ID || 'local' };
}
export function trustedProducer(producer, env = process.env) {
  if (!producer || typeof producer.ref !== 'string') return false;
  if (producer.ref === 'refs/heads/main' && producer.event === 'push') return true;
  return producer.ref === (env.GITHUB_REF || 'local'); // o próprio candidato reaproveitando o que ele gerou
}

/**
 * Validação estrutural antes de qualquer escrita: versão, chave, proveniência,
 * conjunto EXATO de arquivos, tamanhos, formato dos hashes e tabelas.
 */
export function verifyManifest(manifest, { key, dirFiles, sizes = {}, env = process.env }) {
  if (manifest?.version !== 2 || manifest.key !== key) throw Error('fixture_key_mismatch');
  if (!trustedProducer(manifest.producer, env)) throw Error('fixture_untrusted_producer');
  const expected = [...Object.keys(FILES), 'manifest.json'].sort().join(',');
  if ([...dirFiles].sort().join(',') !== expected) throw Error('fixture_unexpected_file_set');
  if (Object.keys(manifest.files || {}).sort().join(',') !== Object.keys(FILES).sort().join(',')) throw Error('fixture_manifest_files_incomplete');
  for (const [file, hash] of Object.entries(manifest.files)) {
    if (!/^[a-f0-9]{64}$/.test(String(hash))) throw Error(`fixture_hash_format:${file}`);
    if (!(sizes[file] > 0) || sizes[file] > FILES[file]) throw Error(`fixture_file_size:${file}`);
  }
  const tables = Object.entries(manifest.tables || {});
  if (!tables.length || tables.some(([name, value]) => !/^(public|auth|storage)\.[a-z0-9_]+$/.test(name) || !/^\d+:[a-f0-9]{32}$|^0:$/.test(value))) throw Error('fixture_manifest_tables_invalid');
  if (!manifest.tables['auth.users'] || !manifest.tables['public.fin_organizations']) throw Error('fixture_manifest_tables_invalid');
  return true;
}

/** Entradas do tar (ustar/GNU): só arquivos e diretórios relativos, sem `..`, link ou dispositivo. */
export function tarEntries(buffer) {
  const entries = []; let offset = 0; let longName = null;
  const text = (start, length) => buffer.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '');
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const stored = header.subarray(148, 156).toString().replace(/\0.*$/s, '').trim();
    let sum = 0; for (let i = 0; i < 512; i += 1) sum += i >= 148 && i < 156 ? 32 : header[i];
    if (!/^[0-7]+$/.test(stored) || parseInt(stored, 8) !== sum) throw Error('fixture_tar_checksum');
    const size = parseInt(text(offset + 124, 12).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0) throw Error('fixture_tar_size');
    const type = String.fromCharCode(header[156] || 48);
    const prefix = text(offset + 345, 155);
    const body = offset + 512;
    if (body + size > buffer.length) throw Error('fixture_tar_truncated');
    if (type === 'L') { longName = buffer.subarray(body, body + size).toString('utf8').replace(/\0.*$/s, ''); offset = body + Math.ceil(size / 512) * 512; continue; }
    const name = longName ?? (prefix ? `${prefix}/${text(offset, 100)}` : text(offset, 100));
    longName = null;
    if (!['0', '5'].includes(type)) throw Error(`fixture_tar_entry_type:${type}`);
    const clean = name.replace(/^\.\//, '').replace(/\/$/, '');
    if (name.startsWith('/') || clean.split('/').some((part) => part === '..') || /[\0\\]/.test(name)) throw Error('fixture_tar_path');
    entries.push({ name: clean, type: type === '5' ? 'dir' : 'file', size });
    offset = body + Math.ceil(size / 512) * 512;
  }
  if (!entries.some((e) => e.type === 'file')) throw Error('fixture_tar_empty');
  return entries;
}

/** Padrões e valores que não podem existir no conteúdo armazenado. */
export function secretFindings(chunks, literals = []) {
  const patterns = [
    ['bcrypt', /\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}/],
    ['jwt', /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
    ['private_key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ['signed_url', /[?&](?:token|X-Amz-Signature|sig)=[A-Za-z0-9._%-]{20,}/],
    ['provider_key', /\b(?:sk_live|sk_test|re_[A-Za-z0-9]{16,}|ghp_|github_pat_|xox[bap]-)/]
  ];
  const found = [];
  for (const [label, chunk] of Object.entries(chunks)) {
    const text = Buffer.isBuffer(chunk) ? chunk.toString('latin1') : String(chunk);
    for (const [name, pattern] of patterns) if (pattern.test(text)) found.push(`${label}:${name}`);
    for (const literal of literals) if (literal && literal.length >= 12 && text.includes(literal)) found.push(`${label}:stack_secret`);
  }
  return found;
}

function stackEnv() {
  const read = (file) => (fs.existsSync(file) ? Object.fromEntries(fs.readFileSync(file, 'utf8').split('\n')
    .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')])) : {});
  const values = { ...read('scripts/pilot-local/.state/.env'), ...read('scripts/pilot-local/.state/demo.env') };
  if (!values.PGPW) throw Error('fixture_requires_local_stack');
  return values;
}

/** Valores de segredo do stack (por nome), nunca URLs ou portas. */
export function stackSecrets(values) {
  return Object.entries(values).filter(([name]) => /PW|SECRET|KEY|PASSWORD|TOKEN/.test(name)).map(([, value]) => value);
}

/** Destino só pode ser o stack descartável deste runner: URLs locais e contêineres do projeto local. */
export function assertLocalTarget(env = process.env, inspect = (name) => execFileSync('docker', ['inspect', '--format', '{{index .Config.Labels "com.docker.compose.project"}}', name], { encoding: 'utf8' }).trim()) {
  if (env.ARANDU_ENV !== 'demo' || env.ARANDU_DEMO_CONFIRM !== 'local') throw Error('fixture_target_not_local_demo');
  const problems = localViolations(env);
  if (problems.length || !env.SUPABASE_URL) throw Error(`fixture_target_not_local:${problems.join(';') || 'SUPABASE_URL'}`);
  for (const name of [DB, STORAGE]) if (inspect(name) !== PROJECT) throw Error(`fixture_target_container:${name}`);
  return true;
}

function psql(sql, { input } = {}) {
  // Senha só por ambiente (`-e NOME`): mensagens de erro do execFileSync repetem os argumentos.
  return execFileSync('docker', ['exec', '-i', '-e', 'PGPASSWORD', DB, 'psql', '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-q', '-At', ...(sql ? ['-c', sql] : [])], { input, encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, PGPASSWORD: stackEnv().PGPW } });
}
function publicTables() {
  return psql("select tablename from pg_tables where schemaname='public' order by 1").trim().split('\n').filter(Boolean).map((t) => ['public', t]);
}
function authUserColumns({ writable = false } = {}) {
  // Colunas geradas (ex.: confirmed_at) entram no fingerprint, não no COPY.
  return psql(`select column_name from information_schema.columns where table_schema='auth' and table_name='users'${writable ? " and is_generated <> 'ALWAYS'" : ''} order by ordinal_position`).trim().split('\n');
}
/** auth.users projetado com senha e tokens vazios: é isso que se captura, compara e restaura. */
function sanitizedUsers(columns = authUserColumns()) {
  return `select ${columns.map((c) => (AUTH_SECRET_COLUMNS.includes(c) ? `''::varchar as "${c}"` : `"${c}"`)).join(', ')} from auth.users`;
}
/** Hash por tabela do conteúdo ordenado (todas as colunas), não só contagem. */
function fingerprint(tables) {
  const out = {};
  const agg = (from) => `select count(*)||':'||coalesce(md5(string_agg(t::text, E'\\n' order by t::text)),'') from (${from}) t`;
  out['auth.users'] = psql(agg(sanitizedUsers())).trim();
  for (const [schema, table] of tables) out[`${schema}.${table}`] = psql(agg(`select * from ${schema}."${table}"`)).trim();
  return out;
}
/** Toda chave estrangeira de public verificada depois da carga com gatilhos desligados (uma consulta só). */
export function foreignKeyViolations() {
  const rows = psql(`select c.conname, c.conrelid::regclass, c.confrelid::regclass,
      (select string_agg(quote_ident(a.attname), ',' order by k.i) from unnest(c.conkey) with ordinality k(n,i) join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.n),
      (select string_agg(quote_ident(a.attname), ',' order by k.i) from unnest(c.confkey) with ordinality k(n,i) join pg_attribute a on a.attrelid=c.confrelid and a.attnum=k.n)
    from pg_constraint c where c.contype='f' and c.connamespace='public'::regnamespace order by 1`).trim().split('\n').filter(Boolean);
  if (!rows.length) return { checked: 0, bad: [] };
  const checks = rows.map((row) => {
    const [name, child, parent, cols, refs] = row.split('|');
    const c = cols.split(','), r = refs.split(',');
    return `select '${name.replace(/'/g, "''")}' as name where exists (select 1 from ${child} x where ${c.map((col) => `x.${col} is not null`).join(' and ')} and not exists (select 1 from ${parent} y where ${c.map((col, i) => `y.${r[i]} = x.${col}`).join(' and ')}))`;
  });
  const bad = psql(checks.join('\nunion all\n')).trim().split('\n').filter(Boolean);
  return { checked: rows.length, bad };
}

function capture(dir) {
  assertLocalTarget();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (fs.readdirSync(dir).length) throw Error('fixture_capture_dir_not_empty');
  const stack = stackEnv();
  const emails = psql('select email from auth.users order by 1').trim().split('\n').filter(Boolean);
  if (!emails.length || emails.some((email) => !isDemoEmail(email))) throw Error('fixture_capture_non_demo_account');
  const tables = [...publicTables(), ...AUX];
  const args = tables.flatMap(([s, t]) => ['-t', `${s}."${t}"`]);
  let dump = execFileSync('docker', ['exec', '-e', 'PGPASSWORD', DB, 'pg_dump', '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres',
    '--data-only', '--disable-triggers', '--no-owner', '--no-privileges', ...args], { maxBuffer: 1 << 30, env: { ...process.env, PGPASSWORD: stack.PGPW } }).toString();
  const columns = authUserColumns({ writable: true });
  const users = psql(`copy (${sanitizedUsers(columns)}) to stdout`);
  dump = `${dump}\nset session_replication_role = replica;\ncopy auth.users (${columns.map((c) => `"${c}"`).join(', ')}) from stdin;\n${users}\\.\n`;
  const tar = execFileSync('docker', ['exec', STORAGE, 'tar', '-C', '/var/lib/storage', '-cf', '-', '.'], { maxBuffer: 1 << 30 });
  tarEntries(tar);
  const attrs = execFileSync('docker', ['exec', STORAGE, 'node', '-e', XATTRS_READ], { maxBuffer: 1 << 28 });
  if (!Object.keys(JSON.parse(attrs)).length) throw Error('fixture_capture_storage_empty');
  // Fail-closed: nada com cara de credencial nem valor de segredo do stack vai ao cache.
  const literals = stackSecrets(stack);
  const findings = secretFindings({ 'data.sql': dump, 'storage.tar': tar, 'storage-xattrs.json': attrs }, literals);
  if (findings.length) throw Error(`fixture_capture_secret_found:${findings.join(',')}`);
  fs.writeFileSync(path.join(dir, 'data.sql'), dump, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'storage.tar'), tar, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'storage-xattrs.json'), attrs, { mode: 0o600 });
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex');
  const manifest = { version: 2, key: jobKey(), producer: provenance(), tables: fingerprint(tables), files: Object.fromEntries(Object.keys(FILES).map((f) => [f, sha(f)])) };
  if (!Number(manifest.tables['auth.users'].split(':')[0]) || !Number(manifest.tables['public.fin_organizations'].split(':')[0])) throw Error('fixture_capture_from_empty_seed');
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1), { mode: 0o600 });
  return manifest;
}

function restore(dir) {
  assertLocalTarget();
  // Tudo validado antes da primeira escrita destrutiva.
  const listing = fs.readdirSync(dir);
  for (const name of listing) { const st = fs.lstatSync(path.join(dir, name)); if (!st.isFile() || st.isSymbolicLink()) throw Error(`fixture_not_regular_file:${name}`); }
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath) || fs.statSync(manifestPath).size > MANIFEST_MAX) throw Error('fixture_manifest_missing_or_large');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const sizes = Object.fromEntries(listing.map((name) => [name, fs.statSync(path.join(dir, name)).size]));
  verifyManifest(manifest, { key: jobKey(), dirFiles: listing, sizes });
  const content = Object.fromEntries(Object.keys(FILES).map((f) => [f, fs.readFileSync(path.join(dir, f))]));
  for (const [file, hash] of Object.entries(manifest.files)) {
    if (crypto.createHash('sha256').update(content[file]).digest('hex') !== hash) throw Error(`fixture_file_tampered:${file}`);
  }
  tarEntries(content['storage.tar']);
  const attrs = JSON.parse(content['storage-xattrs.json'].toString('utf8'));
  if (Object.keys(attrs).some((f) => f.startsWith('/') || f.split('/').includes('..'))) throw Error('fixture_xattr_path');
  const findings = secretFindings(content, stackSecrets(stackEnv()));
  if (findings.length) throw Error(`fixture_restore_secret_found:${findings.join(',')}`);
  const tables = [...publicTables(), ...AUX];
  const expected = ['auth.users', ...tables.map(([s, t]) => `${s}.${t}`)].sort().join(',');
  if (Object.keys(manifest.tables).sort().join(',') !== expected) throw Error('fixture_schema_tables_differ');
  // Banco recém-migrado: apaga dados (inclusive linhas criadas pelas próprias
  // migrations, que voltam idênticas do dump) e carrega o estado capturado
  // numa única transação.
  const all = [...tables, ['auth', 'users']];
  const truncate = `set session_replication_role=replica; truncate ${all.map(([s, t]) => `${s}."${t}"`).join(', ')} cascade;`;
  psql(null, { input: `begin;\n${truncate}\n${content['data.sql'].toString('utf8')}\ncommit;\n` });
  execFileSync('docker', ['exec', STORAGE, 'sh', '-c', 'rm -rf /var/lib/storage/* && mkdir -p /var/lib/storage']);
  execFileSync('docker', ['exec', '-i', STORAGE, 'tar', '-C', '/var/lib/storage', '-xf', '-'], { input: content['storage.tar'] });
  execFileSync('docker', ['exec', '-i', STORAGE, 'node', '-e', XATTRS_WRITE], { input: content['storage-xattrs.json'] });
  const restoredAttrs = execFileSync('docker', ['exec', STORAGE, 'node', '-e', XATTRS_READ], { maxBuffer: 1 << 28 }).toString();
  if (restoredAttrs !== content['storage-xattrs.json'].toString('utf8')) throw Error('fixture_storage_metadata_not_equivalent');
  const now = fingerprint(tables);
  const diff = Object.keys(manifest.tables).filter((k) => manifest.tables[k] !== now[k]);
  if (diff.length) throw Error(`fixture_restore_not_equivalent:${diff.slice(0, 5).join(',')}`);
  const fk = foreignKeyViolations();
  if (fk.bad.length) throw Error(`fixture_restore_foreign_keys:${fk.bad.slice(0, 5).join(',')}`);
  // Senha da Demo é segredo do stack (gerada a cada `up`), não estado de
  // negócio: depois das provas, as contas fictícias recebem a senha deste
  // stack pela mesma derivação do seed oficial.
  const secret = process.env.ARANDU_DEMO_PASSWORD;
  if (!secret || secret.length < 12) throw Error('fixture_restore_requires_demo_password');
  const emails = psql('select email from auth.users order by 1').trim().split('\n').filter(Boolean);
  if (!emails.length || emails.some((email) => !isDemoEmail(email))) throw Error('fixture_restore_non_demo_account');
  const quote = (v) => `'${String(v).replace(/'/g, "''")}'`;
  const values = emails.map((email) => `(${quote(email)}, ${quote(workspaceSlugFromEmail(email) ? workspacePassword(secret, email) : secret)})`).join(',');
  psql(null, { input: `update auth.users u set encrypted_password = extensions.crypt(v.pw, extensions.gen_salt('bf')) from (values ${values}) v(email, pw) where u.email = v.email;\n` });
  return { tables: Object.keys(now).length, rows: Object.values(now).reduce((a, v) => a + Number(v.split(':')[0]), 0), foreign_keys_checked: fk.checked, producer: manifest.producer.ref };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, dir] = process.argv.slice(2);
  const started = Date.now();
  if (command === 'key') console.log(fixtureKey());
  else if (command === 'capture' && dir) console.log('DEMO_FIXTURE_CAPTURED ' + JSON.stringify({ key: capture(path.resolve(dir)).key, seconds: (Date.now() - started) / 1000 }));
  else if (command === 'restore' && dir) console.log('DEMO_FIXTURE_RESTORED ' + JSON.stringify({ ...restore(path.resolve(dir)), seconds: (Date.now() - started) / 1000 }));
  else { console.error('uso: fixture.mjs key | capture <dir> | restore <dir>'); process.exit(2); }
}
