import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinanceEconomicAgent, economicAgentTools, declaredContext, shockForLevel, numbersDeclaredBy } from '../lib/api/domains/finance-economic-agent.mjs';
import { unsupportedNumbers, figuresFromBlocks, validateFinal } from '../lib/finance/economic-agent.mjs';
import * as h from '../tests/support/economic-agent-harness.mjs';

// Economic Research Agent (onda 2): investigação, cenários por nível de CDI, refinanciamento com hipóteses declaradas,
// figuras renderizadas pelo servidor e integridade numérica adversarial. Adapter de teste, dados sintéticos.

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, FAC_CDI, FAC_CDI2, state } = h;
const base = { organization_id: ORG, legal_entity_id: ENT, as_of: TODAY };
const premises = { [FAC_CDI]: h.PREMISES, [FAC_CDI2]: h.PREMISES };
const msg = (text) => [{ role: 'user', content: text }];

async function ask(body, provider, { onProgress } = {}) {
  const text = JSON.stringify(body);
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider, onProgress });
  return res.payload;
}
let n = 0; const ok = () => { n += 1; };

// 1. Nível absoluto → choque: aritmética inteira, sem ponto flutuante.
assert.equal(shockForLevel('13.4246', '15'), '1.5754');
assert.equal(shockForLevel('13.4246', '10'), '-3.4246');
assert.equal(shockForLevel('13.4246', '13,4246'), '0.0000');
assert.equal(shockForLevel('13.4246', '12.5'), '-0.9246'); ok();

// 2. Cenários por nível absoluto: o servidor calcula o choque a partir do CDI observado.
h.reset();
{
  const p = h.scriptedProvider([h.toolCall('compare_cdi_scenarios', { scenarios: [{ label: 'CDI 10%', cdi_pct: 10 }, { label: 'CDI 15%', cdi_pct: 15 }] }), (o) => h.answer('Comparação pronta.')]);
  const r = await ask({ ...base, messages: msg('Simule CDI de 10% e 15%'), declared: { premises } }, p);
  const table = r.blocks.find((b) => b.title === 'Comparação de cenários');
  assert.ok(table); assert.equal(table.rows.length, 3);
  assert.equal(table.rows[1].shock, '-3,4246'); assert.equal(table.rows[2].shock, '1,5754');
  assert.equal(state.writes, 0); ok();
}
// 3. shock_pp e cdi_pct juntos, ou nenhum, são recusados pelo esquema.
for (const bad of [{ label: 'X', shock_pp: 1, cdi_pct: 10 }, { label: 'X' }, { label: 'X', cdi_pct: 0 }, { label: 'X', cdi_pct: 99 }]) {
  h.reset();
  const p = h.scriptedProvider([h.toolCall('compare_cdi_scenarios', { scenarios: [bad, { label: 'Y', shock_pp: 1 }] }), h.answer('Sem cálculo.')]);
  const r = await ask({ ...base, messages: msg('simule'), declared: { premises } }, p);
  assert.ok(!r.trace.some((t) => t.status === 'ok')); assert.equal(r.blocks.length, 0);
} ok();

// 4. Plano de investigação: determinístico, reflete cobertura real e lacunas.
h.reset();
{
  const p = h.scriptedProvider([h.toolCall('plan_investigation', { goal: 'full_review' }), (o) => { const r = h.lastToolResult(o); assert.ok(r.data.steps.length >= 6); return h.answer('Plano carregado.'); }]);
  const r = await ask({ ...base, messages: msg('Analise a situação financeira do grupo e os riscos') }, p);
  const plan = r.blocks.find((b) => b.title === 'Plano de investigação');
  assert.ok(plan); assert.ok(plan.rows.some((row) => row.status !== 'Disponível'), 'sem premissas nem covenants: há lacunas declaradas');
  assert.equal(state.writes, 0); ok();
  const p2 = h.scriptedProvider([h.toolCall('plan_investigation', { goal: 'full_review' }), h.answer('ok')]);
  const r2 = await ask({ ...base, messages: msg('Analise tudo'), declared: { premises } }, p2);
  const ready = (r) => r.blocks.find((b) => b.title === 'Plano de investigação').rows.filter((row) => row.status === 'Disponível').length;
  assert.ok(ready(r2) > ready(r), 'premissas declaradas ampliam a cobertura do plano'); ok();
}
// 5. Objetivo desconhecido não executa.
h.reset();
{
  const p = h.scriptedProvider([h.toolCall('plan_investigation', { goal: 'hack' }), h.answer('ok')]);
  const r = await ask({ ...base, messages: msg('x') }, p);
  assert.ok(!r.trace.some((t) => t.status === 'ok')); ok();
}

