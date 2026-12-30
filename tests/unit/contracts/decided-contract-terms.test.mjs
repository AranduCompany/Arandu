import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PROPOSAL_TERM_PAIRS, acceptedProposal, annualFromMonthly, contractTermsFromOperation, contractTermsFromProposal, operationFromProposal } from '../../../lib/finance/decided-contract-terms.mjs';

test('os pares são os que o banco confere no vínculo, na mesma ordem', async () => {
  const sql = await readFile(new URL('../../../docs/supabase-financial-external-decision.sql', import.meta.url), 'utf8');
  const list = /for pair in select \* from \(values ([\s\S]*?)\) m\(source_key,contract_key\) loop/.exec(sql)[1];
  assert.deepEqual(PROPOSAL_TERM_PAIRS.map((pair) => [...pair]), [...list.matchAll(/\('(\w+)','(\w+)'\)/g)].map((match) => [match[1], match[2]]));
});

test('só o que a proposta informa, sem converter taxa nem inventar campo', () => {
  assert.deepEqual(contractTermsFromProposal('credit', { offered_amount: 4200000, interest_rate_month: 1.36, cet_year: 18.1, term_months: 36, grace_months: 3, amortization: 'sac', index: 'cdi', index_spread: 0 }), [
    { key: 'principal_amount', value: 4200000 }, { key: 'rate_pct_month', value: 1.36 }, { key: 'spread_pct_year', value: 0 }, { key: 'indexer', value: 'cdi' }, { key: 'amortization', value: 'sac' }
  ]);
  // "110% do CDI" chega ao contrato com o mesmo percentual; o spread que a oferta não declara continua por informar.
  assert.deepEqual(contractTermsFromProposal('credit', { index: 'cdi', index_percentage: 110 }), [{ key: 'indexer', value: 'cdi' }, { key: 'di_percentage', value: 110 }]);
  assert.deepEqual(contractTermsFromProposal('credit', { index: 'outro', amortization: null, offered_amount: '' }), []);
  assert.deepEqual(contractTermsFromProposal('credit', { mdr_debit: 1.1 }), [], 'termo de adquirência não entra em contrato de crédito');
  assert.deepEqual(contractTermsFromProposal('acquiring', { mdr_debit: 1.1, settlement_days: 2 }), [{ key: 'mdr_debit_pct', value: 1.1 }, { key: 'settlement_days', value: 2 }]);
  assert.deepEqual(contractTermsFromProposal('credit', null), []);
});

test('operação da carteira: leva só o que ela informa, e o número do contrato só da referência da importação', () => {
  const facility = { name: 'Giro', currency: 'BRL', principal_amount: '3000000.00', approved_limit: null, indexer: 'cdi', spread_pct_year: 2.9, rate_pct_year: null, amortization: null, source_reference: 'Contrato DIST-001' };
  assert.deepEqual(contractTermsFromOperation('credit', facility), [{ key: 'contract_number', value: 'DIST-001' }, { key: 'currency', value: 'BRL' }, { key: 'principal_amount', value: '3000000.00' }, { key: 'indexer', value: 'cdi' }, { key: 'spread_pct_year', value: 2.9 }]);
  assert.equal(contractTermsFromOperation('credit', { source_reference: 'Extrato de novembro' }).length, 0);
  // Percentual do CDI, convenção e calendário não estão na carteira: continuam por conta de quem lê o contrato.
  assert.ok(!contractTermsFromOperation('credit', facility).some(({ key }) => key.startsWith('di_')));
});

test('taxa mensal vira a efetiva anual equivalente, com quatro casas; o que não é taxa não vira número', () => {
  assert.equal(annualFromMonthly(1.25), 16.0755);
  assert.equal(annualFromMonthly('1'), 12.6825);
  assert.equal(annualFromMonthly(0), 0);
  for (const value of [null, undefined, '', '-1', '1,25', 'abc']) assert.equal(annualFromMonthly(value), null, String(value));
});

test('proposta aceita é a que a decisão guardou, no portal ou fora dele; sem fotografia válida não há nenhuma', () => {
  const terms = { offered_amount: 4200000 };
  const row = { proposal_id: 'p2', version: 2, terms };
  assert.deepEqual(acceptedProposal({ proposal_id: 'p2', snapshot: { proposals: [{ proposal_id: 'p1', version: 5, terms: {} }, row] } }), { version: 2, terms, currency: null });
  assert.deepEqual(acceptedProposal({ external_proposal_id: 'e1', external_proposal_version: 3, snapshot: { selected_source: { terms, currency: 'BRL' } } }), { version: 3, terms, currency: 'BRL' });
  for (const decision of [null, {}, { proposal_id: 'p9', snapshot: { proposals: [row] } }, { proposal_id: 'p2', snapshot: { proposals: [{ ...row, version: 0 }] } }, { proposal_id: 'p2', snapshot: { proposals: [{ ...row, terms: [] }] } }, { external_proposal_id: 'e1', snapshot: {} }]) assert.equal(acceptedProposal(decision), null);
});

test('proposta aceita no cadastro da operação: a taxa mensal só vira anual na prefixada', () => {
  assert.deepEqual(operationFromProposal({ terms: { product_name: ' Giro ', offered_amount: 4200000, index: 'pre', interest_rate_month: 1.25, amortization: 'price', term_months: 24 } }), { name: 'Giro', principal_amount: 4200000, indexer: 'pre', amortization: 'price', rate_pct_year: 16.0755 });
  assert.deepEqual(operationFromProposal({ terms: { offered_amount: 1000, index: 'cdi', index_spread: 2.4, interest_rate_month: 1.3 }, currency: 'BRL' }), { currency: 'BRL', principal_amount: 1000, spread_pct_year: 2.4, indexer: 'cdi' });
  assert.ok(!('rate_pct_year' in operationFromProposal({ terms: { offered_amount: 1000, interest_rate_month: 1.3 } })), 'sem indexador não se sabe o que a taxa é');
});
