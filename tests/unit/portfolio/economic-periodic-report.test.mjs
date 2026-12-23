import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { INVESTIGATION_TOOLS } from '../../../lib/api/domains/finance-economic-investigations.mjs';
import { buildPeriodicReport, REPORT_READS, REPORT_THEMES } from '../../../lib/finance/economic-periodic-report.mjs';
import { readableText } from '../../../lib/finance/economic-report.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Relatório executivo periódico (ARA-31): sem modelo, só leitura, lacuna escrita em vez de zero. Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const url = `/api/finance/economic-report?${new URLSearchParams({ organization_id: h.ORG, legal_entity_id: h.ENT, ...params })}`;
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(Object.assign(Readable.from([]), { method, url, headers: {} }), res, 'economic-report', h.deps);
  return res.payload;
}
const section = (report, heading) => report.sections.find((s) => s.heading === heading);
const text = (s) => [s.text, ...(s.list ?? [])].filter(Boolean).join('\n');
const empty = { label: 'Empresa Sintética', from: '2026-03-01', asOf: '2026-05-30', readings: [], events: [], queue: { groups: { decide: [], act_now: [], reevaluate: [] }, gaps: [] }, results: [], scenarios: [], monitorOn: true };

test('toda leitura do relatório está no catálogo, sem hipótese, e tem uma seção', () => {
  for (const tool of REPORT_READS) {
    assert.ok(INVESTIGATION_TOOLS.reads.includes(tool), tool);
    assert.ok(REPORT_THEMES.some(([, tools]) => tools.includes(tool)), tool);
  }
});

test('API: monta o relatório inteiro sem gravar, com fontes, metodologia e limitações', async () => {
  const report = await call({ period_days: '90' });
  assert.equal(report.model_used, false);
  assert.equal(h.state.writes, 0);
  assert.equal(report.period.to, h.TODAY);
  for (const [heading] of REPORT_THEMES) assert.ok(section(report, heading), heading);
  assert.ok(section(report, 'Situação da dívida').tables.length || section(report, 'Situação da dívida').metrics.length);
  assert.match(text(section(report, 'Metodologia')), /nenhum modelo de IA participa/);
  assert.ok(section(report, 'Fontes') && section(report, 'Limitações'));
  assert.equal(section(report, 'Achados'), undefined);
  assert.doesNotMatch(report.sections.flatMap((s) => [s.text, ...(s.list ?? [])]).join(' '), /undefined|null|NaN|\bget_|[0-9a-f]{8}-[0-9a-f]{4}-/);
  assert.match(report.csv, /Calendário de compromissos/);
});

test('API: eventos ilegíveis viram "não consultado"; período fora da lista é recusado', async () => {
  h.state.failTable = 'fin_events';
  const report = await call();
  assert.match(text(section(report, 'Resumo do período')), /Mudanças materiais do CDI: não consultado/);
  assert.match(text(section(report, 'O que mudou no período')), /não puderam ser lidos/);
  h.state.failTable = null;
  await assert.rejects(call({ period_days: '45' }), (e) => e.status === 400 && e.code === 'invalid_report_period');
  await assert.rejects(call({}, 'POST'), (e) => e.status === 405);
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
});

test('nada consultado nunca parece "nenhum"', () => {
  const report = buildPeriodicReport({ ...empty, events: null, queue: null, results: null, scenarios: null, monitorOn: null, readings: [{ tool: 'get_covenants', result: null }] });
  assert.match(text(section(report, 'Decisões pendentes')), /não puderam ser lidas/);
  assert.match(text(section(report, 'Missões concluídas e resultados')), /não puderam ser lidas/);
  assert.match(text(section(report, 'Cenários guardados no período')), /não puderam ser lidos/);
  assert.match(text(section(report, 'Limitações')), /Covenants: não foi possível ler agora/);
  assert.doesNotMatch(text(section(report, 'Resumo do período')), /0 (evento|missões)/);
});

test('evento, decisão, resultado e cenário guardado entram com origem e sem benefício presumido', () => {
  const report = buildPeriodicReport({ ...empty,
    events: [{ happened_at: '2026-05-10T12:00:00Z', metadata: { before: { annual_pct: '14.1500' }, after: { annual_pct: '15.0000' }, exposures: [{ name: 'CCB Alfa', delta_cents: '1250000', horizon_months: 12, material: true }], gaps: [{}] } }],
    queue: { groups: { decide: [{ reason: 'awaiting_decision', objective: 'Rever CCB Alfa' }], act_now: [], reevaluate: [] }, gaps: ['open_truncated'] },
    results: [{ closed_at: '2026-04-02T10:00:00Z', objective: 'Conferir pagamentos', task_status: 'done', review_notes: 1, observed_status: null }],
    scenarios: [{ seq: 2, title: 'IPCA maior', as_of: '2026-04-01', blocks: [{ type: 'table', title: 'Cenários', columns: [{ key: 'a', label: 'A' }], rows: [{ a: 'x' }] }] }] });
  assert.match(text(section(report, 'O que mudou no período')), /10\/05\/2026: mudança material do CDI; de 14,15% para 15,00% ao ano; maior efeito em CCB Alfa: \+R\$\s?12\.500,00 nas parcelas em 12 meses; 1 operação ficou fora do cálculo/);
  assert.match(text(section(report, 'Resumo do período')), /Decisões pendentes hoje: pelo menos 1 missão/);
  assert.match(text(section(report, 'Decisões pendentes')), /Aguardando decisão: Rever CCB Alfa/);
  assert.match(text(section(report, 'Missões concluídas e resultados')), /Benefício atribuível à missão: não comprovado/);
  const saved = section(report, 'Cenários guardados no período').tables[0];
  assert.equal(saved.basis, 'simulado');
  assert.match(saved.title, /"IPCA maior", corte em 01\/04\/2026, etapa 2/);
});

test('nome interno de ferramenta nunca chega à tela', () => {
  assert.equal(readableText('Garantias e covenants: use get_covenants.'), 'Garantias e covenants: use "Covenants".');
  assert.equal(readableText('use get_unknown_thing'), 'use outra consulta');
  assert.equal(readableText('Sem código'), 'Sem código');
});
