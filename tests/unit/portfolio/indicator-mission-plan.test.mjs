import test from 'node:test';
import assert from 'node:assert/strict';
import { impactTransmission } from '../../../lib/finance/impact-transmission.mjs';
import { planIndicatorMission, transmissionFingerprint } from '../../../lib/finance/indicator-mission-plan.mjs';
import { missionOutcome } from '../../../lib/finance/economic-mission-outcome.mjs';
import { confidenceText, indicatorFactRows, investigationProvenance } from '../../../lib/finance/economic-mission-copy.mjs';
import { missionEstimate, missionIndicator } from '../../../lib/finance/mission-state.mjs';
import { missionTrail } from '../../../lib/finance/resolution-trail.mjs';

// ARA-43: missão nascida de um acontecimento. Valores conferidos à mão.
const ORG = '10000000-0000-4000-8000-000000000001', ENT = '10000000-0000-4000-8000-000000000002', AS_OF = '2026-12-24';
const row = (over = {}) => ({ facility_id: 'f1', name: 'Empréstimo em dólar', contract_id: 'c1', currency: 'USD', outstanding: '500000.00', balance_as_of: '2026-12-01', evidence: { basis: 'contract', contract_version: 2 }, ...over });
const event = (over = {}) => ({ id: 'fx:2026-12', kind: 'fx', nature: 'fact', state: 'changed', before: { date: '2026-11-23', value: '5.0000' }, after: { date: '2026-12-23', value: '5.5000' }, change: { unit: 'pct', value: '10.00' },
  source: { name: 'Banco Central do Brasil', series: 1, page: 'https://dadosabertos.bcb.gov.br' }, read_at: '2026-12-24T11:00:00.000Z', first_read: { at: '2026-12-24T11:00:00.000Z', exact: true },
  exposure: { direct: [row()], related: [], undetermined: [], unsupported: [], active: 3 },
  impact: { status: 'calculated', reason: null, methodology: 'fx-translation-v1', hypothesis: 'fx_constant', stock: { delta: '250000.00', operations: 1 }, flow: { delta: '40000.00', operations: 1, horizon_months: 12 },
    operations: [{ facility_id: 'f1', stock: '250000.00', flow: '40000.00', reason: null, dues: [{ due_on: '2027-03-15', delta: '15000.00' }, { due_on: '2027-09-15', delta: '25000.00' }] }] }, ...over });
const chain = (over) => impactTransmission({ event: event(over), covenants: [] });
const plan = (over = {}, more = {}) => planIndicatorMission({ transmission: chain(over), organizationId: ORG, entityId: ENT, asOf: AS_OF, thresholdAmount: '30000.00', thresholdSource: 'Política de tesouraria, item 3', ...more });
const noFlow = { impact: { ...event().impact, flow: null, operations: [{ facility_id: 'f1', stock: '250000.00', flow: null, reason: 'schedule_unavailable' }] } };

test('dólar: plano no mesmo contrato da missão de juros, com uma única ação interna', () => {
  const made = plan();
  assert.equal(made.ok, true);
  assert.deepEqual([made.plan.methodology, made.plan.kind, made.plan.action.type], ['economic-mission-plan-v1', 'debt_service_review', 'create_internal_review_task']);
  assert.equal(made.plan.problem.statement, 'Dólar de R$ 5,0000 para R$ 5,5000. A diferença estimada é de R$ 40.000,00 nas parcelas dos próximos 12 meses.');
  assert.deepEqual([made.plan.estimates.delta_installments, made.plan.estimates.delta_balance, made.plan.estimates.measured_in], ['40000.00', '250000.00', 'installments']);
  assert.equal(made.plan.action.task_title, 'Revisar dívida em dólar: diferença estimada de R$ 40.000,00 (corte 24/12/2026)');
  assert.equal(made.plan.confidence, 'moderate');
  assert.equal(made.plan.alternatives[0].key, 'no_action');
  assert.equal(made.plan.alternatives.filter((a) => a.executable).length, 1);
  assert.equal(JSON.stringify(made.plan).includes('290'), false, 'parcelas e saldo nunca se somam');
  assert.ok(made.plan.missing_information.includes('Impacto de caixa não calculado.'));
  assert.ok(JSON.stringify(made.plan).length < 32000);
});

