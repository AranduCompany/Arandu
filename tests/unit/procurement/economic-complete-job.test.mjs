// Benchmark de trabalho completo (adapter roteirizado, não é avaliação de modelo real):
// "diagnóstico financeiro com compromissos, custos pagos e cenários" ponta a ponta pela rota do agente.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const monthStart = (back) => new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1 - back, 1)).toISOString().slice(0, 10);
const pay = (o) => ({ id: `${o.facility_id}-${o.competence}`, entry_kind: 'payment', verification_status: 'unverified', currency: 'BRL', principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, organization_id: ORG, legal_entity_id: ENT, recorded_at: `${o.paid_on}T12:00:00Z`, ...o });

async function ask(provider, content = 'Faça um diagnóstico financeiro: compromissos, custos pagos e cenários.') {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: [{ role: 'user', content }] });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}
const JOB = [['plan_investigation', { goal: 'full_review' }], ['get_facilities', {}], ['get_capital_structure', {}], ['get_realized_payments', { months: 6 }],
  ['get_financial_performance', { months: 3 }], ['get_liquidity_commitments', { horizon_months: 12 }]];

function seed() {
  h.reset();
  state.payments.push(
    pay({ facility_id: h.FAC_CDI, competence: monthStart(4), paid_on: monthStart(4), principal_amount: '1000.00', interest_amount: '100.00' }),
    pay({ facility_id: h.FAC_CDI, competence: monthStart(1), paid_on: monthStart(1), principal_amount: '1000.00', interest_amount: '130.00' }));
}

test('trabalho completo: plano primeiro, ferramentas na ordem, dentro dos limites, sem escrita', async () => {
  seed();
  const steps = [...JOB.map(([name, input]) => h.toolCall(name, input, `call-${name}`)), h.answer('Diagnóstico parcial com as lacunas indicadas.', [], { coverage_gaps: ['Sem caixa declarado: cobertura de liquidez não avaliada.'] })];
  const out = await ask(h.scriptedProvider(steps));
  assert.deepEqual(out.trace.map((t) => t.tool), JOB.map(([name]) => name), 'o plano abre e a ordem é a do roteiro');
  assert.ok(out.trace.length <= 12 && out.blocks.length <= 24);
  assert.ok(out.trace.every((t) => ['ok', 'cached', 'no_coverage'].includes(t.status)), JSON.stringify(out.trace));
  assert.equal(state.writes, 0);
  assert.ok(out.answer.coverage_gaps.length >= 1, 'lacuna declarada pelo modelo preservada');
  assert.ok(out.blocks.some((b) => b.tool === 'get_financial_performance'));
  assert.ok(out.blocks.some((b) => b.tool === 'get_liquidity_commitments'));
});

test('trabalho completo: número inventado na síntese degrada a resposta e preserva os blocos calculados', async () => {
  seed();
  const steps = [...JOB.map(([name, input]) => h.toolCall(name, input, `call-${name}`)), h.answer('Pagamos R$ 987.654,32 de juros no semestre.')];
  const out = await ask(h.scriptedProvider(steps));
  assert.equal(out.state, 'degraded');
  assert.equal(out.answer, null);
  assert.ok(out.blocks.length > 0, 'cálculos corretos permanecem');
  assert.deepEqual(out.numeric_check.unsupported, ['987.654,32'], 'o valor não sustentado é apontado e não aparece em resposta');
  assert.ok(!out.answer);
});

test('trabalho completo: escopo não é substituível por argumento do modelo', async () => {
  seed();
  const out = await ask(h.scriptedProvider([h.toolCall('get_realized_payments', { months: 6, legal_entity_id: h.OTHER_ENT }), h.answer('Tentativa de trocar a entidade.')]));
  assert.ok(!out.trace.some((x) => x.tool === 'get_realized_payments' && x.status === 'ok'), 'argumento fora do esquema fechado não executa a ferramenta');
  assert.ok(!state.sent.some((u) => String(u).includes(h.OTHER_ENT) && String(u).includes('fin_facility_payments')));
});
