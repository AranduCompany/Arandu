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
    assert.equal(init.headers.Prefer, 'count=exact');
    // Sem ordem única, o banco pode devolver cada página numa ordem: aqui a leitura sem `offset` sai invertida.
    const order = params.has('offset') ? params.get('order').split(',') : [];
    const sorted = [...table].reverse().sort((a, b) => order.reduce((sign, term) => sign || key(a, term).localeCompare(key(b, term)) || 0, 0));
    const from = Number(params.get('offset') ?? 0);
    let answer = { rows: sorted.slice(from, from + Math.min(cap, Number(params.get('limit')))), from, total: table.length };
    if (tamper) answer = tamper(answer, params) ?? answer;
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

// O PostgREST devolve o endereço num cabeçalho: com cerca de 430 identificadores a resposta passa de 16 KB e é recusada.
test('muitas operações: a leitura vai em grupos, com endereço curto, e volta inteira na ordem pedida', async () => {
  cap = 1000;
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ids = Array.from({ length: 930 }, (_, n) => id(n));
  table = Array.from({ length: 1860 }, (_, n) => ({ ...row(n), facility_id: id(n % 930) }));
  const only = (answer, params) => {
    const asked = new Set(params.get('facility_id').slice(4, -1).split(',')), rows = table.filter((item) => asked.has(item.facility_id)).reverse();
    return { rows: rows.sort((a, b) => a.due_on.localeCompare(b.due_on)).slice(0, Number(params.get('limit'))), from: 0, total: rows.length };
  };
  tamper = only;
  const result = await pagedRows('jwt', RESOURCE, 20000, { facilities: [...ids, ...ids.slice(0, 5)] });
  assert.deepEqual([result.complete, result.count, sent.length], [true, 1860, 10]);
  assert.deepEqual(seen(result.rows), all());
  assert.ok(peak <= 4 && sent.every((url) => url.length < 8000), `${Math.max(...sent.map((url) => url.length))}`);
  assert.deepEqual(result.rows.map((item) => item.due_on), result.rows.map((item) => item.due_on).sort(), 'grupos juntos seguem a ordem pedida');
  // O limite vale para a soma dos grupos: quem aceita parte recebe as primeiras; quem não aceita recusa.
  const partial = await pagedRows('jwt', RESOURCE, 500, { facilities: ids });
  assert.deepEqual([partial.rows.length, partial.count, partial.complete], [500, 1860, false]);
  assert.deepEqual(partial.rows.map((item) => item.due_on), result.rows.slice(0, 500).map((item) => item.due_on));
  await assert.rejects(completeRows('jwt', RESOURCE, 1860, { facilities: ids }), (error) => error.code === 'di_snapshot_too_large');
  // Um grupo que falha derruba a leitura; um sem total não deixa afirmar nada.
  tamper = (answer, params) => (params.get('facility_id').includes(id(250)) ? { status: 503 } : only(answer, params));
  await assert.rejects(pagedRows('jwt', RESOURCE, 20000, { facilities: ids }), (error) => error.status === 503);
  tamper = (answer, params) => ({ ...only(answer, params), ...(params.get('facility_id').includes(id(250)) ? { total: null } : {}) });
  assert.deepEqual(await pagedRows('jwt', RESOURCE, 20000, { facilities: ids }), { rows: null, count: null, complete: false });
});

test('recorte sem operação não consulta nada; por contrato, a lista vai na coluna do contrato', async () => {
  assert.deepEqual(await pagedRows('jwt', RESOURCE, 20000, { facilities: [] }), { rows: [], count: 0, complete: true });
  assert.equal(sent.length, 0);
  cap = 1000;
  await pagedRows('jwt', 'fin_contract_versions?select=terms&limit=50', 50, { contracts: ['c1', 'c1', 'c2'] });
  assert.ok(sent[0].endsWith('fin_contract_versions?select=terms&limit=50&contract_id=in.(c1,c2)'), sent[0]);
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
