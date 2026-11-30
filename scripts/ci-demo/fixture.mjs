#!/usr/bin/env node
// Fixture efêmera da Demo canônica (somente CI/local descartável).
//
// capture: depois de um seed oficial REAL (API, JWT das personas, quotas e
//   Retry-After intactos), copia os dados de public, auth.users/identities e
//   storage.buckets/objects + os binários do Storage, com manifesto de
//   contagens e hashes por tabela.
// restore: num stack recém-criado com as MESMAS migrations, substitui os dados
//   pelos capturados e prova equivalência linha a linha (hash por tabela).
//   Não é evidência de operação real: as jornadas, o --check pela API, o pool,
//   o recovery e os ataques continuam rodando sobre este estado; main, agenda,
//   execução manual e cache ausente continuam rodando o seed real.
// key: chave do cache. Muda com migrations, seed, dataset, todo código de API
//   e de domínio (que produziu os dados), stack, este script e o dia UTC
//   (a história é ancorada em "hoje").
//
//   node scripts/ci-demo/fixture.mjs key|capture <dir>|restore <dir>|verify <dir>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isDemoEmail } from '../../lib/finance/demo-guard.mjs';
import { workspacePassword, workspaceSlugFromEmail } from '../../lib/finance/demo-workspaces.mjs';

export const KEY_INPUTS = Object.freeze(['api', 'lib', 'docs/supabase-migrations.json', 'scripts/demo', 'scripts/pilot-local/up.sh',
  'scripts/pilot-local/docker-compose.yml', 'scripts/ci-demo/run.sh', 'scripts/ci-demo/seed-pool.mjs', 'scripts/ci-demo/seed-coordination.mjs',
  'scripts/ci-demo/fixture.mjs', 'package-lock.json']);
const DB = 'arandu-pilot-local-db-1';
const STORAGE = 'arandu-pilot-local-storage-1';
// O backend de arquivos do Storage guarda content-type e cache-control em
// xattrs (fs-xattr); tar do contêiner não os preserva, então vão à parte.
const XATTRS_READ = `const x=require('/app/node_modules/fs-xattr'),fs=require('fs'),p=require('path');const out={};
const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=p.join(d,e.name);if(e.isDirectory())walk(f);else{const a={};
for(const k of x.listSync(f))a[k]=x.getSync(f,k).toString('base64');out[p.relative('/var/lib/storage',f)]=a;}}};walk('/var/lib/storage');process.stdout.write(JSON.stringify(out));`;
const XATTRS_WRITE = `const x=require('/app/node_modules/fs-xattr'),p=require('path');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
for(const [f,a] of Object.entries(JSON.parse(s)))for(const [k,v] of Object.entries(a))x.setSync(p.join('/var/lib/storage',f),k,Buffer.from(v,'base64'));});`;
const AUX = [['auth', 'users'], ['auth', 'identities'], ['storage', 'buckets'], ['storage', 'objects']];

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
    return `demo-fixture-v1-${day}-${hash.digest('hex').slice(0, 32)}`;
  } finally { process.chdir(cwd); }
}

function env() {
  const file = 'scripts/pilot-local/.state/.env';
  const pw = fs.readFileSync(file, 'utf8').match(/^PGPW=(.*)$/m)?.[1];
  if (!pw) throw Error('fixture_requires_local_stack');
  return pw.replace(/^['"]|['"]$/g, '');
}
function psql(sql, { input } = {}) {
  return execFileSync('docker', ['exec', '-i', '-e', `PGPASSWORD=${env()}`, DB, 'psql', '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-q', '-At', ...(sql ? ['-c', sql] : [])], { input, encoding: 'utf8', maxBuffer: 1 << 30 });
}
function publicTables() {
  return psql("select tablename from pg_tables where schemaname='public' order by 1").trim().split('\n').filter(Boolean).map((t) => ['public', t]);
}
/** Hash por tabela do conteúdo ordenado (todas as colunas), não só contagem. */
function fingerprint(tables) {
  const out = {};
  for (const [schema, table] of tables) {
    const q = `select count(*)||':'||coalesce(md5(string_agg(t::text, E'\\n' order by t::text)),'') from ${schema}."${table}" t`;
    out[`${schema}.${table}`] = psql(q).trim();
  }
  return out;
}

function capture(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (fs.readdirSync(dir).length) throw Error('fixture_capture_dir_not_empty');
  const tables = [...publicTables(), ...AUX];
  const args = tables.flatMap(([s, t]) => ['-t', `${s}."${t}"`]);
  const dump = execFileSync('docker', ['exec', '-e', `PGPASSWORD=${env()}`, DB, 'pg_dump', '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres',
    '--data-only', '--disable-triggers', '--no-owner', '--no-privileges', ...args], { maxBuffer: 1 << 30 });
  fs.writeFileSync(path.join(dir, 'data.sql'), dump, { mode: 0o600 });
  const tar = execFileSync('docker', ['exec', STORAGE, 'tar', '-C', '/var/lib/storage', '-cf', '-', '.'], { maxBuffer: 1 << 30 });
  fs.writeFileSync(path.join(dir, 'storage.tar'), tar, { mode: 0o600 });
  const attrs = execFileSync('docker', ['exec', STORAGE, 'node', '-e', XATTRS_READ], { maxBuffer: 1 << 28 });
  if (!Object.keys(JSON.parse(attrs)).length) throw Error('fixture_capture_storage_empty');
  fs.writeFileSync(path.join(dir, 'storage-xattrs.json'), attrs, { mode: 0o600 });
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex');
  const manifest = { version: 1, key: jobKey(), tables: fingerprint(tables), files: { 'data.sql': sha('data.sql'), 'storage.tar': sha('storage.tar'), 'storage-xattrs.json': sha('storage-xattrs.json') } };
  if (!Number(manifest.tables['auth.users'].split(':')[0]) || !Number(manifest.tables['public.fin_organizations'].split(':')[0])) throw Error('fixture_capture_from_empty_seed');
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1), { mode: 0o600 });
  return manifest;
}

