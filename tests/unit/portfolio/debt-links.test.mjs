import test from 'node:test';
import assert from 'node:assert/strict';
import { factorHref, operationFactor } from '../../../lib/finance/debt-links.mjs';

test('cenário abre no fator que move a operação', () => {
  assert.deepEqual([['BRL', 'cdi'], ['BRL', 'ipca'], ['BRL', 'pre'], ['BRL', 'selic'], ['USD', 'sofr'], ['USD', 'pre'], ['EUR', 'ipca'], [null, 'cdi']].map(([currency, indexer]) => operationFactor({ currency, indexer })),
    ['cdi', 'ipca', null, null, 'fx', 'fx', null, null]);
});

test('sem empresa ou sem fator, o link não leva parâmetro vazio', () => {
  assert.equal(factorHref('cdi', 'e1'), '/finance/economic-impact.html?entidade=e1#juros');
  assert.equal(factorHref('fx', 'e1'), '/finance/economic-impact.html?entidade=e1&cenario=fx#fatores');
  assert.equal(factorHref('ipca', null), '/finance/economic-impact.html?cenario=ipca#fatores');
  assert.equal(factorHref(null, undefined), '/finance/economic-impact.html#fatores');
});
