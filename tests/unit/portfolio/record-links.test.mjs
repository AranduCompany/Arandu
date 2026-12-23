import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { RECORD_KINDS, attrsForHref, linkAttrs, parseRecordRef, recordAttrs, recordPage, recordRef, refFromHref } from '../../../lib/finance/record-links.mjs';
import { recordHref } from '../../../finance/src/command-center.js';

const ID = '00000000-0000-4000-8000-0000000000aa';

test('referência: só tipo conhecido com identificador válido; o endereço da aba não abre outra coisa', () => {
  for (const kind of RECORD_KINDS) assert.deepEqual(parseRecordRef(recordRef(kind, ID)), { kind, id: ID, ref: `${kind}:${ID}` });
  assert.equal(parseRecordRef(`contrato:${ID.toUpperCase()}`).id, ID);
  for (const bad of [null, '', 'contrato', 'contrato:1', `outro:${ID}`, `contrato:${ID}:x`, `__proto__:${ID}`, `constructor:${ID}`, `contrato:${ID}'><script>`]) assert.equal(parseRecordRef(bad), null, String(bad));
  assert.deepEqual([recordRef('contrato', null), recordPage('contrato', 'x')], [null, null]);
});

test('link sem identificador válido continua um link comum', () => {
  assert.deepEqual(recordAttrs('contrato', undefined), {});
  assert.deepEqual(recordAttrs('missao', ID), { 'data-record': `missao:${ID}`, 'aria-haspopup': 'dialog' });
});

test('página do registro existe, e o endereço dela leva de volta ao mesmo registro', () => {
  for (const kind of RECORD_KINDS) {
    const page = recordPage(kind, ID);
    if (!page) continue;
    assert.ok(existsSync(`.${new URL(page, 'https://x').pathname}`), `${kind}: ${page}`);
    if (kind !== 'missao' && kind !== 'investigacao') assert.equal(refFromHref(page), `${kind}:${ID}`, page);
  }
  assert.equal(refFromHref(`/finance/missions.html?entidade=${ID}&missao=${ID}`), `missao:${ID}`);
  assert.equal(refFromHref(`/finance/investigations.html?entidade=${ID}&investigacao=${ID}`), `investigacao:${ID}`);
});

test('endereço de página, de ação, de tarefa ou de fora não vira painel', () => {
  for (const href of ['/finance/contracts.html', `/finance/contracts.html?acao=registrar-contrato#contract-${ID}`, `/finance/tasks.html#task-${ID}`, `/finance/rfq.html?id=${ID}`, `/finance/covenants.html?contract_id=${ID}`,
    `https://outro.example/finance/contracts.html#contract-${ID}`, `/finance/contracts.html#contract-1`, 'javascript:alert(1)', null]) assert.equal(refFromHref(href), null, String(href));
  assert.deepEqual(attrsForHref('/finance/contracts.html'), {});
  assert.deepEqual(linkAttrs({ href: (p) => `/demo${p}` }, `/finance/portfolio.html#facility-${ID}`), { href: `/demo/finance/portfolio.html#facility-${ID}`, 'data-record': `operacao:${ID}`, 'aria-haspopup': 'dialog' });
});

test('os endereços que a busca monta para contrato, operação e instituição abrem o painel certo', () => {
  assert.equal(refFromHref(recordHref('contract', ID, '/finance/contracts.html')), `contrato:${ID}`);
  assert.equal(refFromHref(`/finance/providers.html?provider_id=${ID}`), `instituicao:${ID}`);
});
