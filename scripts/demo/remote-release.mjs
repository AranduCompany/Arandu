#!/usr/bin/env node
// Release remoto da Demo com política proporcional (issue #366,
// docs/ops/DEMO_REMOTE_RELEASE.md). Feito para o GitHub-hosted runner
// (.github/workflows/demo-release.yml), sem máquina pessoal e sem identidade
// privada age em CI.
//
//   node scripts/demo/remote-release.mjs plan       identidade + inventário + política + plano (somente leitura)
//   node scripts/demo/remote-release.mjs rehearse   plan + snapshot + restore descartável + migrations ensaiadas na cópia
//   node scripts/demo/remote-release.mjs apply      rehearse + preservação + lease + release-migrations --apply + probes
//
// Conexão só por ARANDU_DEMO_DATABASE_URL (secret do environment demo). Plaintext
// do snapshot fica em diretório privado efêmero (RUNNER_TEMP, 0700) e é apagado;
// nunca vira artifact, commit ou log. Fora da Demo canônica: FULL_RECOVERY.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { makeExec, disposablePostgres, releaseGateChain, validateSourceUrl, pgEnv, sanitize, OrchestratorStop } from '../recovery/orchestrate.mjs';
import { DEMO_REF, selectPendingSections, guardPrefix, transactionBody } from '../../lib/release-migration-guard.mjs';
import { planRollbackChain, executeRollbackChain, RollbackChainError } from '../../lib/release-rollback-chain.mjs';
import { DEMO_EMAIL_DOMAINS } from '../../lib/finance/demo-guard.mjs';
import { PATHS, POLICY_VERSION, recoveryPath, classifyData, nonRegenerableState, decideDemoRelease, decideDemoRecovery, RECOVERY_CHECKS } from '../../lib/demo-recovery-policy.mjs';
import { schemaFingerprint, validOperationalReference } from '../../lib/backup-evidence.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const stop = (stage, code, message) => { throw new OrchestratorStop(stage, code, message); };
const manifest = () => JSON.parse(fs.readFileSync(path.join(root, 'docs/supabase-migrations.json'), 'utf8')).existingDatabase;

/** Inventário somente leitura (contagens). */
export function inventory(exec, sourceEnv) {
  const out = exec('inventory', 'psql', ['-XAt', '-v', 'ON_ERROR_STOP=1', '-v', `domains=${JSON.stringify(DEMO_EMAIL_DOMAINS)}`, '-f', path.join(root, 'ops/sql/demo-recovery-inventory.sql')], { env: sourceEnv }).stdout;
  try { return JSON.parse(out.split('\n').find((l) => l.startsWith('{'))); } catch { stop('inventory', 'DATA_INVENTORY_INVALID', 'Inventário ilegível.'); }
}