/** Chave do job (CI_DEMO_FIXTURE_KEY) recalculada para o mesmo dia: entradas iguais. */
export function jobKey() {
  const given = process.env.CI_DEMO_FIXTURE_KEY;
  if (!given) return fixtureKey();
  const day = given.match(/^demo-fixture-v1-(\d{4}-\d{2}-\d{2})-[a-f0-9]{32}$/)?.[1];
  if (!day || fixtureKey({ day }) !== given) throw Error('fixture_job_key_mismatch');
  return given;
}

export function verifyManifest(manifest, expectedKey) {
  if (manifest?.version !== 1 || manifest.key !== expectedKey) throw Error('fixture_key_mismatch');
  if (!manifest.tables || !Object.keys(manifest.tables).length) throw Error('fixture_manifest_empty');
  return true;
}

function restore(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  verifyManifest(manifest, jobKey());
  for (const [file, hash] of Object.entries(manifest.files)) {
    if (crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex') !== hash) throw Error(`fixture_file_tampered:${file}`);
  }
  const tables = [...publicTables(), ...AUX];
  const captured = Object.keys(manifest.tables).sort().join(',');
  if (captured !== tables.map(([s, t]) => `${s}.${t}`).sort().join(',')) throw Error('fixture_schema_tables_differ');
  // Banco recém-migrado: apaga dados (inclusive linhas criadas pelas próprias
  // migrations, que voltam idênticas do dump) e carrega o estado capturado.
  const truncate = `set session_replication_role=replica; truncate ${tables.map(([s, t]) => `${s}."${t}"`).join(', ')} cascade;`;
  psql(null, { input: `begin;\n${truncate}\n${fs.readFileSync(path.join(dir, 'data.sql'), 'utf8')}\ncommit;\n` });
  execFileSync('docker', ['exec', STORAGE, 'sh', '-c', 'rm -rf /var/lib/storage/* && mkdir -p /var/lib/storage']);
  execFileSync('docker', ['exec', '-i', STORAGE, 'tar', '-C', '/var/lib/storage', '-xf', '-'], { input: fs.readFileSync(path.join(dir, 'storage.tar')) });
  if (!manifest.files['storage-xattrs.json']) throw Error('fixture_storage_metadata_missing');
  execFileSync('docker', ['exec', '-i', STORAGE, 'node', '-e', XATTRS_WRITE], { input: fs.readFileSync(path.join(dir, 'storage-xattrs.json')) });
  const restoredAttrs = execFileSync('docker', ['exec', STORAGE, 'node', '-e', XATTRS_READ], { maxBuffer: 1 << 28 }).toString();
  if (restoredAttrs !== fs.readFileSync(path.join(dir, 'storage-xattrs.json'), 'utf8')) throw Error('fixture_storage_metadata_not_equivalent');
  const now = fingerprint(tables);
  const diff = Object.keys(manifest.tables).filter((k) => manifest.tables[k] !== now[k]);
  if (diff.length) throw Error(`fixture_restore_not_equivalent:${diff.slice(0, 5).join(',')}`);
  // A senha da Demo é segredo do stack (gerada a cada `up`), não estado de
  // negócio: depois da prova de equivalência, as contas fictícias recebem a
  // senha deste stack pela mesma derivação do seed oficial.
  const secret = process.env.ARANDU_DEMO_PASSWORD;
  if (!secret || secret.length < 12) throw Error('fixture_restore_requires_demo_password');
  const emails = psql('select email from auth.users order by 1').trim().split('\n').filter(Boolean);
  if (!emails.length || emails.some((email) => !isDemoEmail(email))) throw Error('fixture_restore_non_demo_account');
  const quote = (v) => `'${String(v).replace(/'/g, "''")}'`;
  const values = emails.map((email) => `(${quote(email)}, ${quote(workspaceSlugFromEmail(email) ? workspacePassword(secret, email) : secret)})`).join(',');
  psql(null, { input: `update auth.users u set encrypted_password = extensions.crypt(v.pw, extensions.gen_salt('bf')) from (values ${values}) v(email, pw) where u.email = v.email;\n` });
  return { tables: Object.keys(now).length, rows: Object.values(now).reduce((a, v) => a + Number(v.split(':')[0]), 0) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, dir] = process.argv.slice(2);
  const started = Date.now();
  if (command === 'key') console.log(fixtureKey());
  else if (command === 'capture' && dir) console.log('DEMO_FIXTURE_CAPTURED ' + JSON.stringify({ key: capture(path.resolve(dir)).key, seconds: (Date.now() - started) / 1000 }));
  else if (command === 'restore' && dir) console.log('DEMO_FIXTURE_RESTORED ' + JSON.stringify({ ...restore(path.resolve(dir)), seconds: (Date.now() - started) / 1000 }));
  else { console.error('uso: fixture.mjs key | capture <dir> | restore <dir>'); process.exit(2); }
}
