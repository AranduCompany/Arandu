import test from 'node:test';
import assert from 'node:assert/strict';
import { missionOutcome, comparisonWindows, NOT_MEASURED } from '../../../lib/finance/economic-mission-outcome.mjs';

const mission = { state: 'completed', evidence: { task_id: 't1' }, decided_at: '2026-09-01T12:00:00Z' };
const pay = (paid_on, interest_amount, extra = {}) => ({ paid_on, interest_amount, currency: 'BRL', facility_id: 'f1', entry_kind: 'payment', ...extra });

test('cinco conceitos são separados: tarefa concluída e registros não viram resultado econômico', () => {
  const r = missionOutcome({ mission, task: { status: 'done' }, notes: 2, payments: [], today: '2026-12-15' });
  assert.equal(r.operational.done, true);
  assert.equal(r.task.done, true);
  assert.match(r.declared.text, /declarações; não medem/);
  assert.equal(r.observed.status, 'not_measured');
  assert.equal(r.observed.text, NOT_MEASURED);
  assert.match(r.observed.reasons.join(' '), /ausência não é zero/);
  assert.equal(r.attribution.status, 'not_established');
});

test('missão não executada não tem resultado a acompanhar', () => {
  const r = missionOutcome({ mission: { state: 'proposed' }, payments: [pay('2026-08-01', '10.00')], today: '2026-12-15' });
  assert.equal(r.operational.done, false);
  assert.equal(r.observed.status, 'not_measured');
});

test('períodos iguais; período posterior curto não compara', () => {
  assert.deepEqual(comparisonWindows('2026-12-01', '2026-12-15'), { ok: false, reason: 'after_period_short', elapsed: 14 });
  const w = comparisonWindows('2026-09-01', '2026-12-15');
  assert.equal(w.days, 105);
  assert.equal(w.before.to, '2026-08-31'); assert.equal(w.after.from, '2026-09-01');
});

test('período posterior curto diz quantos dias passaram, no singular e no plural', () => {
  const reasons = (today) => missionOutcome({ mission: { ...mission, decided_at: '2026-12-01T10:00:00Z', closed_at: '2026-12-01T11:00:00Z' }, facilities: ['f1'], today, payments: [] }).observed.reasons.join(' ');
  assert.match(reasons('2026-12-02'), /Passou 1 dia desde a aprovação; a comparação exige ao menos 30\./);
  assert.match(reasons('2026-12-04'), /Passaram 3 dias desde a aprovação/);
});

test('medido: juros antes e depois com estorno; atribuição continua não comprovada', () => {
  const r = missionOutcome({ mission, task: { status: 'open' }, notes: 0, facilities: ['f1'], today: '2026-12-15', payments: [
    pay('2026-07-10', '1000.00'), pay('2026-08-10', '1000.00'), pay('2026-08-11', '100.00', { entry_kind: 'reversal' }),
    pay('2026-10-10', '800.50'), pay('2026-11-10', '800.50'), pay('2025-01-01', '99999.00')
  ] });
  assert.equal(r.observed.status, 'measured');
  assert.equal(r.observed.before.interest, '1900.00');
  assert.equal(r.observed.after.interest, '1601.00');
  assert.equal(r.observed.delta, '-299.00');
  assert.equal(r.attribution.status, 'not_established');
  assert.match(r.attribution.text, /não comprovado/);
  assert.ok(r.attribution.limits.includes('variação do CDI no período'));
});

test('valor de juros ausente é lacuna; moedas diferentes não somam', () => {
  const gap = missionOutcome({ mission, facilities: ['f1'], today: '2026-12-15', payments: [pay('2026-08-10', null), pay('2026-08-11', '10.00'), pay('2026-10-10', '10.00')] });
  assert.equal(gap.observed.status, 'not_measured'); assert.match(gap.observed.reasons.join(' '), /sem valor de juros/);
  const fx = missionOutcome({ mission, facilities: ['f1'], today: '2026-12-15', payments: [pay('2026-08-10', '10.00'), pay('2026-10-10', '10.00', { currency: 'USD' })] });
  assert.equal(fx.observed.status, 'not_measured'); assert.match(fx.observed.reasons.join(' '), /moedas diferentes/);
});

test('linhas da interface: medido mostra períodos e diferença; atribuição nunca afirmada', async () => {
  const { outcomeRows } = await import('../../../lib/finance/economic-mission-outcome.mjs');
  const r = missionOutcome({ mission, facilities: ['f1'], today: '2026-12-15', payments: [pay('2026-08-10', '1234.50'), pay('2026-10-10', '1000.00')] });
  const text = outcomeRows(r).map((row) => row.join(': ')).join('\n');
  assert.match(text, /R\$ 1\.234,50 de 19\/05\/2026 a 31\/08\/2026/);
  assert.match(text, /Diferença observada: -R\$ 234,50/);
  assert.match(text, /Benefício atribuível à missão: Benefício atribuível à missão não comprovado/);
  const none = outcomeRows(missionOutcome({ mission: { state: 'proposed' }, today: '2026-12-15' })).map((row) => row.join(': ')).join('\n');
  assert.match(none, /Resultado econômico observado: Resultado econômico não apurado\./);
  assert.deepEqual(outcomeRows(null), []);
});

test('leitura cortada no limite de operações ou de pagamentos não vira resultado medido', () => {
  const payments = [pay('2026-07-10', '1000.00'), pay('2026-10-10', '800.00')];
  const base = { mission, task: { status: 'done' }, notes: 1, facilities: ['f1'], today: '2026-12-15', payments };
  assert.equal(missionOutcome(base).observed.status, 'measured');
  for (const truncated of [{ facilities: true }, { payments: true }]) {
    const r = missionOutcome({ ...base, truncated });
    assert.equal(r.observed.status, 'not_measured');
    assert.match(r.observed.reasons.join(' '), /incompleta/);
    assert.equal(r.observed.delta, undefined);
    assert.equal(r.attribution.status, 'not_established');
  }
});

