import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SGS_SERIES_IDS, normalizeSgsSeries, latestKnownObservation, fetchSgsSeriesRows, seriesDefinition
} from '../../../lib/finance/bcb-sgs-series.mjs';

// ARA-24: séries oficiais do catálogo verificado, point-in-time, sem rede. Dados sintéticos.

const at = (iso) => ({ collectedAt: iso });
const rows = (...pairs) => pairs.map(([data, valor]) => ({ data, valor }));

test('catálogo fechado: só séries conferidas na fonte oficial, com unidade, periodicidade e licença', () => {
  assert.deepEqual(SGS_SERIES_IDS, [1, 11, 432, 433]);
  for (const id of SGS_SERIES_IDS) {
    const definition = seriesDefinition(id);
    assert.ok(definition.unit && definition.frequency && definition.license.includes('ODbL'));
    assert.match(definition.page, /^https:\/\/(dadosabertos\.bcb\.gov\.br|www3\.bcb\.gov\.br)\//);
  }
  assert.throws(() => seriesDefinition(12), /catálogo/, 'CDI fica no módulo próprio');
  assert.throws(() => seriesDefinition('432'), /catálogo/);
});

test('normaliza preservando o valor publicado e recusa formato, data futura e duplicidade', () => {
  const report = normalizeSgsSeries(432, rows(['02/12/2026', '15.00'], ['01/12/2026', '15.00']), { collectedAt: '2026-12-02T12:00:00.000Z', asOf: '2026-12-02' });
  assert.deepEqual(report.observations, [{ date: '2026-12-01', value: '15.00' }, { date: '2026-12-02', value: '15.00' }]);
  assert.equal(report.series.unit, 'percentual ao ano');
  assert.equal(report.series.source, 'Banco Central do Brasil, SGS 432');
  assert.equal(report.publication_at, null);
  const opts = { collectedAt: '2026-12-02T12:00:00.000Z', asOf: '2026-12-02' };
  assert.throws(() => normalizeSgsSeries(1, rows(['01/12/2026', '5']), opts), /Valor/, 'câmbio exige casas decimais');
  assert.throws(() => normalizeSgsSeries(1, rows(['01/12/2026', '5,3456']), opts), /Valor/);
  assert.throws(() => normalizeSgsSeries(11, rows(['03/12/2026', '0.055131']), opts), /futura/);
  assert.throws(() => normalizeSgsSeries(11, rows(['01/12/2026', '0.055131'], ['01/12/2026', '0.055131']), opts), /duplicada/);
  assert.throws(() => normalizeSgsSeries(11, rows(['31/02/2026', '0.055131']), opts), /inválida/);
  assert.throws(() => normalizeSgsSeries(11, [], opts), /vazia/);
  assert.throws(() => normalizeSgsSeries(11, rows(['01/12/2026', '0.055131']), { collectedAt: '2026-12-03T00:00:00.000Z', asOf: '2026-12-02' }), /coleta/);
});

test('sem look-ahead: captura posterior ao corte é ignorada e ausência é indisponível, não zero', () => {
  const late = { rows: rows(['01/12/2026', '5.3456']), ...at('2026-12-05T10:00:00.000Z') };
  const reading = latestKnownObservation({ seriesId: 1, captures: [late], cutoff: '2026-12-02T23:59:59.999Z' });
  assert.equal(reading.status, 'unavailable');
  assert.equal(reading.observation, null);
  assert.equal(reading.captures_after_cutoff_ignored, 1);
  assert.equal('value' in reading, false);
});

test('última observação conhecida, idade e tolerância da série', () => {
  const capture = { rows: rows(['27/11/2026', '5.3000'], ['30/11/2026', '5.3456']), ...at('2026-11-30T20:00:00.000Z') };
  const current = latestKnownObservation({ seriesId: 1, captures: [capture], cutoff: '2026-12-02T23:59:59.999Z' });
  assert.equal(current.status, 'current');
  assert.deepEqual(current.observation, { date: '2026-11-30', value: '5.3456', unit: 'R$ por US$', observed_at: '2026-11-30T20:00:00.000Z' });
  assert.equal(current.age_days, 2);
  const stale = latestKnownObservation({ seriesId: 1, captures: [capture], cutoff: '2026-12-10T23:59:59.999Z' });
  assert.equal(stale.status, 'stale');
  assert.equal(stale.reason, 'observation_older_than_tolerance');
  assert.equal(stale.observation.value, '5.3456', 'desatualizada continua visível, rotulada');
});

test('revisão entre capturas fica visível e vale a captura mais recente até o corte', () => {
  const first = { rows: rows(['01/12/2026', '0.055131']), ...at('2026-12-01T20:00:00.000Z') };
  const second = { rows: rows(['01/12/2026', '0.055200']), ...at('2026-12-02T09:00:00.000Z') };
  const after = { rows: rows(['01/12/2026', '0.099999']), ...at('2026-12-03T09:00:00.000Z') };
  const reading = latestKnownObservation({ seriesId: 11, captures: [second, after, first], cutoff: '2026-12-02T23:59:59.999Z' });
  assert.equal(reading.observation.value, '0.055200');
  assert.equal(reading.revision.revised, true);
  assert.deepEqual(reading.revision.versions.map((row) => row.value), ['0.055131', '0.055200']);
  const same = latestKnownObservation({ seriesId: 11, captures: [first, { ...first, collectedAt: '2026-12-02T09:00:00.000Z' }], cutoff: '2026-12-02T23:59:59.999Z' });
  assert.equal(same.revision.revised, false);
  assert.equal(same.revision.captures, 2);
  assert.throws(() => latestKnownObservation({ seriesId: 11, captures: [first, { ...first, rows: rows(['01/12/2026', '0.011111']) }], cutoff: '2026-12-02T23:59:59.999Z' }), /conflitantes/);
  assert.throws(() => latestKnownObservation({ seriesId: 11, captures: [], cutoff: '2026-12-02' }), /UTC/);
});

test('consulta fixa ao SGS da série pedida, sem credenciais, com limites', async () => {
  const clock = () => new Date('2026-12-08T00:00:00.000Z');
  const result = await fetchSgsSeriesRows({ seriesId: 432, from: '2026-12-01', through: '2026-12-07' }, {
    now: clock,
    fetcher: async (url, options) => {
      assert.equal(url.href.startsWith('https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados?'), true);
      assert.equal(url.searchParams.get('dataInicial'), '01/12/2026');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      return Response.json([{ data: '05/12/2026', valor: '15.00' }]);
    }
  });
  assert.equal(result.collectedAt, '2026-12-08T00:00:00.000Z');
  await assert.rejects(fetchSgsSeriesRows({ seriesId: 434, from: '2026-12-01', through: '2026-12-07' }, { now: clock }), /catálogo/);
  await assert.rejects(fetchSgsSeriesRows({ seriesId: 432, from: '2026-12-07', through: '2026-12-01' }, { now: clock }), /intervalo/);
  await assert.rejects(fetchSgsSeriesRows({ seriesId: 432, from: '2026-12-01', through: '2026-12-09' }, { now: clock }), /intervalo/);
  await assert.rejects(fetchSgsSeriesRows({ seriesId: 432, from: '2026-12-01', through: '2026-12-07' }, {
    now: clock, fetcher: async () => Response.json([{ data: '30/11/2026', valor: '15.00' }])
  }), /fora do intervalo/);
  await assert.rejects(fetchSgsSeriesRows({ seriesId: 432, from: '2026-12-01', through: '2026-12-07' }, {
    now: clock, fetcher: async () => new Response('x'.repeat(100001))
  }), /limite/);
  await assert.rejects(fetchSgsSeriesRows({ seriesId: 432, from: '2026-12-01', through: '2026-12-07' }, {
    now: clock, fetcher: async () => new Response('erro', { status: 500 })
  }), /indisponível/);
});

test('histórico diário conserva observação no fim de semana e escolhe a mesma captura em qualquer ordem', () => {
  const first = { ...at('2026-12-07T20:00:00.000Z'), rows: rows(['05/12/2026', '14.50']), content_hash: 'b' };
  const second = { ...first, content_hash: 'a' };
  const request = { seriesId: 432, cutoff: '2026-12-07T23:59:59.999Z', window: { from: '2026-12-04', through: '2026-12-07' } };
  const read = latestKnownObservation({ ...request, captures: [first, second, first] });
  assert.deepEqual(read, latestKnownObservation({ ...request, captures: [second, first] }));
  assert.equal(read.revision.captures, 1);
  assert.equal(read.history.observations[0].date, '2026-12-05');
  assert.equal(read.history.observations[0].capture_hash, 'a');
  assert.deepEqual(read.history.unobserved_dates, ['2026-12-04', '2026-12-07']);
});
