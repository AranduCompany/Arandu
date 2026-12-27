// Leitura inteira de uma coleção que a fonte corta em `db-max-rows` (ARA-34, ARA-44). Registros SINTÉTICOS.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { pagedRows, pageResource } from '../../../lib/api/domains/finance-paged-rows.mjs';
import { completeRows } from '../../../lib/api/domains/finance-economic-twin.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';

let table, cap, sent, atOnce, peak, tamper;
const row = (n) => ({ facility_id: `f${n % 7}`, schedule_version: 1, due_on: `2027-${String(1 + (n % 12)).padStart(2, '0')}-${String(1 + (n % 28)).padStart(2, '0')}`, n });
const key = (item, term) => String(item[term.split('.')[0]]);
beforeEach(() => {
  table = Array.from({ length: 25 }, (_, n) => row(n)); cap = 10; sent = []; atOnce = 0; peak = 0; tamper = null;
  globalThis.fetch = async (url, init) => {
    const params = new URL(String(url)).searchParams;
    sent.push(String(url)); atOnce += 1; peak = Math.max(peak, atOnce);
    await new Promise((resolve) => setImmediate(resolve));
    atOnce -= 1;
    // O total só vem para quem pede. Leitura sem junção pede sempre; com junção, só a consulta que é do total.
    const counted = init.headers.Prefer === 'count=exact';
    assert.equal(counted, !String(url).includes('!inner(') || params.has('facility_id') || (params.get('limit') === '1' && !params.has('order')));
    // Sem ordem única, o banco pode devolver cada página numa ordem: aqui a leitura sem `offset` sai invertida.
    const order = params.has('offset') ? params.get('order').split(',') : [];
    const sorted = [...table].reverse().sort((a, b) => order.reduce((sign, term) => sign || key(a, term).localeCompare(key(b, term)) || 0, 0));
    const from = Number(params.get('offset') ?? 0);
    let answer = { rows: sorted.slice(from, from + Math.min(cap, Number(params.get('limit')))), from, total: table.length };
    if (tamper) answer = tamper(answer, params) ?? answer;
    if (!counted) answer = { ...answer, total: '*' };
    if (answer.status) return new Response(JSON.stringify({ code: 'PGRST103', message: 'Requested range not satisfiable' }), { status: answer.status, headers: { 'Content-Type': 'application/json' } });
    const range = answer.total === null ? '*/*' : `${answer.rows.length ? `${answer.from}-${answer.from + answer.rows.length - 1}` : '*'}/${answer.total}`;
    return new Response(JSON.stringify(answer.rows), { status: 206, headers: { 'Content-Type': 'application/json', 'Content-Range': range } });
  };
});
const RESOURCE = 'fin_facility_repayments?select=facility_id,due_on&organization_id=eq.o1&order=due_on.asc&limit=20000';
const seen = (rows) => rows.map((item) => item.n).sort((a, b) => a - b);
const all = () => table.map((item) => item.n);

test('resposta que coube vem numa ida só, sem mexer no endereço', async () => {
  cap = 1000;
  const result = await pagedRows('jwt', RESOURCE, 20000);
  assert.deepEqual([result.complete, result.count, sent.length], [true, 25, 1]);
  assert.ok(sent[0].endsWith(RESOURCE));
});

test('resposta cortada: todas as linhas uma vez, em páginas do tamanho que a fonte aceita e poucas por vez', async () => {
  table = Array.from({ length: 95 }, (_, n) => row(n));
  const result = await pagedRows('jwt', RESOURCE, 20000);
  assert.deepEqual([result.complete, result.count], [true, 95]);
  assert.deepEqual(seen(result.rows), all());
  assert.equal(sent.length, 11);
  assert.ok(peak <= 4, `simultâneas: ${peak}`);
  assert.deepEqual(result.rows.map((item) => item.due_on), [...result.rows.map((item) => item.due_on)].sort(), 'a ordem pedida continua valendo');
});

test('página: ordem pedida mais o desempate único da tabela; filtros e recorte ficam', () => {
  assert.equal(pageResource(RESOURCE, 10, 5), 'fin_facility_repayments?select=facility_id,due_on&organization_id=eq.o1&order=due_on.asc,facility_id.asc,schedule_version.asc&limit=5&offset=10');
  assert.equal(pageResource('fin_facilities?select=*&order=maturity_on.asc.nullslast&limit=2000', 0, 1000), 'fin_facilities?select=*&order=maturity_on.asc.nullslast,id.asc&limit=1000&offset=0');
  assert.equal(pageResource('fin_covenants?select=metric&obligation_id=in.(a,b)&limit=51', 0, 10), 'fin_covenants?select=metric&obligation_id=in.(a,b)&order=obligation_id.asc&limit=10&offset=0');
  assert.equal(pageResource('fin_tasks?select=id&order=id.desc&limit=9', 0, 3), 'fin_tasks?select=id&order=id.desc&limit=3&offset=0', 'o desempate que já está na ordem não se repete');
});