/** Migrations pendentes a partir do marcador REAL do banco (mesma seleção do release). */
export function pendingMigrations(schema) {
  const sections = manifest().map((file) => ({ file, content: fs.readFileSync(path.join(root, file), 'utf8').trim() }));
  try { return selectPendingSections(sections, schema).map((s) => ({ file: s.file, rollback: s.file.replace(/^docs\//, 'docs/rollback/').replace(/\.sql$/, '.rollback.sql'),
    sha256: createHash('sha256').update(s.content).digest('hex'), expectedBefore: s.expectedBefore, expectedAfter: s.expectedAfter })); }
  catch (error) { if (/Nenhuma migration pendente/.test(error.message)) return []; stop('plan', 'PLAN_INVALID', error.message); }
}

export function plan({ exec, sourceEnv, declaredEnvironment, connectionRef }) {
  const inv = inventory(exec, sourceEnv);
  const pathDecision = recoveryPath({ declaredEnvironment, connectionRef, databaseEnvironment: inv.deployment_environment });
  const pending = pathDecision === PATHS.demo ? pendingMigrations(inv.schema_version) : [];
  return { policy_version: POLICY_VERSION, path: pathDecision, schema_version: inv.schema_version, inventory: inv,
    classification: classifyData(inv), non_regenerable: nonRegenerableState(inv), pending,
    bundle_sha256: createHash('sha256').update(pending.map((p) => `${p.file}:${p.sha256}`).join('\n')).digest('hex') };
}

/**
 * Ensaio na cópia: cadeia do gate de release (#365) + restore do MESMO snapshot
 * num segundo PG 17 descartável, migrations pendentes aplicadas, probes,
 * canário, rollback (ordem inversa) e reaplicação. A origem só é lida.
 */
export function rehearse({ exec, sourceEnv, planned, workDir, postgres = disposablePostgres, now = () => new Date() }) {
  if (planned.path !== PATHS.demo) stop('rehearse', 'FULL_RECOVERY_REQUIRED', 'Fora da Demo canônica o ensaio proporcional não se aplica.');
  if (!planned.pending.length) stop('rehearse', 'NOTHING_PENDING', 'Nenhuma migration pendente.');
  fs.mkdirSync(workDir, { recursive: true, mode: 0o700 }); fs.chmodSync(workDir, 0o700);
  const at = now();
  const gate = releaseGateChain({ exec, sourceEnv, store: workDir, root, schema: planned.schema_version, postgres, at, dryRun: false });
  const checks = { restore: 'PASS' };
  let rollbackTrace = [];
  let snapshotState = null;
  const target = postgres(exec, { label: 'rehearsal' });
  const t = { ...pgEnv(target.url), PGSSLMODE: 'disable' }; // loopback descartável
  const psql = (stage, args) => exec(stage, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], { env: t });
  const marker = () => exec('rehearse', 'psql', ['-XAtc', "select value from public.fin_settings where key='schema_version'"], { env: t }).stdout.trim();
  try {
    restoreIntoCopy({ exec, sourceEnv, url: target.url, t, backupFile: gate.backup_file, stage: 'rehearse' });
    if (marker() !== planned.schema_version) stop('rehearse', 'REHEARSAL_SOURCE_MISMATCH', 'Cópia não está no marcador da origem.');
    // Estado do snapshot na cópia, ANTES das migrations: é o que a recuperação
    // deve reproduzir (estrutura, grants, RLS, funções e contagens).
    snapshotState = stateSnapshot({ exec, env: t, stage: 'rehearse' });
    // Mesma forma do apply hospedado (scripts/release-migrations.mjs): uma
    // transação do executor por arquivo, com advisory lock + marcador conferidos
    // nela, e o arquivo sem o próprio BEGIN/COMMIT (transactionBody).
    const atomic = (stage, expectedBefore, file) => exec(stage, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-1'],
      { env: t, input: `${guardPrefix(expectedBefore)}\n-- ${file}\n${transactionBody(fs.readFileSync(path.join(root, file), 'utf8'), file)}\n` });
    const apply = () => { for (const m of planned.pending) { atomic('migrations', m.expectedBefore, m.file); if (marker() !== m.expectedAfter) stop('migrations', 'MIGRATION_MARKER_MISMATCH', `${m.file} não gravou ${m.expectedAfter}.`); } };
    // Encadeamento dos rollbacks previsto ANTES de qualquer escrita: contrato de
    // cada arquivo lido do SQL (versionado ou legado) e marcadores coerentes.
    let rollbackPlan;
    try {
      rollbackPlan = planRollbackChain({ pending: planned.pending, origin: planned.schema_version,
        rollbackSql: (m) => { if (!fs.existsSync(path.join(root, m.rollback))) stop('rollback', 'ROLLBACK_MISSING', `${m.rollback} ausente.`); return fs.readFileSync(path.join(root, m.rollback), 'utf8'); } });
    } catch (error) { if (error instanceof RollbackChainError) stop('rollback', error.code, error.message); throw error; }
    apply(); checks.migrations_applied = 'PASS';
    psql('probes', ['-f', path.join(root, 'ops/sql/post-migration-probes.sql')]); checks.post_migration_probes = 'PASS';
    psql('canary', ['-f', path.join(root, 'ops/sql/pilot-isolation-canary.sql')]); checks.isolation_canary = 'PASS';
    // Cada arquivo: guard do marcador previsto + rollback na mesma transação; o
    // marcador observado é conferido depois. Só a cópia volta à origem, e só se o
    // estado previsto for o observado (mesma transação, sob advisory lock).
    try {
      rollbackTrace = executeRollbackChain({ plan: rollbackPlan, now,
        rollbackAtomic: (step) => atomic('rollback', step.before, step.rollback),
        resetAtomic: (from, to) => exec('rollback', 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-1'], { env: t,
          input: `${guardPrefix(from)}\nupdate public.fin_settings set value = '${to}', updated_at = now() where key = 'schema_version';\n` }),
        readMarker: marker });
    } catch (error) { if (error instanceof RollbackChainError) stop('rollback', error.code, error.message); throw error; }
    checks.rollback = 'PASS';
    apply();
    psql('probes', ['-f', path.join(root, 'ops/sql/post-migration-probes.sql')]); checks.reapply = 'PASS';
  } finally { target.close(); }
  const report = JSON.parse(fs.readFileSync(path.join(root, 'reports/backup-restore-verification.json'), 'utf8'));
  return { result: 'passed', generated_at: at.toISOString(), source_ref: DEMO_REF, source_schema: planned.schema_version,
    snapshot_sha256: gate.backup_sha256, snapshot_file: gate.backup_file, release_gate: gate,
    restore: { backup_sha256: report.backupSha256, generated_at: report.generatedAt }, bundle_sha256: planned.bundle_sha256,
    pending: planned.pending.map(({ file, sha256 }) => ({ file, sha256 })), checks, rollback_trace: rollbackTrace,
    snapshot_state: { schema_sha256: snapshotState.schema_sha256, counts_sha256: snapshotState.counts_sha256 },
    scope: { restored: 'public schema (data + constraints) with auth.users id placeholders', not_restored: 'Auth content, Storage binaries (see full recovery #365)' } };
}

