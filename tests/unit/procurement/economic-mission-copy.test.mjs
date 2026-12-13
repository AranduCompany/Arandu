import test from 'node:test';
import assert from 'node:assert/strict';
import { missionActions, missionStateLabel, closedReasonText, eventLabel, thresholdFromForm, proposeReasonText, executeReasonText, MISSION_STATE } from '../../../lib/finance/economic-mission-copy.mjs';

const mission = (state, proposedBy = 'p') => ({ state, proposed_by: proposedBy });

test('ações por papel e segregação são dicas coerentes com o servidor', () => {
  assert.deepEqual(missionActions(mission('proposed'), { id: 'm', role: 'finance_manager' }), { approve: true, reject: true, cancel: true, revoke: false, execute: false, segregationNote: false });
  const own = missionActions(mission('proposed', 'm'), { id: 'm', role: 'finance_manager' });
  assert.equal(own.approve, false); assert.equal(own.segregationNote, true); assert.equal(own.cancel, true);
  assert.equal(missionActions(mission('proposed'), { id: 'a', role: 'analyst' }).approve, false);
  assert.equal(missionActions(mission('proposed', 'a'), { id: 'a', role: 'analyst' }).cancel, true);
  assert.equal(missionActions(mission('approved'), { id: 'a', role: 'analyst' }).execute, false);
  assert.deepEqual(missionActions(mission('approved'), { id: 'x', role: 'admin' }), { approve: false, reject: false, cancel: false, revoke: true, execute: true, segregationNote: false });
  assert.equal(missionActions(mission('verifying'), { id: 'x', role: 'admin' }).execute, true);
  for (const state of ['completed', 'failed', 'cancelled', 'expired', 'blocked', 'rejected']) {
    assert.ok(Object.values(missionActions(mission(state), { id: 'x', role: 'admin' })).every((value) => value === false), state);
  }
  assert.equal(missionActions(mission('approved'), { id: 'v', role: 'viewer' }).execute, false);
});

test('textos sem enum, sem UUID e sem data ISO', () => {
  const texts = [...Object.keys(MISSION_STATE).map(missionStateLabel), ...['effect_verified', 'approval_revoked', 'economic_context_changed', 'approval_expired'].map(closedReasonText),
    eventLabel('mission_completed'), eventLabel('qualquer'), proposeReasonText('below_materiality'), executeReasonText('lease_held'), executeReasonText('x')];
  for (const text of texts) {
    assert.ok(text && !/_/.test(text) && !/\d{4}-\d{2}-\d{2}/.test(text), text);
  }
  assert.equal(closedReasonText(null), null);
});

test('limite de materialidade em formato brasileiro', () => {
  assert.deepEqual(thresholdFromForm('50.000,00'), { ok: true, value: '50000.00' });
  assert.deepEqual(thresholdFromForm('R$ 1.234,5'), { ok: true, value: '1234.50' });
  assert.deepEqual(thresholdFromForm('1000'), { ok: true, value: '1000.00' });
  for (const bad of ['', '0', '0,00', '-5', 'abc', '1,234']) assert.equal(thresholdFromForm(bad).ok, false, bad);
});
