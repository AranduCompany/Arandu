import assert from 'node:assert/strict';
import test from 'node:test';
import { readContractPayments } from '../../../lib/api/domains/finance-schedule-terms.mjs';

// O que os contratos declaram sobre as parcelas (ARA-34). Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid'; process.env.SUPABASE_ANON_KEY = 'test-anon-key';
const ORG = '00000000-0000-4000-8000-000000000001';
const MONTHLY = 'Mensal; sem carência; pagamento: fim do período';

async function read(tables, contractId) {
  const asked = [], original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = decodeURIComponent(String(url)); asked.push(path);
    const rows = tables[/rest\/v1\/(\w+)/.exec(path)[1]];
    if (!rows) return new Response('{"message":"fora do ar"}', { status: 503 });
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `${rows.length ? `0-${rows.length - 1}` : '*'}/${rows.length}` } });
  };
  try { return { rows: await readContractPayments('token', ORG, contractId), asked }; } finally { globalThis.fetch = original; }
}

test('vale a última versão em vigor; contrato dividido entre operações e contrato sem versão ficam de fora', async () => {
  const { rows, asked } = await read({
    fin_facilities: [{ id: 'f1', contract_id: 'c1' }, { id: 'f2', contract_id: 'c2' }, { id: 'f3', contract_id: 'c2' }, { id: 'f4', contract_id: 'c4' }, { id: 'f5', contract_id: 'c5' }],
    fin_contract_versions: [{ contract_id: 'c1', version: 1, amortization: 'bullet', payment_schedule: null }, { contract_id: 'c1', version: 2, amortization: 'sac', payment_schedule: MONTHLY }, { contract_id: 'c2', version: 1, amortization: 'sac', payment_schedule: MONTHLY },
      { contract_id: 'c5', version: 1, amortization: null, payment_schedule: 'Trimestral, com carência' }]
  });
  assert.deepEqual(rows, [{ facility_id: 'f1', contract_id: 'c1', contract_version: 2, monthly: true, amortization: 'sac' }, { facility_id: 'f5', contract_id: 'c5', contract_version: 1, monthly: false, amortization: null }]);
  assert.ok(asked.every((path) => path.includes(`organization_id=eq.${ORG}`)));
});

test('aditivo futuro ainda não vale; contrato que não começou é lido pelos termos que vão valer', async () => {
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const version = (contract_id, number, effective_from, amortization) => ({ contract_id, version: number, effective_from, amortization, payment_schedule: MONTHLY });
  const { rows } = await read({ fin_facilities: [{ id: 'f1', contract_id: 'c1' }, { id: 'f2', contract_id: 'c2' }], fin_contract_versions: [version('c1', 1, at(-90), 'sac'), version('c1', 2, at(30), 'bullet'),
    version('c2', 1, at(7), 'sac'), version('c2', 2, at(7), 'price'), version('c2', 3, at(90), 'bullet')] });
  assert.deepEqual(rows.map((row) => [row.facility_id, row.contract_version, row.amortization]), [['f1', 1, 'sac'], ['f2', 2, 'price']]);
});

test('leitura que falha é erro, não "nenhum contrato declara"', async () => {
  await assert.rejects(read({ fin_facilities: [{ id: 'f1', contract_id: 'c1' }] }));
});
