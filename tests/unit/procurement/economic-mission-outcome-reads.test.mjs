import test from 'node:test';
import assert from 'node:assert/strict';

// Profundidade de leitura do resultado da missão (usado pelo detalhe da missão e pelo briefing da Central).
// O fetch simulado só responde a cada "rodada": todas as requisições pendentes são liberadas juntas. O número
// de rodadas até o resultado é o número de idas sequenciais ao PostgREST, independente da latência da máquina.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const { readOutcome } = await import('../../../lib/api/domains/finance-economic-missions.mjs');

const ORG = '00000000-0000-4000-8000-000000000001';
const ENT = '00000000-0000-4000-8000-0000000000e1';
const TASK = '00000000-0000-4000-8000-0000000000b1';
const FAC = '00000000-0000-4000-8000-0000000000f1';
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString();

function roundsFetch(routes, contentRange = (body) => `0-${Math.max(body.length - 1, 0)}/${body.length}`) {
  const pending = [];
  const seen = [];
  globalThis.fetch = (url) => new Promise((resolve) => {
    const path = decodeURIComponent(new URL(String(url)).pathname + new URL(String(url)).search);
    seen.push(path);
    const body = routes(path);
    pending.push(() => resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'content-range': contentRange(body, path) } })));
  });
  return { seen, async settle(promise) {
    let done = false, rounds = 0, value;
    promise.then((v) => { done = true; value = v; });
    while (!done) {
      await new Promise((r) => setImmediate(r));
      if (pending.length) { rounds += 1; pending.splice(0).forEach((release) => release()); }
      else if (!done) await new Promise((r) => setTimeout(r, 1));
    }
    return { rounds, value };
  } };
}

const routes = (path) => {
  if (path.includes('fin_tasks')) return [{ id: TASK, status: 'done' }];
  if (path.includes('fin_comments')) return [{ id: 'c1' }];
  if (path.includes('fin_facilities')) return [{ id: FAC }];
  if (path.includes('fin_facility_payments')) return [
    { facility_id: FAC, paid_on: day(-45).slice(0, 10), currency: 'BRL', interest_amount: '31000.00', entry_kind: 'payment', verification_status: 'verified' }
  ];
  return [];
};

test('resultado da missão lê comentários, tarefa e operações em paralelo: duas rodadas, não quatro', async () => {
  const net = roundsFetch(routes);
  const mission = { id: 'm1', legal_entity_id: ENT, task_id: TASK, state: 'completed', decided_at: day(-60), closed_at: day(-60) };
  const task = fetch(`${process.env.SUPABASE_URL}/rest/v1/fin_tasks?id=eq.${TASK}`).then((r) => r.json()).then((rows) => rows[0]);
  const { rounds, value } = await net.settle(readOutcome('user-jwt', ORG, mission, task));
  assert.equal(rounds, 2, `rodadas: ${rounds}; requisições: ${net.seen.join(' | ')}`);
  assert.equal(net.seen.length, 4);
  assert.equal(value.declared.count, 1);
  assert.equal(value.task.status, 'done'); assert.equal(value.task.done, true);
  assert.equal(value.attribution.status, 'not_established');
});

test('tarefa que falha não derruba o resultado e não vira tarefa concluída', async () => {
  const net = roundsFetch(routes);
  const mission = { id: 'm1', legal_entity_id: ENT, task_id: TASK, state: 'completed', decided_at: day(-60), closed_at: day(-60) };
  const { value } = await net.settle(readOutcome('user-jwt', ORG, mission, Promise.reject(new Error('indisponível'))));
  assert.equal(value.attribution.status, 'not_established');
  assert.equal(value.task.status, null); assert.equal(value.task.done, false);
});


test('sem contagem exata no PostgREST, juros visíveis não provam resultado da carteira', async () => {
  const net = roundsFetch((path) => path.includes('fin_facility_payments') ? [
    { facility_id: FAC, paid_on: day(-90).slice(0, 10), currency: 'BRL', interest_amount: '300.00' },
    { facility_id: FAC, paid_on: day(-20).slice(0, 10), currency: 'BRL', interest_amount: '250.00' }
  ] : routes(path), (body, path) => path.includes('fin_facility_payments') ? '0-1/*' : `0-0/${body.length}`);
  const mission = { legal_entity_id: ENT, state: 'completed', evidence: { task_id: TASK }, decided_at: day(-60), closed_at: day(-60) };
  const { value } = await net.settle(readOutcome('user-jwt', ORG, mission, {status:'done'}));
  assert.equal(value.observed.status, 'not_measured');
  assert.match(value.observed.reasons.join(' '), /Pagamentos realizados não consultados/);
  assert.equal(value.review.status, 'insufficient_evidence');
});


test('carteira cortada encerra a leitura antes de buscar pagamentos parciais', async () => {
  const net = roundsFetch(routes, (body, path) => path.includes('fin_facilities') ? '0-0/2' : `0-0/${body.length}`);
  const mission = { legal_entity_id: ENT, state: 'completed', evidence: { task_id: TASK }, decided_at: day(-60), closed_at: day(-60) };
  const { value } = await net.settle(readOutcome('user-jwt', ORG, mission, {status:'done'}));
  assert.equal(value.observed.status, 'not_measured');
  assert.match(value.observed.reasons.join(' '), /mais operações CDI/);
  assert.ok(!net.seen.some((path) => path.includes('fin_facility_payments')));
});
