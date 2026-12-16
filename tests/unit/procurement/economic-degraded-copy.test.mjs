import test from 'node:test';
import assert from 'node:assert/strict';
import { describeLimitedAnswer } from '../../../lib/finance/economic-degraded-copy.mjs';

// Resposta degradada da Central: o que foi e o que não foi analisado, o que continua válido e o próximo passo.
// Entradas SINTÉTICAS; nenhum modelo real é usado.
const labels = { get_realized_payments: 'Pagamentos realizados', get_payment_divergences: 'Divergências de pagamento', get_financial_costs: 'Custos financeiros', get_facilities: 'Operações' };
const labelOf = (tool) => labels[tool] || 'Consulta';
const TECH = /context_limit|tool_limit|token_limit|get_[a-z_]+|limit_reached|[0-9a-f]{8}-[0-9a-f]{4}|\d{4}-\d{2}-\d{2}T/;

const contextLimit = {
  state: 'degraded', limit_reached: 'context_limit', answer: null,
  blocks: [{ type: 'table', title: 'Pagamentos' }, { type: 'metrics', title: 'Custos' }],
  trace: [
    { tool: 'get_financial_costs', status: 'ok' },
    { tool: 'get_realized_payments', status: 'ok' },
    { tool: 'get_payment_divergences', status: 'ok' },
    { tool: 'get_facilities', status: 'refused', code: 'context_limit' }
  ]
};

test('limite de contexto: diz o que foi analisado, o que não coube, o que segue válido e o próximo passo', () => {
  const info = describeLimitedAnswer(contextLimit, labelOf);
  assert.deepEqual(info.analyzed, ['Custos financeiros', 'Pagamentos realizados', 'Divergências de pagamento']);
  assert.deepEqual(info.not_analyzed, [{ label: 'Operações', reason: 'não coube: o volume já lido atingiu o limite de segurança desta pergunta' }]);
  assert.match(info.valid, /continuam válidos/);
  assert.match(info.valid, /nenhuma conclusão foi liberada/);
  assert.match(info.next, /recorte menor/);
  assert.equal(info.stopped, null);
});

test('o texto para a pessoa não vaza id de ferramenta, código de limite, UUID nem data ISO', () => {
  for (const result of [contextLimit, { ...contextLimit, limit_reached: 'tool_limit', trace: [{ tool: 'get_facilities', status: 'refused', code: 'tool_limit' }] },
    { state: 'degraded', limit_reached: 'token_limit', blocks: [], trace: [{ tool: 'get_facilities', status: 'ok' }] }]) {
    const info = describeLimitedAnswer(result, labelOf);
    const text = JSON.stringify(info);
    assert.doesNotMatch(text, TECH);
  }
});

test('limite de consultas e limite de leitura têm motivos distintos', () => {
  const tool = describeLimitedAnswer({ state: 'degraded', limit_reached: 'tool_limit', blocks: [{}], trace: [{ tool: 'get_facilities', status: 'refused', code: 'tool_limit' }] }, labelOf);
  assert.match(tool.not_analyzed[0].reason, /limite de consultas/);
  const tokens = describeLimitedAnswer({ state: 'degraded', limit_reached: 'token_limit', blocks: [{}], trace: [{ tool: 'get_facilities', status: 'ok' }] }, labelOf);
  assert.match(tokens.stopped, /limite de leitura/);
  assert.deepEqual(tokens.not_analyzed, []);
  assert.deepEqual(tokens.analyzed, ['Operações']);
});

test('consulta indisponível ou sem cobertura aparece como ausência declarada, nunca como zero', () => {
  const info = describeLimitedAnswer({
    state: 'degraded', limit_reached: null, blocks: [{}],
    trace: [{ tool: 'get_financial_costs', status: 'ok' }, { tool: 'get_realized_payments', status: 'error' }, { tool: 'get_facilities', status: 'no_coverage' }]
  }, labelOf);
  assert.deepEqual(info.not_analyzed, [
    { label: 'Pagamentos realizados', reason: 'indisponível agora' },
    { label: 'Operações', reason: 'sem cobertura nos dados registrados' }
  ]);
  assert.match(info.next, /Tente de novo mais tarde/, 'sem limite, o próximo passo é tentar de novo, não reduzir o recorte');
  assert.doesNotMatch(JSON.stringify(info), /\b0\b|R\$/);
});

test('sem bloco nenhum, não promete cálculo válido', () => {
  const info = describeLimitedAnswer({ state: 'degraded', limit_reached: 'context_limit', blocks: [], trace: [{ tool: 'get_facilities', status: 'refused', code: 'context_limit' }] }, labelOf);
  assert.match(info.valid, /Nenhum bloco foi produzido/);
  assert.doesNotMatch(info.valid, /continuam válidos/);
});

test('texto descartado por valor sem fonte ou natureza trocada mantém só o aviso próprio', () => {
  assert.equal(describeLimitedAnswer({ state: 'degraded', limit_reached: null, blocks: [{}], trace: [{ tool: 'get_facilities', status: 'ok' }] }, labelOf), null);
});

test('resposta completa ou sem estado não gera relatório de limite', () => {
  assert.equal(describeLimitedAnswer({ state: 'completed', limit_reached: null, trace: [{ tool: 'get_facilities', status: 'error' }] }, labelOf), null);
  assert.equal(describeLimitedAnswer(undefined, labelOf), null);
  assert.equal(describeLimitedAnswer({}, labelOf), null);
});

test('repetições da mesma consulta viram uma linha só', () => {
  const info = describeLimitedAnswer({
    state: 'degraded', limit_reached: 'context_limit', blocks: [{}],
    trace: [{ tool: 'get_facilities', status: 'ok' }, { tool: 'get_facilities', status: 'cached' }, { tool: 'get_realized_payments', status: 'refused', code: 'context_limit' }, { tool: 'get_realized_payments', status: 'refused', code: 'context_limit' }]
  }, labelOf);
  assert.deepEqual(info.analyzed, ['Operações']);
  assert.equal(info.not_analyzed.length, 1);
});

test('trace ausente ou malformado não quebra a tela', () => {
  assert.equal(describeLimitedAnswer({ state: 'degraded', limit_reached: 'context_limit', blocks: [] }, labelOf).analyzed.length, 0);
  assert.equal(describeLimitedAnswer({ state: 'degraded', limit_reached: 'context_limit', blocks: [], trace: 'x' }, labelOf).not_analyzed.length, 0);
});
