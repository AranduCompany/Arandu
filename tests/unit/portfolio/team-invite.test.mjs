import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { INVITE_ACTION_HREF, INVITE_ROLES, INVITE_TOKEN, inviteLink, inviteProblem, joinFailure, otherReviewers, ROLE_SCOPE, unconfirmed } from '../../../lib/finance/team-invite.mjs';
import { requestedAction } from '../../../lib/finance/intent-actions.mjs';
import { UI_PERMISSION_ROLES } from '../../../lib/finance/permissions.mjs';

const TOKEN = 'a1'.repeat(32);

test('o pedido diz o que falta no campo certo, pela mesma regra de e-mail do banco', () => {
  assert.equal(inviteProblem({ email: ' ana@empresa.com.br ', role: 'analyst' }), null);
  assert.equal(inviteProblem({ role: 'analyst' }).key, 'email');
  for (const email of ['ana', 'ana@empresa', 'ana @empresa.com', '@empresa.com', `${'a'.repeat(250)}@e.co`]) assert.equal(inviteProblem({ email, role: 'viewer' })?.key, 'email', email);
  assert.equal(inviteProblem({ email: 'ana@empresa.com.br' }).key, 'role');
  assert.equal(inviteProblem({ email: 'ana@empresa.com.br', role: 'provider_user' }).key, 'role', 'papel de instituição não entra na equipe da empresa');
});

test('todo papel oferecido existe no banco, tem o que pode dito e nenhum promete o que a tela não deixa fazer', () => {
  const sql = readFileSync('docs/supabase-financial-procurement.sql', 'utf8');
  const accepted = /p_role not in \(([^)]+)\) then raise exception 'invalid role'/.exec(sql)[1].match(/'([a-z_]+)'/g).map((one) => one.slice(1, -1));
  for (const role of INVITE_ROLES) { assert.ok(accepted.includes(role), role); assert.ok(ROLE_SCOPE[role].can.length, role); }
  assert.deepEqual([...INVITE_ROLES].sort(), Object.keys(ROLE_SCOPE).sort());
  const says = (role, text) => ROLE_SCOPE[role].can.some((line) => line.includes(text));
  for (const role of INVITE_ROLES) {
    assert.equal(says(role, 'Registrar dívidas'), UI_PERMISSION_ROLES.edit_profile.includes(role), `dívida: ${role}`);
    assert.equal(says(role, 'revisar medições e decidir missões'), UI_PERMISSION_ROLES.create_rfq.includes(role), `revisão: ${role}`);
  }
});

test('o segredo fica depois do #, e o atalho abre a ação na seção da equipe', () => {
  const link = new URL(inviteLink('https://app.example', TOKEN));
  assert.equal(link.pathname, '/finance/invite.html'); assert.equal(link.search, '');
  const token = new URLSearchParams(link.hash.slice(1)).get('token');
  assert.equal(token, TOKEN); assert.ok(INVITE_TOKEN.test(token));
  const action = new URL(INVITE_ACTION_HREF, 'https://app.example');
  assert.equal(requestedAction(action.search), 'convidar-pessoa'); assert.equal(action.hash, '#equipe');
});

test('quem mais pode revisar: só administração e gestão; equipe não lida não é "ninguém"', () => {
  const members = [{ user_id: 'eu', role: 'admin' }, { user_id: 'a', role: 'analyst' }, { user_id: 'v', role: 'viewer' }];
  assert.deepEqual(otherReviewers(members, 'eu'), []);
  assert.deepEqual(otherReviewers([...members, { user_id: 'g', role: 'finance_manager' }], 'eu').map((row) => row.user_id), ['g']);
  for (const unread of [null, undefined, []]) assert.equal(otherReviewers(unread, 'eu'), null);
});

test('aceite sem resposta não é dito como recusa, e recusa depois dele manda conferir', () => {
  const lost = { status: 0, code: 'network_error' }, offline = { status: 0, message: 'Sem conexão.' }, invalid = { status: 409, code: 'invite_invalid', message: 'x' };
  assert.ok(unconfirmed(lost)); assert.ok(unconfirmed({ status: 503 })); assert.ok(!unconfirmed(offline)); assert.ok(!unconfirmed(invalid));
  assert.match(joinFailure(lost), /se a empresa aparecer, você já entrou/);
  assert.equal(joinFailure(offline), 'Sem conexão.');
  assert.match(joinFailure(invalid), /e-mail que recebeu o convite/);
  assert.match(joinFailure(invalid, { retried: true }), /pode já ter entrado/);
  assert.match(joinFailure({ status: 401, message: 'x' }), /Entre de novo/);
});
