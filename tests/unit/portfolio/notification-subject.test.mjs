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

let ASKED = [], RECORDS = {};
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
    if (Object.hasOwn(RECORDS, table)) { reads.push({ table, filter: searchParams.get('id'), select: searchParams.get('select') }); return RECORDS[table](); }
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

const NOTICES = [
  { id: id(110), object_type: 'contract', object_id: id(3), event_id: id(210), title: 'Obrigação contratual a revisar', event_type: 'task_assigned' },
  { id: id(111), object_type: 'contract', object_id: id(3), event_id: id(211), title: 'Obrigação contratual a revisar', event_type: 'task_assigned' },
  { id: id(112), object_type: 'contract', object_id: id(3), event_id: id(212), title: 'Prazo de implantação', event_type: 'task_assigned' },
  { id: id(113), object_type: 'contract', object_id: id(3), event_id: id(213), title: 'Implantação atribuída', event_type: 'task_assigned' },
  { id: id(114), object_type: 'contract', object_id: id(3), event_id: id(214), title: 'Revisão de performance pendente', event_type: 'task_assigned' },
  { id: id(115), object_type: 'rfq', object_id: id(1), event_id: id(215), title: 'Proposta revisada', event_type: 'proposal_revised' },
  { id: id(116), object_type: 'rfq', object_id: id(1), event_id: id(216), title: 'Você foi mencionado', event_type: 'mention' },
  { id: id(117), object_type: 'contract', object_id: id(3), event_id: id(217), title: 'Marco de contrato', event_type: 'renewal_due' },
  { id: id(118), object_type: 'contract', object_id: id(3), event_id: id(218), title: 'Marco de contrato', event_type: 'renewal_due' }
];
const EMPTY = () => Response.json([]);

test('aviso de prazo diz qual registro, até quando, onde abrir e se já foi resolvido; cada um pelo próprio identificador', async () => {
  ASKED = NOTICES;
  RECORDS = {
    fin_obligation_periods: () => Response.json([{ id: id(210), due_on: '2026-12-03', obligation: { title: 'Dívida líquida / EBITDA', status: 'active' }, task: { status: 'open' } },
      { id: id(211), due_on: '2027-01-01', obligation: { title: 'Demonstrações auditadas', status: 'active' }, task: { status: 'done' } }]),
    fin_implementation_milestones: () => Response.json([{ id: id(212), title: 'Homologar o arquivo', due_on: '2026-12-20', status: 'planned', plan_id: id(213), plan: { status: 'in_progress' } }]),
    fin_implementation_plans: () => Response.json([{ id: id(213), title: 'Implantação Lumina', target_go_live: '2027-02-01', status: 'cancelled' }]),
    fin_provider_performance_periods: () => Response.json([{ id: id(214), title: 'Terceiro trimestre', review_due_on: '2026-12-10', status: 'open' }]),
    fin_tasks: () => Response.json([{ id: id(217), title: 'Enviar carta de fiança', due_on: '2027-01-05', status: 'open' }, { id: id(218), title: 'Revisar limite', due_on: '2026-12-01', status: 'done' }]),
    fin_events: () => Response.json([{ id: id(215), entity_id: id(2), version: 2 }]),
    fin_comments: () => Response.json([{ id: id(216), body: `Olhem o CET.\n${'palavra '.repeat(40)}` }])
  };
  try {
    const { rows, reads } = await notifications(EMPTY);
    const [open, done, milestone, plan, review, proposal, mention, mark, past] = rows.slice(3);
    assert.deepEqual([open.subject, open.due_on, open.href, open.settled], ['Dívida líquida / EBITDA', '2026-12-03', `/finance/covenants.html?id=${id(210)}`, undefined]);
    assert.deepEqual([done.subject, done.settled], ['Demonstrações auditadas', 'Período concluído pelo registro']);
    assert.deepEqual([milestone.subject, milestone.href, milestone.settled], ['Homologar o arquivo', `/finance/implementations.html?id=${id(213)}&item=${id(212)}`, undefined]);
    assert.deepEqual([plan.subject, plan.due_label, plan.settled], ['Implantação Lumina', 'Entrada em operação', 'Implantação cancelada']);
    assert.deepEqual([review.subject, review.href, review.settled], ['Terceiro trimestre', `/finance/performance.html?id=${id(214)}`, undefined]);
    assert.deepEqual([proposal.proposal_id, proposal.proposal_version], [id(2), 2]);
    assert.match(mention.excerpt, /^Olhem o CET\. palavra .*palavra…$/);
    assert.ok(mention.excerpt.length <= 141);
    assert.deepEqual([mark.subject, mark.due_on, mark.settled, past.settled], ['Enviar carta de fiança', '2027-01-05', undefined, 'Tarefa concluída']);
    // Uma leitura por tipo de registro, e o identificador interno do evento não vai para a tela.
    const asked = reads.filter((row) => row.table);
    assert.equal(asked.length, 7);
    assert.equal(asked.find((row) => row.table === 'fin_obligation_periods').filter, `in.(${id(210)},${id(211)})`);
    assert.ok(rows.every((row) => !('event_id' in row)));
  } finally { ASKED = []; RECORDS = {}; }
});

test('registro que não pôde ser lido deixa o aviso como foi gravado, sem dizer que está resolvido', async () => {
  ASKED = NOTICES;
  const down = () => Response.json({ message: 'x' }, { status: 500 });
  try {
    for (const answer of [down, EMPTY]) {
      RECORDS = Object.fromEntries(['fin_obligation_periods', 'fin_implementation_milestones', 'fin_implementation_plans', 'fin_provider_performance_periods', 'fin_tasks', 'fin_events', 'fin_comments'].map((table) => [table, answer]));
      const { status, rows } = await notifications(EMPTY);
      assert.equal(status, 200);
      for (const row of rows.slice(3)) assert.deepEqual([row.subject, row.settled, row.href, row.due_on, row.proposal_id, row.excerpt], Array(6).fill(undefined));
    }
  } finally { ASKED = []; RECORDS = {}; }
});

test('o endereço do registro vale na empresa, e só quando é do próprio espaço', () => {
  const row = { object_type: 'contract', object_id: id(3), event_type: 'task_assigned' };
  assert.equal(notificationHref(ctx, { ...row, href: `/finance/covenants.html?id=${id(210)}` }), `/finance/covenants.html?id=${id(210)}`);
  assert.equal(notificationHref(ctx, { ...row, href: 'https://fora.example.invalid/' }), `/finance/contracts.html?abrir=contrato#contract-${id(3)}`);
});
