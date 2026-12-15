import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDecisionBriefing } from '../../../lib/finance/economic-investigation-report.mjs';
import { BRIEFING_THEMES } from '../../../lib/finance/economic-report.mjs';

const inv = { state: 'consolidated', title: 'Exposição ao CDI', as_of: '2026-12-01', premises_version: 2, premises: { cdi_shock_bp: 100 }, consolidation: { ok: 2, steps: 3, results_digest: 'abc' } };
const steps = [
  { seq: 1, tool: 'get_di_exposures', premises_version: 1, status: 'ok', result: { blocks: [{ type: 'metrics', title: 'Antiga', basis: 'computed', items: [{ label: 'X', value: '9' }] }] } },
  { seq: 2, tool: 'get_di_exposures', premises_version: 2, status: 'ok', sources: [{ source_id: 's1', label: 'Contratos', basis: 'observed' }], result: { blocks: [{ type: 'metrics', title: 'Saldo atrelado ao CDI', basis: 'computed', items: [{ label: 'Saldo', value: 'R$ 1.000,00' }] }] } },
  { seq: 3, tool: 'calculate_cdi_impact', premises_version: 2, status: 'ok', result: { blocks: [{ type: 'metrics', title: 'Impacto do choque', basis: 'simulated', items: [{ label: 'Delta', value: 'R$ 12,00' }] }] } },
  { seq: 4, tool: 'get_fx_exposures', premises_version: 2, status: 'no_coverage', coverage_gaps: ['sem cotação USD/BRL'], result: { blocks: [] } }
];
const SECTIONS = ['Situação econômica da empresa', 'Exposições', 'Custos observados', 'Compromissos', 'Cenários', 'Impactos', 'Alternativas', 'Suficiência', 'Decisões pendentes', 'Fontes', 'Limitações'];

test('briefing: dez seções da decisão, sempre presentes e na ordem; só investigação consolidada', () => {
  assert.throws(() => buildDecisionBriefing({ investigation: { ...inv, state: 'open' }, steps, label: 'Alfa' }));
  const r = buildDecisionBriefing({ investigation: inv, steps, label: 'Alfa' });
  assert.equal(r.kind, 'briefing'); assert.equal(r.title, 'Briefing de decisão econômica');
  const headings = r.sections.map((s) => s.heading);
  const positions = SECTIONS.map((h) => headings.indexOf(h));
  assert.ok(positions.every((p) => p >= 0), JSON.stringify(headings));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'ordem da decisão');
  assert.equal(BRIEFING_THEMES.length, 7);
  assert.equal(r.sections.find((s) => s.heading === 'Custos observados').text, 'Sem resultado atestado nesta investigação.');
});

test('briefing usa só etapas atestadas da versão vigente; lacuna vira limitação, nunca zero', () => {
  const r = buildDecisionBriefing({ investigation: inv, steps, label: 'Alfa' });
  assert.equal(r.sections.find((s) => s.heading === 'Exposições').metrics[0].title, 'Saldo atrelado ao CDI');
  assert.equal(r.sections.find((s) => s.heading === 'Impactos').metrics[0].basis, 'simulado');
  assert.doesNotMatch(r.markdown, /Antiga/);
  assert.match(r.sections.find((s) => s.heading === 'Limitações').list.join(' '), /sem cotação USD\/BRL/);
  assert.match(r.markdown, /não aprova missão/);
  assert.doesNotMatch(r.markdown, /undefined|null|[0-9a-f]{8}-[0-9a-f]{4}-/);
});

test('decisões pendentes: só da leitura autorizada; não consultado não vira "nenhuma"', () => {
  const unread = buildDecisionBriefing({ investigation: inv, steps, label: 'Alfa' });
  assert.match(unread.sections.find((s) => s.heading === 'Decisões pendentes').text, /não consultadas/);
  const none = buildDecisionBriefing({ investigation: inv, steps, label: 'Alfa', missions: [{ state: 'completed', objective: 'Revisar serviço da dívida' }] });
  assert.match(none.sections.find((s) => s.heading === 'Decisões pendentes').text, /Nenhuma missão aguardando/);
  const some = buildDecisionBriefing({ investigation: inv, steps, label: 'Alfa', missions: [{ id: '00000000-0000-4000-8000-000000000001', state: 'proposed', objective: 'Revisar serviço da dívida' }] });
  assert.deepEqual(some.sections.find((s) => s.heading === 'Decisões pendentes').list, ['Da entidade, outra origem — Revisar serviço da dívida: aguarda decisão humana.']);
  assert.doesNotMatch(some.markdown, /00000000-0000/);
});

test('decisões desta investigação separadas das demais da entidade, só pela proveniência persistida', () => {
  const r = buildDecisionBriefing({ investigation: inv, steps, label: 'Alfa', missions: [
    { state: 'approved', objective: 'Exposição ao CDI', linked: false },
    { state: 'proposed', objective: 'Revisar dívida DI', linked: true },
    { state: 'proposed', objective: 'Revisar covenants' },
    { state: 'completed', objective: 'Concluída', linked: true }
  ] });
  assert.deepEqual(r.sections.find((s) => s.heading === 'Decisões pendentes').list, [
    'Desta investigação — Revisar dívida DI: aguarda decisão humana.',
    'Da entidade, outra origem — Exposição ao CDI: aprovada, aguarda execução.',
    'Da entidade, outra origem — Revisar covenants: aguarda decisão humana.'
  ], 'mesmo título da investigação não cria vínculo; vínculo ausente não é vínculo');
  assert.ok(r.csv.includes('Desta investigação — Revisar dívida DI'));
});

test('interface, Markdown e CSV coerentes: cada seção e valor aparece nos três', () => {
  const r = buildDecisionBriefing({ investigation: inv, steps, label: 'Alfa', missions: [] });
  for (const h of SECTIONS) { assert.match(r.markdown, new RegExp(`## ${h}`)); assert.ok(r.csv.includes(`"${h}"`), h); }
  for (const v of ['R$ 1.000,00', 'R$ 12,00']) { assert.ok(r.markdown.includes(v)); assert.ok(r.csv.includes(v)); }
  const again = buildDecisionBriefing({ investigation: inv, steps, label: 'Alfa', missions: [] });
  assert.equal(again.markdown, r.markdown, 'determinístico');
});