// 6. Refinanciamento: hipóteses inventadas pelo modelo são recusadas; declaradas pela pessoa calculam e batem com cálculo independente.
const annuity = (P, i, n) => (P * i) / (1 - (1 + i) ** -n);
const refiArgs = { current: { balance_brl: 100000, monthly_rate_pct: 2, remaining_months: 12, system: 'price' }, alternative: { monthly_rate_pct: 1.5, term_months: 12, system: 'price', upfront_costs_brl: 1000 }, settlement_fee_brl: 500 };
h.reset();
{
  const p = h.scriptedProvider([h.toolCall('compare_refinancing_alternative', refiArgs), (o) => { const r = h.lastToolResult(o); assert.equal(r.error, 'assumption_not_declared'); return h.answer('Preciso das condições.'); }]);
  const r = await ask({ ...base, messages: msg('Vale a pena refinanciar?') }, p);
  assert.equal(r.blocks.length, 0); assert.equal(state.writes, 0); ok();
  const text = 'Tenho saldo de 100.000 a 2% ao mês em 12 meses pela tabela Price. A alternativa cobra 1,5% ao mês em 12 meses Price, custo à vista de 1.000 e liquidação de 500. Compare.';
  const p2 = h.scriptedProvider([h.toolCall('compare_refinancing_alternative', refiArgs), (o) => h.answer('Comparação calculada.')]);
  const r2 = await ask({ ...base, messages: msg(text) }, p2);
  const metrics = r2.blocks.find((b) => b.type === 'metrics');
  assert.ok(metrics, JSON.stringify(r2.trace));
  const keep = annuity(100000, 0.02, 12) * 12;
  const replace = annuity(100500, 0.015, 12) * 12 + 1000;
  const brl = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const shown = Object.fromEntries(metrics.items.map((i) => [i.label, i.value]));
  const toNum = (t) => Number(t.replace(/[^\d,-]/g, '').replace(',', '.'));
  assert.ok(Math.abs(toNum(shown['Pagamentos mantendo a operação']) - keep) < 1, `${shown['Pagamentos mantendo a operação']} vs ${brl(keep)}`);
  assert.ok(Math.abs(toNum(shown['Pagamentos substituindo (inclui custos à vista)']) - replace) < 1);
  assert.ok(r2.blocks.some((b) => b.type === 'callout' && /não recomenda/i.test(b.text))); ok();
}
assert.deepEqual(numbersDeclaredBy(['saldo de 100.000 a 1,5% em 12 meses']).sort((a, b) => a - b), [1.5, 12, 100000]); ok();

