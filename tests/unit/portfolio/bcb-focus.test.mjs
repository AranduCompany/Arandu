import test from 'node:test';
import assert from 'node:assert/strict';
import { againstExpected, expectedAhead, expectedBefore, FOCUS_KINDS, publishedThrough, surveyIsCurrent } from '../../../lib/finance/bcb-focus.mjs';

// Leitura do Focus (ARA-50): divulgação semanal sem look-ahead, recusa de resposta fora do pedido e comparação com o publicado.
// Os números abaixo são os que a API Olinda respondeu em 24/12/2026.
const row = (extra) => ({ Media: 5.6, DesvioPadrao: 0.1, baseCalculo: 0, ...extra });
const usd = (Data, DataReferencia, Mediana, Minimo, Maximo, numeroRespondentes) => row({ Indicador: 'Câmbio', Data, DataReferencia, Mediana, Minimo, Maximo, numeroRespondentes });
function source(value, sent = []) {
  return { sent, fetcher: async (url) => { sent.push(decodeURIComponent(String(url))); return new Response(JSON.stringify({ value: typeof value === 'function' ? value(String(url)) : value }), { status: 200, headers: { 'Content-Type': 'application/json' } }); } };
}

test('divulgação: no corte só vale a pesquisa até a sexta anterior ao primeiro dia útil da semana', () => {
  assert.equal(publishedThrough('2026-12-24'), '2026-12-18', 'quinta: pesquisa da sexta passada');
  assert.equal(publishedThrough('2026-12-21'), '2026-12-18', 'segunda, dia da divulgação');
  assert.equal(publishedThrough('2026-12-20'), '2026-12-11', 'domingo: a de sexta ainda não saiu');
  assert.equal(publishedThrough('2026-10-12'), '2026-10-02', 'segunda, feriado: a divulgação é na terça');
  assert.equal(publishedThrough('2026-10-13'), '2026-10-09');
  assert.equal(publishedThrough('2027-02-09'), '2027-01-29', 'terça de Carnaval: sai na quarta');
  assert.equal(publishedThrough('2027-02-10'), '2027-02-05');
  assert.throws(() => publishedThrough('2026-02-30'));
});

test('dólar: uma pesquisa só, a mais recente, com os meses em ordem e o pedido limitado ao que já foi divulgado', async () => {
  const { sent, fetcher } = source([usd('2026-12-18', '12/2027', 5.55, 4.8, 6.42, 122), usd('2026-12-18', '12/2026', 5.68, 5.2, 6, 121), usd('2026-12-17', '12/2026', 5.63, 5.2, 6, 119)]);
  const read = await expectedAhead('fx', { asOf: '2026-12-24', fetcher });
  assert.deepEqual(read, { surveyed_on: '2026-12-18', months: [
    { month: '2026-12', median: '5.6800', min: '5.2000', max: '6.0000', respondents: 121 }, { month: '2027-12', median: '5.5500', min: '4.8000', max: '6.4200', respondents: 122 }] });
  assert.match(sent[0], /^https:\/\/olinda\.bcb\.gov\.br\/olinda\/servico\/Expectativas\/versao\/v1\/odata\/ExpectativaMercadoMensais\?/);
  assert.match(sent[0], /Indicador eq 'Câmbio' and Data le '2026-12-18' and Data ge '2026-11-20' and baseCalculo eq 0/);
  assert.doesNotMatch(sent[0], /\+/, 'a API recusa espaço escrito como sinal de mais');
});

test('resposta fora do pedido é recusada inteira; sem linha é ausência, não zero', async () => {
  const bad = {
    'pesquisa posterior ao corte': [usd('2026-12-21', '12/2027', 5.55, 4.8, 6.42, 122)], 'outro indicador': [{ ...usd('2026-12-18', '12/2027', 5.55, 4.8, 6.42, 122), Indicador: 'IPCA' }],
    'outra base': [{ ...usd('2026-12-18', '12/2027', 5.55, 4.8, 6.42, 122), baseCalculo: 1 }], 'mediana ausente': [usd('2026-12-18', '12/2027', null, 4.8, 6.42, 122)],
    'mediana fora do intervalo': [usd('2026-12-18', '12/2027', 7, 4.8, 6.42, 122)], 'valor impossível': [usd('2026-12-18', '12/2027', 0, 0, 0, 122)], 'sem respondentes': [usd('2026-12-18', '12/2027', 5.55, 4.8, 6.42, 0)],
    'referência inválida': [usd('2026-12-18', '13/2027', 5.55, 4.8, 6.42, 122)], 'mês repetido': [usd('2026-12-18', '12/2027', 5.55, 4.8, 6.42, 122), usd('2026-12-18', '12/2027', 5.6, 4.8, 6.42, 122)]
  };
  for (const [name, rows] of Object.entries(bad)) await assert.rejects(expectedAhead('fx', { asOf: '2026-12-24', fetcher: source(rows).fetcher }), /Focus/, name);
  await assert.rejects(expectedAhead('fx', { asOf: '2026-12-24', fetcher: async () => new Response('{}', { status: 200 }) }), /formato/);
  await assert.rejects(expectedAhead('fx', { asOf: '2026-12-24', fetcher: async () => new Response('erro', { status: 404 }) }), /indisponível/);
  for (const kind of FOCUS_KINDS) assert.equal(await expectedAhead(kind, { asOf: '2026-12-24', fetcher: source([]).fetcher }), null);
});

