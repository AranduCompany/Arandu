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
