import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { discoverTests } from './discover-tests.mjs';
const root = mkdtempSync(path.join(tmpdir(), 'arandu-discovery-'));
try {
  assert.throws(() => discoverTests(root), /missing|No discovered/);
  mkdirSync(path.join(root, 'portfolio'));
  writeFileSync(path.join(root, 'portfolio', 'declared-schedule.test.mjs'), '');
  writeFileSync(path.join(root, 'portfolio', 'a.test.mjs'), '');
  assert.deepEqual(discoverTests(root, 'portfolio').map(p => path.basename(p)), ['a.test.mjs', 'declared-schedule.test.mjs']);
  assert.throws(() => discoverTests(root, 'typo'), /Unknown/);
  assert.throws(() => discoverTests(root, 'security'), /No discovered/);
  symlinkSync(path.join(root, 'portfolio', 'a.test.mjs'), path.join(root, 'portfolio', 'link.test.mjs'));
  assert.throws(() => discoverTests(root), /Unexpected/);
} finally { rmSync(root, { recursive: true, force: true }); }
console.log('Deterministic test discovery, expected test and invalid inputs: PASS');
