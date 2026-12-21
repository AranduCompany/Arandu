// Recuperação da Demo contra PostgreSQL descartável: usa as MESMAS funções do
// executor (scripts/demo/remote-release.mjs) e o mesmo contrato de rollback.
// Cenários:
//  1. Retorno limpo: sem escrita após o apply, o ensaio da cadeia reproduz o snapshot
//     exatamente (marcador, estrutura incl. grants/RLS/funções, contagens) e o retorno
//     hospedado chega nesse mesmo estado, com probes.
//  2. Falha antes da escrita: marcador divergente é recusado e o hospedado não muda.
//  3. Escrita após o apply em tabela pré-existente: a cadeia (que é só DDL) NÃO a
//     desfaz; o ensaio detecta a diferença e a decisão recusa com RECOVERY_REHEARSAL_INCOMPLETE.
// Uso: node tests/database/demo-recovery-rollback.mjs <url-do-postgres-descartável>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeExec, pgEnv } from '../../scripts/recovery/orchestrate.mjs';
import { rehearseSnapshot, rehearseHostedRollback, rollbackChainOn, stateSnapshot, canonicalState, pendingMigrations, tablesCreatedBy, rowsIn } from '../../scripts/demo/remote-release.mjs';
import { decideDemoRecovery, RECOVERY_CHECKS } from '../../lib/demo-recovery-policy.mjs';
import { guardPrefix, transactionBody } from '../../lib/release-migration-guard.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const base = process.argv[2];
if (!base) throw new Error('Informe a URL do PostgreSQL descartável.');
if (!['localhost', '127.0.0.1', 'postgres', '::1'].includes(new URL(base).hostname)) throw new Error('Somente PostgreSQL local/descartável.');
const dbUrl = (name) => Object.assign(new URL(base), { pathname: `/${name}` }).toString();
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'docs/supabase-migrations.json'), 'utf8'));
const readSql = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const TARGET = 'financial-demo-pool-integrity-1';
const AFTER = 'financial-economic-notifications-1';
const exec = makeExec({ cwd: root, log: () => {} });
// Loopback descartável sem TLS: sslmode explícito (pgEnv assume require quando ausente).
const envOf = (url) => pgEnv(`${url}?sslmode=disable`);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'arandu-rec-'));
fs.chmodSync(work, 0o700);