/**
 * Preservação do estado não regenerável: age para o destinatário público
 * aprovado e envio a um destino PRIVADO aprovado, com releitura por hash.
 * Destino suportado sem custo novo: release de um repositório GitHub privado
 * do owner (ARANDU_DEMO_BACKUP_REPOSITORY + token com escopo só nele).
 */
/** Repositórios do produto que NUNCA recebem preservação (nome antigo e atual, comparados sem caixa). */
export const PROTECTED_PRESERVATION_NAMES = Object.freeze(['lucasweber1202/arandu', 'aranducompany/arandu']);
/** ID imutável do repositório do produto AranduCompany/Arandu: defesa contra renomeação e redirecionamento. */
export const PROTECTED_PRESERVATION_REPOSITORY_ID = 1262323860;

/** Verdadeiro se o destino for o repositório do produto, pelo nome informado ou pelo nome/ID devolvidos pela API. */
export function isProtectedPreservationDestination({ name, id } = {}) {
  return PROTECTED_PRESERVATION_NAMES.includes(String(name || '').toLowerCase()) || id === PROTECTED_PRESERVATION_REPOSITORY_ID;
}

/**
 * Identidade comprovada do repositório: resposta HTTP 2xx com JSON, ID numérico positivo e full_name textual.
 * Qualquer outra forma (erro, corpo inválido, rede) devolve null: a preservação falha fechada.
 */
export async function readProvenRepositoryIdentity(api) {
  let res;
  try { res = await api(); } catch { return null; }
  if (!res?.ok) return null;
  let body;
  try { body = await res.json(); } catch { return null; }
  if (!Number.isSafeInteger(body?.id) || body.id <= 0 || typeof body.full_name !== 'string' || body.full_name === '') return null;
  return body;
}

export async function preserve({ exec, evidence, recipient, repository, token, fetchImpl = globalThis.fetch, workDir }) {
  if (!/^age1[0-9a-z]{58}$/.test(recipient || '') || !repository || !token) return { destination_approved: false, reason: 'PRESERVATION_DESTINATION_MISSING' };
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository) || isProtectedPreservationDestination({ name: repository })) return { destination_approved: false, reason: 'PRESERVATION_DESTINATION_INVALID' };
  const api = (p, init = {}) => fetchImpl(`https://api.github.com${p}`, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...(init.headers || {}) } });
  const repo = await readProvenRepositoryIdentity(() => api(`/repos/${repository}`));
  if (!repo) return { destination_approved: false, reason: 'PRESERVATION_DESTINATION_INVALID' };
  // Redirecionamento ou renomeação: o repositório devolvido precisa ser exatamente o pedido e não pode ser o produto.
  if (repo.full_name.toLowerCase() !== repository.toLowerCase() || isProtectedPreservationDestination({ name: repo.full_name, id: repo.id })) return { destination_approved: false, reason: 'PRESERVATION_DESTINATION_INVALID' };
  if (repo.private !== true) return { destination_approved: false, reason: 'PRESERVATION_DESTINATION_NOT_PRIVATE' };
  const cipher = path.join(workDir, 'snapshot.dump.age');
  exec('preserve', 'age', ['--encrypt', '--recipient', recipient, '--output', cipher, evidence.snapshot_file]);
  const bytes = fs.readFileSync(cipher);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const tag = `demo-snapshot-${evidence.generated_at.replace(/[:.]/g, '-')}`;
  const release = await (await api(`/repos/${repository}/releases`, { method: 'POST', body: JSON.stringify({ tag_name: tag, name: tag, draft: true,
    body: `Arandu Demo snapshot ciphertext. plaintext sha256 ${evidence.snapshot_sha256}; ciphertext sha256 ${sha}; source_schema ${evidence.source_schema}; schema_sha256 ${evidence.snapshot_state?.schema_sha256}; counts_sha256 ${evidence.snapshot_state?.counts_sha256}. Decrypt only on the owner's trusted machine.` }) })).json();
  if (!release?.id) return { destination_approved: true, reason: 'PRESERVATION_UPLOAD_FAILED' };
  const asset = await (await fetchImpl(`https://uploads.github.com/repos/${repository}/releases/${release.id}/assets?name=snapshot.dump.age`, { method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: bytes })).json();
  const back = Buffer.from(await (await api(`/repos/${repository}/releases/assets/${asset.id}`, { headers: { Accept: 'application/octet-stream' } })).arrayBuffer());
  return { destination_approved: true, destination: `github-private-release:${repository}#${tag}`, plaintext_sha256: evidence.snapshot_sha256,
    ciphertext_sha256: sha, uploaded_sha256: createHash('sha256').update(back).digest('hex'), restore_verification: 'OWNER_MACHINE_DECRYPT_REQUIRED' };
}

