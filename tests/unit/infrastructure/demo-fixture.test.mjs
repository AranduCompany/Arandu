import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixtureKey, verifyManifest, jobKey, KEY_INPUTS } from '../../../scripts/ci-demo/fixture.mjs';

test('chave muda com o dia e é estável para as mesmas entradas', () => {
  assert.equal(fixtureKey({ day: '2026-11-30' }), fixtureKey({ day: '2026-11-30' }));
  assert.notEqual(fixtureKey({ day: '2026-11-30' }), fixtureKey({ day: '2026-12-01' }));
  assert.match(fixtureKey(), /^demo-fixture-v1-\d{4}-\d{2}-\d{2}-[a-f0-9]{32}$/);
});

test('chave cobre migrations, seed, dataset e todo código de api/ e lib/', () => {
  for (const input of ['api', 'lib', 'scripts/demo', 'docs/supabase-migrations.json', 'scripts/ci-demo/fixture.mjs']) assert.ok(KEY_INPUTS.includes(input), input);
});

test('chave do job precisa ser recalculável com as entradas atuais', () => {
  const real = fixtureKey({ day: '2026-11-30' });
  process.env.CI_DEMO_FIXTURE_KEY = real;
  assert.equal(jobKey(), real);
  process.env.CI_DEMO_FIXTURE_KEY = real.replace(/.$/, (c) => (c === '0' ? '1' : '0'));
  assert.throws(jobKey, /fixture_job_key_mismatch/, 'hash adulterado é recusado');
  process.env.CI_DEMO_FIXTURE_KEY = 'demo-fixture-v1-x';
  assert.throws(jobKey, /fixture_job_key_mismatch/);
  delete process.env.CI_DEMO_FIXTURE_KEY;
});

test('manifesto de outra chave ou vazio é recusado', () => {
  assert.throws(() => verifyManifest({ version: 1, key: 'a', tables: { x: '1:a' } }, 'b'), /key_mismatch/);
  assert.throws(() => verifyManifest({ version: 1, key: 'a', tables: {} }, 'a'), /manifest_empty/);
  assert.throws(() => verifyManifest({ version: 2, key: 'a', tables: { x: '1' } }, 'a'), /key_mismatch/);
  assert.equal(verifyManifest({ version: 1, key: 'a', tables: { x: '1:a' } }, 'a'), true);
});

test('workflow: fixture só em pull_request, com chave exata e captura só do seed real', () => {
  const wf = fs.readFileSync('.github/workflows/demo-integration.yml', 'utf8');
  const restore = wf.slice(wf.indexOf('- name: Restore Demo fixture'), wf.indexOf('- name: Phase 2 — Official baseline'));
  assert.match(restore, /if: github\.event_name == 'pull_request'/);
  assert.doesNotMatch(restore, /restore-keys/, 'sem chave aproximada');
  assert.match(wf, /CI_DEMO_PREPARATION: \$\{\{ steps\.fixture_cache\.outputs\.cache-hit == 'true' && 'fixture' \|\| 'seed' \}\}/);
  const capture = wf.slice(wf.indexOf('- name: Capture Demo fixture'), wf.indexOf('- name: Save Demo fixture'));
  assert.match(capture, /cache-hit != 'true'/, 'fixture nunca é recapturada de uma fixture');
  assert.ok(wf.indexOf('- name: Capture Demo fixture') > wf.indexOf('id: pool'), 'captura só depois de check e pool');
  assert.ok(wf.indexOf('- name: Capture Demo fixture') < wf.indexOf('id: recovery'), 'captura antes das fases mutantes');
  for (const id of ['id: check', 'id: pool', 'id: recovery']) assert.ok(wf.includes(id), `${id} continua rodando sobre a fixture`);
});
