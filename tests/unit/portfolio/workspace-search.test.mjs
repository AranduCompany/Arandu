import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { INTENT_ACTIONS } from '../../../lib/finance/intent-actions.mjs';
import { isScenarioKind } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { journeyById } from '../../../lib/finance/economic-investigation-copy.mjs';
import { GROUPS, KIND_LABELS, commandItemsFor, commandList, matchRank, pushRecent, readRecent } from '../../../lib/finance/workspace-search.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2);
const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });

function server({ tables = {}, main = [], fail = {} } = {}) {
  const seen = [];
  globalThis.fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url), name = pathname.split('/').at(-1);
    if (name === 'fin_organizations') return Response.json([{ id: ORG, kind: 'BUYER' }]);
    seen.push({ name, params: searchParams, auth: options.headers?.authorization ?? options.headers?.Authorization, body: options.body ? JSON.parse(options.body) : null });
    if (fail[name]) return Response.json({ message: 'x' }, { status: fail[name] });
    return Response.json(name === 'fin_search' ? main : tables[name] ?? []);
  };
  const search = async (qs) => {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/search?organization_id=${ORG}&${qs}`, headers: {} });
    const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, 'search', { requireUser: async () => ({ user: { id: id(9) }, accessToken: 'jwt-da-pessoa' }), enforceRateLimit: async () => {} });
    return res.payload;
  };
  return { seen, search };
}

test('servidor: operação, empresa, investigação, missão e contrato pelo título, sempre com o token da pessoa e na empresa ativa', async () => {
  const { seen, search } = server({
    tables: { fin_facilities: [{ id: id(10), name: 'Capital de giro', status: 'active', provider: { name: 'Atlas Bank' } }], fin_legal_entities: [{ id: ENT, legal_name: 'Vitta Foods S.A.', short_name: 'Vitta', kind: 'legal_entity' }],
      fin_economic_investigations: [{ id: id(20), title: 'Giro sob juros altos', state: 'open', as_of: '2026-12-01', legal_entity_id: ENT }], fin_contracts: [{ id: id(30), title: 'CCB giro 10', ends_on: '2027-05-01' }],
      fin_economic_missions: [{ id: id(40), objective: 'Rever serviço do giro', state: 'proposed', as_of: '2026-12-01', legal_entity_id: ENT }], fin_documents: [{ id: id(50), title: 'Minuta do giro', entity_type: 'contract', entity_id: id(30) }] },
    main: [{ kind: 'contract', id: id(30), title: 'Atlas Bank', detail: '2027-05-01', href: '/finance/contracts.html' }, { kind: 'task', id: id(60), title: 'Renovar giro', detail: '', href: '/finance/dashboard.html' }]
  });
  const out = await search('q=giro');
  assert.deepEqual(out.rows.map((r) => r.kind), ['facility', 'entity', 'investigation', 'mission', 'document', 'contract', 'task'], 'o mesmo contrato não aparece duas vezes');
  assert.deepEqual([out.rows[0].href, out.rows[2].href, out.rows[4].href], [`/finance/portfolio.html#facility-${id(10)}`, `/finance/investigations.html?entidade=${ENT}&investigacao=${id(20)}`, `/finance/contracts.html?abrir=contrato#contract-${id(30)}`]);
  assert.deepEqual([out.has_more, out.unavailable], [false, []]);
  for (const call of seen.filter((c) => c.name !== 'fin_search')) assert.equal(call.params.get(call.name === 'fin_private_documents' ? 'buyer_organization_id' : 'organization_id'), `eq.${ORG}`, call.name);
  for (const call of seen) assert.equal(call.auth, 'Bearer jwt-da-pessoa');
  // Só navegação: nenhuma coluna de valor, taxa, plano ou premissa é pedida.
  for (const call of seen) assert.doesNotMatch(call.params.get('select') ?? '', /amount|rate|spread|limit|plan|premises|materiality|note/);
});

test('servidor: contrato é achado pelo título e pela instituição, com filtro ou sem, e diz os dois', async () => {
  const rows = [{ id: id(30), title: 'CCB giro 10', ends_on: '2027-05-01', provider: { name: 'Atlas Bank' } }, { id: id(31), title: '', ends_on: null, provider: { name: 'Atlas Bank' } }];
  const { seen, search } = server({ tables: { fin_providers: [{ id: id(80) }], fin_contracts: rows } });
  const out = await search('q=atlas&type=contract');
  assert.deepEqual(out.rows.map((r) => [r.kind, r.title, r.provider, r.detail]), [['contract', 'CCB giro 10', 'Atlas Bank', '2027-05-01'], ['contract', 'Contrato com Atlas Bank', 'Atlas Bank', '']]);
  assert.deepEqual(seen.map((c) => c.name), ['fin_providers', 'fin_contracts'], 'a função do banco, que só conhece a instituição, não é usada');
  assert.equal(seen[1].params.get('or'), `(title.ilike."*atlas*",provider_id.in.(${id(80)}))`);
  for (const call of seen) assert.equal(call.params.get('organization_id'), `eq.${ORG}`);
  assert.deepEqual((await search('q=atlas')).rows.map((r) => r.title), ['CCB giro 10', 'Contrato com Atlas Bank']);
  const none = server();
  await none.search('q=giro&type=contract&offset=20');
  assert.deepEqual([none.seen[1].params.get('or'), none.seen[1].params.get('offset')], ['(title.ilike."*giro*")', '20'], 'sem instituição com o nome, só o título');
});

