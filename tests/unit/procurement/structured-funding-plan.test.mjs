import test from 'node:test';
import assert from 'node:assert/strict';
import { projectStructuredFunding as project } from '../../../lib/finance/structured-funding-plan.mjs';
const input = { principal: 1000, monthlyRatePct: 0, termMonths: 2, system: 'sac' };
test('calendário prospectivo preserva origem, valores e antecedência em dias corridos', () => {
  const r = project(input, { firstDueDate: '2027-01-15', leadTimeDays: 30 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows.map(x => [x.due_date, x.negotiation_start, x.amount]), [['2027-01-15', '2026-12-16', 500], ['2027-02-15', '2027-01-16', 500]]);
  assert.equal(r.total, 1000); assert.equal(r.rows[0].classification, 'projection');
});
test('recusa datas inválidas, fim de mês sem convenção e antecedência ausente', () => {
  for (const options of [{ firstDueDate: '2027-02-30', leadTimeDays: 0 }, { firstDueDate: '2027-01-31', leadTimeDays: 0 }, { firstDueDate: '2027-01-01' }]) assert.equal(project(input, options).ok, false);
});
