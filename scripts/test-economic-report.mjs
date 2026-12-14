import assert from 'node:assert/strict';
import { buildEconomicReport, REPORT_KINDS } from '../lib/finance/economic-report.mjs';

// Relatório econômico: montado só do que o servidor validou; nunca recalcula nem inventa seções. Dados sintéticos.
const result = {
  state: 'completed', notice: 'x',
  answer: { summary: 'O serviço da dívida varia R$ 18.313,40.', findings: [{ text: 'Variação no horizonte.', source_ids: ['s1'], bases: ['simulated'] }], assumptions: ['CDI constante.'], coverage_gaps: ['Uma exposição sem premissa.'], follow_ups: ['E se o CDI cair 2 pontos?'] },
  blocks: [
    { type: 'metrics', title: 'Choque de 1 p.p.', basis: 'simulated', items: [{ label: 'Variação', value: 'R$ 18.313,40' }] },
    { type: 'table', title: 'Contratos | sensíveis', basis: 'simulated', columns: [{ key: 'n', label: 'Contrato' }, { key: 'd', label: 'Variação', align: 'end' }], rows: [{ n: 'Alfa | Beta', d: 'R$ 13.066,91' }] },
    { type: 'chart', title: 'Parcelas', kind: 'line', basis: 'simulated', series: [{ label: 'Base', points: [{ x: '2026-12-31', y: 100000 }] }, { label: 'Com choque', points: [{ x: '2026-12-31', y: 101000 }] }] }
  ],
  sources: [{ source_id: 's1', label: 'Impacto de choque no CDI', basis: 'simulated' }],
  trace: [{ tool: 'calculate_cdi_impact', status: 'ok' }, { tool: 'get_covenants', status: 'no_coverage' }],
  prepared_actions: [{ summary: 'Revisar a exposição ao CDI.' }]
};
const r = buildEconomicReport({ kind: 'cfo', entity: 'Empresa Sintética', asOf: '2026-12-14', turns: [{ question: 'E se o CDI subir 1 ponto?', result }] });
assert.equal(r.title, REPORT_KINDS.cfo);
const headings = r.sections.map((s) => s.heading);
for (const h of ['Objetivo', 'Escopo e data de corte', 'Resumo executivo', 'Indicadores', 'Achados', 'Análise quantitativa', 'Cenários e séries', 'Premissas', 'Metodologia', 'Fontes', 'Limitações', 'Alternativas de investigação', 'Missões preparadas']) assert.ok(headings.includes(h), h);
assert.match(r.markdown, /R\$ 18\.313,40/);
assert.match(r.markdown, /\| Alfa \\\| Beta \| R\$ 13\.066,91 \|/, 'pipe em célula escapado');
assert.match(r.markdown, /\| 2026-12-31 \| 100\.000,00 \| 101\.000,00 \|/);
assert.match(r.markdown, /Get covenants|Covenants: sem cobertura/);
assert.doesNotMatch(r.markdown, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i, 'sem UUID');
// Nada inventado: sem conteúdo, o relatório diz que não há.
const empty = buildEconomicReport({ entity: 'E', asOf: '2026-12-14', turns: [] });
assert.match(empty.markdown, /Nenhuma análise foi realizada/);
assert.match(empty.markdown, /Nenhum indicador foi calculado/);
assert.doesNotMatch(empty.markdown, /R\$/);
// Resposta degradada: o aviso entra nas limitações e os blocos permanecem.
const degraded = buildEconomicReport({ entity: 'E', asOf: '2026-12-14', turns: [{ question: 'q', result: { ...result, state: 'degraded', answer: null, notice: 'A resposta textual foi descartada.' } }] });
assert.match(degraded.markdown, /A resposta textual foi descartada/);
assert.match(degraded.markdown, /Sem resposta textual validada/);
console.log('test-economic-report: ok');
