import test from 'node:test';
import assert from 'node:assert/strict';
import { holidaysText, mergeHolidays } from '../../../lib/finance/holidays-text.mjs';
import { IPCA_CONVENTIONS, contractTermFields, normalizeContractTerms, parseDiCalendar } from '../../../lib/finance/contract-terms.mjs';

test('feriados vão da tela ao contrato e voltam sem mudar', () => {
  const stored = '2026-12-25,2027-01-01', shown = mergeHolidays(stored);
  assert.equal(shown, '25/12/2026, 01/01/2027');
  assert.equal(holidaysText(shown).value, stored);
  assert.deepEqual(parseDiCalendar(holidaysText(shown).value).holidays, ['2026-12-25', '2027-01-01']);
  assert.equal(mergeHolidays('nenhum'), 'nenhum');
  assert.equal(holidaysText('31/02/2027').ok, false);
});

test('opção de termo tem nome legível e o rótulo não expõe código', () => {
  for (const field of contractTermFields('credit').filter((item) => item.labels)) {
    assert.deepEqual(Object.keys(field.labels).sort(), [...field.options].sort(), field.key);
    for (const text of [field.label, ...Object.values(field.labels)]) assert.doesNotMatch(text, /_|allowed|AAAA-MM-DD/);
  }
  assert.equal(contractTermFields('credit').find((item) => item.key === 'ipca_convention').options, IPCA_CONVENTIONS);
  assert.match(normalizeContractTerms('credit', { di_calendar: '31/02/2027' }).errors[0], /data inválida ou repetida/);
});
