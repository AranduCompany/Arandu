import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { selectPreparation } from '../../../scripts/ci-demo/seed-browser.mjs';
import { fixtureKey, verifyManifest, jobKey, KEY_INPUTS, FILES, tarEntries, secretFindings, trustedProducer, assertLocalTarget, stackSecrets, AUTH_SECRET_COLUMNS } from '../../../scripts/ci-demo/fixture.mjs';

const KEY = fixtureKey({ day: '2026-11-30' });
const H = 'a'.repeat(64);
const good = () => ({ version: 2, key: KEY, producer: { event: 'push', ref: 'refs/heads/main', sha: 'x', run_id: '1' },
  tables: { 'auth.users': `3:${'b'.repeat(32)}`, 'public.fin_organizations': `2:${'c'.repeat(32)}`, 'storage.objects': '0:' },
  files: Object.fromEntries(Object.keys(FILES).map((f) => [f, H])) });
const dirFiles = [...Object.keys(FILES), 'manifest.json'];
const sizes = Object.fromEntries(Object.keys(FILES).map((f) => [f, 10]));
const ok = (m, extra = {}) => verifyManifest(m, { key: KEY, dirFiles, sizes, env: { GITHUB_REF: 'refs/pull/9/merge' }, ...extra });

test('chave: estável, muda com o dia, cobre migrations, seed, api/ e lib/', () => {
  assert.equal(KEY, fixtureKey({ day: '2026-11-30' }));
  assert.notEqual(KEY, fixtureKey({ day: '2026-12-01' }));
  for (const input of ['api', 'lib', 'scripts/demo', 'docs/supabase-migrations.json', 'scripts/ci-demo/fixture.mjs']) assert.ok(KEY_INPUTS.includes(input), input);
  process.env.CI_DEMO_FIXTURE_KEY = KEY; assert.equal(jobKey(), KEY);
  process.env.CI_DEMO_FIXTURE_KEY = KEY.replace(/.$/, (c) => (c === '0' ? '1' : '0')); assert.throws(jobKey, /job_key_mismatch/);
  process.env.CI_DEMO_FIXTURE_KEY = KEY.replace('-v2-', '-v1-'); assert.throws(jobKey, /job_key_mismatch/, 'formato antigo não é aceito');
  delete process.env.CI_DEMO_FIXTURE_KEY;
});

test('manifesto válido passa; cada adulteração é recusada antes de escrever', () => {
  assert.equal(ok(good()), true);
  const cases = [
    ['outra chave', (m) => { m.key = fixtureKey({ day: '2026-12-01' }); }, /key_mismatch/],
    ['versão antiga', (m) => { m.version = 1; }, /key_mismatch/],
    ['sem proveniência', (m) => { delete m.producer; }, /untrusted_producer/],
    ['outra PR', (m) => { m.producer.ref = 'refs/pull/8/merge'; m.producer.event = 'pull_request'; }, /untrusted_producer/],
    ['main sem push', (m) => { m.producer.event = 'workflow_dispatch'; }, /untrusted_producer/],
    ['arquivo faltando no manifesto', (m) => { delete m.files['storage.tar']; }, /files_incomplete/],
    ['hash malformado', (m) => { m.files['data.sql'] = 'md5:abc'; }, /hash_format/],
    ['tabela estranha', (m) => { m.tables['pg_catalog.pg_authid'] = '1:' + 'd'.repeat(32); }, /tables_invalid/],
    ['sem auth.users', (m) => { delete m.tables['auth.users']; }, /tables_invalid/],
    ['fingerprint inválido', (m) => { m.tables['auth.users'] = '3'; }, /tables_invalid/]
  ];
  for (const [label, mutate, error] of cases) { const m = good(); mutate(m); assert.throws(() => ok(m), error, label); }
  assert.throws(() => ok(good(), { dirFiles: [...dirFiles, 'extra.sh'] }), /unexpected_file_set/, 'arquivo inesperado');
  assert.throws(() => ok(good(), { dirFiles: dirFiles.filter((f) => f !== 'storage.tar') }), /unexpected_file_set/, 'arquivo obrigatório ausente');
  assert.throws(() => ok(good(), { sizes: { ...sizes, 'data.sql': FILES['data.sql'] + 1 } }), /file_size/, 'arquivo grande demais');
  assert.throws(() => ok(good(), { sizes: { ...sizes, 'data.sql': 0 } }), /file_size/, 'arquivo vazio');
  const self = good(); self.producer = { event: 'pull_request', ref: 'refs/pull/9/merge' };
  assert.equal(ok(self), true, 'o próprio candidato pode reaproveitar o que gerou');
});

