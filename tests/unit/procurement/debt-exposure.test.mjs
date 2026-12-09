import assert from 'node:assert/strict';
import test from 'node:test';
import { projectDebtExposure } from '../../../lib/finance/debt-exposure.mjs';

const scope = { organizationId: 'company-a', entityId: 'entity-a' };
const facility = { organization_id: 'company-a', legal_entity_id: 'entity-a', status: 'active', currency: 'BRL' };
const facilities = [
  { ...facility, id: 'di', contract_id: 'contract-di', indexer: 'cdi' },
  { ...facility, id: 'fixed', contract_id: 'contract-fixed', indexer: 'pre' },
  { ...facility, id: 'unknown', contract_id: 'contract-unknown', indexer: null },
  { ...facility, id: 'other-org', organization_id: 'company-b', indexer: 'cdi' },
  { ...facility, id: 'other-entity', legal_entity_id: 'entity-b', indexer: 'cdi' }
];

test('identifica candidatas ao DI e lacunas dentro da entidade selecionada', () => {
  const rows = projectDebtExposure({ ...scope, facilities });
  assert.deepEqual(rows.map(({ facilityId, coverage }) => [facilityId, coverage]), [
    ['di', 'contract_terms_required'],
    ['fixed', 'outside_di_scope'],
    ['unknown', 'indexer_unconfirmed']
  ]);
  assert.equal(rows[0].contractId, 'contract-di');
});

test('recusa facility repetida em vez de duplicar exposição', () => {
  assert.throws(() => projectDebtExposure({ ...scope, facilities: [...facilities, facilities[0]] }), /duplicada/);
});
