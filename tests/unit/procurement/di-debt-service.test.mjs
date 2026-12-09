import assert from 'node:assert/strict';
import test from 'node:test';
import { compareDiDebtService } from '../../../lib/finance/di-debt-service.mjs';

const contract = {
  currency: 'BRL', convention: 'di_252_effective_multiplicative', startDate: '2024-01-02',
  termMonths: 1, source: 'Contrato sintético', holidays: [], annualSpreadPct: '0',
  percentage: '100', system: 'bullet', principal: 100000, feesAmount: 0
};
const input = { contract, baselineAnnualDiPct: '10', alternativeAnnualDiPct: '12' };

test('pagamento único confere com a referência independente para 23 dias úteis', () => {
  // Decimal: principal × (1 + taxa diária arredondada a 8 casas)^23.
  assert.deepEqual(compareDiDebtService(input), {
    ok: true, currency: 'BRL',
    payments: [{ periodEnd: '2024-02-02', baselineCents: 10087370, alternativeCents: 10103972, deltaCents: 16602 }],
    deltaCents: 16602
  });
});

test('choque zero reconcilia e cláusula ausente não gera valor', () => {
  assert.equal(compareDiDebtService({ ...input, alternativeAnnualDiPct: '10' }).deltaCents, 0);
  assert.equal(compareDiDebtService({ ...input, contract: { ...contract, annualSpreadPct: undefined } }).ok, false);
  assert.equal(compareDiDebtService({ ...input, contract: { ...contract, convention: undefined } }).ok, false);
});