test('servidor: arquivo guardado no Arandu aparece em Documentos, aponta para onde está ligado e vem antes da referência externa', async () => {
  const stored = [{ id: id(70), title: 'CCB assinada', entity_type: 'contract', entity_id: id(30), rfq_id: null }, { id: id(71), title: 'CCB proposta', entity_type: 'proposal', entity_id: id(31), rfq_id: id(32) },
    { id: id(72), title: 'CCB pedido', entity_type: 'rfq', entity_id: id(32), rfq_id: id(32) }, { id: id(73), title: 'CCB cadastro', entity_type: 'profile', entity_id: ORG, rfq_id: null }];
  const external = [{ id: id(50), title: 'CCB no cofre', entity_type: 'contract', entity_id: id(30) }];
  const { seen, search } = server({ tables: { fin_private_documents: stored, fin_documents: external } });
  const out = await search('q=ccb');
  assert.deepEqual(out.rows.map((r) => [r.kind, r.title, Boolean(r.stored)]), [...stored.map((r) => ['document', r.title, true]), ['document', 'CCB no cofre', false]]);
  assert.deepEqual(out.rows.slice(0, 4).map((r) => r.href), [`/finance/contracts.html?abrir=contrato#contract-${id(30)}`, `/finance/rfq.html?id=${id(32)}#propostas`, `/finance/rfq.html?id=${id(32)}#documentos`, '/finance/passport.html']);
  for (const row of out.rows) assert.ok(existsSync(`.${new URL(row.href, 'https://x').pathname}`), row.href);
  const asked = seen.find((c) => c.name === 'fin_private_documents').params;
  assert.deepEqual([asked.get('removed_at'), asked.get('current_version')], ['is.null', 'gt.0'], 'removido ou envio que não terminou não aparece');
  assert.doesNotMatch(asked.get('select'), /sha256|storage|visibility/);
  seen.length = 0;
  assert.deepEqual((await search('q=ccb&type=document')).rows.map((r) => r.id), [...stored, ...external].map((r) => r.id));
  assert.deepEqual(seen.map((c) => c.name).sort(), ['fin_documents', 'fin_private_documents']);
  assert.deepEqual((await server({ fail: { fin_private_documents: 500, fin_documents: 500 } }).search('q=ccb')).unavailable, ['document'], 'uma fonte que falha duas vezes é dita uma vez');
});

test('servidor: curingas e aspas digitados são texto, não filtro', async () => {
  const { seen, search } = server();
  await search(`q=${encodeURIComponent('50%_a*b"),id.eq.x\\')}`);
  assert.equal(seen.find((c) => c.name === 'fin_economic_investigations').params.get('or'), '(title.ilike."*50\\\\%\\\\_a_b\\"),id.eq.x\\\\\\\\*")');
});

test('servidor: fonte fora do ar é nomeada; sessão vencida e falha da busca principal são erro', async () => {
  const partial = server({ fail: { fin_economic_missions: 500 }, main: [{ kind: 'task', id: id(60), title: 'Giro', detail: '', href: '' }] });
  assert.deepEqual((await partial.search('q=giro')).unavailable, ['mission']);
  await assert.rejects(server({ fail: { fin_facilities: 401 } }).search('q=giro'), (e) => e.status === 401);
  await assert.rejects(server({ fail: { fin_search: 500 } }).search('q=giro'));
});

test('servidor: mais do que cabe em uma fonte avisa que a lista não é completa; filtro por tipo e página pedem só o necessário', async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({ id: id(100 + i), name: `Giro ${i}`, status: 'active', provider: null }));
  const { seen, search } = server({ tables: { fin_facilities: many } });
  const out = await search('q=giro');
  assert.deepEqual([out.rows.length, out.has_more], [6, true]);
  seen.length = 0;
  assert.equal((await search('q=giro&type=facility')).rows.length, 7);
  assert.deepEqual(seen.map((c) => c.name), ['fin_facilities']);
  seen.length = 0;
  await search('q=giro&offset=20');
  assert.deepEqual(seen.map((c) => c.name), ['fin_search']);
  await assert.rejects(search('q=giro&type=artwork'), (e) => e.status === 400);
  await assert.rejects(search('q=g'), (e) => e.status === 400);
});

