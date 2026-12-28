import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatDateTime } from '../../../finance/src/core.js';

// Data sem ano só quando é do ano corrente: na virada do ano, o histórico do ano anterior ficaria sem ano na tela.
test('data com hora diz o ano quando não é o corrente', () => {
  const year = new Date().getFullYear(), plain = (value) => value.replace(/\s/g, ' ');
  const stamp = (y) => plain(formatDateTime(new Date(y, 11, 25, 15, 34).toISOString()));
  assert.equal(stamp(year), '25 de dez, 15:34');
  assert.equal(stamp(year - 1), `25 de dez de ${year - 1}, 15:34`);
  assert.equal(stamp(year + 1), `25 de dez de ${year + 1}, 15:34`);
  assert.equal(formatDateTime(null), '—');
  assert.equal(plain(formatDate(`${year}-06-15`, { withYear: 'auto' })), '15 de jun');
  assert.equal(plain(formatDate(`${year + 1}-06-15`, { withYear: 'auto' })), `15 de jun de ${year + 1}`);
});
