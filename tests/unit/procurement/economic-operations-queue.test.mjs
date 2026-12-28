import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { buildOperationsQueue, operationReason, operationGapText } from '../../../lib/finance/economic-operations-queue.mjs';
import { missionFollowUp } from '../../../lib/finance/mission-follow-up.mjs';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';

// Fila de operações (ARA-43): derivada das missões gravadas, sem escrita. Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';

const NOW = '2026-12-23T12:00:00.000Z';
const id = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ORG = id(1); const ENT = id(2);
const mission = (n, fields) => ({ id: id(n), legal_entity_id: ENT, kind: 'debt_service_review', objective: `Missão ${n}`, created_at: '2026-12-20T00:00:00Z', ...fields });
const closed = (n, days, fields = {}) => mission(n, { kind: 'payment_divergence_review', state: 'completed', task_id: id(n + 40), evidence: { task_id: id(n + 40) },
  closed_at: new Date(Date.parse(NOW) - days * 86400000).toISOString(), ...fields });
const queue = (fields) => buildOperationsQueue({ open: [], completed: [], tasks: new Map(), observations: new Map(), now: NOW, ...fields });

test('missões abertas: interrompida, vencida, vencendo, a executar, em execução e em decisão ficam separadas', () => {
  const out = queue({ open: [
    mission(10, { state: 'proposed' }),
    mission(11, { state: 'approved', approval_expires_at: '2026-12-23T15:00:00Z' }),
    mission(12, { state: 'approved', approval_expires_at: '2026-12-23T12:30:00Z' }),
    mission(13, { state: 'approved', approval_expires_at: '2026-12-23T11:59:00Z' }),
    mission(14, { state: 'executing', lease_expires_at: '2026-12-23T12:01:00Z' }),
    mission(15, { state: 'executing', lease_expires_at: '2026-12-23T11:00:00Z' }),
    mission(16, { state: 'verifying', lease_expires_at: '2026-12-23T11:00:00Z', task_id: id(60) }),
    mission(17, { state: 'approved', approval_expires_at: null })
  ] });
  assert.deepEqual(out.groups.act_now.map((i) => [i.mission_id, i.reason]), [
    [id(15), 'effect_unknown'], [id(16), 'effect_not_verified_yet'], [id(13), 'approval_expired'], [id(17), 'approval_without_deadline'], [id(12), 'approval_expiring'], [id(11), 'approved_not_executed']]);
  assert.deepEqual(out.groups.running.map((i) => i.mission_id), [id(14)]);
  assert.deepEqual(out.groups.decide.map((i) => i.mission_id), [id(10)]);
  assert.equal(out.writes, 'none');
});

test('reavaliação: com os registros conferidos e sem mudança, o marco sai da fila depois do prazo', () => {
  const completed = [closed(20, 50)], observations = new Map([[id(20), [{ observed_at: new Date(Date.parse(NOW) - 49 * 86400000).toISOString() }]]]);
  const same = new Map([[id(20), { changed_at: null }]]);
  assert.deepEqual(Object.values(queue({ completed, observations, evidence: same }).counts).slice(2, 3), [0]);
  assert.equal(queue({ completed, observations, evidence: same }).groups.scheduled.length, 1);
  // Não conferido não é "não mudou".
  for (const evidence of [null, new Map()]) assert.equal(queue({ completed, observations, evidence }).groups.reevaluate.length, 1);
});

test('reavaliação: devida sem observação, coberta por observação posterior e agendada antes do marco', () => {
  const completed = [closed(20, 65), closed(21, 35), closed(22, 5), closed(23, 40, { kind: 'debt_service_review', decided_at: '2026-11-13T00:00:00Z' })];
  const observations = new Map([[id(21), [{ observed_at: '2026-12-22T00:00:00Z' }]]]);
  const out = queue({ completed, observations });
  assert.deepEqual(out.groups.reevaluate.map((i) => [i.mission_id, i.trigger]), [[id(20), 'checkpoint']]);
  assert.match(out.groups.reevaluate[0].note, /Reavaliação devida: marco de 60 dias/);
  assert.deepEqual(out.groups.scheduled.map((i) => i.mission_id).sort(), [id(21), id(22), id(23)]);
  // Mesma leitura, mesma chave: repetir a consulta não cria um aviso novo.
  assert.equal(out.groups.reevaluate[0].key, queue({ completed, observations }).groups.reevaluate[0].key);
});

