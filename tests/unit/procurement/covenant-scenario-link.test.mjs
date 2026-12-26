import test from 'node:test';
import assert from 'node:assert/strict';
import { canSimulateClause, clauseScenarioHref } from '../../../lib/finance/covenant-scenario-link.mjs';

const ID = '00000000-0000-4000-8000-0000000000c7', ENT = '00000000-0000-4000-8000-0000000000e1';
const clause = { obligation_id: ID, kind: 'financial_covenant', title: 'Dívida líquida / EBITDA', metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '3.5000', unit: 'ratio' };

test('só a cláusula que o cenário sabe ler ganha o caminho; código e símbolo do operador valem o mesmo', () => {
  assert.equal(canSimulateClause(clause), true); assert.equal(canSimulateClause({ ...clause, operator: '≤' }), true);
  for (const other of [{ kind: 'reporting' }, { metric: 'Liquidez corrente', title: 'Liquidez corrente' }, { unit: 'percent' }, { threshold: null }, { operator: '≥' }, { obligation_id: null }]) assert.equal(canSimulateClause({ ...clause, ...other }), false, JSON.stringify(other));
  assert.equal(canSimulateClause(null), false);
});

test('o endereço leva a cláusula e a empresa; no nível do grupo, só a cláusula', () => {
  assert.equal(clauseScenarioHref({ ...clause, legal_entity_id: ENT }), `/finance/economic-impact.html?entidade=${ENT}&cenario=combined&clausula=${ID}`);
  assert.equal(clauseScenarioHref({ ...clause, legal_entity_id: null }), `/finance/economic-impact.html?cenario=combined&clausula=${ID}`);
});
