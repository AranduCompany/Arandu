import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';

// Módulos que quase toda tela baixa. Eles existem à parte justamente para não puxar motor de cálculo nem texto longo; um
// import a mais aqui custa em todas as páginas sem ninguém perceber na revisão.
const LIGHT = {
  'lib/finance/product-fields.mjs': ['amortization.mjs'],
  'lib/finance/mission-state.mjs': ['economic-mission-copy.mjs', 'economic-evidence-index.mjs'],
  'lib/finance/tool-labels.mjs': ['economic-report.mjs', 'report-document.mjs'],
  'finance/src/views/entities.js': ['entity-forms.js', 'graph-context.js'],
  'finance/src/views/context-panel.js': ['economic-mission-copy.mjs', 'economic-evidence-index.mjs', 'entity-forms.js'],
  'finance/src/views/shared/terms.js': ['amortization.mjs'],
  'finance/src/views/company/approvals.js': ['amortization.mjs', 'comparison.js', 'collaboration.js', 'policy.js']
};

function reach(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const [, target] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)[^'"]*?from '(\.[^']+)'/gm)) reach(path.join(path.dirname(file), target), seen);
  return seen;
}

for (const [file, heavy] of Object.entries(LIGHT)) {
  test(`${path.basename(file)} não puxa ${heavy.join(', ')}`, () => {
    const names = [...reach(file)].map((f) => path.basename(f));
    assert.ok(names.length >= 1);
    assert.deepEqual(names.filter((name) => heavy.includes(name)), []);
  });
}