test('missão de juros que completa o prazo de comparação volta à fila uma vez, sem virar reavaliação devida', () => {
  const debt = (n, decided, fields = {}) => closed(n, 5, { kind: 'debt_service_review', decided_at: decided, ...fields });
  const out = queue({ completed: [debt(25, '2026-11-20T00:00:00Z'), debt(26, '2026-10-01T00:00:00Z'), debt(27, '2026-12-01T00:00:00Z'), debt(28, '2026-10-20T00:00:00Z', { task_id: id(68) })], tasks: new Map([[id(68), 'cancelled']]) });
  assert.deepEqual(out.groups.comparable.map((i) => [i.mission_id, i.reason, i.since]), [[id(25), 'comparison_ready', '2026-12-20']]);
  assert.match(out.groups.comparable[0].key, /:c30$/);
  assert.deepEqual([out.counts.reevaluate, out.counts.comparable], [0, 1]);
  assert.equal(operationReason('comparison_ready').label, 'Já dá para comparar');
  assert.deepEqual(missionFollowUp(out).rows.map((r) => [r.mission_id, r.situation]).slice(0, 1), [[id(25), 'Já dá para comparar']]);
});

test('histórico ou tarefas não lidos viram lacuna, nunca reavaliação devida', () => {
  const out = queue({ completed: [closed(20, 65)], observations: null, tasks: null, truncated: { completed: true } });
  assert.equal(out.counts.reevaluate, 0);
  assert.deepEqual(out.gaps, ['tasks_not_read', 'observations_not_read', 'completed_truncated']);
  for (const gap of out.gaps) assert.doesNotMatch(operationGapText(gap), /_/);
});

test('tarefa aberta aparece como revisão em aberto; tarefa cancelada não pede reavaliação', () => {
  const out = queue({ completed: [closed(20, 65), closed(21, 65)], tasks: new Map([[id(60), 'open'], [id(61), 'cancelled']]) });
  assert.deepEqual(out.groups.review_open.map((i) => i.mission_id), [id(20)]);
  assert.deepEqual(out.groups.reevaluate.map((i) => i.mission_id), [id(20)]);
  for (const rows of Object.values(out.groups)) for (const row of rows) assert.ok(operationReason(row.reason).label);
});

test('evidência nova: devida antes do marco; leitura que falhou vira aviso, nunca ausência', () => {
  const completed = [closed(20, 5)];
  const due = queue({ completed, evidence: new Map([[id(20), { changed_at: '2026-12-22T09:00:00Z' }]]) });
  assert.deepEqual(due.groups.reevaluate.map((i) => [i.mission_id, i.trigger, i.since]), [[id(20), 'records_changed', '2026-12-22']]);
  assert.deepEqual([due.groups.scheduled.length, due.gaps], [0, []]);
  assert.deepEqual(queue({ completed, evidence: new Map([[id(20), { changed_at: null }]]) }).groups.reevaluate, []);
  const blind = queue({ completed, evidence: null });
  assert.deepEqual([blind.groups.reevaluate, blind.gaps], [[], ['evidence_not_read']]);
  assert.match(operationGapText('evidence_not_read'), /^Não foi possível conferir/);
});

