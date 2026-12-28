// Link interno que leva um parâmetro ou uma âncora que a página não lê abre a tela errada sem avisar.
// Este teste lê o código e confere os destinos em que a pessoa espera chegar a um registro ou a uma aba.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const files = ['finance/src', 'lib/finance', 'lib/api'].flatMap((dir) => readdirSync(dir, { recursive: true }).filter((name) => /\.m?js$/.test(name)).map((name) => join(dir, name)));
const sources = files.map((path) => ({ path, text: readFileSync(path, 'utf8') }));
const read = (path) => readFileSync(path, 'utf8');
/** Endereços escritos no código para uma página, com a consulta e a âncora literais. */
const links = (page) => sources.flatMap(({ path, text }) => [...text.matchAll(new RegExp(`/finance/${page}\\.html(\\?[^\`'"#\\s]*)?(#[a-z-]+)?`, 'g'))].map((m) => ({ path, query: m[1] ?? '', hash: m[2] ?? '' })));
const names = (query) => [...query.matchAll(/[?&]([a-z_]+)=/g)].map((m) => m[1]);

test('parâmetro de link existe na página de destino', () => {
  const accepted = {
    providers: ['provider_id', 'acao'], tasks: ['filtro', 'contrato', 'provider_id'], missions: ['entidade', 'missao'], investigations: ['entidade', 'investigacao', 'iniciar'],
    covenants: ['id', 'obligation_id', 'contract_id', 'provider_id', 'legal_entity_id', 'contrato', 'entidade', 'acao'], opportunities: ['id', 'status', 'opportunity_type', 'provider_id', 'due_before', 'legal_entity_id']
  };
  for (const [page, allowed] of Object.entries(accepted)) {
    const wrong = links(page).flatMap((l) => names(l.query).filter((name) => !allowed.includes(name)).map((name) => `${l.path}: ${page}?${name}`));
    assert.deepEqual(wrong, [], page);
  }
});

test('âncora de link existe na página de destino', () => {
  const tabs = (path) => [...read(path).matchAll(/\bid: '([a-z-]+)'/g)].map((m) => m[1]);
  const anchors = {
    rfq: [...tabs('finance/src/views/rfq.js'), 'proposal-', 'prontidao'], twin: tabs('finance/src/views/economic-twin.js'), covenants: [], opportunities: [], 'economic-center': [], tasks: ['task-', 'deadline-radar'],
    portfolio: [...tabs('finance/src/views/portfolio.js'), 'facility-']
  };
  for (const [page, allowed] of Object.entries(anchors)) {
    const wrong = links(page).filter((l) => l.hash && !allowed.includes(l.hash.slice(1))).map((l) => `${l.path}: ${page}${l.hash}`);
    assert.deepEqual(wrong, [], page);
  }
});