/** Identidade inequívoca da Demo canônica (ARANDU_ENV, Supabase de Demo e ausência de credencial de outro ambiente). */
export function assertDemoIdentity(url) {
  if (process.env.ARANDU_ENV !== 'demo') stop('identity', 'FULL_RECOVERY_REQUIRED', 'ARANDU_ENV não é demo: este fluxo não se aplica.');
  if (!validateSourceUrl(url).ok) stop('identity', 'SOURCE_NOT_DEMO', 'Conexão não corresponde ao Supabase Demo (host, usuário, porta 5432, parâmetros).');
  for (const name of ['ARANDU_PRODUCTION_DATABASE_URL', 'ARANDU_STAGING_DATABASE_URL', 'SUPABASE_PRODUCTION_SERVICE_ROLE_KEY']) {
    if (process.env[name]) stop('identity', 'PRODUCTION_CREDENTIAL_PRESENT', `${name} presente: o release da Demo não roda com credencial de outro ambiente.`);
  }
}

/**
 * Restore de um snapshot numa cópia descartável, na mesma forma do ensaio:
 * seções, placeholders de auth.users só na cópia (não existem nela), e a
 * configuração pgrst.* do authenticator copiada da origem. Com ACLs.
 */
export function restoreIntoCopy({ exec, sourceEnv, url, t, backupFile, stage }) {
  const psql = (args) => exec(stage, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], { env: t });
  const restoreArgs = ['--no-owner', '--exit-on-error', '--single-transaction', '--dbname', url];
  exec(stage, 'pg_restore', ['--clean', '--if-exists', ...restoreArgs, '--section=pre-data', backupFile]);
  exec(stage, 'pg_restore', [...restoreArgs, '--section=data', backupFile]);
  const post = exec(stage, 'pg_restore', ['--section=post-data', '--file=-', backupFile]).stdout;
  const refs = [...post.matchAll(/ALTER TABLE ONLY public\.("?[a-z0-9_]+"?)\s+ADD CONSTRAINT "?[a-z0-9_]+"? FOREIGN KEY \(("?[a-z0-9_]+"?)\) REFERENCES auth\.users\(id\)/g)]
    .map((m) => ({ table: m[1].replaceAll('"', ''), column: m[2].replaceAll('"', '') }));
  psql(['-v', `refs=${JSON.stringify(refs)}`, '-f', path.join(root, 'ops/sql/restore-auth-reference-stubs.sql')]);
  exec(stage, 'pg_restore', [...restoreArgs, '--section=post-data', backupFile]);
  // Configuração de role não vem no pg_dump: copia só pgrst.* do authenticator
  // (ex.: pgrst.db_pre_request da revogação de sessão), lida da origem.
  const roleConfig = exec(stage, 'psql', ['-XAtc', "select coalesce(string_agg(c, E'\\n'), '') from pg_roles r, unnest(r.rolconfig) c where r.rolname='authenticator' and c like 'pgrst.%'"], { env: sourceEnv }).stdout.trim();
  for (const line of roleConfig.split('\n').filter(Boolean)) {
    const [key, ...rest] = line.split('='); const value = rest.join('=');
    if (!/^pgrst\.[a-z_]+$/.test(key) || !/^[A-Za-z0-9_.]+$/.test(value)) stop(stage, 'ROLE_CONFIG_UNEXPECTED', 'Configuração pgrst.* inesperada na origem.');
    psql(['-c', `alter role authenticator set ${key} = '${value}'`]);
  }
}

const COUNTS_SQL = `select coalesce(jsonb_object_agg(t.table_name, t.n order by t.table_name), '{}'::jsonb)::text from (
  select c.table_name::text as table_name,
    (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', c.table_name), false, true, '')))[1]::text::bigint as n
  from information_schema.tables c where c.table_schema = 'public' and c.table_type = 'BASE TABLE') t`;

export const markerOf = (exec, env, stage) => exec(stage, 'psql', ['-XAtc', "select value from public.fin_settings where key='schema_version'"], { env }).stdout.trim();

/**
 * Estado comparável de um banco: marcador, estrutura do schema public (inclui
 * grants, RLS, policies e funções) e contagens exatas por tabela. Mesmo critério
 * para a cópia (ensaio) e para o hospedado.
 */
export function stateSnapshot({ exec, env, stage }) {
  const dump = exec(stage, 'pg_dump', ['--schema=public', '--schema-only', '--no-owner'], { env }).stdout;
  const countsJson = exec(stage, 'psql', ['-XAt', '-c', COUNTS_SQL], { env }).stdout.trim();
  return { marker: markerOf(exec, env, stage), schema_sha256: schemaFingerprint(dump),
    counts: JSON.parse(countsJson), counts_sha256: createHash('sha256').update(countsJson).digest('hex') };
}

/**
 * Estado canônico de um banco hospedado: dump → restore numa cópia → estado. O
 * PostgreSQL re-deparsa expressões ao recarregar um dump, então o estado de um
 * banco que nasceu do DDL original só é comparável ao do custodiado depois da
 * mesma ida e volta (mesma forma do snapshot custodiado).
 */
