import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { notificationHref, notificationSubject } from '../../../finance/src/shell.js';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ctx = {
  audience: 'company', href: (path) => path,
  data: {
    rfqs: [{ id: id(1), title: 'Capital de giro — 36 meses', proposals: [{ id: id(2), provider_name: 'Atlas Bank' }] }],
    contracts: [{ id: id(3), title: 'Giro CDI', provider_name: 'Atlas Bank' }, { id: id(4), title: null, provider_name: 'Lumina Pay', product: 'acquiring' }]
  }
};
const subject = (object_type, object_id, extra = {}) => notificationSubject(ctx, { object_type, object_id, ...extra });

test('o aviso diz de qual solicitação, proposta ou contrato trata, só com o que a pessoa já lê', () => {
  assert.equal(subject('rfq', id(1)), 'Capital de giro — 36 meses');
  assert.equal(subject('proposal', id(2)), 'Atlas Bank · Capital de giro — 36 meses');
  assert.equal(subject('contract', id(3)), 'Atlas Bank · Giro CDI');
  assert.match(subject('contract', id(4)), /^Lumina Pay · \S/);
  assert.doesNotMatch(subject('contract', id(4)), /acquiring|null|undefined/);
  // Fora do que foi carregado não se adivinha: fica o texto do aviso.
  for (const type of ['rfq', 'proposal', 'contract', 'task', 'economic_mission']) assert.equal(subject(type, id(99)), null);
  assert.equal(notificationSubject({ href: (path) => path }, { object_type: 'rfq', object_id: id(1) }), null);
  assert.equal(subject('economic_mission', id(99), { subject: 'Revisar a dívida indexada ao CDI' }), 'Revisar a dívida indexada ao CDI');
});

test('aviso de proposta abre a solicitação dela, e o comentário abre a conversa', () => {
  const href = (event_type, object_id) => notificationHref(ctx, { object_type: 'proposal', object_id, event_type });
  assert.equal(href('proposal_received', id(2)), `/finance/rfq.html?id=${id(1)}#propostas`);
  assert.equal(href('comment', id(2)), `/finance/rfq.html?id=${id(1)}#atividade`);
  assert.equal(href('comment', id(99)), '/finance/proposals.html');
});

let ASKED = [];
async function notifications(missions, requests = () => Response.json([])) {
  process.env.SUPABASE_URL = 'https://supabase.example.invalid';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  const original = globalThis.fetch, reads = [];
  globalThis.fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url), table = pathname.split('/').at(-1);
    if (table === 'fin_notifications') return Response.json([
      { id: id(50), object_type: 'economic_mission', object_id: id(60), title: 'Missão econômica para decidir', event_type: 'economic_mission_proposed' },
      { id: id(51), object_type: 'economic_mission', object_id: id(61), title: 'Missão econômica para decidir', event_type: 'economic_mission_proposed' },
      { id: id(52), object_type: 'rfq', object_id: id(1), title: 'Proposta recebida', event_type: 'proposal_received' },
      ...ASKED]);
    if (table === 'fin_economic_missions') { reads.push({ filter: searchParams.get('id'), auth: options.headers?.authorization ?? options.headers?.Authorization }); return missions(); }
    if (table === 'fin_approval_requests') { reads.push({ filter: searchParams.get('rfq_id'), auth: options.headers?.authorization ?? options.headers?.Authorization }); return requests(); }
    if (table === 'fin_organizations') return Response.json([{ id: id(7), kind: 'BUYER', legal_name: 'Compradora' }]);
    if (table === 'fin_members') return Response.json([{ user_id: id(9), role: 'admin', entity_scope: 'group', display_name: 'Ana' }]);
    return Response.json([]);
  };
  try {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/notifications?organization_id=${id(7)}`, headers: { cookie: 'x=1' } });
    const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, 'notifications', { requireUser: async () => ({ user: { id: id(9) }, accessToken: 'jwt-da-pessoa', headers: {} }), enforceRateLimit: async () => {} });
    return { status: res.statusCode ?? 200, rows: res.payload.rows, reads };
  } finally { globalThis.fetch = original; }
}

test('aviso de missão traz o objetivo lido com a permissão da pessoa; sem permissão ou com falha, segue sem ele', async () => {
  const ok = await notifications(() => Response.json([{ id: id(60), objective: 'Revisar a dívida indexada ao CDI.' }]));
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.rows.map((row) => row.subject), ['Revisar a dívida indexada ao CDI.', undefined, undefined]);
  assert.equal(ok.reads.length, 1);
  assert.equal(ok.reads[0].auth, 'Bearer jwt-da-pessoa');
  assert.equal(ok.reads[0].filter, `in.(${id(60)},${id(61)})`);
  const failed = await notifications(() => Response.json({ message: 'x' }, { status: 500 }));
  assert.equal(failed.status, 200);
  assert.equal(failed.rows.length, 3);
  assert.ok(failed.rows.every((row) => row.subject === undefined));
});

test('aviso que pede decisão diz quando ela já terminou; enquanto alguém espera, ou sem leitura, não diz nada', async () => {
  ASKED = [70, 71, 72].map((n) => ({ id: id(n + 100), object_type: 'rfq', object_id: id(n), title: 'Aprovação solicitada', event_type: 'approval_requested' }));
  try {
    const missions = () => Response.json([{ id: id(60), objective: 'Revisar.', state: 'completed' }, { id: id(61), objective: 'Revisar.', state: 'proposed' }]);
    const requests = () => Response.json([{ rfq_id: id(70), status: 'approved' }, { rfq_id: id(70), status: 'superseded' }, { rfq_id: id(71), status: 'pending' }, { rfq_id: id(71), status: 'rejected' }]);
    const { rows, reads } = await notifications(missions, requests);
    assert.deepEqual(rows.map((row) => row.settled), ['Concluída: tarefa criada e verificada', undefined, undefined, 'Aprovada', undefined, undefined]);
    assert.deepEqual(reads.map((read) => read.auth), ['Bearer jwt-da-pessoa', 'Bearer jwt-da-pessoa']);
    assert.equal(reads[1].filter, `in.(${id(70)},${id(71)},${id(72)})`);
    const unread = await notifications(() => Response.json({ message: 'x' }, { status: 500 }), () => Response.json({ message: 'x' }, { status: 500 }));
    assert.ok(unread.rows.every((row) => row.settled === undefined));
    const cut = await notifications(missions, () => Response.json(Array.from({ length: 200 }, () => ({ rfq_id: id(70), status: 'approved' }))));
    assert.equal(cut.rows[3].settled, undefined);
  } finally { ASKED = []; }
});
