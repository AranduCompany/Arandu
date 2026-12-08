import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSgsDi } from '../../../lib/finance/bcb-sgs-di.mjs';
const dates = { collectedAt: '2024-01-04T15:00:00.000Z', asOf: '2024-01-04' };
test('SGS 12: percentual diário vira fração exata para o simulador', () => {
  assert.deepEqual(normalizeSgsDi([{ data: '02/01/2024', valor: '0.043739' }], dates).observations, [{ date: '2024-01-02', dailyRate: '0.00043739' }]);
});
test('recusa coleta posterior à referência e observações futuras ou repetidas', () => {
  const row = { data: '02/01/2024', valor: '0.043739' };
  assert.throws(() => normalizeSgsDi([row], { ...dates, asOf: '2024-01-03' }));
  assert.throws(() => normalizeSgsDi([{ ...row, data: '05/01/2024' }], dates));
  assert.throws(() => normalizeSgsDi([row, row], dates));
});

test('consulta fixa SGS 12 sem credenciais e preserva a coleta observada', async () => {
  const { fetchSgsDi } = await import('../../../lib/finance/bcb-sgs-di.mjs');
  const clock = () => new Date('2026-12-08T00:00:00.000Z');
  const result = await fetchSgsDi({ from: '2026-12-04', through: '2026-12-07' }, {
    now: clock,
    fetcher: async (url, options) => {
      assert.equal(url.hostname, 'api.bcb.gov.br');
      assert.equal(url.searchParams.get('dataInicial'), '04/12/2026');
      assert.equal(options.credentials, 'omit');
      return Response.json([{ data: '04/12/2026', valor: '0.050005' }]);
    }
  });
  assert.deepEqual(result.observations, [{ date: '2026-12-04', dailyRate: '0.00050005' }]);
  assert.equal(result.collected_at, '2026-12-08T00:00:00.000Z');
  assert.equal(result.publication_at, null);
  assert.equal(result.revision, null);
  await assert.rejects(fetchSgsDi({ from: '2026-12-04', through: '2026-12-03' }, { now: clock }), /intervalo/);
  await assert.rejects(fetchSgsDi({ from: '2026-12-04', through: '2026-12-07' }, {
    now: clock, fetcher: async () => new Response('x'.repeat(100001))
  }), /limite/);
});
