import test from 'node:test';
import assert from 'node:assert/strict';
import { compareContractOperation, documentDifferences, linkCandidates, operationFromContract } from '../../../lib/finance/contract-operations.mjs';

const contract = { id: 'c1', title: 'CCB Atlas', provider_id: 'p1', legal_entity_id: 'e1', currency: 'BRL', starts_on: '2026-01-01', ends_on: '2028-01-01' };
const terms = { contract_number: 'CCB-123', currency: 'BRL', principal_amount: 5000000, indexer: 'cdi', spread_pct_year: 1.755 };
const operation = { id: 'f1', currency: 'BRL', principal_amount: '5000000.00', indexer: 'cdi', spread_pct_year: '1.7600', starts_on: '2026-01-01', maturity_on: null };
const by = (rows) => Object.fromEntries(rows.map((row) => [row.key, row]));

test('compara campo a campo sem escolher a fonte certa e sem arredondar a taxa', () => {
  const rows = by(compareContractOperation({ contract, terms, operation }));
  assert.equal(rows.principal.state, 'same', 'texto decimal e número são o mesmo valor');
  assert.equal(rows.spread.state, 'different');
  assert.deepEqual([rows.ends_on.state, rows.ends_on.operation], ['only_contract', null]);
  assert.equal(rows.starts_on.state, 'same');
  assert.ok(!('limit' in rows), 'campo que nenhuma fonte informa não vira linha');
});

test('valor do contrato com várias operações não é comparável; zero é valor, não ausência', () => {
  const rows = by(compareContractOperation({ contract, terms, operation: { ...operation, principal_amount: '2000000.00' }, operations: 2 }));
  assert.equal(rows.principal.state, 'not_comparable');
  assert.equal(rows.spread.state, 'different', 'taxa continua comparável');
  assert.equal(by(compareContractOperation({ contract, terms: { spread_pct_year: 0 }, operation: { ...operation, spread_pct_year: '0.0000' } })).spread.state, 'same');
  assert.equal(by(compareContractOperation({ contract, terms: { spread_pct_year: 0 }, operation: { ...operation, spread_pct_year: null } })).spread.state, 'only_contract');
});

test('contrato sem versão de termos não inventa valores', () => {
  const rows = by(compareContractOperation({ contract, terms: null, operation }));
  assert.equal(rows.indexer.state, 'only_operation');
  assert.equal(rows.currency.state, 'same');
});

test('documento confirmado: diferença, lacuna e conflito ficam separados', () => {
  const source = { document_title: 'CCB', page: 3 };
  const out = documentDifferences({ terms, suggestions: [{ key: 'spread_pct_year', label: 'Spread', value: 2, source }, { key: 'indexer', label: 'Indexador', value: 'cdi', source }, { key: 'limit_amount', label: 'Limite', value: 10, source }],
    conflicts: [{ key: 'guarantees', label: 'Garantias', values: [] }] });
  assert.deepEqual(out.different.map((item) => [item.key, item.contract, item.document]), [['spread_pct_year', 1.755, 2]]);
  assert.deepEqual(out.missing_in_terms.map((item) => item.key), ['limit_amount']);
  assert.deepEqual(out.conflicts, [{ key: 'guarantees', label: 'Garantias' }]);
});

test('candidatas: só ativas, sem contrato, da mesma instituição e empresa; número igual vem primeiro', () => {
  const row = (id, over = {}) => ({ id, name: `Op ${id}`, status: 'active', provider_id: 'p1', legal_entity_id: 'e1', contract_id: null, source_reference: null, ...over });
  const out = linkCandidates({ contract, terms, facilities: [row('a'), row('b', { source_reference: 'Contrato CCB 123' }), row('c', { contract_id: 'x' }), row('d', { provider_id: 'p2' }), row('e', { legal_entity_id: null }), row('f', { status: 'matured' })] });
  assert.deepEqual(out.map((item) => [item.id, item.same_number]), [['b', true], ['a', false]]);
  assert.equal(linkCandidates({ contract, terms: {}, facilities: [row('b', { source_reference: '1' })] })[0].same_number, false, 'sem número no contrato não há coincidência');
});

test('rascunho da operação leva só o que o contrato informa e declara a origem', () => {
  const draft = operationFromContract(contract, { version: 2, terms });
  assert.equal(draft.source_reference, 'Contrato CCB-123, versão 2');
  assert.equal(draft.contract_id, 'c1');
  assert.ok(!('approved_limit' in draft) && !('kind' in draft) && !('amortization' in draft));
});
