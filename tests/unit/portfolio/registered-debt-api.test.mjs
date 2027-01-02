import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/registered-debt (ARA-51): alcance da cláusula, data e leituras que falham. Rede simulada.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const req = Object.assign(Readable.from([]), { method, url: `/api/finance/registered-debt?${new URLSearchParams({ organization_id: h.ORG, on: '2026-09-30', ...params })}`, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'registered-debt', h.deps);
  return res.payload?.registry;
}
const UNIT = '00000000-0000-4000-8000-00000000e0b1';
const sent = (table) => h.state.sent.filter((e) => e.url.includes(`/${table}?`)).map((e) => decodeURIComponent(e.url));

test('cláusula de uma empresa soma ela e as unidades dela, na data pedida, sem escrita', async () => {
  h.state.entities.push({ id: UNIT, legal_name: 'Filial Sintética', short_name: null, kind: 'business_unit', parent_id: h.ENT });
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual([out.scope, out.on, out.status, out.currencies], ['entity_with_units', '2026-09-30', 'complete', [{ currency: 'BRL', total: '4000000.00', operations: 3 }]]);
  assert.ok(sent('fin_facilities').some((url) => url.includes(`legal_entity_id=in.(${h.ENT},${UNIT})`)));
  assert.ok(['fin_facilities', 'fin_facility_balances', 'fin_facility_repayments', 'fin_facility_payments'].every((table) => sent(table).length && sent(table).every((url) => url.includes(`organization_id=eq.${h.ORG}`))));
  assert.equal(h.state.writes, 0);
  assert.equal((await call({ legal_entity_id: UNIT })).scope, 'entity');
});

test('duas operações ativas que parecem a mesma dívida: a leitura aponta o par sem tirar nenhuma da soma', async () => {
  const first = h.state.facilities.find((row) => row.id === h.FAC_CDI), TWIN = '00000000-0000-4000-8000-0000000000aa';
  Object.assign(first, { principal_amount: '5000.00', created_at: '2026-01-01T10:00:00Z' });
  h.state.facilities.push({ ...first, id: TWIN, created_at: '2026-01-02T10:00:00Z' });
  h.state.balances.push(...h.state.balances.filter((row) => row.facility_id === h.FAC_CDI).map((row) => ({ ...row, facility_id: TWIN })));
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.operations.filter((row) => row.repeats).map((row) => [row.facility_id, row.repeats]), [[TWIN, { facility_id: h.FAC_CDI, operation: first.name }]]);
  assert.equal(out.currencies[0].operations, 4);
  // Encerrada não é repetição: pode ter sido a operação anterior.
  first.status = 'matured';
  assert.ok((await call({ legal_entity_id: h.ENT })).operations.every((row) => !row.repeats));
});

test('cláusula do grupo lê todas as operações que a pessoa enxerga', async () => {
  const out = await call();
  assert.deepEqual([out.scope, out.group_level], ['group', 0]);
  assert.ok(sent('fin_facilities').every((url) => !url.includes('legal_entity_id=')));
  assert.ok(sent('fin_legal_entities').length === 0);
});

test('antes do primeiro saldo, a soma diz o que falta; sem pagamentos lidos, não se diz completa; saldo que falha derruba a leitura', async () => {
  const early = await call({ on: '2026-09-01' });
  assert.deepEqual([early.status, early.currencies, early.missing.map((row) => row.first_after)], ['partial', [], ['2026-09-30', '2026-09-30', '2026-09-30']]);
  h.state.failTable = 'fin_facility_payments';
  const unread = await call();
  assert.deepEqual([unread.status, unread.movements_read, unread.missing], ['partial', false, []]);
  h.state.failTable = 'fin_facility_balances';
  await assert.rejects(call());
});

test('data futura ou inválida, outra empresa e método são recusados', async () => {
  for (const on of ['2027-01-31', '30/09/2026', '2026-02-30', '']) await assert.rejects(call({ on }), (e) => e.status === 400 && e.code === 'invalid_on', on);
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404 && e.code === 'entity_not_found');
  await assert.rejects(call({}, 'POST'), (e) => e.status === 405);
});
