import test from 'node:test';
import assert from 'node:assert/strict';
import { readSgsJson } from '../../../lib/finance/bcb-sgs-transport.mjs';
import { fetchSgsDiRows } from '../../../lib/finance/bcb-sgs-di.mjs';
import { fetchSgsSeriesRows } from '../../../lib/finance/bcb-sgs-series.mjs';

const now = () => new Date('2026-12-08T00:00:00.000Z');
const from = '2026-12-07';
const through = from;
const url = new URL('https://api.bcb.gov.br/dados/serie/bcdata.sgs.11/dados');
const rows = [{ data: '07/12/2026', valor: '0.055131' }];

for (const [seriesId, fetchRows] of [[12, fetchSgsDiRows], [11, fetchSgsSeriesRows]]) {
  test(`SGS ${seriesId} recupera uma falha transitória e preserva origem, prazo e coleta`, async () => {
    const failed = new Response('indisponível', { status: 503 });
    const calls = [];
    const result = await fetchRows({ seriesId, from, through }, { now, fetcher: async (target, options) => {
      calls.push({ target, options });
      return calls.length === 1 ? failed : Response.json(rows);
    } });
    assert.equal(calls.length, 2);
    assert.equal(failed.bodyUsed, true);
    assert.equal(calls[0].target.href, calls[1].target.href);
    assert.equal(calls[0].options.signal, calls[1].options.signal);
    assert.equal(calls[1].options.cache, 'no-store');
    assert.equal(calls[1].options.credentials, 'omit');
    assert.equal(calls[1].options.redirect, 'error');
    assert.equal(result.collectedAt, now().toISOString());
    assert.equal(result.origin_url, calls[0].target.href);
    assert.deepEqual(result.rows, rows);
  });
}

test('reconhece falha transitória de conexão e limita a duas tentativas', async () => {
  let calls = 0;
  await assert.rejects(() => readSgsJson(url, {
    unavailableMessage: 'SGS indisponível',
    fetcher: async () => {
      if (++calls === 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      return new Response('indisponível', { status: 503 });
    }
  }), { message: 'SGS indisponível', status: 503 });
  assert.equal(calls, 2);
});

for (const [status, headers] of [[403, {}], [429, {}], [503, { 'Retry-After': '120' }]]) {
  test(`SGS não repete HTTP ${status} ${JSON.stringify(headers)}`, async () => {
    let calls = 0;
    await assert.rejects(() => readSgsJson(url, {
      unavailableMessage: 'SGS indisponível',
      fetcher: async () => {
        calls++;
        return new Response('indisponível', { status, headers });
      }
    }), { status });
    assert.equal(calls, 1);
  });
}

for (const [body, expected] of [
  ['{', SyntaxError],
  [JSON.stringify([{ data: '06/12/2026', valor: '0.055131' }]), /fora do intervalo/],
  ['x'.repeat(100001), /acima do limite/]
]) {
  test(`SGS não repete conteúdo inválido (${String(expected).slice(0, 36)})`, async () => {
    let calls = 0;
    await assert.rejects(() => fetchSgsSeriesRows({ seriesId: 11, from, through }, { now, fetcher: async () => {
      calls++;
      return new Response(body);
    } }), expected);
    assert.equal(calls, 1);
  });
}

test('o prazo aborta uma leitura pendente e não inicia nova tentativa', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const pending = readSgsJson(url, {
    unavailableMessage: 'SGS indisponível',
    fetcher: async (target, options) => {
      assert.equal(target, url);
      assert.equal(signal, undefined);
      signal = options.signal;
      return new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        }
      }));
    }
  });
  const rejected = assert.rejects(pending, { name: 'TimeoutError' });
  await Promise.resolve();
  t.mock.timers.tick(8000);
  await rejected;
  assert.equal(signal.aborted, true);
});
