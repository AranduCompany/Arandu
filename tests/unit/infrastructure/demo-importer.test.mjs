import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as mod from '../../../scripts/demo/dataset.mjs';
import { buildManifest, MANIFEST_PATH } from '../../../scripts/demo/dataset-manifest.mjs';
import { planImport, canonicalJson, assertDisposableDestination, IMPORT_TARGET_FLAG } from '../../../lib/demo/dataset-importer.mjs';

const LOCAL_ENV = Object.freeze({
  ARANDU_ENV: 'demo',
  [IMPORT_TARGET_FLAG]: 'disposable-local',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  ARANDU_DEMO_CONFIRM: 'local'
});
const committed = () => JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const current = () => buildManifest(process.cwd());
const dataset = () => structuredClone({ ...mod });

test('destino local descartável confirmado é aceito', () => {
  assert.deepEqual(assertDisposableDestination(LOCAL_ENV), []);
});

test('destino hospedado é recusado mesmo com confirmação do ref', () => {
  const env = { ...LOCAL_ENV, SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', ARANDU_DEMO_CONFIRM: 'abcdefghijklmnopqrst' };
  const reasons = assertDisposableDestination(env);
  assert.ok(reasons.some((r) => /projetos hospedados/.test(r)), reasons.join(' | '));
});

test('destino sem a flag de descartável é recusado', () => {
  const { [IMPORT_TARGET_FLAG]: _omit, ...env } = LOCAL_ENV;
  assert.ok(assertDisposableDestination(env).some((r) => r.includes(IMPORT_TARGET_FLAG)));
});

test('sem confirmação de ambiente local é recusado', () => {
  const { ARANDU_DEMO_CONFIRM: _omit, ...env } = LOCAL_ENV;
  assert.ok(assertDisposableDestination(env).some((r) => r.includes('ARANDU_DEMO_CONFIRM=local')));
});

test('ARANDU_ENV diferente de demo é recusado', () => {
  assert.ok(assertDisposableDestination({ ...LOCAL_ENV, ARANDU_ENV: 'production' }).some((r) => r.includes('ARANDU_ENV precisa ser demo')));
});

test('dataset válido com destino local e manifesto íntegro gera plano com digest', () => {
  const plan = planImport({ data: dataset(), env: LOCAL_ENV, manifest: committed(), current: current() });
  assert.equal(plan.ok, true, plan.reasons.join(' | '));
  assert.match(plan.digest, /^[0-9a-f]{64}$/);
  assert.equal(JSON.parse(plan.snapshot).synthetic_only, true);
});

test('o snapshot é idempotente: duas execuções produzem o mesmo digest', () => {
  const a = planImport({ data: dataset(), env: LOCAL_ENV, manifest: committed(), current: current() });
  const b = planImport({ data: dataset(), env: LOCAL_ENV, manifest: committed(), current: current() });
  assert.equal(a.digest, b.digest);
});

test('dataset inválido é recusado antes de gerar snapshot', () => {
  const d = dataset();
  d.BUYERS.helena.email = 'helena@vittafoods.com.br';
  const plan = planImport({ data: d, env: LOCAL_ENV, manifest: committed(), current: current() });
  assert.equal(plan.ok, false);
  assert.equal(plan.snapshot, null);
  assert.ok(plan.reasons.some((r) => r.startsWith('dataset_invalid:real_email_domain')));
});

test('binário com hash divergente do manifesto é recusado', () => {
  const tampered = committed();
  tampered.binaries['golden-pdf'] = '0'.repeat(64);
  const plan = planImport({ data: dataset(), env: LOCAL_ENV, manifest: tampered, current: current() });
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.reasons, ['binary_hash_divergent:golden-pdf']);
});

test('fonte com hash divergente é recusada', () => {
  const tampered = committed();
  tampered.sources['lib/demo/dataset-validator.mjs'] = 'f'.repeat(64);
  const plan = planImport({ data: dataset(), env: LOCAL_ENV, manifest: tampered, current: current() });
  assert.ok(plan.reasons.includes('source_hash_divergent:lib/demo/dataset-validator.mjs'));
});

test('manifesto com versão, classificação ou conjunto de entradas divergente é recusado', () => {
  const variants = [
    [{ ...committed(), version: 2 }, current(), 'manifest_version_invalid'],
    [committed(), { ...current(), synthetic_only: false }, 'current_manifest_not_synthetic'],
    [{ ...committed(), sources: { ...committed().sources, extra: '0'.repeat(64) } }, current(), 'manifest_entries_invalid:sources'],
    [committed(), { ...current(), sources: {} }, 'manifest_entries_invalid:sources'],
    [committed(), { ...current(), binaries: {} }, 'manifest_entries_invalid:binaries']
  ];
  for (const [manifest, fresh, expected] of variants) {
    const plan = planImport({ data: dataset(), env: LOCAL_ENV, manifest, current: fresh });
    assert.equal(plan.ok, false);
    assert.equal(plan.snapshot, null);
    assert.ok(plan.reasons.includes(expected), `${expected}: ${plan.reasons.join(', ')}`);
  }
});

test('destino hospedado não gera snapshot mesmo com dataset válido', () => {
  const env = { ...LOCAL_ENV, SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' };
  const plan = planImport({ data: dataset(), env, manifest: committed(), current: current() });
  assert.equal(plan.ok, false);
  assert.equal(plan.snapshot, null);
});

test('serialização canônica ignora a ordem das chaves', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: [3] } }), canonicalJson({ a: { c: [3], d: 2 }, b: 1 }));
});

test('seed valida o dataset antes de main(), sem tocar o banco nem marcar provisionamento', () => {
  const src = fs.readFileSync('scripts/demo/seed.mjs', 'utf8');
  const validation = src.indexOf('validateDataset({ ...data })');
  const mainCall = src.indexOf('main().then(');
  const firstRead = src.indexOf('const marker =');
  assert.ok(validation > 0, 'validação ausente');
  assert.ok(mainCall > validation, 'validação deve preceder a chamada de main()');
  assert.ok(firstRead > 0, 'leitura do banco continua dentro de main()');
  assert.ok(validation < src.indexOf('.catch(async (error)'), 'recusa do dataset não pode passar pelo caminho de falha do provisionamento');
});
