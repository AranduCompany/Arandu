import test from 'node:test';
import assert from 'node:assert/strict';
import { journeyById, startInvestigationHref } from '../../../lib/finance/economic-investigation-copy.mjs';
import { OBJECTIVE_KINDS } from '../../../lib/api/domains/finance-economic-investigations.mjs';
import { presentOpportunityDetail } from '../../../lib/finance/opportunity-presenter.mjs';

const ENTITY = '00000000-0000-4000-8000-0000000000e1';
const signal = (extra) => presentOpportunityDetail({ opportunity: { id: 'o1', status: 'open', opportunity_type: 'covenant_due', source_object_type: 'facility', source_object_id: 'f1', legal_entity_id: ENTITY,
  facts_snapshot: {}, current_facts: {}, rule_snapshot: { parameters: {} }, rule_version: 1, possible_action: 'review_contract', opened_at: '2026-06-01', last_seen_at: '2026-06-01', ...extra } });

test('todo tema de partida é um objetivo que o servidor aceita; tema desconhecido não vira investigação', () => {
  for (const id of ['diagnosis', 'costs', 'commitments', 'exposure', 'refinancing', 'concentration', 'covenants', 'inflation']) assert.ok(OBJECTIVE_KINDS.includes(journeyById(id).kind), id);
  assert.equal(journeyById('constructor'), null);
  assert.equal(journeyById(null), null);
  assert.equal(startInvestigationHref({ journey: 'costs' }), '/finance/investigations.html?iniciar=costs');
});

test('sinal com tema e entidade leva à investigação; sem um dos dois, não oferece', () => {
  const find = (o) => o.links.find((l) => l.text === 'Investigar este tema');
  assert.equal(find(signal()).href, `/finance/investigations.html?entidade=${ENTITY}&iniciar=covenants`);
  assert.equal(find(signal({ legal_entity_id: null })), undefined);
  assert.equal(find(signal({ opportunity_type: 'implementation_blocked' })), undefined);
});