export function canonicalState({ exec, sourceEnv, workDir, stage, postgres = disposablePostgres }) {
  const dump = path.join(workDir, `canonical-${stage}.dump`);
  exec(stage, 'pg_dump', ['--schema=public', '--format=custom', '--no-owner', '--file', dump], { env: sourceEnv });
  const copy = postgres(exec, { label: `${stage}-canonical` });
  const t = { ...pgEnv(copy.url), PGSSLMODE: 'disable' };
  try {
    restoreIntoCopy({ exec, sourceEnv, url: copy.url, t, backupFile: dump, stage });
    return stateSnapshot({ exec, env: t, stage });
  } finally { copy.close(); fs.rmSync(dump, { force: true }); }
}

/** Tabelas que as migrations pendentes criam: o rollback as descarta. */
export function tablesCreatedBy(pending) {
  const tables = new Set();
  for (const m of pending) {
    for (const match of fs.readFileSync(path.join(root, m.file), 'utf8').matchAll(/create table (?:if not exists )?public\.("?[a-z0-9_]+"?)/gi)) tables.add(match[1].replaceAll('"', ''));
  }
  return [...tables].sort();
}

/** Linhas totais nas tabelas dadas (contagem exata). */
export function rowsIn({ exec, env, stage, tables }) {
  if (!tables.length) return 0;
  const list = tables.map((t) => `'${t}'`).join(',');
  const sql = `select coalesce(sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', t), false, true, '')))[1]::text::bigint), 0) from unnest(array[${list}]::text[]) t`;
  return Number(exec(stage, 'psql', ['-XAt', '-c', sql], { env }).stdout.trim());
}

/**
 * Rollback em cadeia sobre um banco (cópia ou hospedado): mesmo contrato do
 * ensaio (lib/release-rollback-chain.mjs). Cada arquivo roda numa transação com o
 * guard do marcador previsto; o observado é conferido depois.
 */
