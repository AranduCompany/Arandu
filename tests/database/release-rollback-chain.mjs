// Cadeia real de rollbacks do ensaio da Demo contra PostgreSQL descartável.
// Usa as MESMAS funções do executor (lib/release-rollback-chain.mjs, guardPrefix e
// transactionBody); a origem nunca é alterada: todo cenário roda numa cópia.
// Uso: node tests/database/release-rollback-chain.mjs <url-do-servidor-descartável>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardPrefix, selectPendingSections, transactionBody } from '../../lib/release-migration-guard.mjs';
import { planRollbackChain, executeRollbackChain } from '../../lib/release-rollback-chain.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const base = process.argv[2];
if (!base) throw new Error('Informe a URL do PostgreSQL descartável.');
if (!['localhost', '127.0.0.1', 'postgres', '::1'].includes(new URL(base).hostname)) throw new Error('Somente PostgreSQL local/descartável.');
const dbUrl = (name) => Object.assign(new URL(base), { pathname: `/${name}` }).toString();
const ORIGIN_ARANDU10 = 'financial-arandu-10-1';
const ORIGIN_POOL = 'financial-demo-pool-integrity-1';
const SOD_FUNCTION = 'public.fin_negotiation_record_approval(uuid,uuid,uuid,text,integer,text)';
const LIST_FUNCTION = 'public.fin_negotiation_list(uuid,uuid)';
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'docs/supabase-migrations.json'), 'utf8'));
const cleanInstall = manifest.cleanInstall;
const existing = manifest.existingDatabase;
const readSql = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function psql(url, args, input) {
  return spawnSync('psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], { encoding: 'utf8', input });
}
function must(result, what) {
  if (result.status !== 0) throw new Error(`${what}: ${String(result.stderr).trim().split('\n').slice(-3).join(' | ')}`);
  return result;
}
const scalar = (url, sql) => must(psql(url, ['-XAtc', sql]), sql.slice(0, 60)).stdout.trim();
const marker = (url) => scalar(url, "select value from public.fin_settings where key='schema_version'");
const adminUrl = dbUrl('postgres');

function dropAndCreate(name, template) {
  must(psql(adminUrl, ['-c', `drop database if exists ${name}`]), `drop ${name}`);
  must(psql(adminUrl, ['-c', template ? `create database ${name} template ${template}` : `create database ${name}`]), `create ${name}`);
}
// Stubs mínimos de Auth/Storage (o teste real do Supabase usa os serviços oficiais).
const STUBS = `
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
`;
// Construção dos bancos de origem (fixtures, aplicadas com psql -f): cadeia limpa até arandu-10 e depois os legados.
function buildOrigins() {
  dropAndCreate('arandu_rc_arandu10');
  const arandu10 = dbUrl('arandu_rc_arandu10');
  must(psql(arandu10, [], STUBS), 'stubs');
  const cut = cleanInstall.indexOf('docs/supabase-financial-arandu-10.sql');
  for (const file of cleanInstall.slice(0, cut + 1)) must(psql(arandu10, ['-f', path.join(root, file)]), file);
  assert.equal(marker(arandu10), ORIGIN_ARANDU10);
  dropAndCreate('arandu_rc_pool', 'arandu_rc_arandu10');
  const pool = dbUrl('arandu_rc_pool');
  for (const file of ['docs/supabase-financial-invite-integrity.sql', 'docs/supabase-financial-demo-pool-integrity.sql']) must(psql(pool, ['-f', path.join(root, file)]), file);
  assert.equal(marker(pool), ORIGIN_POOL);
}

// Operações reais do executor, sobre uma URL (cópia). Mesma forma de scripts/demo/remote-release.mjs.
function ops(url) {
  const atomic = (step) => {
    const body = transactionBody(readSql(step.rollback), step.rollback);
    const r = psql(url, ['-1'], `${guardPrefix(step.before)}\n-- ${step.rollback}\n${body}\n`);
    if (r.status !== 0) throw new Error(`${step.rollback}: ${String(r.stderr).trim().replace(/\n/g, ' | ')}`);
  };
  return {
    rollbackAtomic: atomic,
    resetAtomic: (from, to) => must(psql(url, ['-1'], `${guardPrefix(from)}\nupdate public.fin_settings set value = '${to}', updated_at = now() where key = 'schema_version';\n`), 'reset'),
    readMarker: () => marker(url)
  };
}
// Migrations pendentes e aplicação forward com o mesmo guard do executor.
const pendingFrom = (schema) => selectPendingSections(existing.map((file) => ({ file, content: readSql(file).trim() })), schema)
  .map((s) => ({ file: s.file, rollback: s.file.replace(/^docs\//, 'docs/rollback/').replace(/\.sql$/, '.rollback.sql'), expectedBefore: s.expectedBefore, expectedAfter: s.expectedAfter }));
function applyForward(url, pending) {
  for (const p of pending) {
    const r = psql(url, ['-1'], `${guardPrefix(p.expectedBefore)}\n-- ${p.file}\n${transactionBody(readSql(p.file), p.file)}\n`);
    must(r, `forward ${p.file}`);
    assert.equal(marker(url), p.expectedAfter, `forward ${p.file}`);
  }
}
const fingerprint = (url) => scalar(url, `select md5(coalesce(string_agg(c.relname||':'||c.relkind::text, ',' order by c.relname), '')) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'`)
  + '|' + scalar(url, `select coalesce(md5(pg_get_functiondef(to_regprocedure('${SOD_FUNCTION}'))), 'absent')`) + '|' + scalar(url, `select to_regprocedure('${LIST_FUNCTION}') is not null`);
const sodDefinition = (url) => scalar(url, `select coalesce(md5(pg_get_functiondef(to_regprocedure('${SOD_FUNCTION}'))), 'absent')`);
const hasList = (url) => scalar(url, `select to_regprocedure('${LIST_FUNCTION}') is not null`) === 't';
function copyOf(origin, name) { dropAndCreate(name, origin); return dbUrl(name); }

const results = [];
const scenario = (name, fn) => { fn(); results.push(name); console.log(`ok - ${name}`); };

buildOrigins();
const poolFingerprint = fingerprint(dbUrl('arandu_rc_pool'));

scenario('cópia de demo-pool-integrity-1: dez rollbacks versionados em cadeia, origem intacta, reaplicação', () => {
  const url = copyOf('arandu_rc_pool', 'arandu_rc_t_versioned');
  const pending = pendingFrom(ORIGIN_POOL);
  assert.equal(pending.length, 19);
  applyForward(url, pending);
  const plan = planRollbackChain({ pending, origin: ORIGIN_POOL, rollbackSql: (m) => readSql(m.rollback) });
  assert.equal(plan.reset_required, false);
  const trace = executeRollbackChain({ plan, ...ops(url) });
  assert.equal(trace.length, 19);
  assert.ok(trace.every((t) => t.result === 'PASS' && t.observed_after === t.expected_after));
  assert.equal(marker(url), ORIGIN_POOL);
  assert.equal(hasList(url), false, 'fin_negotiation_list removida pelo rollback do rounds-list');
  applyForward(url, pending);
  assert.equal(marker(url), 'financial-economic-notifications-1', 'reaplicação chega ao alvo');
  assert.equal(hasList(url), true);
  assert.equal(marker(dbUrl('arandu_rc_pool')), ORIGIN_POOL, 'origem intacta');
  assert.equal(fingerprint(dbUrl('arandu_rc_pool')), poolFingerprint, 'origem: mesmo catálogo');
});

scenario('rollback da memória longitudinal recusa enquanto houver observações e preserva o histórico', () => {
  const url = copyOf('arandu_rc_pool', 'arandu_rc_t_followup_history');
  applyForward(url, pendingFrom(ORIGIN_POOL));
  assert.equal(marker(url), 'financial-economic-notifications-1');
  const rollback = 'docs/rollback/supabase-financial-mission-followups.rollback.sql';
  // Sem observações o rollback é permitido, mas aqui o objetivo é provar a recusa: uma observação sintética mínima
  // (réplica desliga gatilhos e chaves só nesta sessão; a linha não passa por nenhuma regra de negócio).
  const hash = 'a'.repeat(64);
  must(psql(url, ['-X', '-v', 'ON_ERROR_STOP=1', '-c', `set session_replication_role = replica;
    insert into public.fin_economic_mission_followups(organization_id, legal_entity_id, mission_id, mission_version, plan_hash, seq, as_of,
      origin_investigation_id, origin_step_seq, origin_result_hash, methodology, coverage, outcome, impossible_reason, review_status,
      new_investigation_suggested, comparison, comparison_hash, recorded_by)
    values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 1, '${hash}', 1, current_date, gen_random_uuid(), 1, '${hash}',
      'payment-divergence-followup-v1', 'x', 'impossible', 'not_comparable', 'insufficient_evidence', false, '{}'::jsonb, '${hash}', gen_random_uuid())`]), 'observação sintética');
  const refused = psql(url, ['-X', '-v', 'ON_ERROR_STOP=1', '-f', path.join(root, rollback)]);
  assert.notEqual(refused.status, 0, 'rollback com histórico existente deve falhar');
  assert.match(String(refused.stderr), /mission followups exist; preserve history before rollback/);
  assert.equal(marker(url), 'financial-economic-notifications-1', 'marcador intacto');
  assert.equal(scalar(url, 'select count(*) from public.fin_economic_mission_followups'), '1', 'histórico preservado');
  assert.equal(scalar(url, "select to_regprocedure('public.fin_economic_mission_record_followup(uuid,uuid,jsonb,text,jsonb,uuid)') is not null"), 't', 'função preservada');
});

scenario('cadeia completa a partir de arandu-10-1: dez versionados, dois legados e reset só na cópia', () => {
  const url = copyOf('arandu_rc_arandu10', 'arandu_rc_t_mixed');
  const pending = pendingFrom(ORIGIN_ARANDU10);
  assert.equal(pending.length, 21);
  applyForward(url, pending);
  const plan = planRollbackChain({ pending, origin: ORIGIN_ARANDU10, rollbackSql: (m) => readSql(m.rollback) });
  assert.equal(plan.reset_required, true);
  const trace = executeRollbackChain({ plan, ...ops(url) });
  assert.equal(trace.length, 22, '21 rollbacks + reset da cópia');
  assert.equal(trace.at(-1).migration, 'copy-reset-to-origin');
  assert.equal(marker(url), ORIGIN_ARANDU10, 'reset condicional devolve a cópia à origem');
  applyForward(url, pending);
  assert.equal(marker(url), 'financial-economic-notifications-1');
  assert.equal(marker(dbUrl('arandu_rc_arandu10')), ORIGIN_ARANDU10, 'origem arandu-10 intacta');
});

scenario('marcador divergente antes da cadeia: primeiro guard recusa, nada é aplicado e nada é sobrescrito', () => {
  const url = copyOf('arandu_rc_pool', 'arandu_rc_t_divergent');
  const pending = pendingFrom(ORIGIN_POOL);
  applyForward(url, pending);
  const before = sodDefinition(url);
  must(psql(url, ['-c', "update public.fin_settings set value='financial-intruso-1' where key='schema_version'"]), 'injeta divergência');
  const plan = planRollbackChain({ pending, origin: ORIGIN_POOL, rollbackSql: (m) => readSql(m.rollback) });
  assert.throws(() => executeRollbackChain({ plan, ...ops(url) }), /financial-negotiation-corporate-decision-1|guard|marcador/);
  assert.equal(marker(url), 'financial-intruso-1', 'divergência preservada');
  assert.equal(sodDefinition(url), before, 'nenhum DDL do rollback aplicado');
});

scenario('falha intermediária: o rollback já concluído permanece, o seguinte não aplica e o marcador divergente não é sobrescrito', () => {
  const url = copyOf('arandu_rc_pool', 'arandu_rc_t_intermediate');
  const pending = pendingFrom(ORIGIN_POOL);
  applyForward(url, pending);
  const beforeSod = sodDefinition(url);
  const plan = planRollbackChain({ pending, origin: ORIGIN_POOL, rollbackSql: (m) => readSql(m.rollback) });
  const real = ops(url);
  assert.throws(() => executeRollbackChain({ plan, ...real,
    rollbackAtomic: (step) => {
      if (step.rollback.endsWith('negotiation-rounds-list.rollback.sql')) {
        // Alteração externa entre dois arquivos: o próximo guard tem de recusar.
        must(psql(url, ['-c', "update public.fin_settings set value='financial-negotiation-rounds-1' where key='schema_version'"]), 'injeta');
      }
      real.rollbackAtomic(step);
    } }), /marcador|guard/);
  assert.notEqual(sodDefinition(url), beforeSod, 'primeiro rollback (sod) permaneceu aplicado e commitado');
  assert.equal(hasList(url), true, 'rollback do rounds-list não aplicado (guard recusou)');
  assert.equal(marker(url), 'financial-negotiation-rounds-1', 'marcador divergente não foi sobrescrito');
});

scenario('rollback com marcador inválido (contrato) é recusado antes de qualquer escrita no banco', () => {
  const url = copyOf('arandu_rc_pool', 'arandu_rc_t_contract');
  const pending = pendingFrom(ORIGIN_POOL);
  applyForward(url, pending);
  const before = fingerprint(url);
  assert.throws(() => planRollbackChain({ pending, origin: ORIGIN_POOL,
    rollbackSql: (m) => (m.rollback.endsWith('split-award.rollback.sql') ? readSql(m.rollback).replace("'financial-demo-pool-integrity-1'", "'financial-outro-1'") : readSql(m.rollback)) }),
  (e) => e.code === 'ROLLBACK_TARGET_MISMATCH');
  assert.equal(fingerprint(url), before, 'planejamento não escreve no banco');
});

console.log(`release rollback chain: ${results.length}/${results.length} cenários PASS (cópias descartáveis; origens intactas)`);