test('IPCA: o publicado é comparado com a última pesquisa da competência, na precisão da publicação', async () => {
  const survey = (Data, DataReferencia, Mediana, Minimo, Maximo) => row({ Indicador: 'IPCA', Data, DataReferencia, Mediana, Minimo, Maximo, numeroRespondentes: 140 });
  const event = (month, value) => ({ kind: 'ipca', state: 'changed', after: { date: `${month}-01`, value } });
  const november = source([survey('2026-12-10', '11/2026', 0.36, 0.2059, 0.5)]);
  const same = againstExpected(event('2026-11', '0.36'), await expectedBefore(event('2026-11', '0.36'), { asOf: '2026-12-24', fetcher: november.fetcher }));
  assert.match(november.sent[0], /DataReferencia eq '11\/2026'/);
  assert.deepEqual([same.outcome, same.difference_pp, same.surveyed_on, same.outside_range], ['as_expected', '0.00', '2026-12-10', false]);
  const october = await expectedBefore(event('2026-10', '0.14'), { asOf: '2026-11-20', fetcher: source([survey('2026-11-11', '10/2026', 0.264, 0.15, 0.4993)]).fetcher });
  const below = againstExpected(event('2026-10', '0.14'), october);
  assert.deepEqual([below.outcome, below.difference_pp, below.outside_range], ['below', '-0.12', true], 'mediana 0,264 vale 0,26 na precisão do IBGE');
  assert.equal(againstExpected(event('2026-10', '0.38'), october).outcome, 'above');
  await assert.rejects(expectedBefore(event('2026-10', '0.14'), { asOf: '2026-11-20', fetcher: source([survey('2026-11-11', '09/2026', 0.3, 0.1, 0.5)]).fetcher }), /fora do pedido/);
});

test('Selic: a decisão é comparada com a próxima reunião da véspera, e nada depois da véspera é pedido', async () => {
  const meeting = (Reuniao, Mediana) => row({ Indicador: 'Selic', Data: '2026-12-09', Reuniao, Mediana, Minimo: 13.5, Maximo: 14, numeroRespondentes: 143 });
  const event = { kind: 'selic', state: 'changed', since: '2026-12-10', before: { value: '14.00' }, after: { date: '2026-12-23', value: '13.75' } };
  const { sent, fetcher } = source([meeting('R1/2027', 13.75), meeting('R8/2026', 13.75)]);
  const before = await expectedBefore(event, { asOf: '2026-12-24', fetcher });
  assert.match(sent[0], /Data le '2026-12-09'/);
  assert.deepEqual([before.year, before.number, againstExpected(event, before).outcome], [2026, 8, 'as_expected']);
  const early = source([]);
  await expectedBefore(event, { asOf: '2026-12-11', fetcher: early.fetcher });
  assert.match(early.sent[0], /Data le '2026-12-04'/, 'no corte de 11/12 a pesquisa da véspera ainda não tinha sido divulgada');
  assert.equal(await expectedBefore({ ...event, state: 'steady' }, { asOf: '2026-12-24', fetcher }), null, 'sem mudança não há decisão a comparar');
  for (const kind of ['fx', 'cdi']) assert.equal(await expectedBefore({ ...event, kind }, { asOf: '2026-12-24', fetcher }), null);
});

test('pesquisa velha não serve de hipótese', () => {
  assert.equal(surveyIsCurrent('2026-12-18', '2027-01-08'), true);
  assert.equal(surveyIsCurrent('2026-12-18', '2027-01-09'), false);
});