export function rollbackChainOn({ exec, env, stage, pending, origin, now = () => new Date() }) {
  const readRollback = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const plan = planRollbackChain({ pending, origin, rollbackSql: (m) => {
    if (!fs.existsSync(path.join(root, m.rollback))) stop(stage, 'ROLLBACK_MISSING', `${m.rollback} ausente.`);
    return readRollback(m.rollback);
  } });
  const psql = (input) => exec(stage, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-1'], { env, input });
  return executeRollbackChain({ plan, now,
    rollbackAtomic: (step) => psql(`${guardPrefix(step.before)}\n-- ${step.rollback}\n${transactionBody(readRollback(step.rollback), step.rollback)}\n`),
    resetAtomic: (from, to) => psql(`${guardPrefix(from)}\nupdate public.fin_settings set value = '${to}', updated_at = now() where key = 'schema_version';\n`),
    readMarker: () => markerOf(exec, env, stage) });
}

const probesOn = (exec, env, stage) => exec(stage, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', path.join(root, 'ops/sql/post-restore-probes.sql')], { env });

/**
 * Ensaio 1 — snapshot custodiado: restaura o snapshot numa cópia e compara com o
 * estado registrado no release (prova que o backup de último recurso é restaurável).
 */
export function rehearseSnapshot({ exec, sourceEnv, backupFile, postgres = disposablePostgres }) {
  const copy = postgres(exec, { label: 'recovery-snapshot' });
  const t = { ...pgEnv(copy.url), PGSSLMODE: 'disable' };
  try {
    restoreIntoCopy({ exec, sourceEnv, url: copy.url, t, backupFile, stage: 'recovery-snapshot' });
    return stateSnapshot({ exec, env: t, stage: 'recovery-snapshot' });
  } finally { copy.close(); }
}

/**
 * Ensaio 2 — estado hospedado atual: copia o estado do banco (dados e estrutura),
 * aplica a cadeia de rollback na cópia e compara com o estado do snapshot. É o
 * ensaio do MESMO caminho que o retorno hospedado executará.
 */
export function rehearseHostedRollback({ exec, sourceEnv, workDir, pending, origin, postgres = disposablePostgres }) {
  const dump = path.join(workDir, 'hosted-current.dump');
  exec('recovery-hosted', 'pg_dump', ['--schema=public', '--format=custom', '--no-owner', '--file', dump], { env: sourceEnv });
  const copy = postgres(exec, { label: 'recovery-hosted' });
  const t = { ...pgEnv(copy.url), PGSSLMODE: 'disable' };
  try {
    restoreIntoCopy({ exec, sourceEnv, url: copy.url, t, backupFile: dump, stage: 'recovery-hosted' });
    if (markerOf(exec, t, 'recovery-hosted') !== pending.at(-1).expectedAfter) stop('recovery-hosted', 'CURRENT_STATE_UNEXPECTED', 'Cópia do estado atual não está no marcador pós-apply.');
    rollbackChainOn({ exec, env: t, stage: 'recovery-hosted', pending, origin });
    const state = stateSnapshot({ exec, env: t, stage: 'recovery-hosted' });
    probesOn(exec, t, 'recovery-hosted');
    return state;
  } finally { copy.close(); fs.rmSync(dump, { force: true }); }
}

/**
 * Recuperação coordenada da Demo hospedada para o estado do snapshot pré-apply.
 * Caminho primário: cadeia de rollback (ensaiada na cópia do estado atual, com
 * guardas por arquivo). Último recurso: snapshot custodiado (verificado e
 * restaurável; restauração in-place automática não existe, exige ato do owner).
 * Descriptografia só na máquina do owner, com a identidade privada, fora do repo.
 */
async function recoverMain() {
  const url = String(process.env.ARANDU_DEMO_DATABASE_URL || '');
  const secrets = [url, process.env.ARANDU_DEMO_BACKUP_TOKEN || ''];
  try { secrets.push(new URL(url).password); } catch { /* validado abaixo */ }
  const exec = makeExec({ cwd: root, secrets });
  const out = path.join(root, 'reports'); fs.mkdirSync(out, { recursive: true });
  const report = { classification: 'demo_recovery', command: 'recover', started_at: new Date().toISOString(), run: process.env.GITHUB_RUN_ID || null, sha: process.env.GITHUB_SHA || null };
  const write = () => fs.writeFileSync(path.join(out, 'demo-recovery.json'), sanitize(JSON.stringify(report, null, 2), secrets) + '\n', { mode: 0o600 });
  const workDir = path.join(process.env.RUNNER_TEMP || path.join(root, '..', '.arandu-demo-recovery'), `demo-recovery-${randomBytes(6).toString('hex')}`);
  const holder = `recover-${randomBytes(4).toString('hex')}`;
  let lease = false;
  try {
    assertDemoIdentity(url);
    const input = (name) => { const v = String(process.env[name] || '').trim(); if (!v) stop('input', 'RECOVERY_INPUT_MISSING', `${name} ausente.`); return v; };
    const target = input('ARANDU_RECOVERY_SCHEMA_VERSION');
    const afterSchema = input('ARANDU_RECOVERY_AFTER_SCHEMA');
    const custody = { schema_version: target, expected_plaintext_sha256: input('ARANDU_RECOVERY_PLAINTEXT_SHA256'), expected_ciphertext_sha256: input('ARANDU_RECOVERY_CIPHERTEXT_SHA256'),
      expected_schema_sha256: input('ARANDU_RECOVERY_SCHEMA_SHA256'), expected_counts_sha256: input('ARANDU_RECOVERY_COUNTS_SHA256'), reference: input('ARANDU_RECOVERY_CUSTODY_REFERENCE') };
    if (!validOperationalReference(custody.reference)) stop('input', 'CUSTODY_REFERENCE_INVALID', 'Referência de custódia vaga ou sensível.');
    const cipherFile = path.resolve(input('ARANDU_RECOVERY_CIPHERTEXT_FILE'));
    const identityFile = path.resolve(input('ARANDU_RECOVERY_IDENTITY_FILE'));
    const acceptNewData = String(process.env.ARANDU_RECOVERY_ACCEPT_NEW_DATA_LOSS || '');
    const authorization = String(process.env.ARANDU_RECOVERY_AUTHORIZATION || '');
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 }); fs.chmodSync(workDir, 0o700);

    // 1. Custódia: ciphertext conferido, descriptografia local, plaintext conferido.
    const cipherSha = createHash('sha256').update(fs.readFileSync(cipherFile)).digest('hex');
    if (cipherSha !== custody.expected_ciphertext_sha256) stop('custody', 'CUSTODY_CIPHERTEXT_MISMATCH', 'Ciphertext não confere com o manifesto de custódia.');
    const plainFile = path.join(workDir, 'snapshot.dump');
    exec('custody', 'age', ['--decrypt', '--identity', identityFile, '--output', plainFile, cipherFile]);
    fs.chmodSync(plainFile, 0o600);
    const plainSha = createHash('sha256').update(fs.readFileSync(plainFile)).digest('hex');
    if (plainSha !== custody.expected_plaintext_sha256) stop('custody', 'CUSTODY_PLAINTEXT_MISMATCH', 'Snapshot descriptografado não confere com a custódia.');
    exec('custody', 'pg_restore', ['--list', plainFile]);
    custody.verified_plaintext_sha256 = plainSha; custody.verified_ciphertext_sha256 = cipherSha;
    report.custody = { reference: custody.reference, schema_version: target, plaintext_sha256: plainSha, ciphertext_sha256: cipherSha };

    // 2. Lease exclusivo.
    const sourceEnv = pgEnv(url);
    lease = exec('lock', 'psql', ['-XAtc', `select public.fin_demo_pool_lease('${holder}', 3600)`], { env: sourceEnv }).stdout.trim() === 't';
    if (!lease) stop('lock', 'LOCK_NOT_HELD', 'Lease do pool está com outro controlador ou release: nada foi lido nem alterado.');

    // 3. Plano: cadeia das migrations que o apply aplicou (do manifesto, não do arquivo).
    const pending = pendingMigrations(target);
    if (!pending.length || pending.at(-1).expectedAfter !== afterSchema) stop('plan', 'RECOVERY_PLAN_MISMATCH', 'Migrations pendentes do manifesto não terminam no marcador pós-apply informado.');
    const newTables = tablesCreatedBy(pending);

    // 4. Ensaios: snapshot restaurável e estado hospedado atual revertido em cópia.
    const snapshotState = rehearseSnapshot({ exec, sourceEnv, backupFile: plainFile });
    const hostedState = rehearseHostedRollback({ exec, sourceEnv, workDir, pending, origin: target });
    const sameAs = (state) => state.marker === target && state.schema_sha256 === custody.expected_schema_sha256 && state.counts_sha256 === custody.expected_counts_sha256;
    const rehearsal = { result: 'passed', generated_at: new Date().toISOString(), snapshot_sha256: plainSha,
      checks: { snapshot_restore_marker: snapshotState.marker === target ? 'PASS' : 'FAIL', snapshot_restore_state: sameAs({ ...snapshotState }) ? 'PASS' : 'FAIL',
        hosted_rollback_marker: hostedState.marker === target ? 'PASS' : 'FAIL', hosted_rollback_state: sameAs(hostedState) ? 'PASS' : 'FAIL', post_restore_probes: 'PASS' } };
    rehearsal.result = RECOVERY_CHECKS.every((c) => rehearsal.checks[c] === 'PASS') ? 'passed' : 'failed';
    report.rehearsal = { result: rehearsal.result, generated_at: rehearsal.generated_at, checks: rehearsal.checks, snapshot_restore: { marker: snapshotState.marker }, hosted_rollback: { marker: hostedState.marker, tables: Object.keys(hostedState.counts).length } };

    // 5. Decisão com o estado atual do banco, imediatamente antes da escrita.
    const newRows = rowsIn({ exec, env: sourceEnv, stage: 'plan', tables: newTables });
    const decision = decideDemoRecovery({ inventory: inventory(exec, sourceEnv), afterSchema, custody, rehearsal, lock: { held: lease, holder_matches: lease },
      authorization, releaseAuthorization: String(process.env.ARANDU_RELEASE_AUTHORIZATION || ''), newData: { tables: newTables, rows: newRows, accepted_reference: acceptNewData } });
    report.decision = { go: decision.go, nogo: decision.nogo, new_data: { tables: newTables.length, rows: newRows } };
    if (!decision.go) stop('decision', decision.nogo[0].code, decision.nogo.map((n) => `${n.code}: ${n.message}`).join(' | '));

    // 6. Retorno hospedado pela cadeia de rollback, com guardas por arquivo.
    rollbackChainOn({ exec, env: sourceEnv, stage: 'rollback', pending, origin: target });

    // 7. Verificação: marcador, estrutura, contagens e probes iguais ao custodiado.
    const hosted = canonicalState({ exec, sourceEnv, workDir, stage: 'verify' });
    if (hosted.marker !== target) stop('verify', 'RECOVERY_MARKER_MISMATCH', 'Demo hospedada não está no marcador do snapshot após o retorno.');
    if (!sameAs(hosted)) stop('verify', 'RECOVERY_STATE_MISMATCH', 'Demo hospedada difere do estado custodiado após o retorno: não repetir sem análise; usar o snapshot como último recurso.');
    probesOn(exec, sourceEnv, 'verify');
    report.verification = { marker: hosted.marker, schema_sha256: hosted.schema_sha256, counts_sha256: hosted.counts_sha256, tables: Object.keys(hosted.counts).length };
    report.result = 'recovered';
    write(); console.log(JSON.stringify({ result: report.result, marker: hosted.marker })); return 0;
  } catch (error) {
    if (!(error instanceof OrchestratorStop)) throw error;
    report.result = 'blocked'; report.blocked = { stage: error.stage, code: error.code, message: sanitize(error.message, secrets) };
    write(); console.error(`BLOQUEADO (${error.code}): ${sanitize(error.message, secrets)}`); return 1;
  } finally {
    if (lease) exec('lock', 'psql', ['-XAtc', `select public.fin_demo_pool_release('${holder}')`], { env: pgEnv(url), allowFail: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function main() {
  const [command = 'plan'] = process.argv.slice(2);
  if (command === 'recover') return recoverMain();
  if (process.argv.slice(3).some((a) => /postgres|eyJ|password|token/i.test(a))) { console.error('Recusado: segredos nunca por argumento.'); return 2; }
  const url = String(process.env.ARANDU_DEMO_DATABASE_URL || '');
  const secrets = [url, process.env.ARANDU_DEMO_BACKUP_TOKEN || ''];
  try { secrets.push(new URL(url).password); } catch { /* validado abaixo */ }
  const exec = makeExec({ cwd: root, secrets });
  const out = path.join(root, 'reports'); fs.mkdirSync(out, { recursive: true });
  const report = { classification: 'demo_remote_release', command, started_at: new Date().toISOString(), run: process.env.GITHUB_RUN_ID || null, sha: process.env.GITHUB_SHA || null };
  const workDir = path.join(process.env.RUNNER_TEMP || path.join(root, '..', '.arandu-demo-release'), `demo-release-${randomBytes(6).toString('hex')}`);
  const write = () => fs.writeFileSync(path.join(out, 'demo-release.json'), sanitize(JSON.stringify(report, null, 2), secrets) + '\n', { mode: 0o600 });
  try {
    assertDemoIdentity(url);
    const sourceEnv = pgEnv(url);
    const planned = plan({ exec, sourceEnv, declaredEnvironment: 'demo', connectionRef: DEMO_REF });
    report.plan = { path: planned.path, schema_version: planned.schema_version, classification: planned.classification, non_regenerable: planned.non_regenerable,
      pending: planned.pending.map(({ file, sha256 }) => ({ file, sha256 })), bundle_sha256: planned.bundle_sha256, inventory: planned.inventory };
    if (command === 'plan') { report.result = 'planned'; write(); console.log(JSON.stringify(report.plan, null, 2)); return 0; }
    if (!['rehearse', 'apply'].includes(command)) stop('usage', 'USAGE', 'Comando inválido.');
    // Concorrência (auditoria pós-#367): no apply o lease do pool é tomado ANTES
    // do snapshot e mantido até o fim. maintain/cleanup ficam bloqueados entre
    // snapshot, decisão e apply; claims de visitante (que não usam o lease) são
    // vistos pela decisão, que relê o inventário imediatamente antes de aplicar.
    const holder = `release-${(process.env.GITHUB_RUN_ID || randomBytes(4).toString('hex')).toLowerCase()}`.slice(0, 64);
    const lease = command === 'apply' && exec('lock', 'psql', ['-XAtc', `select public.fin_demo_pool_lease('${holder}', 3600)`], { env: sourceEnv }).stdout.trim() === 't';
    if (command === 'apply' && !lease) stop('lock', 'LOCK_NOT_HELD', 'Lease do pool está com outro controlador ou release: nada foi lido nem aplicado.');
    try {
      const evidence = rehearse({ exec, sourceEnv, planned, workDir });
      report.rehearsal = { ...evidence, snapshot_file: undefined, release_gate: { ...evidence.release_gate, backup_file: undefined } };
      if (command === 'rehearse') { report.result = 'rehearsed'; write(); console.log(JSON.stringify({ result: report.result, checks: evidence.checks, snapshot_sha256: evidence.snapshot_sha256 })); return 0; }
      // Ponto de recuperação SEMPRE custodiado (ciphertext em destino privado),
      // com ou sem visitante: sem ele o apply não tem retorno hospedado.
      const preservation = await preserve({ exec, evidence, recipient: process.env.ARANDU_DEMO_BACKUP_RECIPIENT, repository: process.env.ARANDU_DEMO_BACKUP_REPOSITORY, token: process.env.ARANDU_DEMO_BACKUP_TOKEN, workDir });
      report.preservation = preservation;
      // Decisão com o inventário de agora, comparado à linha de base lida ANTES do
      // dump: visitante que mudou o estado entre os dois momentos fica de fora do ciphertext.
      const decision = decideDemoRelease({ declaredEnvironment: 'demo', connectionRef: DEMO_REF, inventory: plan({ exec, sourceEnv, declaredEnvironment: 'demo', connectionRef: DEMO_REF }).inventory,
        before: planned.inventory, evidence, preservation, lock: { held: lease, holder_matches: lease }, authorization: process.env.ARANDU_RELEASE_AUTHORIZATION });
      report.decision = decision;
      if (!decision.go) stop('decision', decision.nogo[0].code, decision.nogo.map((n) => `${n.code}: ${n.message}`).join(' | '));
      exec('apply', process.execPath, [path.join(root, 'scripts/release-migrations.mjs'), '--environment=demo', '--flow=existingDatabase', `--after-schema=${planned.schema_version}`,
        '--operator=demo-release-workflow', `--backup-reference=${evidence.release_gate.backup_reference}`, `--restore-reference=${evidence.release_gate.restore_reference}`,
        '--restore-evidence=reports/backup-restore-verification.json', '--confirm-demo=ARANDU-DEMO', '--apply'],
        { env: { ARANDU_ENV: 'demo', ARANDU_DEMO_CONFIRM: DEMO_REF, ARANDU_DATABASE_URL: url, ARANDU_DEMO_DATABASE_URL: url, ARANDU_BACKUP_PATH: evidence.snapshot_file } });
      exec('verify', 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', path.join(root, 'ops/sql/post-migration-probes.sql')], { env: sourceEnv });
      report.result = 'applied';
    } finally {
      if (lease) exec('lock', 'psql', ['-XAtc', `select public.fin_demo_pool_release('${holder}')`], { env: sourceEnv, allowFail: true });
    }
    write(); console.log(JSON.stringify({ result: report.result })); return 0;
  } catch (error) {
    if (!(error instanceof OrchestratorStop)) throw error;
    report.result = 'blocked'; report.blocked = { stage: error.stage, code: error.code, message: sanitize(error.message, secrets) };
    write(); console.error(`BLOQUEADO (${error.code}): ${sanitize(error.message, secrets)}`); return 1;
  } finally { fs.rmSync(workDir, { recursive: true, force: true }); }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) {
  try { process.exitCode = await main(); } catch (error) { console.error(`Falha inesperada: ${sanitize(error.message)}`); process.exitCode = 1; }
}
