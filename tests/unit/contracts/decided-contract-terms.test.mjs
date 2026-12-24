import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PROPOSAL_TERM_PAIRS, contractTermsFromProposal } from '../../../lib/finance/decided-contract-terms.mjs';

test('os pares são os que o banco confere no vínculo, na mesma ordem', async () => {
  const sql = await readFile(new URL('../../../docs/supabase-financial-external-decision.sql', import.meta.url), 'utf8');
  const list = /for pair in select \* from \(values ([\s\S]*?)\) m\(source_key,contract_key\) loop/.exec(sql)[1];
  assert.deepEqual(PROPOSAL_TERM_PAIRS.map((pair) => [...pair]), [...list.matchAll(/\('(\w+)','(\w+)'\)/g)].map((match) => [match[1], match[2]]));
});

test('só o que a proposta informa, sem converter taxa nem inventar campo', () => {
  assert.deepEqual(contractTermsFromProposal('credit', { offered_amount: 4200000, interest_rate_month: 1.36, cet_year: 18.1, term_months: 36, grace_months: 3, amortization: 'sac', index: 'cdi', index_spread: 0 }), [
    { key: 'principal_amount', value: 4200000 }, { key: 'rate_pct_month', value: 1.36 }, { key: 'spread_pct_year', value: 0 }, { key: 'indexer', value: 'cdi' }, { key: 'amortization', value: 'sac' }
  ]);
  assert.deepEqual(contractTermsFromProposal('credit', { index: 'outro', amortization: null, offered_amount: '' }), []);
  assert.deepEqual(contractTermsFromProposal('credit', { mdr_debit: 1.1 }), [], 'termo de adquirência não entra em contrato de crédito');
  assert.deepEqual(contractTermsFromProposal('acquiring', { mdr_debit: 1.1, settlement_days: 2 }), [{ key: 'mdr_debit_pct', value: 1.1 }, { key: 'settlement_days', value: 2 }]);
  assert.deepEqual(contractTermsFromProposal('credit', null), []);
});