function tar(entries) {
  const blocks = [];
  for (const { name, type = '0', body = Buffer.alloc(0), linkname = '' } of entries) {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100); h.write('0000644\0', 100); h.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
    h.write(type, 156); h.write(linkname, 157, 100); h.write('ustar\0', 257); h.fill(32, 148, 156);
    let sum = 0; for (const b of h) sum += b; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

test('tar: só arquivos e diretórios relativos', () => {
  assert.equal(tarEntries(tar([{ name: './stub/', type: '5' }, { name: './stub/a.pdf', body: Buffer.from('%PDF') }])).length, 2);
  assert.throws(() => tarEntries(tar([{ name: '../etc/passwd', body: Buffer.from('x') }])), /tar_path/);
  assert.throws(() => tarEntries(tar([{ name: '/etc/passwd', body: Buffer.from('x') }])), /tar_path/);
  assert.throws(() => tarEntries(tar([{ name: 'link', type: '2', linkname: '/etc/shadow' }])), /entry_type:2/, 'symlink');
  assert.throws(() => tarEntries(tar([{ name: 'hard', type: '1', linkname: 'x' }])), /entry_type:1/, 'hardlink');
  assert.throws(() => tarEntries(tar([{ name: 'dev', type: '3' }])), /entry_type:3/);
  const broken = tar([{ name: 'a', body: Buffer.from('x') }]); broken[0] ^= 1;
  assert.throws(() => tarEntries(broken), /checksum/, 'archive malformado');
  assert.throws(() => tarEntries(tar([{ name: 'a', body: Buffer.alloc(2000) }]).subarray(0, 1024)), /truncated/);
  assert.throws(() => tarEntries(Buffer.alloc(1024)), /tar_empty/);
  const long = 'stub/' + 'x'.repeat(150);
  assert.equal(tarEntries(tar([{ name: '././@LongLink', type: 'L', body: Buffer.from(long + '\0') }, { name: 'trunc', body: Buffer.from('y') }]))[0].name, long);
});

test('varredura de segredos: hash de senha, JWT, chave privada, URL assinada e segredo do stack', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.abcdefghijklmnopqrst';
  const bcrypt = '$2a$10$' + 'A'.repeat(53);
  assert.deepEqual(secretFindings({ 'data.sql': 'insert into x values (1)' }), []);
  assert.deepEqual(secretFindings({ d: bcrypt }), ['d:bcrypt']);
  assert.deepEqual(secretFindings({ d: jwt }), ['d:jwt']);
  assert.deepEqual(secretFindings({ d: '-----BEGIN RSA PRIVATE KEY-----' }), ['d:private_key']);
  assert.deepEqual(secretFindings({ d: 'https://x/y?token=' + 'z'.repeat(30) }), ['d:signed_url']);
  assert.deepEqual(secretFindings({ d: Buffer.from('..Stack-Secret-123456..') }, ['Stack-Secret-123456']), ['d:stack_secret']);
  assert.deepEqual(secretFindings({ d: 'short' }, ['short']), [], 'literal curto não conta');
  assert.deepEqual(stackSecrets({ PGPW: 'p', JWT_SECRET: 's', SERVICE_KEY: 'k', ARANDU_DEMO_PASSWORD: 'd', SITE_URL: 'https://localhost:4443' }), ['p', 's', 'k', 'd']);
  for (const column of ['encrypted_password', 'recovery_token', 'confirmation_token', 'reauthentication_token']) assert.ok(AUTH_SECRET_COLUMNS.includes(column), column);
});

