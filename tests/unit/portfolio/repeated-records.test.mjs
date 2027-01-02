import test from 'node:test';
import assert from 'node:assert/strict';
import { alreadyRegistered, repeatedRows, sameClause, sameDebt, sameGuarantee } from '../../../lib/finance/repeated-records.mjs';

const debt = (more = {}) => ({ id: 'a', name: 'Capital de giro', provider_id: 'p', legal_entity_id: 'e', contract_id: null, kind: 'term_loan', currency: 'BRL', principal_amount: '500000.00', approved_limit: null, indexer: 'cdi', spread_pct_year: '2.1',
  rate_pct_year: null, starts_on: '2026-12-01', maturity_on: '2028-12-01', source_reference: null, created_at: '2026-12-01T10:00:00Z', ...more });

test('a mesma dívida é reconhecida mesmo com o valor escrito de outro jeito, acento ou caixa diferente', () => {
  assert.equal(sameDebt(debt(), debt({ id: 'b', principal_amount: 500000, name: 'CAPITAL DE  GIRO', spread_pct_year: 2.10 })), true);
  // Nome diferente, mas mesmo valor e mesmo vencimento; ou mesmo nome, sem vencimento informado num dos lados.
  assert.equal(sameDebt(debt(), debt({ name: 'Empréstimo BB' })), true);
  assert.equal(sameDebt(debt(), debt({ maturity_on: null, starts_on: null, indexer: null, spread_pct_year: null })), true);
});

test('um dado informado nos dois lados e diferente separa as dívidas; dado que falta não separa nem junta', () => {
  for (const more of [{ provider_id: 'q' }, { currency: 'USD' }, { kind: 'overdraft' }, { legal_entity_id: null }, { principal_amount: '500000.01' }, { maturity_on: '2028-12-02' }, { starts_on: '2026-11-01' }, { spread_pct_year: '2.2' }, { indexer: 'ipca' }])
    assert.equal(sameDebt(debt(), debt(more)), false, JSON.stringify(more));
  assert.equal(sameDebt(debt({ source_reference: 'CCB 1' }), debt({ source_reference: 'CCB 2' })), false);
  assert.equal(sameDebt(debt({ contract_id: 'c1' }), debt({ contract_id: 'c2' })), false);
  assert.equal(sameDebt(debt({ source_reference: 'CCB 1' }), debt()), true);
  // Sem valor nenhum em comum, ou só com o valor em comum, não há o que afirmar.
  assert.equal(sameDebt(debt({ principal_amount: null }), debt({ principal_amount: null })), false);
  assert.equal(sameDebt(debt({ maturity_on: null }), debt({ name: 'Outro nome', maturity_on: null })), false);
});

test('garantia e cláusula: o que as identifica precisa coincidir', () => {
  const guarantee = { kind: 'receivables', currency: 'BRL', legal_entity_id: 'e', facility_id: 'f', contract_id: null, description: 'Recebíveis de cartão', committed_amount: '100.00', ends_on: null };
  assert.equal(sameGuarantee(guarantee, { ...guarantee, description: 'recebiveis de cartao', committed_amount: 100 }), true);
  for (const more of [{ facility_id: 'g' }, { committed_amount: '200' }, { description: 'Duplicatas' }, { kind: 'real_estate' }]) assert.equal(sameGuarantee(guarantee, { ...guarantee, ...more }), false, JSON.stringify(more));
  const clause = { kind: 'financial_covenant', contract_id: 'c', frequency: 'quarterly', title: 'Alavancagem', metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '3.5', unit: 'ratio', currency: null };
  assert.equal(sameClause(clause, { ...clause, title: 'Outro título', threshold: '3.500000' }), true);
  for (const more of [{ threshold: '4' }, { operator: 'ge' }, { frequency: 'annual' }, { contract_id: 'd' }, { metric: 'Liquidez corrente' }]) assert.equal(sameClause(clause, { ...clause, ...more }), false, JSON.stringify(more));
  const delivery = { kind: 'information', contract_id: 'c', frequency: 'annual', title: 'Balanço auditado', first_due_on: '2027-04-30' };
  assert.equal(sameClause(delivery, { ...delivery, title: 'balanço auditado' }), true);
  assert.equal(sameClause(delivery, { ...delivery, first_due_on: '2027-05-31' }), false);
});

test('a resposta é sempre o registro mais antigo, e cada repetido aponta o primeiro', () => {
  const rows = [debt({ id: 'c', created_at: '2026-12-03T10:00:00Z' }), debt({ id: 'a' }), debt({ id: 'b', created_at: '2026-12-02T10:00:00Z' }), debt({ id: 'x', provider_id: 'q', created_at: '2026-11-01T10:00:00Z' })];
  assert.equal(alreadyRegistered(debt({ id: undefined }), rows, sameDebt).id, 'a');
  assert.equal(alreadyRegistered(debt({ currency: 'USD' }), rows, sameDebt), null);
  assert.deepEqual([...repeatedRows(rows, sameDebt)].map(([id, first]) => [id, first.id]), [['b', 'a'], ['c', 'a']]);
});
