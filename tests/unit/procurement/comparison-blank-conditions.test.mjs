import test from 'node:test';
import assert from 'node:assert/strict';
import { blankConditions } from '../../../lib/finance/comparison.mjs';
import { PRODUCTS } from '../../../lib/finance/products.mjs';

// O que cada proposta deixou em branco, dito antes de encerrar a coleta.
const complete = Object.fromEntries(PRODUCTS.credit.proposalFields.filter((field) => field.comparable).map((field) => [field.key, 1]));

test('só entra a proposta que deixou condição comparável em branco; zero é resposta', () => {
  const { interest_rate_month: _rate, ...bare } = complete;
  const rows = blankConditions('credit', [{ provider_name: 'Banco Um', terms: { ...complete, grace_months: 0 } }, { provider_name: 'Banco Dois', terms: { ...bare, cet_year: '', amortization: '' } }, { terms: null }]);
  assert.deepEqual(rows.map((row) => row.name), ['Banco Dois', 'Instituição sem nome']);
  // Amortização não entra na comparação por valor, então não conta como lacuna dela.
  assert.equal(rows[0].labels.length, 2);
  assert.ok(rows[0].labels.every((label) => !/\(|\)/.test(label)), rows[0].labels.join(', '));
  assert.equal(rows[1].labels.length, Object.keys(complete).length);
  assert.deepEqual(blankConditions('credit'), []);
});
