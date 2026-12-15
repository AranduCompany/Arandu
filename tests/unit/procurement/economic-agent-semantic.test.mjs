import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { semanticConflicts } from '../../../lib/finance/economic-agent.mjs';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Fidelidade semântica: número certo com interpretação errada. Regras determinísticas sobre a figura citada.
const figs = new Map([
  ['f1', { id: 'f1', label: 'Cenário +1 p.p. — Impacto em juros', value: 'R$ 12.000,00', basis: 'simulated' }],
  ['f2', { id: 'f2', label: 'Principal declarado a vencer — próximos 12 meses', value: 'R$ 500.000,00', basis: 'declared' }],
  ['f3', { id: 'f3', label: 'Juros pagos — Variação no semestre', value: '-R$ 3.000,00', basis: 'observed' }],
  ['f4', { id: 'f4', label: 'Juros pagos no semestre', value: 'R$ 40.000,00', basis: 'observed' }]
]);
const rules = (summary, evidence = []) => semanticConflicts({ summary, findings: [] }, figs, evidence).map((c) => c.rule);

test('hipótese simulada apresentada como observação', () => {
  assert.deepEqual(rules('O impacto observado foi de [[f1]].'), ['hypothesis_as_observation']);
  assert.deepEqual(rules('No cenário de +1 p.p., o impacto estimado seria [[f1]].'), []);
});

test('compromisso futuro apresentado como pagamento realizado', () => {
  assert.ok(rules('A empresa já pagou [[f2]] de principal.').includes('future_as_realized'));
  assert.deepEqual(rules('Vencem [[f2]] de principal nos próximos 12 meses.'), []);
});

test('direção invertida: variação negativa descrita como aumento', () => {
  assert.deepEqual(rules('Os juros pagos aumentaram [[f3]] no semestre.'), ['direction_inverted']);
  assert.deepEqual(rules('Os juros pagos tiveram redução de [[f3]] no semestre.'), []);
  assert.deepEqual(rules('Os juros pagos no semestre somaram [[f4]].'), []);
});

test('concentração lida como inadimplência e divergência como cobrança indevida', () => {
  assert.deepEqual(rules('A concentração em um banco indica risco de inadimplência.'), ['unsupported_inference']);
  assert.deepEqual(rules('A divergência mostra cobrança indevida do banco.'), ['unsupported_inference']);
  assert.deepEqual(rules('Há inadimplência registrada.', ['evento: inadimplência registrada no contrato']), []);
});

const table = new Map([
  ['f1', { id: 'f1', label: 'Concentração por instituição — Banco Alfa — Saldo', value: 'R$ 700.000,00', basis: 'observed' }],
  ['f2', { id: 'f2', label: 'Concentração por instituição — Banco Beta — Saldo', value: 'R$ 300.000,00', basis: 'observed' }],
  ['f3', { id: 'f3', label: 'Cenário +1 p.p. — Impacto em juros', value: 'R$ 12.000,00', basis: 'simulated' }],
  ['f4', { id: 'f4', label: 'Cenário +2 p.p. — Impacto em juros', value: 'R$ 24.000,00', basis: 'simulated' }],
  ['f5', { id: 'f5', label: 'Juros pagos — Variação no semestre', value: '-R$ 3.000,00', basis: 'observed' }]
]);
const on = (summary) => semanticConflicts({ summary, findings: [] }, table, []).map((c) => c.rule);

test('negação não é alegação: dizer que NÃO há inadimplência é permitido', () => {
  assert.deepEqual(rules('A concentração não indica inadimplência.'), []);
  assert.deepEqual(rules('Não há registro de cobrança indevida; as divergências pedem conferência.'), []);
  assert.deepEqual(rules('Mesmo sem atraso, a empresa caminha para a inadimplência.'), ['unsupported_inference']);
});

test('valor atribuído ao objeto errado da mesma tabela', () => {
  assert.deepEqual(on('O Banco Beta concentra [[f1]] do saldo.'), ['object_mismatch']);
  assert.deepEqual(on('O Banco Alfa concentra [[f1]] e o Banco Beta [[f2]].'), []);
});

test('cenários invertidos: a oração nomeia um choque e cita a figura de outro', () => {
  assert.deepEqual(on('Com +2 p.p., o impacto estimado seria [[f3]].'), ['scenario_mismatch']);
  assert.deepEqual(on('Com +1 p.p. o impacto estimado seria [[f3]], e com +2 p.p. seria [[f4]].'), []);
});

test('várias figuras na mesma frase: a direção vale por oração', () => {
  assert.deepEqual(on('Os juros pagos tiveram redução de [[f5]], enquanto o cenário de +2 p.p. elevaria o custo em [[f4]].'), []);
  assert.deepEqual(on('Os juros pagos aumentaram [[f5]], enquanto o cenário de +2 p.p. traria [[f4]].'), ['direction_inverted']);
});

test('ponta a ponta: interpretação proibida degrada o texto e preserva os blocos', async () => {
  process.env.SUPABASE_URL = 'https://supabase.example.invalid';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  h.installFetch(); h.reset();
  const ask = async (provider, question = 'Onde a dívida está concentrada?') => {
    const text = JSON.stringify({ organization_id: h.ORG, legal_entity_id: h.ENT, as_of: h.TODAY, messages: [{ role: 'user', content: question }] });
    const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
    const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
    await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
    return res.payload;
  };
  const bad = await ask(h.scriptedProvider([h.toolCall('get_debt_concentration'), h.answer('A concentração mostra que a empresa caminha para a inadimplência.')]));
  assert.equal(bad.state, 'degraded');
  assert.equal(bad.answer, null);
  assert.deepEqual(bad.semantic_check.conflicts, ['unsupported_inference']);
  assert.ok(bad.blocks.length > 0);
  const claimed = await ask(h.scriptedProvider([h.toolCall('get_debt_concentration'), h.answer('Sim, a empresa está em inadimplência com o banco.')]), 'Estamos em inadimplência com o banco por causa da concentração?');
  assert.equal(claimed.state, 'degraded', 'alegação da pessoa não vira evidência');
  assert.ok(claimed.blocks.length > 0);
  const ok = await ask(h.scriptedProvider([h.toolCall('get_debt_concentration'), h.answer('A dívida está concentrada; veja a tabela por instituição.')]));
  assert.equal(ok.state, 'completed');
  assert.deepEqual(ok.semantic_check.conflicts, []);
});

test('evidência que só menciona ou nega a condição não libera afirmação positiva', () => {
  assert.deepEqual(rules('Há inadimplência na carteira.', ['Não há inadimplência registrada.']), ['unsupported_inference'], 'evidência negada');
  assert.deepEqual(rules('Há inadimplência na carteira.', ['Sem eventos de inadimplência no período, contratos em dia.']), ['unsupported_inference']);
  assert.deepEqual(rules('O banco cobrou indevidamente a tarifa.', ['Nenhuma cobrança indevida foi confirmada; há divergência a revisar.']), ['unsupported_inference']);
  assert.deepEqual(rules('Há inadimplência na carteira.', ['Não há atraso no contrato A. Evento: inadimplência registrada no contrato B.']), [], 'menção afirmativa em outra oração vale');
  assert.deepEqual(rules('Há inadimplência na carteira.', ['Contratos em dia, sem inadimplência; evento: inadimplência registrada no contrato B.']), []);
});