test('acima do limite: quem aceita parte recebe até o limite e sabe que falta; quem não aceita nem busca as páginas', async () => {
  const partial = await pagedRows('jwt', RESOURCE, 15);
  assert.deepEqual([partial.rows.length, partial.count, partial.complete, new Set(seen(partial.rows)).size], [15, 25, false, 15]);
  sent = [];
  await assert.rejects(completeRows('jwt', RESOURCE, 25), (error) => error.status === 422 && error.code === 'di_snapshot_too_large');
  assert.equal(sent.length, 1);
});

test('registro que entra no meio, página fora do lugar ou menor: a leitura não é dada como inteira', async () => {
  const cases = {
    'total mudou': (answer, params) => (params.get('offset') === '10' ? { ...answer, total: 26 } : null),
    'fonte ignora a página': (answer, params) => (params.has('offset') ? { ...answer, rows: table.slice(0, 10), from: 0 } : null),
    'página recusada, porque saíram registros': (answer, params) => (params.get('offset') === '20' ? { status: 416 } : null),
    'página menor': (answer, params) => (params.get('offset') === '10' ? { ...answer, rows: answer.rows.slice(0, 4) } : null)
  };
  for (const [name, change] of Object.entries(cases)) {
    tamper = change;
    assert.equal((await pagedRows('jwt', RESOURCE, 20000)).complete, false, name);
    await assert.rejects(completeRows('jwt', RESOURCE, 20000), (error) => error.status === 502 && error.code === 'operational_response_truncated', name);
  }
});

// Contar com filtro em tabela ligada repete a junção inteira. Depois de uma carga de 540 pagamentos, linhas e total na mesma consulta
// levavam 7,6 s, contra um limite de 8 s.
const JOINED = 'fin_facility_payments?select=id,facility:fin_facilities!inner(legal_entity_id)&organization_id=eq.o1&facility.legal_entity_id=eq.e1&order=due_on.asc&limit=2000';
test('filtro em tabela ligada: linhas e total em consultas separadas, ao mesmo tempo', async () => {
  cap = 1000; table = table.map((item) => ({ ...item, id: `p${item.n}` }));
  const result = await pagedRows('jwt', JOINED, 2000);
  assert.deepEqual([result.complete, result.count, result.rows.length, sent.length, peak], [true, 25, 25, 2, 2]);
  assert.ok(sent[0].endsWith(JOINED));
  assert.ok(sent[1].endsWith('fin_facility_payments?select=id,facility:fin_facilities!inner(legal_entity_id)&organization_id=eq.o1&facility.legal_entity_id=eq.e1&limit=1'), sent[1]);
  assert.equal((await completeRows('jwt', JOINED, 2000)).length, 25);
  sent = [];
  assert.equal((await pagedRows('jwt', JOINED.replace('&order', '&facility_id=eq.f1&order'), 2000)).complete, true);
  assert.equal(sent.length, 1, 'de uma operação só, a junção tem uma linha');
});

test('filtro em tabela ligada: cortada, vem por páginas, e o total é conferido de novo no fim', async () => {
  table = table.map((item) => ({ ...item, id: `p${item.n}` }));
  const result = await pagedRows('jwt', JOINED, 2000);
  assert.deepEqual([result.complete, seen(result.rows), sent.length], [true, all(), 6]);
  let totals = 0;
  tamper = (answer, params) => (params.get('limit') === '1' && (totals += 1) === 2 ? { ...answer, total: 26 } : null);
  assert.equal((await pagedRows('jwt', JOINED, 2000)).complete, false, 'registro que entrou no meio');
  tamper = (answer, params) => (params.get('limit') === '1' ? { status: 503 } : null);
  await assert.rejects(pagedRows('jwt', JOINED, 2000), (error) => error.status === 503);
});

test('primeira leitura que falha continua sendo falha, não leitura vazia', async () => {
  tamper = () => ({ status: 503 });
  await assert.rejects(pagedRows('jwt', RESOURCE, 20000), (error) => error.status === 503);
});

test('sem total da fonte não se afirma nada', async () => {
  tamper = (answer) => ({ ...answer, total: null });
  assert.deepEqual(await pagedRows('jwt', RESOURCE, 20000), { rows: null, count: null, complete: false });
  await assert.rejects(completeRows('jwt', RESOURCE, 20000), (error) => error.code === 'invalid_operational_response');
});

test('coleção vazia é lida e completa', async () => {
  table = [];
  assert.deepEqual(await pagedRows('jwt', RESOURCE, 20000), { rows: [], count: 0, complete: true });
});
