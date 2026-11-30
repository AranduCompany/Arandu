import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { expandScript, plan, runAll } from '../../../scripts/ci/run-checks.mjs';

const real = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts;

test('check:all paralelo cobre exatamente as folhas da cadeia serial', () => {
  assert.equal(real['check:all'], 'node scripts/ci/run-checks.mjs check:all:serial');
  const serial = expandScript(real, 'check:all:serial');
  const parallel = plan(real, 'check:all:serial');
  assert.deepEqual(new Set(parallel), new Set(serial));
  assert.equal(parallel.length, new Set(serial).size);
  assert.ok(parallel.length > 100);
});

test('recusa comandos que não podem rodar isolados, ciclos, ausência e vazio', () => {
  assert.throws(() => plan({ a: 'node scripts/x.mjs || true' }, 'a'), /não paralelizável/);
  assert.throws(() => plan({ a: 'node scripts/x.mjs; rm -rf dist' }, 'a'), /não paralelizável/);
  assert.throws(() => plan({ a: 'npm run build', build: 'vite build' }, 'a'), /não paralelizável/);
  assert.throws(() => plan({ a: 'npm run b', b: 'npm run a' }, 'a'), /ciclo/);
  assert.throws(() => plan({ a: 'npm run missing' }, 'a'), /ausente/);
  assert.throws(() => plan({ a: '  ' }, 'a'), /ausente ou vazio/);
  assert.throws(() => plan({ a: 'node scripts/ci/run-checks.mjs a' }, 'a'), /não paralelizável/);
});

test('falha de uma folha reprova mesmo com as demais aprovadas', async () => {
  const results = await runAll(['node scripts/ci/run-checks.mjs', 'node scripts/ci/run-checks.mjs check:all:serial --list'], 2);
  assert.equal(results.length, 2);
  assert.deepEqual(results.map((row) => row.code !== 0).sort(), [false, true]);
});