test('materialidade: parcelas primeiro; sem parcela, saldo; nunca a soma', () => {
  assert.equal(plan({}, { thresholdAmount: '40000.00' }).ok, true, 'igual ao limite é material');
  assert.deepEqual(plan({}, { thresholdAmount: '40000.01' }), { ok: false, reason: 'below_materiality', detail: { estimated_delta: '40000.00', measured_in: 'installments', threshold_amount: '40000.01' } });
  const balance = plan(noFlow, { thresholdAmount: '250000.00' });
  assert.equal(balance.plan.estimates.measured_in, 'balance');
  assert.equal(balance.plan.materiality.estimated_magnitude, '250000.00');
  assert.match(balance.plan.problem.statement, /R\$ 250\.000,00 no saldo convertido a reais/);
  assert.match(balance.plan.missing_information[0], /cronograma de principal incompleto/);
  assert.deepEqual(missionEstimate({ plan: balance.plan }), { value: '250000.00', label: 'Diferença no saldo em reais', where: 'no saldo em reais', horizon_months: null });
});

test('queda também é material pelo tamanho e diz a direção', () => {
  const made = plan({ impact: { ...event().impact, flow: { delta: '-40000.00', operations: 1, horizon_months: 12 }, stock: { delta: '-250000.00', operations: 1 } } });
  assert.equal(made.plan.problem.direction, 'decrease');
  assert.match(made.plan.objective, /redução material estimada das parcelas/);
  assert.equal(made.plan.materiality.estimated_magnitude, '40000.00');
});

test('sem valor calculado não há missão: Selic, sem mudança, leitura velha e limite inválido', () => {
  const none = (over) => plan(over).reason;
  assert.equal(none({ kind: 'selic', impact: { status: 'not_calculated', reason: 'selic_not_cdi', operations: [] } }), 'insufficient_data');
  assert.equal(none({ kind: 'selic' }), 'insufficient_data', 'nem um valor indevido abre missão de Selic');
  assert.equal(none({ state: 'steady' }), 'insufficient_data');
  assert.equal(none({ state: 'stale' }), 'insufficient_data');
  assert.equal(none({ impact: { status: 'not_calculated', reason: 'no_operation_calculated', operations: [] } }), 'insufficient_data');
  for (const bad of [{ thresholdAmount: '0.00' }, { thresholdAmount: '10' }, { thresholdAmount: null }, { thresholdSource: 'x' }, { thresholdSource: null }]) assert.equal(plan({}, bad).reason, 'materiality_invalid');
  assert.equal(plan({}, { entityId: null }).reason, 'reading_unavailable_or_out_of_scope');
});

test('vínculo só no cadastro ou operação fora do cálculo baixa a confiança e aparece como lacuna', () => {
  const direct = [row(), row({ facility_id: 'f2', name: 'Segunda', contract_id: null, outstanding: null, evidence: { basis: 'registry', contract_version: null } })];
  const made = plan({ exposure: { ...event().exposure, direct }, impact: { ...event().impact, operations: [...event().impact.operations, { facility_id: 'f2', stock: null, flow: null, reason: 'balance_missing' }] } });
  assert.equal(made.plan.confidence, 'low');
  assert.deepEqual(made.plan.facts.exposures, { eligible: 1, incomplete: 1, excluded: 0 });
  assert.deepEqual(made.plan.facts.operations[1].installments_delta, null, 'fora do cálculo não vira zero');
  assert.ok(made.plan.missing_information.some((text) => text.startsWith('Segunda: sem contrato vinculado')));
  assert.match(confidenceText('low', 'indicator'), /só aparece no cadastro/);
});

