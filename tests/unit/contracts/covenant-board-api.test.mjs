import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://fixture.example.invalid';
process.env.SUPABASE_ANON_KEY = 'fixture-public';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const { handleFinance } = await import('../../../lib/api/domains/finance.mjs');

const ORG = '00000000-0000-4000-8000-000000000001', ENTITY = '00000000-0000-4000-8000-0000000000e1', BANK = '00000000-0000-4000-8000-0000000000b1';

async function monitorQuery(search, units = []) {
  let seen = null;
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/fin_organizations')) return new Response(JSON.stringify([{ id: ORG, kind: 'BUYER' }]));
    if (u.pathname.endsWith('/fin_legal_entities') && u.searchParams.get('organization_id') === `eq.${ORG}`) return new Response(JSON.stringify([{ id: ENTITY, legal_name: 'Empresa', parent_id: null }, ...units.map((id) => ({ id, legal_name: 'Filial', parent_id: ENTITY }))]), { headers: { 'Content-Range': `*/${units.length + 1}` } });
    if (u.pathname.endsWith('/fin_obligation_monitor')) seen = u.searchParams;
    return new Response('[]', { headers: { 'Content-Range': '*/0' } });
  };
  const res = { setHeader() {}, end() {} };
  await handleFinance({ method: 'GET', url: `/api/finance/covenants?organization_id=${ORG}&${search}`, headers: {} }, res, 'covenants', { requireUser: async () => ({ user: { id: ORG }, accessToken: 'caller-jwt', headers: {} }), enforceRateLimit: async () => {} });
  return seen;
}

test('no acompanhamento por cláusula, o recorte de uma empresa traz também as cláusulas do grupo', async () => {
  const query = await monitorQuery(`format=board&legal_entity_id=${ENTITY}&provider_id=${BANK}`);
  assert.equal(query.get('or'), `(legal_entity_id.eq.${ENTITY},legal_entity_id.is.null)`);
  assert.equal(query.get('legal_entity_id'), null);
  // Os outros filtros continuam exatos, e a organização nunca sai da conta.
  assert.equal(query.get('provider_id'), `eq.${BANK}`);
  assert.equal(query.get('organization_id'), `eq.${ORG}`);
});

test('cláusula registrada numa unidade da empresa entra no recorte dela; a lista técnica continua exata', async () => {
  const UNIT = '00000000-0000-4000-8000-0000000000e2';
  assert.equal((await monitorQuery(`format=board&legal_entity_id=${ENTITY}`, [UNIT])).get('or'), `(legal_entity_id.in.(${ENTITY},${UNIT}),legal_entity_id.is.null)`);
  // Na unidade, a cláusula da empresa dela também vale: a filial é a mesma pessoa jurídica.
  assert.equal((await monitorQuery(`format=board&legal_entity_id=${UNIT}`, [UNIT])).get('or'), `(legal_entity_id.in.(${UNIT},${ENTITY}),legal_entity_id.is.null)`);
  const list = await monitorQuery(`legal_entity_id=${ENTITY}`, [UNIT]);
  assert.deepEqual([list.get('or'), list.get('legal_entity_id')], [null, `eq.${ENTITY}`]);
});

test('sem empresa escolhida não há recorte, e identificador inválido é recusado', async () => {
  assert.equal((await monitorQuery('format=board')).get('or'), null);
  await assert.rejects(monitorQuery('format=board&legal_entity_id=x),or=(id.not.is.null'), (error) => error.status === 400);
});

test('o acompanhamento diz quem registrou o que espera revisão e quem pediu a exceção; sem revisão pendente, nada a mais é lido', async () => {
  const ANA = '00000000-0000-4000-8000-0000000000a1', M = '00000000-0000-4000-8000-0000000000f1', E = '00000000-0000-4000-8000-0000000000f2';
  const period = (n, facts) => ({ id: `00000000-0000-4000-8000-00000000010${n}`, obligation_id: `00000000-0000-4000-8000-00000000020${n}`, title: `C${n}`, kind: 'financial_covenant', due_on: '2026-12-03', period_start: '2026-09-01', period_end: '2026-11-30', cancellation_reason: null, facts: { metric: 'Dívida / EBITDA', has_data: true, ...facts } });
  const board = async (rows, { failing = false } = {}) => {
    const reads = [];
    globalThis.fetch = async (url) => {
      const u = new URL(url), table = u.pathname.split('/').at(-1);
      const list = { fin_organizations: [{ id: ORG, kind: 'BUYER' }], fin_obligation_monitor: rows, fin_covenant_waivers: [{ period_id: period(3).id, status: 'requested', requested_by: ANA }], fin_covenant_measurements: [{ id: M, recorded_by: ANA }], fin_obligation_evidence: [{ id: E, recorded_by: ANA }] }[table] ?? [];
      if (['fin_covenant_measurements', 'fin_obligation_evidence'].includes(table)) { reads.push([table, u.searchParams.get('organization_id'), u.searchParams.get('id')]); if (failing) return new Response('{}', { status: 500 }); }
      return new Response(JSON.stringify(list), { headers: { 'Content-Range': `0-${Math.max(list.length - 1, 0)}/${list.length}` } });
    };
    let body = null;
    await handleFinance({ method: 'GET', url: `/api/finance/covenants?organization_id=${ORG}&format=board`, headers: {} }, { setHeader() {}, end(text) { body = JSON.parse(text); } }, 'covenants', { requireUser: async () => ({ user: { id: ORG }, accessToken: 'caller-jwt', headers: {} }), enforceRateLimit: async () => {} });
    return [Object.fromEntries(body.items.map((i) => [i.title, [i.step, i.by]])), reads];
  };
  const waiting = [period(1, { status: 'under_review', measurement_id: M }), period(2, { status: 'under_review', metric: null, evidence_id: E }), period(3, { status: 'non_compliant', measurement_id: M })];
  const [items, reads] = await board(waiting);
  assert.deepEqual(items, { C1: ['review', ANA], C2: ['review', ANA], C3: ['decide', ANA] });
  assert.deepEqual(reads, [['fin_covenant_measurements', `eq.${ORG}`, `in.(${M})`], ['fin_obligation_evidence', `eq.${ORG}`, `in.(${E})`]]);
  assert.deepEqual((await board([period(4, { status: 'compliant', measurement_id: M })]))[1], []);
  // Leitura que falha não derruba o acompanhamento: quem revisa é conferido de novo pelo banco.
  assert.deepEqual((await board(waiting, { failing: true }))[0].C1, ['review', null]);
});