test('API: lê em lote sob a organização, filtra por entidade, não escreve e declara falha parcial', async (t) => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  let sent = []; let failFollowups = false; let failMissions = false;
  globalThis.fetch = async (url, init) => {
    const entry = { url: String(url), method: init?.method || 'GET' }; sent.push(entry);
    let body = [];
    if (entry.url.includes('fin_organizations?select=id')) body = [{ id: ORG, legal_name: 'Grupo', kind: 'BUYER' }];
    else if (entry.url.includes('fin_economic_missions?')) {
      if (failMissions) return Response.json({ message: 'x' }, { status: 500 });
      body = entry.url.includes('state=eq.completed') ? [closed(20, 200)] : [mission(10, { state: 'proposed' })];
    } else if (entry.url.includes('fin_economic_mission_followups?')) { if (failFollowups) return Response.json({ message: 'x' }, { status: 500 }); }
    else if (entry.url.includes('fin_tasks?')) body = [{ id: id(60), status: 'done' }];
    return Response.json(body);
  };
  const call = async (params = '') => {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/economic-missions?organization_id=${ORG}&queue=operations${params}`, headers: {} });
    const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, 'economic-missions', { requireUser: async () => ({ user: { id: id(9) }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} });
    return res.payload;
  };
  const group = await call();
  assert.equal(group.counts.decide, 1);
  assert.equal(group.counts.reevaluate, 1);
  assert.ok(sent.every((e) => e.method === 'GET' && (e.url.includes(`organization_id=eq.${ORG}`) || e.url.includes('fin_organizations'))));
  assert.equal(sent.some((e) => e.url.includes('legal_entity_id=eq.')), false);
  sent = []; await call(`&legal_entity_id=${ENT}`);
  assert.equal(sent.filter((e) => e.url.includes('fin_economic_missions?')).every((e) => e.url.includes(`legal_entity_id=eq.${ENT}`)), true);
  failFollowups = true;
  const partial = await call();
  assert.equal(partial.counts.reevaluate, 0);
  assert.deepEqual(partial.gaps, ['observations_not_read']);
  failMissions = true;
  await assert.rejects(call());
  await assert.rejects(call('&legal_entity_id=x'), (e) => e.status === 400);
});

test('API: registro novo das mesmas competências chega à fila; fonte que falha ou vem cortada é declarada', async (t) => {
  // A missão tem uma conferência marcada para 17/01/2027; aqui importa o que acontece antes dela.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T15:00:00Z') });
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const INV = id(70);
  const done = { ...closed(20, 5), as_of: '2026-11-30', origin: { investigation: { id: INV, step_seq: 2 } } };
  const pay = (fields) => ({ id: id(80), facility_id: id(40), entry_kind: 'payment', reverses_payment_id: null, competence: '2026-10-01', paid_on: '2026-10-15', recorded_at: '2026-12-22T09:00:00Z', verified_at: null, ...fields });
  let payments = [pay()]; let fail = false; let sent = [];
  const facilities = [{ id: id(40), legal_entity_id: ENT }, { id: id(41), legal_entity_id: id(3) }];
  const listed = (rows) => Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } });
  globalThis.fetch = async (url, init) => {
    const u = decodeURIComponent(String(url)); sent.push({ u, method: init?.method || 'GET' });
    if (u.includes('fin_organizations?select=id')) return Response.json([{ id: ORG, legal_name: 'Grupo', kind: 'BUYER' }]);
    if (u.includes('fin_economic_missions?')) return Response.json(u.includes('state=eq.completed') ? [done] : []);
    if (u.includes('fin_economic_investigation_steps?')) return Response.json([{ investigation_id: INV, seq: 2, args: { months: 6 }, executed_at: '2026-12-01T10:00:00+00:00' }]);
    if (u.includes('fin_facility_payments?')) return fail ? Response.json({ message: 'x' }, { status: 500 }) : listed(payments);
    if (u.includes('fin_facilities?')) return listed(facilities);
    if (u.includes('fin_facility_repayments?')) return listed([]);
    return Response.json([]);
  };
  const call = async () => {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/economic-missions?organization_id=${ORG}&queue=operations`, headers: {} });
    const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, 'economic-missions', { requireUser: async () => ({ user: { id: id(9) }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} });
    return res.payload;
  };
  const due = await call();
  assert.deepEqual(due.groups.reevaluate.map((i) => [i.mission_id, i.trigger, i.since]), [[id(20), 'records_changed', '2026-12-22']]);
  assert.ok(sent.every((e) => e.method === 'GET' && (e.u.includes(`organization_id=eq.${ORG}`) || e.u.includes('fin_organizations'))));
  const read = sent.find((e) => e.u.includes('fin_facility_payments?')).u;
  assert.match(read, /recorded_at\.gt\.2026-12-01T00:00:00\.000Z/, 'só o que é posterior ao que a investigação conhecia');
  assert.ok(Number(read.match(/limit=(\d+)/)[1]) < 1000, 'corte percebido antes do teto do PostgREST');
  // Pagamento de outra entidade ou feito depois do corte não pede reavaliação.
  payments = [pay({ facility_id: id(41) }), pay({ id: id(81), paid_on: '2026-12-10' })];
  assert.deepEqual([(await call()).counts.reevaluate, (await call()).gaps], [0, []]);
  payments = Array.from({ length: 901 }, () => pay());
  assert.deepEqual([(await call()).counts.reevaluate, (await call()).gaps], [0, ['evidence_not_read']]);
  fail = true;
  assert.deepEqual((await call()).gaps, ['evidence_not_read']);
});