test('impressão digital: muda com cotação, saldo e contrato; não muda com nova coleta nem com medição de covenant', () => {
  const print = (t) => transmissionFingerprint(t, { organizationId: ORG, entityId: ENT, asOf: AS_OF });
  const base = print(chain());
  assert.equal(base, plan().fingerprint);
  assert.equal(print(chain({ read_at: '2026-12-24T18:00:00.000Z', first_read: { at: '2026-12-20T00:00:00.000Z', exact: false } })), base);
  assert.equal(print(impactTransmission({ event: event(), covenants: [{ obligation_id: 'o', title: 'x', contract_id: 'c1', operator: '≤', threshold: '3', unit: 'ratio', attention: 'ok', last_measurement: { value: '2.5', period_end: '2026-09-30' }, next: {} }] })), base);
  const others = [chain({ after: { date: '2026-12-24', value: '5.5000' } }), chain({ after: { date: '2026-12-23', value: '5.5100' } }), chain({ exposure: { ...event().exposure, direct: [row({ outstanding: '499999.99' })] } }),
    chain({ exposure: { ...event().exposure, direct: [row({ evidence: { basis: 'contract', contract_version: 3 } })] } })];
  assert.equal(new Set([base, ...others.map(print)]).size, 5);
  assert.notEqual(transmissionFingerprint(chain(), { organizationId: ORG, entityId: ENT, asOf: '2026-12-25' }), base);
});

const mission = (over = {}) => ({ id: 'm1', kind: 'debt_service_review', state: 'completed', as_of: AS_OF, plan: plan().plan, evidence: { task_id: 't1' }, task_id: 't1', proposed_by: 'a', decided_by: 'b', decided_at: '2026-10-01T12:00:00Z', closed_at: '2026-10-01T13:00:00Z',
  origin: { event: 'indicator_change', indicator: 'fx', event_id: 'fx:2026-12', investigation: { id: 'i1', title: 'Dólar', tool: 'trace_economic_impact', args: { indicator: 'fx' }, step_seq: 1, version: 2, premises_version: 1, reproduced: true } }, ...over });

test('a tela lê a origem certa: dólar não vira choque no CDI', () => {
  assert.deepEqual([missionIndicator(mission()), missionIndicator({ kind: 'debt_service_review', origin: { event: 'cdi_shock_scenario' } }), missionIndicator({ kind: 'payment_divergence_review' })], ['fx', 'cdi', null]);
  const facts = Object.fromEntries(indicatorFactRows(mission(), { money: (v) => `R$ ${v}` }));
  assert.equal(facts['Empréstimo em dólar'], 'R$ 40000.00 nas parcelas; R$ 250000.00 no saldo');
  assert.equal(facts['Operações'], '1 no cálculo');
  assert.equal(indicatorFactRows({ origin: { event: 'cdi_shock_scenario' } }), null);
  const from = Object.fromEntries(investigationProvenance(mission().origin.investigation));
  assert.equal(from['Etapa de origem'], 'Etapa 1: caminho do dólar até a dívida');
  assert.match(from['Natureza da origem'], /publicado pelo Banco Central/);
  const trail = missionTrail({ mission: mission(), viewer: { role: 'viewer' } });
  assert.match(trail.steps.find((s) => s.key === 'impact').text, /nas parcelas em 12 meses, estimado/);
  assert.match(trail.steps.find((s) => s.key === 'context').text, /Dólar de/);
});

test('resultado: dólar não é medido por juros pagos; IPCA usa a carteira de IPCA', () => {
  const today = '2026-12-24';
  const fx = missionOutcome({ mission: mission(), task: { status: 'done' }, notes: 0, payments: [], facilities: [], today });
  assert.equal(fx.observed.status, 'not_measured');
  assert.match(fx.observed.reasons.join(' '), /não mostram o efeito da cotação/);
  assert.doesNotMatch(JSON.stringify(fx), /CDI/);
  const paid = (paid_on, interest_amount) => ({ facility_id: 'f1', paid_on, currency: 'BRL', interest_amount, entry_kind: 'payment', verification_status: 'verified' });
  const ipca = missionOutcome({ mission: mission({ origin: { event: 'indicator_change', indicator: 'ipca' } }), task: { status: 'done' }, notes: 0, payments: [paid('2026-09-01', '100.00'), paid('2026-11-01', '130.00')], facilities: ['f1'], today });
  assert.deepEqual([ipca.observed.status, ipca.observed.scope, ipca.observed.delta], ['measured', 'entity_ipca_portfolio', '30.00']);
  assert.match(ipca.observed.text, /operações IPCA/);
  assert.equal(ipca.attribution.status, 'not_established');
});