test('tarefa cancelada: sem intervenção concluída, resultado não medido', () => {
  const r = missionOutcome({ mission, task: { status: 'cancelled' }, notes: 0, facilities: ['f1'], today: '2026-12-15', payments: [pay('2026-07-10', '1000.00'), pay('2026-10-10', '800.00')] });
  assert.equal(r.task.text, 'Tarefa cancelada pela equipe.');
  assert.equal(r.observed.status, 'not_measured'); assert.match(r.observed.reasons.join(' '), /cancelada/);
});

test('pagamento ainda não verificado é declarado no resultado observado', async () => {
  const { outcomeRows } = await import('../../../lib/finance/economic-mission-outcome.mjs');
  const r = missionOutcome({ mission, task: { status: 'done' }, notes: 0, facilities: ['f1'], today: '2026-12-15',
    payments: [pay('2026-07-10', '1000.00', { verification_status: 'verified' }), pay('2026-10-10', '800.00', { verification_status: 'unverified' })] });
  assert.equal(r.observed.status, 'measured'); assert.equal(r.observed.unverified, 1);
  assert.match(outcomeRows(r).find(([k]) => k === 'Resultado econômico observado')[1], /1 pagamento\(s\) ainda não verificado/);
  assert.equal(r.attribution.status, 'not_established');
});

test('operação com pagamentos em só um período: carteira mudou, resultado não medido', () => {
  const r = missionOutcome({ mission, task: { status: 'done' }, notes: 0, facilities: ['f1', 'f2'], today: '2026-12-15', payments: [
    pay('2026-07-10', '1000.00', { facility_id: 'f1' }), pay('2026-10-10', '800.00', { facility_id: 'f1' }), pay('2026-10-12', '500.00', { facility_id: 'f2' })] });
  assert.equal(r.observed.status, 'not_measured'); assert.match(r.observed.reasons.join(' '), /1 operação\(ões\) com pagamentos em só um/);
});

test('execução muito depois da aprovação: períodos ancorados na aprovação não medem', () => {
  const late = { ...mission, closed_at: '2026-09-20T12:00:00Z' };
  const r = missionOutcome({ mission: late, task: { status: 'done' }, notes: 0, facilities: ['f1'], today: '2026-12-15', payments: [pay('2026-07-10', '1000.00'), pay('2026-10-10', '800.00')] });
  assert.equal(r.observed.status, 'not_measured'); assert.match(r.observed.reasons.join(' '), /Execução 19 dia/);
  const prompt = missionOutcome({ mission: { ...mission, closed_at: '2026-09-02T12:00:00Z' }, task: { status: 'done' }, notes: 0, facilities: ['f1'], today: '2026-12-15', payments: [pay('2026-07-10', '1000.00'), pay('2026-10-10', '800.00')] });
  assert.equal(prompt.observed.status, 'measured');
});

test('resultado medido identifica a carteira CDI consultada', async () => {
  const { outcomeRows } = await import('../../../lib/finance/economic-mission-outcome.mjs');
  const r = missionOutcome({ mission, task: { status: 'done' }, notes: 0, facilities: ['f1'], today: '2026-12-15', payments: [pay('2026-07-10', '1000.00'), pay('2026-10-10', '800.00')] });
  assert.equal(r.observed.scope, 'entity_cdi_portfolio');
  assert.match(outcomeRows(r).find(([k]) => k === 'Resultado econômico observado')[1], /carteira CDI consultada da entidade/);
});

test('operação sem pagamentos nos dois períodos impede medir a carteira inteira', () => {
  const result = missionOutcome({ mission, today: '2026-12-15', facilities: ['f1', 'f2'],
    payments: [pay('2026-07-10', '1000.00'), pay('2026-10-10', '800.00')] });
  assert.equal(result.observed.status, 'not_measured');
  assert.match(result.observed.reasons.join(' '), /operações sem pagamentos registrados/);
  assert.equal(result.review.status, 'insufficient_evidence');
});

test('mudança verificada é candidata a revisão e preserva a moeda sem atribuir benefício', async () => {
  const { outcomeRows } = await import('../../../lib/finance/economic-mission-outcome.mjs');
  const extra = { currency: 'USD', verification_status: 'verified' };
  const result = missionOutcome({ mission, today: '2026-12-15', facilities: ['f1'],
    payments: [pay('2026-07-10', '1000.00', extra), pay('2026-10-10', '1250.00', extra)] });
  assert.equal(result.observed.direction, 'increase');
  assert.equal(result.observed.delta, '250.00');
  assert.equal(result.review.status, 'review_candidate');
  assert.equal(result.attribution.status, 'not_established');
  const text = outcomeRows(result).flat().join(' ');
  assert.match(text, /Diferença observada: USD 250,00/);
  assert.doesNotMatch(text, /R\$/);
});

test('revisão de divergências não usa juros CDI como resultado nem atribui benefício', () => {
  const r = missionOutcome({ mission: { ...mission, kind: 'payment_divergence_review' }, task: { status: 'done' },
    notes: 1, facilities: ['f1'], today: '2026-12-15', payments: [pay('2026-08-01', '100.00'), pay('2026-10-01', '20.00')] });
  assert.equal(r.observed.status, 'not_measured');
  assert.equal(r.observed.component, 'divergências de principal');
  assert.equal(r.attribution.status, 'not_established');
  assert.match(r.review.text, /Reavalie a investigação/);
});
