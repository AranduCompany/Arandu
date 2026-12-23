import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGES, renderPage } from '../../../scripts/generate-finance-pages.mjs';

const root = new URL('../../../finance/src/views/', import.meta.url).pathname;
const sources = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(root, f), 'utf8'));

test('subtítulo que já vem na casca é o mesmo que a tela põe no cabeçalho: nada desce quando a tela carrega', () => {
  const withSubtitle = PAGES.filter((p) => p.subtitle);
  assert.ok(withSubtitle.length >= 20);
  for (const page of withSubtitle) {
    assert.ok(sources.some((text) => text.includes(`'${page.subtitle}'`)), `${page.path}: o subtítulo da casca não existe em nenhuma tela`);
    assert.match(renderPage(page), /<p class="lede">/);
    assert.match(renderPage(page, { demo: true }), /<p class="lede" hidden>/, 'o espelho congelado não muda');
  }
});