test('destino: só Demo local com contêineres do projeto descartável', () => {
  const local = { ARANDU_ENV: 'demo', ARANDU_DEMO_CONFIRM: 'local', SUPABASE_URL: 'https://localhost:8443' };
  assert.equal(assertLocalTarget(local, () => 'arandu-pilot-local'), true);
  assert.throws(() => assertLocalTarget({ ...local, SUPABASE_URL: 'https://offgpyysgdhfemjlchod.supabase.co' }, () => 'arandu-pilot-local'), /not_local/);
  assert.throws(() => assertLocalTarget({ ...local, ARANDU_ENV: 'production' }, () => 'arandu-pilot-local'), /not_local_demo/);
  assert.throws(() => assertLocalTarget({ ...local, SUPABASE_DB_PASSWORD: 'x' }, () => 'arandu-pilot-local'), /not_local/);
  assert.throws(() => assertLocalTarget(local, () => 'outro-projeto'), /target_container/);
});

test('proveniência: main por push ou a própria ref', () => {
  assert.equal(trustedProducer({ event: 'push', ref: 'refs/heads/main' }, {}), true);
  assert.equal(trustedProducer({ event: 'pull_request', ref: 'refs/pull/1/merge' }, { GITHUB_REF: 'refs/pull/2/merge' }), false);
  assert.equal(trustedProducer({ event: 'push', ref: 'refs/heads/feature' }, { GITHUB_REF: 'refs/pull/2/merge' }), false);
  assert.equal(trustedProducer(null, {}), false);
});

test('workflow: fixture só em pull_request, chave exata, captura só do seed real', () => {
  const wf = fs.readFileSync('.github/workflows/demo-integration.yml', 'utf8');
  const restore = wf.slice(wf.indexOf('- name: Restore Demo fixture'), wf.indexOf('- name: Phase 2 — Official baseline'));
  assert.match(restore, /if: github\.event_name == 'pull_request'/);
  assert.doesNotMatch(restore, /restore-keys/);
  const capture = wf.slice(wf.indexOf('- name: Capture Demo fixture'), wf.indexOf('- name: Save Demo fixture'));
  assert.match(capture, /cache-hit != 'true'/);
  assert.ok(wf.indexOf('- name: Capture Demo fixture') > wf.indexOf('id: pool') && wf.indexOf('- name: Capture Demo fixture') < wf.indexOf('id: recovery'));
});

test('cache SQL não autenticado é recusado e cache hit executa o seed oficial', () => {
  assert.equal(selectPreparation('fixture'), 'seed');
  assert.equal(selectPreparation('seed'), 'seed');
  assert.throws(() => selectPreparation('unknown'), /invalid_preparation_mode/);
  const result = spawnSync(process.execPath, ['scripts/ci-demo/fixture.mjs', 'restore', '/nonexistent'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /fixture_restore_v2_untrusted_sql_disabled/);
});

test('cache adulterado com manifesto autoconsistente não executa comandos do psql', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arandu-fixture-adversarial-'));
  try {
    const marker = path.join(dir, 'executed');
    const payloads = { 'data.sql': Buffer.from(`\\! touch ${marker}\n`), 'storage.tar': tar([{ name: 'stub/a', body: Buffer.from('x') }]), 'storage-xattrs.json': Buffer.from('{}') };
    const manifest = good();
    manifest.files = Object.fromEntries(Object.entries(payloads).map(([file, content]) => [file, crypto.createHash('sha256').update(content).digest('hex')]));
    for (const [file, content] of Object.entries(payloads)) fs.writeFileSync(path.join(dir, file), content);
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    assert.equal(ok(manifest, { sizes: Object.fromEntries(Object.entries(payloads).map(([f, b]) => [f, b.length])) }), true);
    const result = spawnSync(process.execPath, ['scripts/ci-demo/fixture.mjs', 'restore', dir], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /fixture_restore_v2_untrusted_sql_disabled/);
    assert.equal(fs.existsSync(marker), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
