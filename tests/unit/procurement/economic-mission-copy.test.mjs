import test from 'node:test';
import assert from 'node:assert/strict';
import { missionActions, missionStateLabel, closedReasonText, eventLabel, thresholdFromForm, proposeReasonText, executeReasonText, MISSION_STATE, followUpHistoryView } from '../../../lib/finance/economic-mission-copy.mjs';

const mission = (state, proposedBy = 'p') => ({ state, proposed_by: proposedBy });

test('ações por papel e segregação são dicas coerentes com o servidor', () => {
  assert.deepEqual(missionActions(mission('proposed'), { id: 'm', role: 'finance_manager' }), { approve: true, reject: true, cancel: true, revoke: false, execute: false, segregationNote: false });
  const own = missionActions(mission('proposed', 'm'), { id: 'm', role: 'finance_manager' });
  assert.equal(own.approve, false); assert.equal(own.segregationNote, true); assert.equal(own.cancel, true);
  assert.equal(missionActions(mission('proposed'), { id: 'a', role: 'analyst' }).approve, false);
  assert.equal(missionActions(mission('proposed', 'a'), { id: 'a', role: 'analyst' }).cancel, true);
  assert.equal(missionActions(mission('approved'), { id: 'a', role: 'analyst' }).execute, false);
  assert.deepEqual(missionActions(mission('approved'), { id: 'x', role: 'admin' }), { approve: false, reject: false, cancel: false, revoke: true, execute: true, segregationNote: false });
  assert.equal(missionActions(mission('verifying'), { id: 'x', role: 'admin' }).execute, true);
  for (const state of ['completed', 'failed', 'cancelled', 'expired', 'blocked', 'rejected']) {
    assert.ok(Object.values(missionActions(mission(state), { id: 'x', role: 'admin' })).every((value) => value === false), state);
  }
  assert.equal(missionActions(mission('approved'), { id: 'v', role: 'viewer' }).execute, false);
});

test('textos sem enum, sem UUID e sem data ISO', () => {
  const texts = [...Object.keys(MISSION_STATE).map(missionStateLabel), ...['effect_verified', 'approval_revoked', 'economic_context_changed', 'approval_expired'].map(closedReasonText),
    eventLabel('mission_completed'), eventLabel('qualquer'), proposeReasonText('below_materiality'), executeReasonText('lease_held'), executeReasonText('x')];
  for (const text of texts) {
    assert.ok(text && !/_/.test(text) && !/\d{4}-\d{2}-\d{2}/.test(text), text);
  }
  assert.equal(closedReasonText(null), null);
});

test('limite de materialidade em formato brasileiro', () => {
  assert.deepEqual(thresholdFromForm('50.000,00'), { ok: true, value: '50000.00' });
  assert.deepEqual(thresholdFromForm('R$ 1.234,5'), { ok: true, value: '1234.50' });
  assert.deepEqual(thresholdFromForm('1000'), { ok: true, value: '1000.00' });
  assert.deepEqual(thresholdFromForm('50000.00'), { ok: true, value: '50000.00' }, 'ponto decimal não multiplica por cem');
  assert.deepEqual(thresholdFromForm('50.000'), { ok: true, value: '50000.00' });
  for (const bad of ['', '0', '0,00', '-5', 'abc', '1,234']) assert.equal(thresholdFromForm(bad).ok, false, bad);
});

test('missão de divergência: etapas, linhas e proveniência não presumem CDI nem estimam impacto', async () => {
  const copy = await import('../../../lib/finance/economic-mission-copy.mjs');
  const mission = { kind: 'payment_divergence_review', origin: { event: 'payment_divergence' }, proposed_at: '2026-12-16T10:00:00Z',
    plan: { facts: { as_of: '2026-12-15', confirmed_count: 3, material_count: 2 },
      materiality: { threshold_amount: '1000.00', threshold_source: 'Política de tesouraria', currency: 'BRL' }, proposal: { alternative: 'internal_review_task' } } };
  assert.equal(copy.isDivergenceMission(mission), true);
  assert.equal(copy.isDivergenceMission({ kind: 'debt_service_review' }), false);
  const rows = Object.fromEntries(copy.divergenceMissionRows(mission));
  assert.equal(rows['Diferenças confirmadas'], '3');
  assert.equal(rows['Diferenças acima do limite'], '2');
  assert.match(rows['Natureza da leitura'], /Não é apuração de cobrança, inadimplência nem economia/);
  // Operação em outra moeda: o valor aparece na moeda dela, escrito como nas outras telas.
  const limit = (currency) => copy.divergenceMissionRows({ ...mission, plan: { ...mission.plan, materiality: { ...mission.plan.materiality, currency } } }).find(([k]) => k === 'Limite de materialidade')[1];
  assert.deepEqual([limit('BRL'), limit(undefined), limit('USD')].map((text) => text.split(' por ')[0]), ['R$ 1.000,00', 'R$ 1.000,00', 'US$ 1.000,00']);
  const followUp = { ok: true, as_of: '2026-12-15', new_investigation: { suggested: false }, items: [{ operation: 'Financiamento em dólar', month: '2026-11', status: 'enlarged', currency: 'USD', original_difference: '1500.50', current_difference: '-1800.00' }] };
  assert.match(copy.divergenceFollowUpView(followUp).items[0].detail, /original US\$ 1\.500,50, atual -US\$ 1\.800,00/);
  assert.equal(Object.fromEntries(copy.divergenceMissionRows({ kind: 'payment_divergence_review', plan: {} }))['Diferenças confirmadas'], 'Não informado');
  const stepRow = copy.investigationProvenance({ tool: 'get_payment_divergences', step_seq: 2 }).find(([k]) => k === 'Etapa de origem');
  assert.match(stepRow[1], /divergências entre pagamentos registrados e cronograma declarado/);
  assert.doesNotMatch(stepRow[1], /CDI/);
  const labels = copy.investigationProvenance({ tool: 'get_payment_divergences', step_seq: 2, reproduced: true }).map(([k]) => k);
  assert.ok(!labels.includes('Metodologias') && !labels.includes('Cobertura da etapa') && labels.includes('Reprodução no servidor'));
  assert.match(copy.proposeReasonText('mixed_currency_materiality'), /nada foi convertido/);
  assert.match(copy.closedReasonText('investigation_changed'), /Nada foi executado/);
});

