import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEconomicReport } from '../../../lib/finance/economic-report.mjs';

const result = {
  answer: null, trace: [], sources: [],
  blocks: [
    { type: 'metrics', title: 'Custo pago', basis: 'observed', tool: 'get_financial_performance', items: [{ label: 'Juros pagos', value: 'R$ 120.000,00' }] },
    { type: 'callout', tone: 'warning', text: 'Diferença não é cobrança indevida.', tool: 'get_payment_divergences' },
    { type: 'table', title: 'Compromissos por mês', basis: 'computed', tool: 'get_liquidity_commitments', columns: [{ key: 'm', label: 'Mês' }, { key: 'v', label: 'Valor', align: 'end' }], rows: [{ m: '2026-12', v: '=SOMA(A1)' }] },
    { type: 'table', title: 'Cenários por canal', basis: 'simulated', tool: 'compare_composite_scenarios', columns: [{ key: 'c', label: 'Canal' }], rows: [{ c: 'CDI' }] },
    { type: 'table', title: 'Tabela de outra origem', basis: 'declared', tool: 'read_financial', columns: [{ key: 'x', label: 'X' }], rows: [{ x: 'valor' }] }
  ]
};
const report = buildEconomicReport({ entity: 'Sintética', asOf: '2026-12-14', turns: [{ question: 'Diagnóstico', result }] });
const headings = report.sections.map((s) => s.heading);

test('blocos de cada competência entram sob o tema correspondente, na ordem de referência', () => {
  const order = ['Custos realizados', 'Serviço futuro e liquidez', 'Cenários e alternativas'].map((h) => headings.indexOf(h));
  assert.ok(order.every((i) => i >= 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(!headings.includes('Situação da dívida'), 'tema sem bloco não aparece vazio');
});

test('cada bloco aparece uma única vez e o restante fica nas seções gerais', () => {
  const count = (text) => (report.markdown.match(new RegExp(text, 'g')) || []).length;
  assert.equal(count('Custo pago'), 1);
  assert.equal(count('Compromissos por mês'), 1);
  assert.equal(count('Tabela de outra origem'), 1);
  const general = report.sections.find((s) => s.heading === 'Análise quantitativa');
  assert.deepEqual(general.tables.map((t) => t.title), ['Tabela de outra origem']);
  assert.match(report.sections.find((s) => s.heading === 'Indicadores').text, /fora das seções temáticas/);
});

test('avisos do motor viram observações do tema e a neutralização de fórmulas do CSV continua', () => {
  const costs = report.sections.find((s) => s.heading === 'Custos realizados');
  assert.deepEqual(costs.list, ['Diferença não é cobrança indevida.']);
  assert.match(report.csv, /"'=SOMA\(A1\)"/);
});
