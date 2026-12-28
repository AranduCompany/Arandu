import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Histórico da solicitação (ARA-58): quem fez cada passo, sem identificador na resposta, e o evento de origem achado mesmo quando já
// ficou fora da primeira página. Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const originalFetch = globalThis.fetch;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RFQ = id(1), PROPOSAL = id(2), ANA = id(10), BANKER = id(11), PROVIDER = id(20);
const event = (n, event_type, actor_id, extra = {}) => ({ id: id(100 + n), entity_type: 'rfq', entity_id: RFQ, event_type, actor_id, happened_at: `2026-12-${String(28 - n).padStart(2, '0')}T12:00:00+00:00`, metadata: {}, ...extra });
let calls, events, failMembers, organization;

test.beforeEach(() => {
  h.reset(); h.installFetch(); calls = []; failMembers = false; organization = null;
  const harness = globalThis.fetch;
  events = [event(1, 'renewal_milestone_reached', null), event(2, 'proposal_submitted', BANKER, { entity_type: 'proposal', entity_id: PROPOSAL, metadata: { version: 1 } }), event(3, 'rfq_created', ANA)];
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `0-${body.length}/${body.length}` } });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input?.url ?? input)), q = url.searchParams, table = url.pathname.split('/').at(-1);
    if (url.pathname.includes('/rest/v1/')) calls.push(decodeURIComponent(`${table}${url.search}`));
    if (organization && table === 'fin_organizations') return json([organization]);
    if (table === 'fin_events') return json(events.filter((row) => !q.get('event_type') || `eq.${row.event_type}` === q.get('event_type')).slice(Number(q.get('offset') || 0), Number(q.get('offset') || 0) + 50));
    if (table === 'fin_proposals') return json([{ id: PROPOSAL, provider_id: PROVIDER }]);
    if (table === 'fin_rfq_revisions') return json([{ revision: 1, snapshot: {}, changed_by: ANA, published_at: '2026-12-01T12:00:00Z' }]);
    if (table === 'fin_members' && q.get('user_id')?.startsWith('in.(')) return failMembers ? new Response('{}', { status: 500 }) : json([{ user_id: ANA, display_name: 'Ana Souza' }].filter((row) => q.get('user_id').includes(row.user_id)));
    return harness(input, init);
  };
});
test.after(() => { globalThis.fetch = originalFetch; });

async function call(path, params = {}) {
  const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/${path}?${new URLSearchParams({ organization_id: h.ORG, ...params })}`, headers: { authorization: 'Bearer user-jwt' }, socket: { remoteAddress: '127.0.0.1' } });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  try { await handleFinance(req, res, path, h.deps); } catch (error) { return { status: error.status, code: error.code }; }
  return res.payload;
}
const trail = { entity_type: 'rfq', entity_id: RFQ, trail: '1' };

test('cada passo diz quem fez: pessoa da equipe, instituição da proposta ou o próprio Arandu', async () => {
  const out = await call('events', trail);
  assert.deepEqual(out.rows.map((row) => [row.event_type, row.actor, row.actor_name, row.provider_id]), [['renewal_milestone_reached', 'automatic', null, null], ['proposal_submitted', 'outside', null, PROVIDER], ['rfq_created', 'member', 'Ana Souza', null]]);
  assert.ok(!JSON.stringify(out).includes(ANA) && !JSON.stringify(out).includes(BANKER), 'identificador de pessoa não sai do servidor');
  assert.equal(out.next, null);
  assert.ok(calls.some((url) => url.startsWith('fin_events') && url.includes(`and(entity_type.eq.proposal,entity_id.in.(${PROPOSAL}))`)));
  failMembers = true;
  assert.deepEqual((await call('events', trail)).rows.map((row) => row.actor), ['automatic', 'unread', 'unread'], 'autor não lido não vira autor de fora');
});

test('a origem é achada pelo tipo do evento, mesmo fora da primeira página, e a lista tem continuação', async () => {
  events = [...Array.from({ length: 55 }, (_, n) => ({ ...event(1, 'comparison_viewed', ANA), id: id(300 + n) })), event(20, 'rfq_created_from_contract', ANA, { metadata: { contract_id: h.CONTRACT } })];
  const first = await call('events', { entity_type: 'rfq', entity_id: RFQ });
  assert.deepEqual([first.rows.length, first.next, first.rows.some((row) => row.event_type === 'rfq_created_from_contract')], [50, 50, false]);
  const second = await call('events', { entity_type: 'rfq', entity_id: RFQ, offset: '50' });
  assert.deepEqual([second.rows.length, second.next], [6, null]);
  const origin = await call('events', { entity_type: 'rfq', entity_id: RFQ, event_type: 'rfq_created_from_contract' });
  assert.deepEqual(origin.rows.map((row) => row.metadata.contract_id), [h.CONTRACT]);
  assert.equal((await call('events', { entity_type: 'rfq', entity_id: RFQ, event_type: 'x);drop' })).code, 'invalid_event_type');
});

test('revisão da solicitação traz o nome de quem publicou, e nunca o identificador', async () => {
  const out = await call('rfq-revisions', { rfq_id: RFQ });
  assert.deepEqual(out.rows.map((row) => [row.revision, row.changed_by_name, 'changed_by' in row]), [[1, 'Ana Souza', false]]);
  failMembers = true;
  assert.deepEqual((await call('rfq-revisions', { rfq_id: RFQ })).rows.map((row) => row.changed_by_name), [null]);
});

test('à instituição convidada não vai quem publicou a revisão', async () => {
  organization = { id: h.ORG, kind: 'PROVIDER', status: 'active' };
  const { rows } = await call('rfq-revisions', { rfq_id: RFQ });
  assert.deepEqual([rows.length, Object.keys(rows[0]).filter((key) => key.startsWith('changed_by'))], [1, []]);
});
