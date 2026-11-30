#!/usr/bin/env node
// Explicit, deterministic discovery for the new node:test suite. Legacy suites
// remain in their existing gates; discovery is additive, never a replacement.
import { readdirSync, lstatSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

export const DOMAINS = Object.freeze(['acquiring', 'contracts', 'covenants', 'crm', 'fees', 'financial-engine', 'infrastructure', 'integrations', 'negotiation', 'portfolio', 'procurement', 'refinancing', 'security']);
export const REQUIRED_TESTS = Object.freeze(['portfolio/declared-schedule.test.mjs']);
export function discoverTests(root = 'tests/unit', domain = null) {
  if (domain !== null && !DOMAINS.includes(domain)) throw Error(`Unknown test domain: ${domain}`);
  if (!existsSync(root)) throw Error('Unit test root missing');
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
    if (!entry.isDirectory() || !DOMAINS.includes(entry.name)) throw Error(`Unexpected test domain: ${entry.name}`);
    for (const file of readdirSync(path.join(root, entry.name)).sort()) {
      const full = path.join(root, entry.name, file);
      if (!lstatSync(full).isFile() || !/^[a-z0-9][a-z0-9-]*\.test\.mjs$/.test(file)) throw Error(`Unexpected test entry: ${full}`);
      if (!domain || entry.name === domain) files.push(full);
    }
  }
  for (const required of REQUIRED_TESTS.filter(file => !domain || file.startsWith(`${domain}/`))) {
    if (!files.includes(path.join(root, required))) throw Error(`Required test missing: ${required}`);
  }
  if (!files.length) throw Error(`No discovered tests${domain ? ` for ${domain}` : ''}`);
  return files;
}
export function runTests(files) {
  if (!Array.isArray(files) || !files.length) throw Error('No tests selected');
  const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length > 1) throw Error('Usage: discover-tests.mjs [domain]');
  const files = discoverTests('tests/unit', args[0] || null);
  console.log(`Discovered ${files.length} tests:\n${files.join('\n')}`);
  process.exitCode = runTests(files);
}