const all = commandItemsFor({ audience: 'company', mode: 'real', can: () => true });
test('ações: endereços existem, respeitam a permissão e somem onde a página não existe', () => {
  for (const item of all) {
    const url = new URL(item.path, 'https://x');
    assert.ok(existsSync(`.${url.pathname}`), item.path);
    if (url.searchParams.has('acao')) assert.ok(INTENT_ACTIONS.includes(url.searchParams.get('acao')), item.path);
    if (url.searchParams.has('cenario')) assert.ok(isScenarioKind(url.searchParams.get('cenario')), item.path);
    if (url.searchParams.has('iniciar')) assert.ok(journeyById(url.searchParams.get('iniciar')), item.path);
  }
  assert.equal(new Set(all.map((i) => i.path)).size, all.length);
  const reader = commandItemsFor({ audience: 'company', mode: 'real', can: () => false });
  assert.ok(!reader.some((i) => /Importar|Registrar|Criar|Cadastrar|Investigar/.test(i.title)));
  assert.ok(reader.some((i) => i.title === 'Simular: Liquidez'), 'simular é leitura');
  assert.ok(!commandItemsFor({ audience: 'company', mode: 'demo', can: () => true }).some((i) => /twin|investigations|economic/.test(i.path)));
  const provider = commandItemsFor({ audience: 'provider', mode: 'real', can: () => true });
  assert.ok(provider.length && provider.every((i) => i.path.startsWith('/provider/')));
});

test('ordem: página cujo nome começa com o termo vem antes; senão os registros vêm primeiro; cada grupo aparece uma vez', () => {
  const records = [{ kind: 'task', title: 'Rever cenários', path: '/finance/tasks.html#1' }, { kind: 'facility', title: 'Capital de giro', path: '/finance/portfolio.html#2' }];
  assert.equal(commandList({ term: 'cenarios', items: all, records })[0].title, 'Cenários e impacto');
  const giro = commandList({ term: 'giro', items: all, records });
  assert.deepEqual(giro.slice(0, 2).map((r) => r.kind), ['facility', 'task']);
  for (const term of ['in', 'co', 'planilha', 'carteira', 'de', '']) {
    const groups = commandList({ term, items: all, records, recent: [{ kind: 'task', title: 'x', path: '/finance/tasks.html' }] }).map((r) => r.group).filter((g, i, list) => g !== list[i - 1]);
    assert.equal(new Set(groups).size, groups.length, `"${term}": ${groups}`);
    for (const group of groups) assert.ok(GROUPS.some(([key]) => key === group), group);
  }
  assert.equal(matchRank({ kind: 'action', title: 'Importar dívidas de uma planilha', detail: '', words: 'excel' }, 'excel dividas'), 2);
  assert.ok(all.some((i) => matchRank(i, 'liquidez') === 1));
});

test('abertos há pouco: por empresa, sem repetição, com teto, e endereço de fora é descartado', () => {
  let list = [];
  for (let i = 0; i < 8; i += 1) list = pushRecent(list, { kind: 'facility', title: `Op ${i}`, path: `/finance/portfolio.html#facility-${id(i)}` });
  list = pushRecent(list, { kind: 'facility', title: 'Op 7', path: `/finance/portfolio.html#facility-${id(7)}` });
  assert.deepEqual([list.length, list[0].title, list.filter((r) => r.title === 'Op 7').length], [6, 'Op 7', 1]);
  assert.equal(readRecent(JSON.stringify({ org: ORG, rows: list }), ORG).length, 6);
  assert.deepEqual(readRecent(JSON.stringify({ org: ORG, rows: list }), id(77)), []);
  const bad = [{ kind: 'page', title: 'x', path: 'https://fora.example' }, { kind: 'page', title: 'x', path: '//fora.example' }, { kind: 'page', title: 'x', path: 'javascript:alert(1)' }, { kind: 'zzz', title: 'x', path: '/finance/tasks.html' }];
  assert.deepEqual(readRecent(JSON.stringify({ org: ORG, rows: bad }), ORG), []);
  assert.deepEqual(readRecent('{', ORG), []);
  // Sair apaga a lista da aba junto com os outros dados ligados à conta.
  assert.match(readFileSync('finance/src/shell.js', 'utf8'), /for \(const key of \[[^\]]*'arandu-recentes'[^\]]*\]\) sessionStorage\.removeItem/);
  for (const [kind] of GROUPS) assert.ok(['recent', 'page', 'action'].includes(kind) || KIND_LABELS[kind], kind);
});
