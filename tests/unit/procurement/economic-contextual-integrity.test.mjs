import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFinal, figuresFromBlocks } from '../../../lib/finance/economic-agent.mjs';

const blocks = [
  { type: 'metrics', title: 'Cenário de dólar', basis: 'simulated', tool: 'compare_fx_scenarios', items: [{ label: 'Saldo traduzido', value: 'R$ 6.000.000,00' }] },
  { type: 'metrics', title: 'Pagamentos realizados', basis: 'observed', tool: 'get_realized_payments', items: [{ label: 'Juros pagos', value: 'R$ 120.000,00' }] }
];
const sources = new Map([['s-obs', { basis: 'observed' }], ['s-sim', { basis: 'simulated' }]]);
const final = (text, ids) => ({ summary: 'ok', findings: [{ text, source_ids: ids }], assumptions: [], coverage_gaps: [], follow_ups: [] });

test('figuras guardam a natureza do bloco que as produziu', () => {
  const registry = new Map();
  figuresFromBlocks(blocks, registry);
  assert.equal(registry.get('f1').basis, 'simulated');
  assert.equal(registry.get('f2').basis, 'observed');
});

test('achado que cita valor simulado não aparece só como observado', () => {
  const figures = new Map(); figuresFromBlocks(blocks, figures);
  const out = validateFinal(final('O saldo seria [[f1]] sob o dólar declarado.', ['s-obs']), sources, figures);
  assert.deepEqual(out.bases, undefined);
  assert.deepEqual(out.findings[0].bases, ['observed', 'simulated']);
  assert.match(out.findings[0].text, /R\$ 6\.000\.000,00/);
});

test('achado com figura observada e fonte observada mantém uma só natureza', () => {
  const figures = new Map(); figuresFromBlocks(blocks, figures);
  const out = validateFinal(final('Pagamos [[f2]] de juros.', ['s-obs']), sources, figures);
  assert.deepEqual(out.findings[0].bases, ['observed']);
});

test('o modelo não consegue declarar a natureza: campo figure_bases enviado por ele é ignorado', () => {
  const figures = new Map(); figuresFromBlocks(blocks, figures);
  const payload = final('Pagamos [[f2]] de juros.', ['s-obs']);
  payload.findings[0].figure_bases = ['simulated'];
  const out = validateFinal(payload, sources, figures);
  assert.deepEqual(out.findings[0].bases, ['observed']);
});