// 7. Figuras renderizadas pelo servidor: o modelo cita [[fN]] e o servidor insere o texto exato.
h.reset();
{
  const p = h.scriptedProvider([h.toolCall('calculate_cdi_impact', { shock_pp: '1' }), (o) => {
    const r = h.lastToolResult(o);
    assert.ok(r.figures?.length > 0, 'resultado traz figuras citáveis');
    const f = r.figures.find((x) => /Variação das parcelas no horizonte/.test(x.label));
    return h.answer(`O serviço da dívida varia [[${f.id}]] no horizonte.`, [r.sources[0].source_id]);
  }]);
  const r = await ask({ ...base, messages: msg('E se o CDI subir 1 ponto?'), declared: { premises } }, p);
  assert.equal(r.state, 'completed');
  assert.match(r.answer.summary, /R\$\s?[\d.]+,\d{2}/); assert.doesNotMatch(r.answer.summary, /\[\[/); ok();
  const p2 = h.scriptedProvider([h.toolCall('calculate_cdi_impact', { shock_pp: '1' }), h.answer('Varia [[f99]].')]);
  const r2 = await ask({ ...base, messages: msg('E se o CDI subir 1 ponto?'), declared: { premises } }, p2);
  assert.equal(r2.state, 'degraded', 'figura inexistente derruba o texto'); ok();
}
const reg = new Map();
assert.equal(figuresFromBlocks([{ type: 'metrics', title: 'T', items: [{ label: 'A', value: 'R$ 1,00' }, { label: 'B', value: 'Indisponível' }] }], reg).length, 1); ok();

// 8. Integridade numérica adversarial: unidade, magnitude e escala.
const ev = ['Variação das parcelas R$ 10.000,00', 'CDI observado 14,15% a.a.'];
assert.equal(unsupportedNumbers('Aumento de R$ 10.000,00.', ev).unsupported.length, 0);
assert.ok(unsupportedNumbers('Aumento de 10.000%.', ev).unsupported.length > 0, 'valor em R$ não sustenta percentual');
assert.ok(unsupportedNumbers('O CDI é R$ 14,15.', ev).unsupported.length > 0, 'percentual não sustenta R$');
assert.ok(unsupportedNumbers('Aumento de R$ 120.000,00 por ano (12 × 10.000).', ev).unsupported.length > 0, 'conversão mensal→anual inventada');
assert.ok(unsupportedNumbers('Aumento de R$ 10 mil.', ev).unsupported.length === 0, 'escala equivalente é aceita');
assert.ok(unsupportedNumbers('Aumento de R$ 100 mil.', ev).unsupported.length > 0);
assert.equal(unsupportedNumbers('Aumento de R$ 10.000,00.', ['valor 10000.00']).unsupported.length, 0, 'dado de máquina sustenta R$'); ok();
assert.equal(validateFinal({ summary: 'x [[f1]]', findings: [], assumptions: [], coverage_gaps: [], follow_ups: [] }, new Map(), new Map([['f1', { value: 'R$ 2,00' }]])).summary, 'x R$ 2,00'); ok();

// 9. Progresso real: cada ferramenta emite início e fim, na ordem de execução.
h.reset();
{
  const events = [];
  const p = h.scriptedProvider([h.toolCall('get_company_context', {}, 'a'), h.toolCall('get_facilities', {}, 'b'), h.answer('ok')]);
  await ask({ ...base, messages: msg('resumo') }, p, { onProgress: (e) => events.push(`${e.type}:${e.tool}`) });
  assert.deepEqual(events.slice(0, 4), ['tool_start:get_company_context', 'tool_end:get_company_context', 'tool_start:get_facilities', 'tool_end:get_facilities']); ok();
}
// 9b. NDJSON: progresso por ferramenta e resultado final só depois da validação; erro vira evento, sem valores.
async function stream(provider, messages) {
  const text = JSON.stringify({ ...base, messages, declared: { premises } });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { accept: 'application/x-ndjson', 'content-length': String(Buffer.byteLength(text)) } });
  const lines = []; const res = { headers: {}, writableEnded: false, setHeader(k, v) { this.headers[k] = v; }, write(v) { lines.push(JSON.parse(v)); }, end(v) { this.writableEnded = true; if (v) lines.push(JSON.parse(v)); } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return { lines, res };
}
h.reset();
{
  const { lines, res } = await stream(h.scriptedProvider([h.toolCall('calculate_cdi_impact', { shock_pp: '1' }), h.answer('Pronto.')]), msg('CDI +1'));
  assert.match(res.headers['Content-Type'], /ndjson/);
  const kinds = lines.map((l) => l.type + (l.phase ? `:${l.phase}` : '') + (l.tool ? `:${l.tool}` : '') + (l.stage ? `:${l.stage}` : ''));
  assert.deepEqual(kinds, ['progress:tool_start:calculate_cdi_impact', 'progress:tool_end:calculate_cdi_impact', 'progress:stage:verifying', 'result']);
  assert.ok(lines.at(-1).blocks.length > 0 && lines.slice(0, -1).every((l) => !('blocks' in l)), 'valores só no evento final'); ok();
  const failed = await stream(h.scriptedProvider([() => { throw new Error('upstream key=sk-secret'); }]), msg('oi'));
  assert.equal(failed.lines.at(-1).type, 'error'); assert.doesNotMatch(JSON.stringify(failed.lines), /sk-secret/); ok();
}
// 10. Ferramentas novas não expõem escopo no esquema.
{
  const tools = economicAgentTools({ token: 't', organizationId: ORG, entityId: ENT, entityLabel: 'E', asOf: TODAY, declared: declaredContext({}) });
  for (const name of ['plan_investigation', 'compare_refinancing_alternative']) {
    const props = JSON.stringify(tools[name].schema.jsonSchema);
    for (const forbidden of ['organization_id', 'legal_entity_id', 'as_of', 'premises']) assert.ok(!props.includes(forbidden), `${name} expõe ${forbidden}`);
  } ok();
}
console.log(`test-economic-research-agent: ok (${n} grupos de verificação, adapter de teste)`);
