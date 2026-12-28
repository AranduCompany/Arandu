import test from 'node:test';
import assert from 'node:assert/strict';
import { linkCounts, linkState, readEvidence, unsupportedCurrency, unsupportedIndexer } from '../../../lib/finance/link-evidence.mjs';

const op = (more = {}) => ({ facility_id: 'f1', operation: 'Giro', contract_id: 'c1', institution_id: 'pa', indexer: 'cdi', ...more });
const agreement = (link = {}, items = []) => ({ links: [{ facility_id: 'f1', contract_id: 'c1', shared: false, has_terms: true, agreed: [], ...link }], items });
const state = (o, kind, a = agreement(), more = {}) => linkState(o, kind, { evidence: readEvidence(a), ...more });

test('comprovado só quando cadastro e contrato trazem o mesmo dado', () => {
  assert.equal(state(op(), 'indexer', agreement({ agreed: ['indexer'] })).state, 'proven');
  assert.deepEqual(state(op(), 'indexer'), { state: 'declared', text: 'O contrato registrado não informa este dado.' });
  assert.equal(state(op(), 'entity').state, 'proven');
  assert.equal(state(op({ contract_id: null }), 'entity').state, 'declared');
});

test('divergente mostra os dois valores e não escolhe; divergência de outro campo não contamina o vínculo', () => {
  const conflict = (field, extra) => ({ facility_id: 'f1', field, state: 'conflict', type: 'code', sources: [{ source: 'registry', value: 'cdi', confirmed: true }, { source: 'contract', value: 'ipca', confirmed: true }], ...extra });
  assert.deepEqual(state(op(), 'indexer', agreement({}, [conflict('indexer')])), { state: 'conflict', text: 'Cadastro: CDI; contrato: IPCA.' });
  assert.equal(state(op(), 'institution', agreement({ agreed: ['institution'] }, [conflict('indexer')])).state, 'proven');
  assert.equal(state(op(), 'indexer', agreement({ agreed: ['indexer'] }, [conflict('spread')])).state, 'proven');
});

test('incompleto diz o que falta: dado, termos, contrato em vigor ou divisão do contrato', () => {
  assert.equal(state(op({ indexer: null }), 'indexer').text, 'Indexador não informado.');
  assert.equal(state(op({ indexer: 'other' }), 'indexer').state, 'incomplete');
  assert.match(state(op(), 'indexer', agreement({ has_terms: false })).text, /sem termos registrados/);
  assert.match(state(op(), 'indexer', { links: [], items: [] }).text, /não está em vigor/);
  assert.match(state(op(), 'indexer', agreement({ shared: true })).text, /mais de uma operação/);
});

test('comparação não lida é dita; sem contrato não precisa dela', () => {
  assert.equal(readEvidence(null), null);
  assert.equal(readEvidence({ rows: [] }), null);
  assert.equal(linkState(op(), 'indexer', { evidence: null }).state, 'unread');
  assert.equal(linkState(op({ contract_id: null }), 'indexer', { evidence: null }).state, 'declared');
});

test('covenant vem do contrato; garantia segue a origem registrada', () => {
  assert.equal(state(op(), 'covenant').state, 'proven');
  assert.deepEqual(['contract', 'import', 'declared', null].map((source) => state(op(), 'guarantee', agreement(), { row: { source } }).state), ['proven', 'declared', 'declared', 'declared']);
});

test('contagem no singular e no plural; indexador sem cenário', () => {
  assert.equal(linkCounts(['proven', 'proven', 'declared', 'conflict']), '4 vínculos: 2 comprovados, 1 só declarado e 1 divergente.');
  assert.equal(linkCounts(['incomplete']), '1 vínculo: 1 incompleto.');
  assert.equal(linkCounts([]), null);
  assert.deepEqual(['cdi', 'ipca', 'pre', 'other', 'unknown', null, 'sofr', 'tjlp'].map(unsupportedIndexer), [false, false, false, false, false, false, true, true]);
  assert.deepEqual(['BRL', 'USD', null, 'EUR'].map(unsupportedCurrency), [false, false, false, true]);
  assert.equal(state(op({ currency: 'USD' }), 'currency', agreement({ agreed: ['currency'] })).state, 'proven');
});

test('covenant: comprovado quando está no contrato; declarado quando só a conta da cláusula alcança a operação', () => {
  const row = { contract_id: 'c1', entity: 'Vitta Logística', reach: { counts: 'interest', entities: ['e1'] } };
  assert.equal(state(op({ legal_entity_id: 'e1' }), 'covenant', agreement(), { row }).state, 'proven');
  assert.deepEqual(state(op({ legal_entity_id: 'e1', contract_id: 'c2' }), 'covenant', agreement(), { row }), { state: 'declared', text: 'Mede os juros de Vitta Logística: a operação entra na conta pelo cadastro, e não pelo contrato dela.' });
  assert.match(state(op({ contract_id: null }), 'covenant', agreement(), { row: { ...row, reach: { counts: 'debt', entities: null } } }).text, /^Mede a dívida de todo o grupo:/);
});