test('histórico de observações: texto das mudanças sem identificadores, primeira observação como base', () => {
  const view = followUpHistoryView([
    { seq: 2, observed_at: '2026-12-16T10:00:00Z', review_status: 'new_investigation_suggested', recorded_by: 'u1',
      changes: [{ kind: 'state', field: 'records', from: 'unchanged', to: 'changed' }, { kind: 'item', operation: 'Equipamentos', month: '2026-03', from: 'persistent', to: 'enlarged' }, { kind: 'x' }] },
    { seq: 1, observed_at: '2026-12-15T10:00:00Z', review_status: 'no_observed_change', recorded_by: 'u1', changes: [] }
  ], { who: () => 'Ana', formatDateTime: (v) => `em ${v.slice(0, 10)}` });
  assert.equal(view.length, 2);
  assert.deepEqual(view[0].changes, ['Registros de pagamentos e cronograma: iguais aos da investigação → alterados', 'Equipamentos · mar/2026: Divergência persistente → Divergência ampliada']);
  assert.equal(view[0].detail, 'Nova investigação sugerida · registrada por Ana');
  assert.equal(view[1].first, true);
  assert.equal(followUpHistoryView(null), null);
  assert.deepEqual(followUpHistoryView([]), []);
});

test('histórico: homônimas ficam distintas na tela sem mostrar a referência; identidade indeterminada é dita', () => {
  const view = followUpHistoryView([{ seq: 2, observed_at: '2026-06-30T12:00:00Z', review_status: 'review_candidate', recorded_by: 'u1', changes: [
    { kind: 'item', operation: 'Capital de giro', operation_ref: 'op_zzz', currency: 'BRL', month: '2026-01', from: 'persistent', to: 'enlarged' },
    { kind: 'item', operation: 'Capital de giro', operation_ref: 'op_aaa', currency: 'BRL', month: '2026-01', from: 'persistent', to: 'reduced' },
    { kind: 'state', field: 'operation_identity', from: null, to: 'indeterminate' }] }]);
  const lines = view[0].changes;
  assert.ok(lines[0].includes('operação B') && lines[1].includes('operação A'), lines.join(' | '));
  assert.ok(lines[2].startsWith('Identidade das operações'));
  assert.ok(!lines.join(' ').includes('op_'), 'a referência opaca não aparece na tela');
});

// ARA-58 (validação da Demo hospedada): a origem da missão mostrava o identificador técnico da metodologia e outro
// nome de objetivo que a página de Investigações. Mesmo vocabulário nas duas telas, sem código na tela.
test('origem da missão: metodologia pelo nome legível e objetivo com o mesmo nome das investigações', async () => {
  const { OBJECTIVE_LABEL } = await import('../../../lib/finance/economic-investigation-copy.mjs');
  const copy = await import('../../../lib/finance/economic-mission-copy.mjs');
  const rows = Object.fromEntries(copy.investigationProvenance({ tool: 'calculate_cdi_impact', step_seq: 1, args: { shock_pp: '2' }, objective_kind: 'debt_service',
    version: 2, premises_version: 1, reproduced: true, methodologies: ['economic-impact-read-v1', 'economic-impact-read-v1', 'metodologia-desconhecida-v9'] }));
  assert.equal(rows.Objetivo, OBJECTIVE_LABEL.debt_service);
  assert.equal(rows.Metodologias, 'Leitura econômica integrada; Metodologia registrada');
  assert.doesNotMatch(rows.Metodologias, /-v\d/);
});