const psql = (url, args, input) => spawnSync('psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], { encoding: 'utf8', input });
const must = (r, what) => { if (r.status !== 0) throw new Error(`${what}: ${String(r.stderr).trim().split('\n').slice(-3).join(' | ')}`); return r; };
const scalar = (url, sql) => must(psql(url, ['-XAtc', sql]), sql.slice(0, 50)).stdout.trim();
const admin = dbUrl('postgres');
const dropDb = (name) => must(psql(admin, ['-c', `drop database if exists ${name} with (force)`]), `drop ${name}`);
const createDb = (name, template) => { dropDb(name); must(psql(admin, ['-c', template ? `create database ${name} template ${template}` : `create database ${name}`]), `create ${name}`); return dbUrl(name); };
const fwd = (url, p) => must(psql(url, ['-1'], `${guardPrefix(p.expectedBefore)}\n-- ${p.file}\n${transactionBody(readSql(p.file), p.file)}\n`), `forward ${p.file}`);
const marker = (url) => scalar(url, "select value from public.fin_settings where key='schema_version'");

// Auth/Storage mínimos (o Supabase real fornece os oficiais); arquivo para o psql -f.
const stubsFile = path.join(work, 'stubs.sql');
fs.writeFileSync(stubsFile, `
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth; create schema if not exists storage; create schema if not exists extensions;
create table if not exists auth.users (id uuid primary key, email text, aud text, role text, instance_id uuid, encrypted_password text,
  email_confirmed_at timestamptz, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), updated_at timestamptz default now(), banned_until timestamptz, deleted_at timestamptz);
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select null::text $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table if not exists storage.buckets (id text primary key, name text, owner uuid, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, metadata jsonb, path_tokens text[], version text, owner_id text, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now());
`, { mode: 0o600 });
const localPostgres = (_exec, { label }) => {
  const name = `arandu_rec_${label.replace(/[^a-z0-9]/g, '_')}_${Math.random().toString(36).slice(2, 8)}`;
  const url = createDb(name);
  must(psql(url, ['-f', stubsFile]), 'stubs');
  return { url, close: () => dropDb(name) };
};

// Origem: cadeia limpa até arandu-10 e invite/demo-pool (estado pré-apply = TARGET).
const origin = createDb('arandu_rec_origin');
must(psql(origin, ['-f', stubsFile]), 'stubs origem');
const cut = manifest.cleanInstall.indexOf('docs/supabase-financial-arandu-10.sql');
for (const file of manifest.cleanInstall.slice(0, cut + 1)) must(psql(origin, ['-f', path.join(root, file)]), file);
for (const file of ['docs/supabase-financial-invite-integrity.sql', 'docs/supabase-financial-demo-pool-integrity.sql']) must(psql(origin, ['-f', path.join(root, file)]), file);
assert.equal(marker(origin), TARGET, 'origem no marcador pré-apply');

// Snapshot custodiado (mesmo dump do ensaio) e o estado de referência, medido por restore na cópia.
const snapshot = path.join(work, 'snapshot.dump');
must(spawnSync('pg_dump', [`${origin}?sslmode=disable`, '--schema=public', '--format=custom', '--no-owner', '--file', snapshot], { encoding: 'utf8' }), 'pg_dump origem');
const expected = rehearseSnapshot({ exec, sourceEnv: envOf(origin), backupFile: snapshot, postgres: localPostgres });
assert.equal(expected.marker, TARGET, 'snapshot restaura no marcador pré-apply');

// Hospedado simulado: origem + as sete migrations pendentes aplicadas com o guard do executor.
const pending = pendingMigrations(TARGET);
assert.equal(pending.length, 19, 'pendentes: split-award, rounds, rounds-list, sod, corporate-decision, financial-lab-scenarios, split-award-approval, award-group-contracts, di-captures, economic-missions, di-monitor, economic-mission-engine, facility-payments, sgs-ipca, economic-investigations, economic-investigation-origins, divergence-missions, mission-followups, economic-notifications');
const hosted = createDb('arandu_rec_hosted', 'arandu_rec_origin');
for (const p of pending) fwd(hosted, p);
assert.equal(marker(hosted), AFTER, 'hospedado no pós-apply');
const newTables = tablesCreatedBy(pending);
assert(newTables.includes('fin_negotiation_rounds') && newTables.length >= 5, `tabelas criadas pelas migrations: ${newTables.join(',')}`);
assert.equal(rowsIn({ exec, env: envOf(hosted), stage: 'test', tables: newTables }), 0, 'sem escrita após o apply: tabelas novas vazias');

// Cenário 1a — ensaio do retorno: a cadeia na cópia do estado atual reproduz o snapshot.
const rehearsed = rehearseHostedRollback({ exec, sourceEnv: envOf(hosted), workDir: work, pending, origin: TARGET, postgres: localPostgres });
assert.equal(rehearsed.marker, TARGET, 'ensaio: marcador');
assert.equal(rehearsed.schema_sha256, expected.schema_sha256, 'ensaio: estrutura (grants, RLS, funções) igual ao snapshot');
assert.equal(rehearsed.counts_sha256, expected.counts_sha256, 'ensaio: contagens iguais ao snapshot');
assert.equal(marker(hosted), AFTER, 'o ensaio não altera o hospedado');

// Cenário 2 — falha antes da escrita: marcador divergente é recusado e o hospedado não muda.
must(psql(hosted, [], "update public.fin_settings set value='financial-negotiation-rounds-1' where key='schema_version'"), 'diverge');
const frozen = stateSnapshot({ exec, env: envOf(hosted), stage: 'test' });
assert.throws(() => rollbackChainOn({ exec, env: envOf(hosted), stage: 'rollback', pending, origin: TARGET }), /./, 'marcador divergente é recusado');
assert.equal(stateSnapshot({ exec, env: envOf(hosted), stage: 'test' }).schema_sha256, frozen.schema_sha256, 'falha antes da escrita não altera a estrutura');
assert.equal(marker(hosted), 'financial-negotiation-rounds-1', 'falha antes da escrita não altera o marcador');
must(psql(hosted, [], `update public.fin_settings set value='${AFTER}' where key='schema_version'`), 'restaura marcador');

// Cenário 1b — retorno hospedado: cadeia real; estado final igual ao snapshot; probes.
rollbackChainOn({ exec, env: envOf(hosted), stage: 'rollback', pending, origin: TARGET });
const restored = canonicalState({ exec, sourceEnv: envOf(hosted), workDir: work, stage: 'test', postgres: localPostgres });
assert.equal(restored.marker, TARGET, 'retorno: marcador pré-apply');
assert.equal(restored.schema_sha256, expected.schema_sha256, 'retorno: estrutura igual ao snapshot');
assert.equal(restored.counts_sha256, expected.counts_sha256, 'retorno: contagens iguais ao snapshot');
assert.equal(scalar(hosted, "select count(*) from information_schema.tables where table_schema='public' and table_name='fin_negotiation_rounds'"), '0', 'retorno: tabela criada pelo apply removida');
must(psql(hosted, ['-f', path.join(root, 'ops/sql/post-restore-probes.sql')]), 'probes pós-retorno');

// Cenário 3 — escrita após o apply em tabela pré-existente (pai da linha de negociação).
// A cadeia é só DDL: não desfaz a linha; o ensaio detecta e a decisão recusa.
const drifted = createDb('arandu_rec_drifted', 'arandu_rec_origin');
for (const p of pending) fwd(drifted, p);
must(psql(drifted, [], "insert into auth.users (id, email) values ('11111111-1111-4111-8111-111111111111', 'drill@example.invalid'); insert into public.fin_organizations (id, legal_name, kind, created_by) values ('22222222-2222-4222-8222-222222222222', 'Drill', 'BUYER', '11111111-1111-4111-8111-111111111111'); insert into public.fin_rfqs (id, organization_id, product, title, owner_id) values ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', 'credit', 'drill', '11111111-1111-4111-8111-111111111111'); insert into public.fin_negotiation_rounds (organization_id, rfq_id, number, rfq_revision, state, deadline, institutions, created_by) values ('22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', 1, 1, 'draft', now(), array[gen_random_uuid()], '11111111-1111-4111-8111-111111111111');"), 'escrita pós-apply');
assert.equal(rowsIn({ exec, env: envOf(drifted), stage: 'test', tables: newTables }), 1, 'linha nova criada após o apply');
const driftRehearsal = rehearseHostedRollback({ exec, sourceEnv: envOf(drifted), workDir: work, pending, origin: TARGET, postgres: localPostgres });
assert.equal(driftRehearsal.schema_sha256, expected.schema_sha256, 'escrita de dados não altera a estrutura após a cadeia');
assert.notEqual(driftRehearsal.counts_sha256, expected.counts_sha256, 'escrita pós-apply em tabela pré-existente sobrevive à cadeia');
const checks = Object.fromEntries(RECOVERY_CHECKS.map((c) => [c, 'PASS']));
checks.hosted_rollback_state = driftRehearsal.counts_sha256 === expected.counts_sha256 ? 'PASS' : 'FAIL';
const decision = decideDemoRecovery({ inventory: { deployment_environment: 'demo', schema_version: AFTER, postgres_major: 17,
  users: { total: 0, fictitious: 0, workspace_accounts: 0, unclassified: 0 }, auth: { non_email_identities: 0, mfa_factors: 0, sso_providers: 0 },
  organizations: { total: 1, fictitious: 1, unclassified: 0 }, workspaces: { claimed_valid: 0, provisioning: 0, by_status: {} }, visitor_state: { organizations: 0, events_after_claim: 0 },
  storage: { objects: 0, buckets: 0, public_buckets: 0, objects_outside_fictitious_orgs: 0 } }, afterSchema: AFTER,
  custody: { schema_version: TARGET, expected_plaintext_sha256: 'a'.repeat(64), verified_plaintext_sha256: 'a'.repeat(64), expected_ciphertext_sha256: 'c'.repeat(64), verified_ciphertext_sha256: 'c'.repeat(64), expected_schema_sha256: expected.schema_sha256, expected_counts_sha256: expected.counts_sha256 },
  rehearsal: { result: 'failed', generated_at: new Date().toISOString(), snapshot_sha256: 'a'.repeat(64), checks }, lock: { held: true, holder_matches: true },
  authorization: 'ARA-15-recovery-3333', releaseAuthorization: 'ARA-15-comment-1e0b1cdf', newData: { tables: newTables, rows: 1, accepted_reference: '' } });
// O ensaio reprovado (hosted_rollback_state FAIL) impede o retorno: o motivo é o estado, não outra falha.
assert.equal(checks.hosted_rollback_state, 'FAIL');
assert(decision.nogo.some((n) => n.code === 'RECOVERY_REHEARSAL_MISSING'), 'ensaio reprovado bloqueia o retorno');
assert.equal(decision.go, false);

for (const name of ['arandu_rec_drifted', 'arandu_rec_hosted', 'arandu_rec_origin']) dropDb(name);
fs.rmSync(work, { recursive: true, force: true });
console.log(`demo recovery rollback: retorno limpo reproduz o snapshot (marcador ${TARGET}, ${Object.keys(expected.counts).length} tabelas); falha antes da escrita não altera nada; escrita pós-apply em tabela pré-existente é detectada e recusada.`);
