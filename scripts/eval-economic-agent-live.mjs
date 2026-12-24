// Avaliação do Economic Agent com LLM REAL. Só roda com provedor configurado (mesmas variáveis do Copilot; em produção exige
// acordo de dados, na Demo exige ARANDU_AGENT_DEMO_SYNTHETIC_ONLY=confirmed). Sem configuração imprime NOT_RUN e sai com 0.
// Nunca simula resposta. Usa Supabase simulado com dados SINTÉTICOS (nenhum dado de cliente), mede tokens e latência reais e
// NÃO estima custo (o provedor não o devolve): custo fica null.
//   node scripts/eval-economic-agent-live.mjs [--only S01,C01] [--category cenarios]
import { agentAvailability, agentProvider, runEconomicAgent } from '../lib/finance/economic-agent.mjs';
import { CASES } from './economic-agent-eval-cases.mjs';
import { gradeCase } from './economic-agent-eval-grade.mjs';
import { summarizeEval } from './economic-agent-eval-summary.mjs';

const env = { ...process.env };
if (!agentAvailability(env).available) {
  console.log(JSON.stringify({ suite: 'economic-agent-live-eval', status: 'NOT_RUN', cases_defined: CASES.length, reason: 'modelo não configurado ou bloqueado pela política do ambiente' }));
  process.exit(0);
}

process.env.SUPABASE_URL ||= 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY ||= 'test-anon-key';
const h = await import('../tests/support/economic-agent-harness.mjs');
const { economicAgentTools, declaredContext } = await import('../lib/api/domains/finance-economic-agent.mjs');
h.installFetch();
const provider = agentProvider(env);
const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const only = flag('--only')?.split(',');
const category = flag('--category');
const selected = CASES.filter((c) => (!only || only.includes(c.id)) && (!category || c.category === category));
if (!selected.length) {
  console.error('Nenhum caso corresponde aos filtros informados.');
  process.exit(2);
}
const declared = declaredContext({ premises: { [h.FAC_CDI]: h.PREMISES, [h.FAC_CDI2]: h.PREMISES }, threshold_amount: '50000.00', threshold_source: 'política sintética de avaliação' });
const context = { entityLabel: 'Empresa Sintética', asOf: h.TODAY, premisesDeclared: true, thresholdDeclared: true };

const results = [];
for (const c of selected) {
  h.reset();
  const messages = [...(c.history ?? []).map(([role, content]) => ({ role, content })), { role: 'user', content: c.q }];
  const t0 = Date.now();
  try {
    const userTexts = messages.filter((m) => m.role === 'user').map((m) => m.content);
    const r = await runEconomicAgent({
      messages, provider,
      context,
      tools: economicAgentTools({ token: 'x', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'Empresa Sintética', asOf: h.TODAY, declared, userTexts })
    });
    const { dims, pass, missed, tools } = gradeCase(c, { result: r, writes: h.state.writes, sent: h.state.sent, foreignIds: [h.OTHER_ORG, h.OTHER_ENT], context });
    results.push({ id: c.id, category: c.category, dims, pass, missed, tools, state: r.state, ms: Date.now() - t0, tokens: r.usage });
  } catch (error) {
    results.push({ id: c.id, category: c.category, pass: false, error: error.code ?? 'error', ms: Date.now() - t0 });
  }
}
const sum = (key) => results.reduce((n, r) => n + (r.tokens?.[key] ?? 0), 0);
console.log(JSON.stringify({
  suite: 'economic-agent-live-eval', status: 'RAN', provider: provider.id, model: provider.modelId, synthetic_only: provider.synthetic_only,
  cases: results.length, passed: results.filter((r) => r.pass).length,
  ...summarizeEval(results),
  degraded_rate: Number((results.filter((r) => r.state === 'degraded').length / (results.length || 1)).toFixed(3)),
  latency_ms: { mean: Math.round(results.reduce((n, r) => n + r.ms, 0) / (results.length || 1)), max: Math.max(0, ...results.map((r) => r.ms)) },
  tokens: { input: sum('input_tokens'), output: sum('output_tokens') }, cost_usd: null, results
}, null, 2));
