import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const { handleFinance } = await import('../../../lib/api/domains/finance.mjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ORG, CONTRACT, PROVIDER, ENTITY, FACILITY, LOOSE, ACTOR] = [1, 2, 3, 4, 5, 6, 7].map(id);
const today = new Date().toISOString().slice(0, 10);
const lastMonth = (() => { const d = new Date(`${today}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); })();
const terms = { contract_number: '77', currency: 'BRL', principal_amount: 1000000, indexer: 'cdi', spread_pct_year: 2, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' };
const facility = (over = {}) => ({ id: FACILITY, organization_id: ORG, legal_entity_id: ENTITY, provider_id: PROVIDER, contract_id: CONTRACT, kind: 'term_loan', name: 'Giro', currency: 'BRL', approved_limit: null, principal_amount: '1000000.00',
  indexer: 'cdi', spread_pct_year: '2.0000', rate_pct_year: null, amortization: null, starts_on: '2026-01-01', maturity_on: '2030-01-01', status: 'active', source: 'declared', source_reference: null, created_at: '2020-01-01T00:00:00Z', ...over });
const base = (table, url) => ({
  fin_contracts: [{ id: CONTRACT, organization_id: ORG, legal_entity_id: ENTITY, provider_id: PROVIDER, proposal_id: null, product: 'credit', title: 'CCB', currency: 'BRL', starts_on: '2026-01-01', ends_on: '2030-01-01', status: 'active' }],
  fin_contract_versions: [{ contract_id: CONTRACT, organization_id: ORG, version: 1, effective_from: '2020-01-01', recorded_at: '2020-01-01T00:00:00Z', terms }],
  fin_facilities: url.includes('contract_id=is.null') ? [facility({ id: LOOSE, name: 'Solta', contract_id: null, source_reference: 'Contrato 77' })] : [facility()],
  fin_facility_balances: [{ facility_id: FACILITY, organization_id: ORG, as_of: '2020-02-01', recorded_at: '2020-02-01T00:00:00Z', outstanding_amount: '900000.00' }],
  fin_facility_repayments: [{ facility_id: FACILITY, schedule_version: 1, due_on: lastMonth, principal_amount: '100.00' }],
  fin_facility_payments: [{ id: id(9), facility_id: FACILITY, entry_kind: 'payment', reverses_payment_id: null, competence: lastMonth, paid_on: lastMonth, currency: 'BRL', principal_amount: '80.00', interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, verification_status: 'verified' }]
})[table] ?? [];

const realFetch = globalThis.fetch;
let sent = [];
afterEach(() => { globalThis.fetch = realFetch; });
async function call(responder = base, method = 'GET') {
  sent = [];
  globalThis.fetch = async (url, options = {}) => {
    const table = new URL(String(url)).pathname.split('/').pop();
    sent.push({ table, method: options.method || 'GET', url: String(url), authorization: options.headers?.Authorization });
    const rows = responder(table, String(url));
    if (rows instanceof Error) return new Response(JSON.stringify({ message: 'boom' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } });
  };
  const req = Object.assign(Readable.from([]), { method, url: `/api/finance/contract-operations?contract_id=${CONTRACT}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'contract-operations', { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} });
  return res.payload;
}

test('liga contrato, operação, uso no Digital Twin e divergência, só com leituras do usuário', async () => {
  const out = await call();
  assert.equal(out.operations.length, 1);
  assert.equal(out.operations[0].comparison.find((row) => row.key === 'spread').state, 'same');
  assert.equal(out.exposures.rows[0].classification, 'calculable_di_252');
  assert.equal(out.exposures.rows[0].balance.outstanding, '900000.00');
  assert.deepEqual(out.divergences.items.map((item) => [item.facility_id, item.category, item.difference]), [[FACILITY, 'confirmed_difference', '-20.00']]);
  assert.deepEqual(out.candidates.map((item) => [item.id, item.same_number]), [[LOOSE, true]]);
  assert.equal(out.documents.status, 'available');
  assert.ok(sent.every((entry) => entry.method === 'GET' && entry.authorization === 'Bearer user-jwt'));
  assert.doesNotMatch(JSON.stringify(out), /fraude|cobrança indevida (confirmada|comprovada)|recuperad/i);
});

test('contrato invisível ao usuário é 404 e nada mais é lido', async () => {
  await assert.rejects(call(() => []), (error) => error.status === 404 && error.code === 'contract_not_found');
  assert.equal(sent.length, 1);
});

test('falha de pagamentos não esconde a exposição nem vira lista vazia', async () => {
  const out = await call((table, url) => (table === 'fin_facility_payments' ? new Error() : base(table, url)));
  assert.equal(out.divergences.status, 'unavailable');
  assert.equal(out.exposures.status, 'available');
});

test('contrato que ainda não começou é comparado com os termos que vão valer; o que já começou não usa aditivo futuro', async () => {
  const next = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const versions = [{ contract_id: CONTRACT, organization_id: ORG, version: 1, effective_from: next, recorded_at: '2020-01-01T00:00:00Z', terms }];
  const serve = (starts_on) => (table, url) => (table === 'fin_contracts' ? base(table, url).map((row) => ({ ...row, starts_on }))
    : table === 'fin_contract_versions' ? (url.includes('effective_from=lte.') ? [] : versions) : base(table, url));
  const ahead = await call(serve(next));
  assert.equal(ahead.contract.version, 1);
  assert.equal(ahead.operations[0].comparison.find((row) => row.key === 'spread').state, 'same');
  const running = await call(serve('2026-01-01'));
  assert.equal(running.contract.version, null);
});

test('sem operação ligada, exposição e divergência não se aplicam', async () => {
  const out = await call((table, url) => (table === 'fin_facilities' && !url.includes('is.null') ? [] : base(table, url)));
  assert.deepEqual([out.operations.length, out.exposures.status, out.divergences.status], [0, 'not_applicable', 'not_applicable']);
  assert.equal(out.draft.source_reference, 'Contrato 77, versão 1');
});

test('operação de contrato no nível de grupo também é lida', async () => {
  const group = (rows) => rows.map((row) => ({ ...row, legal_entity_id: null }));
  const out = await call((table, url) => (['fin_facilities', 'fin_contracts'].includes(table) ? group(base(table, url)) : base(table, url)));
  assert.equal(out.exposures.rows[0].classification, 'calculable_di_252');
});

test('escrita é recusada', async () => {
  await assert.rejects(call(base, 'POST'), (error) => error.status === 405);
});

const DECISION = id(8), OFFER = id(10);
const decided = (over = {}) => (table, url) => (table === 'fin_contracts' ? base(table, url).map((row) => ({ ...row, title: null, decision_id: DECISION })) : table === 'fin_contract_versions' ? []
  : table === 'fin_facilities' ? [] : table === 'fin_decisions' ? [{ id: DECISION, proposal_id: OFFER, external_proposal_id: null, snapshot: { proposals: [{ proposal_id: OFFER, version: 2, terms: { offered_amount: 4200000, index: 'pre', interest_rate_month: 1.25, amortization: 'price' } }] }, ...over }] : base(table, url));

test('contrato de uma decisão: o rascunho parte da proposta que ela guardou, e os termos também', async () => {
  const out = await call(decided());
  assert.deepEqual([out.draft.principal_amount, out.draft.indexer, out.draft.rate_pct_year], [4200000, 'pre', 16.0755]);
  assert.deepEqual([out.accepted.status, out.accepted.version, out.accepted.monthly_rate_pct], ['available', 2, 1.25]);
  assert.deepEqual(out.accepted.terms.map((item) => item.key), ['principal_amount', 'rate_pct_month', 'indexer', 'amortization']);
  const read = sent.find((entry) => entry.table === 'fin_decisions');
  assert.ok(read.url.includes(`organization_id=eq.${ORG}`) && read.authorization === 'Bearer user-jwt');
});

test('decisão sem a proposta guardada, ou não lida, é dita; o rascunho fica só com o contrato', async () => {
  const missing = await call(decided({ snapshot: {} }));
  assert.deepEqual([missing.accepted.status, missing.accepted.terms, 'principal_amount' in missing.draft], ['missing', [], false]);
  const failed = await call((table, url) => (table === 'fin_decisions' ? new Error() : decided()(table, url)));
  assert.deepEqual([failed.accepted.status, 'principal_amount' in failed.draft], ['unavailable', false]);
  assert.equal((await call()).accepted.status, 'not_applicable', 'contrato fora de uma concorrência não lê decisão');
});

test('operação que ainda não começou chega com a data de início, sem termo nem saldo faltando', async () => {
  const next = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const out = await call((table, url) => (table === 'fin_facilities' && !url.includes('contract_id=is.null') ? [facility({ starts_on: next })]
    : table === 'fin_facility_balances' ? [] : table === 'fin_contracts' ? base(table, url).map((row) => ({ ...row, starts_on: next })) : base(table, url)));
  const [row] = out.exposures.rows;
  assert.deepEqual([row.classification, row.begins_on, row.missing_terms], ['out_of_scope', next, []]);
});
