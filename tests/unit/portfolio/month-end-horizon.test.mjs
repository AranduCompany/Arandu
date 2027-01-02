import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDebtConcentration } from '../../../lib/finance/debt-concentration.mjs';
import { portfolioViews } from '../../../lib/finance/portfolio.mjs';

const ID = '00000000-0000-4000-8000-0000000000a1';
const ends = (maturity_on) => [{ id: ID, name: 'Giro', provider_id: 'p1', currency: 'BRL', status: 'active', maturity_on, principal_amount: '100.00' }];

test('prazo contado de um dia 31 termina no fim do mês mais curto, e não entra no mês seguinte', () => {
  const concentration = (asOf, maturity_on) => analyzeDebtConcentration({ asOf, horizonMonths: 6, exposures: [{ facility_id: 'a', status: 'active', currency: 'BRL', indexer: 'cdi', balance: { outstanding: '100.00' } }], registry: { a: { maturity_on } } });
  assert.equal(concentration('2026-08-31', '2027-03-01').horizon_end, '2027-02-28');
  assert.equal(concentration('2026-08-31', '2027-03-01').by_currency[0].beyond_horizon.outstanding, '100.00');
  assert.equal(concentration('2026-08-15', '2027-02-15').horizon_end, '2027-02-15');
  assert.equal(concentration('2026-10-30', '2027-04-30').horizon_end, '2027-04-30');
  const windows = (today, maturity_on) => portfolioViews({ facilities: ends(maturity_on), today, horizonMonths: 6 }).refinancing_windows.length;
  assert.deepEqual([windows('2026-08-31', '2027-02-28'), windows('2026-08-31', '2027-03-01'), windows('2026-08-15', '2027-02-15')], [1, 0, 1]);
});
