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

test('ponta a ponta: interpretação proibida degrada o texto e preserva os blocos', async () => {
  process.env.SUPABASE_URL = 'https://supabase.example.invalid';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  h.installFetch(); h.reset();
  const ask = async (provider) => {
    const text = JSON.stringify({ organization_id: h.ORG, legal_entity_id: h.ENT, as_of: h.TODAY, messages: [{ role: 'user', content: 'Onde a dívida está concentrada?' }] });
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
  const ok = await ask(h.scriptedProvider([h.toolCall('get_debt_concentration'), h.answer('A dívida está concentrada; veja a tabela por instituição.')]));
  assert.equal(ok.state, 'completed');
  assert.deepEqual(ok.semantic_check.conflicts, []);
});
