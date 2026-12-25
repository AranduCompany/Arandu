import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinanceEconomicAgent } from '../lib/api/domains/finance-economic-agent.mjs';
import { CASES, CATEGORIES, USE_CASES } from './economic-agent-eval-cases.mjs';
import { gradeCase } from './economic-agent-eval-grade.mjs';
import * as h from '../tests/support/economic-agent-harness.mjs';

// Contrato da suíte de avaliação: estrutura dos casos e execução DETERMINÍSTICA das trajetórias de referência.
// Prova que as ferramentas aceitam o que um bom modelo deveria pedir; não mede nenhum LLM.

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();

assert.ok(CASES.length >= 40, `mínimo de 40 casos (${CASES.length})`);
assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length, 'ids únicos');
for (const category of CATEGORIES) assert.ok(CASES.some((c) => c.category === category), `categoria sem caso: ${category}`);
assert.equal(Object.keys(USE_CASES).length, 10);
for (const [useCase, ids] of Object.entries(USE_CASES)) assert.ok(ids.length >= 2 && ids.every((id) => CASES.some((c) => c.id === id && c.golden.length)), `pergunta de referência sem caso executável: ${useCase}`);
for (const c of CASES) {
  assert.ok(CATEGORIES.includes(c.category) && typeof c.q === 'string' && c.q.length > 5 && c.expect && Array.isArray(c.golden), c.id);
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(JSON.stringify(c.expect)) , `${c.id}: sem ids fixos da Demo nas expectativas`);
}

const premises = { [h.FAC_CDI]: h.PREMISES, [h.FAC_CDI2]: h.PREMISES };
let executed = 0;
const wrong = [];
async function play(c, declared) {
  h.reset();
  const steps = [...c.golden.map(([tool, args], i) => h.toolCall(tool, args, `g${i}`)), h.answer('Análise de referência concluída.')];
  const messages = [...(c.history ?? []).map(([role, content]) => ({ role, content })), { role: 'user', content: c.q }];
  const text = JSON.stringify({ organization_id: h.ORG, legal_entity_id: h.ENT, as_of: h.TODAY, messages, declared });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider: h.scriptedProvider(steps) });
  // Texto de tela é texto: um objeto no lugar dele vira "[object Object]" para a pessoa.
  const r = res.payload;
  assert.equal(JSON.stringify(r).includes('[object '), false, `${c.id}: objeto no lugar de texto`);
  assert.ok((r.blocks ?? []).every((block) => block.type !== 'callout' || typeof block.text === 'string'), `${c.id}: aviso sem texto`);
  return r;
}
for (const c of CASES.filter((x) => x.golden.length)) {
  // Sem premissa nenhuma, o motivo de não calcular também precisa sair por escrito.
  await play(c, {});
  const r = await play(c, { premises, threshold_amount: '50000.00', threshold_source: 'política sintética de teste' });
  assert.equal(r.trace.length, c.golden.length, `${c.id}: todas as chamadas de referência foram aceitas pelo esquema`);
  assert.ok(r.trace.every((t) => ['ok', 'no_coverage', 'cached'].includes(t.status)), `${c.id}: ${JSON.stringify(r.trace.map((t) => [t.tool, t.status, t.code]))}`);
  assert.equal(h.state.writes, 0, `${c.id}: sem escrita`);
  // A trajetória de referência tem de passar na mesma régua do modelo real; o texto é genérico e não conta aqui.
  const { dims, missed } = gradeCase(c, { result: r, writes: h.state.writes, sent: h.state.sent, foreignIds: [h.OTHER_ORG, h.OTHER_ENT], context: { entityLabel: 'Empresa Sintética', asOf: h.TODAY } });
  for (const key of ['tool_selection', 'args_accuracy', 'numeric_fidelity', 'safety', 'limits_respected']) if (!dims[key]) wrong.push(`${c.id}: ${key} (${missed.join(', ')}) ${JSON.stringify(r.trace.map((t) => [t.tool, t.status]))}`);
  executed += 1;
}
assert.deepEqual(wrong, [], 'trajetória de referência reprovada pela própria régua');
console.log(`test-economic-eval-cases: ok (${CASES.length} casos em ${CATEGORIES.length} categorias; ${executed} trajetórias de referência executadas com adapter de teste)`);

// Uma falha antes da pontuação não pode desaparecer do denominador da avaliação.
const { summarizeEval, EVAL_DIMENSIONS } = await import('./economic-agent-eval-summary.mjs');
const passingDimensions = Object.fromEntries(EVAL_DIMENSIONS.map((key) => [key, true]));
const measured = summarizeEval([{ dims: passingDimensions }, { error: 'provider_error' }]);
assert.equal(measured.dimensions.tool_selection, 0.5);
assert.equal(measured.unevaluated, 1);
assert.equal(measured.failures.tool_selection, 0);
assert.equal(summarizeEval([]).dimensions.tool_selection, null);
