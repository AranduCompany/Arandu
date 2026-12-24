import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedExceptions } from '../../../lib/finance/contract-portfolio.mjs';

const TODAY = '2026-12-24';
const contract = (more = {}) => ({ status: 'active', ends_on: '2029-01-10', renewal_notice_days: 60, owner_id: 'u1', current_version: 2, document_reference: null, ...more });

test('pendência comum a todos os vigentes é dita uma vez; a que distingue um contrato continua na linha', () => {
  assert.deepEqual(sharedExceptions([contract(), contract(), contract({ owner_id: null })], TODAY), ['no_document']);
  assert.deepEqual(sharedExceptions([contract(), contract(), contract({ document_reference: 'CT-9' })], TODAY), []);
});

test('encerrado não conta, menos de três não generaliza e prazo nunca é pendência comum', () => {
  assert.deepEqual(sharedExceptions([contract(), contract(), contract(), contract({ status: 'ended', document_reference: 'CT-1' })], TODAY), ['no_document']);
  assert.deepEqual(sharedExceptions([contract(), contract()], TODAY), []);
  const late = contract({ ends_on: '2026-12-30', document_reference: 'CT-1' });
  assert.deepEqual(sharedExceptions([late, late, late], TODAY), []);
});