test('acompanhamento para o agente: o que pede ação primeiro, cada missão uma vez, com o motivo e a data legíveis', () => {
  const out = missionFollowUp(queue({
    open: [mission(10, { state: 'proposed', proposed_at: '2026-12-21T12:00:00Z' }), mission(13, { state: 'approved', approval_expires_at: '2026-12-23T11:59:00Z' })],
    completed: [closed(20, 65), closed(21, 35, { closed_at: '2026-11-18T12:00:00Z' }), closed(24, 5)],
    tasks: new Map([[id(64), 'open']]), observations: new Map([[id(21), [{ observed_at: '2026-12-19T00:00:00Z' }]]]), evidence: new Map([[id(21), { changed_at: '2026-12-22T09:00:00Z' }]])
  }));
  assert.deepEqual(out.rows.map((r) => [r.mission_id, r.situation, r.when]), [
    [id(13), 'Aprovação vencida', '23/12/2026 às 08:59'], [id(20), 'Reavaliação devida', '18/12/2026'], [id(21), 'Reavaliação devida', '22/12/2026'], [id(10), 'Aguardando decisão', '21/12/2026 às 09:00'], [id(24), 'Revisão em aberto', '18/12/2026 às 09:00']]);
  assert.deepEqual(out.data.missions.map((m) => m.why_now ?? null), [null, 'marco de acompanhamento vencido', 'registros novos depois da última leitura', null, null]);
  assert.deepEqual(out.data.counts, { 'precisam de ação': 1, 'podem ser reavaliadas': 2, 'já podem ser comparadas': 0, 'aguardam decisão': 1, 'com revisão em aberto': 1, 'em execução': 0, 'com próximo marco marcado': 0 });
  assert.match(out.data.boundary, /não mudam/);
  assert.equal(out.data.note, null);
  for (const { mission_id, ...row } of out.rows) assert.doesNotMatch(Object.values(row).join(' '), /\dT\d|_/, mission_id);
});

test('acompanhamento sem missão e com leitura falha não diz que está tudo em dia', () => {
  assert.equal(missionFollowUp(queue({})).data.note, 'Nenhuma missão pede acompanhamento nesta entidade.');
  const blind = missionFollowUp(queue({ evidence: null, tasks: null }));
  assert.equal(blind.data.note, 'Nenhuma missão encontrada no que foi possível ler.');
  assert.equal(blind.gaps.length, 2);
  const many = missionFollowUp(queue({ open: Array.from({ length: 25 }, (_, i) => mission(30 + i, { state: 'proposed', proposed_at: NOW })) }));
  assert.deepEqual([many.rows.length, many.gaps.at(-1)], [20, 'Mostrando 20 de 25 missões.']);
});
