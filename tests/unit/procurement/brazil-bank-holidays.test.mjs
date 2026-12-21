import test from 'node:test';
import assert from 'node:assert/strict';
import { nationalBankHolidays, nationalBankHolidaysBetween } from '../../../lib/finance/brazil-bank-holidays.mjs';

// Calendário que a pessoa pode declarar na leitura de impacto (ARA-58). Datas conferidas com o calendário de 2026.

test('2026: feriados fixos, Carnaval, Paixão de Cristo, Corpus Christi e Consciência Negra', () => {
  assert.deepEqual(nationalBankHolidays(2026), [
    '2026-01-01', '2026-02-16', '2026-02-17', '2026-04-03', '2026-04-21', '2026-05-01', '2026-06-04',
    '2026-09-07', '2026-10-12', '2026-11-02', '2026-11-15', '2026-11-20', '2026-12-25'
  ]);
});

test('Consciência Negra só é feriado nacional a partir de 2024 (Lei 14.759/2023)', () => {
  assert.equal(nationalBankHolidays(2023).includes('2023-11-20'), false);
  assert.equal(nationalBankHolidays(2024).includes('2024-11-20'), true);
});

test('Páscoa móvel: Carnaval e Corpus Christi acompanham o ano', () => {
  const y2025 = nationalBankHolidays(2025);
  for (const day of ['2025-03-03', '2025-03-04', '2025-04-18', '2025-06-19']) assert.ok(y2025.includes(day), day);
});

test('intervalo: só datas dentro dele, atravessando a virada do ano; entrada inválida não presume nada', () => {
  assert.deepEqual(nationalBankHolidaysBetween('2026-11-01', '2027-01-05'), ['2026-11-02', '2026-11-15', '2026-11-20', '2026-12-25', '2027-01-01']);
  assert.deepEqual(nationalBankHolidaysBetween('2026-12-26', '2026-12-31'), []);
  assert.deepEqual(nationalBankHolidaysBetween('2027-01-01', '2026-01-01'), []);
  assert.deepEqual(nationalBankHolidaysBetween('ontem', '2026-01-01'), []);
  assert.deepEqual(nationalBankHolidays(1.5), []);
});
