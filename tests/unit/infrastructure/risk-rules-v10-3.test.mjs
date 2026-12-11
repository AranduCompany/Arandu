import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyChanges } from '../../../scripts/ci/risk-policy.mjs';

const disk = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const risk = (filename, overrides = {}, status = 'modified') => classifyChanges([{ filename, status }], { readSource: (p) => (p in overrides ? overrides[p] : disk(p)), readBase: disk }).risk;
const TEST = 'scripts/test-finance-negotiation-board.mjs';
const base = disk(TEST);

test('import() literal de módulo permitido entra no fechamento; demais formas falham fechado', () => {
  assert.equal(risk(TEST), 'B');
  for (const injection of [
    "\nconst m = await import(process.env.X);",
    "\nconst name='./x.mjs'; const m = await import(name);",
    "\nconst m = await import(`../lib/finance/${'x'}.mjs`);",
    "\nconst m = await import('node:child_process');",
    "\nconst m = await import('../lib/finance/permissions.mjs');",
    "\nconst m = await import('../lib/api/domains/auth.mjs');",
    "\nconst m = await import('../lib/finance/does-not-exist.mjs');"
  ]) assert.equal(risk(TEST, { [TEST]: base + injection }), 'D', injection);
});

test('markdown é A não passivo, inclusive normativo e remoção; .github/ e docs/rollback/ seguem D', () => {
  assert.equal(risk('docs/ARANDU_11_2_EXPERIENCE.md'), 'A');
  assert.equal(risk('docs/experience/arandu-11-1/notes.md'), 'A');
  for (const doc of ['docs/ARANDU_PRODUCT_ENGINEERING_GUIDELINES.md', 'docs/ARANDU_12_SECURITY_CLOSURE.md', 'docs/ARANDU_14_RELEASE.md',
    'docs/ARANDU_10_PG16_RECOVERY.md', 'docs/NEW_THING.md', 'docs/ops/RUNBOOK.md', 'docs/RISK_BASED_CI.md', 'CLAUDE.md', 'AGENTS.md']) assert.equal(risk(doc), 'A', doc);
  assert.equal(risk('docs/ARANDU_11_2_EXPERIENCE.md', {}, 'removed'), 'A', 'remoção de markdown é A');
  assert.equal(risk('.github/pull_request_template.md'), 'D');
  assert.equal(risk('docs/rollback/notes.md'), 'D');
  assert.equal(risk('docs/supabase-new.sql', {}, 'added'), 'D');
});

test('capturas raster em docs são passivas; SVG/HTML continuam fechados', () => {
  const plan = classifyChanges([{ filename: 'docs/experience/arandu-11-1/first-value-1440.png', status: 'added' }]);
  assert.equal(plan.risk, 'A'); assert.deepEqual(plan.required, ['passive-diff']);
  assert.equal(risk('docs/experience/x.svg'), 'D');
  assert.equal(risk('docs/experience/x.html'), 'D');
});

test('shell finance/app.js é frontend (B) e nunca reduz seleção de suítes', () => {
  assert.equal(risk('finance/app.js'), 'B');
});

test('teste de contrato de API registrado é C; injeções seguem D', () => {
  const CRM = 'scripts/test-financial-crm.mjs';
  const crm = disk(CRM);
  assert.equal(risk(CRM), 'C');
  for (const injection of [
    "\nimport fs from 'node:fs';", "\nimport { exec } from 'node:child_process';", "\nimport http from 'node:http';",
    "\nimport x from '../lib/api/domains/auth.mjs';", "\nimport x from '../lib/session-cookie.mjs';",
    "\nconst m = await import(process.env.X);", "\neval('1');", "\nprocess.exit(0);", "\nconst r = require('fs');"
  ]) assert.equal(risk(CRM, { [CRM]: crm + injection }), 'D', injection);
  const unregistered = JSON.parse(disk('package.json'));
  unregistered.scripts['check:finance'] = unregistered.scripts['check:finance'].replace(`node ${CRM} && `, '');
  assert.equal(risk(CRM, { 'package.json': JSON.stringify(unregistered) }), 'D', 'teste não executado pelo gate não reduz classe');
});

test('código só de servidor não arrasta suítes de navegador; importado pelo frontend amplia', async () => {
  const { serverOnly, buildImportGraph } = await import('../../../scripts/ci/surfaces.mjs');
  const graph = buildImportGraph('.');
  assert.equal(serverOnly('lib/api/domains/finance.mjs', graph), true);
  assert.equal(serverOnly('lib/finance/format.mjs', graph), false, 'lib/finance vai para o bundle');
  const fake = { ...graph, importers: new Map([['lib/api/domains/x.mjs', new Set(['finance/src/views/x.js'])]]) };
  assert.equal(serverOnly('lib/api/domains/x.mjs', fake), false, 'se o frontend importar, deixa de ser só servidor');
  const serve = disk('scripts/serve-dist.mjs');
  assert.match(serve, /pathname\.startsWith\('\/api\/finance\/'\)[\s\S]{0,200}writeHead\(401/, 'premissa: servidor de teste sem backend');
});
