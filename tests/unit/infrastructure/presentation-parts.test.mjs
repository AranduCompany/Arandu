import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PRESENTATION_PARTS, browserEngines } from '../../../scripts/ci-browser-groups.mjs';

test('partes da apresentação cobrem exatamente os projetos da config, sem sobreposição', () => {
  const config = fs.readFileSync('playwright.presentation.config.js', 'utf8');
  const projects = [...config.matchAll(/\{ name: '([a-z-]+)', use:/g)].map((m) => m[1]).sort();
  const parts = Object.values(PRESENTATION_PARTS).flat();
  assert.deepEqual([...parts].sort(), projects);
  assert.equal(new Set(parts).size, parts.length, 'nenhum projeto roda duas vezes');
  assert.deepEqual(browserEngines('presentation_webkit'), ['webkit']);
  assert.deepEqual(browserEngines('presentation_chromium_firefox').sort(), ['chromium', 'firefox']);
  assert.throws(() => browserEngines('presentation_unknown'), /Unknown presentation part/);
});

test('workflow: uma parte por motor, todas obrigatórias, projetos vindos da mesma fonte', () => {
  const wf = fs.readFileSync('.github/workflows/ci-full.yml', 'utf8');
  const job = wf.slice(wf.indexOf('  presentation:\n'), wf.indexOf('\n  deploy-boundaries:'));
  assert.match(job, /part: \[webkit, chromium_firefox\]/);
  assert.deepEqual(Object.keys(PRESENTATION_PARTS).sort(), ['chromium_firefox', 'webkit']);
  assert.match(job, /fail-fast: false/);
  assert.match(job, /PRESENTATION_PARTS\[process\.argv\[1\]\]\.map\(p=>'--project='\+p\)/);
  assert.doesNotMatch(job.split('Presentation journeys')[1].split('- name:')[0], /continue-on-error/, 'jornadas continuam gate');
});
