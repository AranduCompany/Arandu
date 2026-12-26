import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.SUPABASE_URL = 'https://fixture.example.invalid';
process.env.SUPABASE_ANON_KEY = 'fixture-public';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const { handleFinance } = await import('../../../lib/api/domains/finance.mjs');

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const ORG = id('1'), BANK = id('b1'), PROPOSAL = id('91'), RFQ = id('71'), TITLED = id('c1'), FROM_RFQ = id('c2');
const TABLES = {
  fin_organizations: [{ id: ORG, kind: 'BUYER' }], fin_providers: [{ id: BANK, name: 'Banco Aurora' }], fin_proposals: [{ id: PROPOSAL, rfq_id: RFQ }], fin_rfqs: [{ id: RFQ, title: 'Capital de giro 2026' }],
  fin_contracts: [{ id: TITLED, title: 'Fiança Campinas', provider_id: BANK, proposal_id: null, product: 'credit' }, { id: FROM_RFQ, title: null, provider_id: BANK, proposal_id: PROPOSAL, product: 'credit' }],
  fin_provider_performance_dimensions: [{ id: id('d1'), dimension_key: 'sla', title: 'Prazo', metric: 'sla', unit: 'percent', version: 1 }]
};

async function options(resource, { fail = [] } = {}) {
  const asked = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), table = u.pathname.split('/').at(-1);
    asked.push({ table, organization: u.searchParams.get('organization_id') ?? u.searchParams.get('buyer_organization_id'), token: new Headers(init.headers).get('authorization') });
    if (fail.includes(table) && u.searchParams.has('id')) return new Response('{"message":"falhou"}', { status: 500 });
    return new Response(JSON.stringify(TABLES[table] ?? []), { headers: { 'Content-Range': '*/0' } });
  };
  let body = '';
  const res = { setHeader() {}, end(text) { body = text; } };
  await handleFinance({ method: 'GET', url: `/api/finance/${resource}?organization_id=${ORG}`, headers: {} }, res, resource, { requireUser: async () => ({ user: { id: ORG }, accessToken: 'caller' }), enforceRateLimit: async () => {} });
  assert.equal(res.statusCode ?? 200, 200, `${resource}: ${body}`);
  return { asked, options: JSON.parse(body).forms.flatMap((form) => form.fields).find(([key]) => key === 'contract_id')[2] };
}

test('os formulários de registro chamam o contrato de solicitação pelo título dela, com leituras de quem está na tela', async () => {
  for (const resource of ['covenants', 'fees', 'value', 'implementations', 'performance', 'spend']) {
    const read = await options(resource);
    assert.deepEqual(read.options, [['', 'Selecione o contrato'], [FROM_RFQ, 'Capital de giro 2026 · Banco Aurora'], [TITLED, 'Fiança Campinas · Banco Aurora']], resource);
    for (const name of ['fin_proposals', 'fin_rfqs']) assert.ok(read.asked.some((row) => row.table === name && row.organization === `eq.${ORG}` && row.token === 'Bearer caller'), `${resource}: ${name}`);
  }
});

test('sem ler instituição e solicitação, a escolha continua com o que o contrato traz', async () => {
  const read = await options('fees', { fail: ['fin_providers', 'fin_proposals'] });
  assert.deepEqual(read.options, [['', 'Selecione o contrato'], [FROM_RFQ, 'Crédito empresarial'], [TITLED, 'Fiança Campinas']]);
});
