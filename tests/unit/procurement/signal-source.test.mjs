import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceHref, signalSubject, signalAction, OPPORTUNITY_TYPES, presentOpportunityPage, presentOpportunityDetail } from '../../../lib/finance/opportunity-presenter.mjs';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CONTRACT = id(1), PERIOD = id(2), PLAN = id(3), FACILITY = id(4), PROVIDER = id(5), CLAUSE = id(6);
const signal = (extra) => ({ id: id(9), status: 'open', opportunity_type: 'covenant_due', possible_action: 'review_contract', source_object_type: 'contract', source_object_id: CONTRACT, discriminator: PERIOD, provider_id: PROVIDER,
  current_facts: { period_id: PERIOD, obligation_id: CLAUSE }, facts_snapshot: { period_id: PERIOD, obligation_id: CLAUSE }, rule_version: 1, rule_snapshot: { parameters: { lead_days: 30 } }, deadline: '2026-12-30', opened_at: '2026-12-23T10:00:00Z', last_seen_at: '2026-12-23T10:00:00Z', ...extra });
const names = { contracts: { [CONTRACT]: 'Conta garantida' }, obligations: { [CLAUSE]: 'Dívida líquida / EBITDA' }, providers: { [PROVIDER]: 'Banco Exemplo' } };

test('o sinal abre o registro que cita, não a lista', () => {
  assert.equal(sourceHref(signal()), `/finance/covenants.html?id=${PERIOD}`);
  assert.equal(sourceHref(signal({ opportunity_type: 'performance_review_due', current_facts: { period_id: PERIOD } })), `/finance/performance.html?id=${PERIOD}`);
  assert.equal(sourceHref(signal({ opportunity_type: 'implementation_blocked', current_facts: { contract_id: CONTRACT, implementation_id: PLAN } })), `/finance/implementations.html?id=${PLAN}`);
  assert.equal(sourceHref(signal({ opportunity_type: 'contract_renewal', current_facts: {} })), `/finance/contracts.html?abrir=contrato#contract-${CONTRACT}`);
  assert.equal(sourceHref(signal({ source_object_type: 'contract_milestone', source_object_id: id(7), current_facts: { contract_id: CONTRACT } })), `/finance/contracts.html?abrir=contrato#contract-${CONTRACT}`);
  assert.equal(sourceHref(signal({ source_object_type: 'facility', source_object_id: FACILITY, current_facts: {} })), `/finance/portfolio.html#facility-${FACILITY}`);
  assert.equal(sourceHref(signal({ source_object_type: 'provider', source_object_id: PROVIDER, current_facts: {} })), `/finance/providers.html?provider_id=${PROVIDER}`);
  assert.equal(sourceHref(signal({ source_object_type: 'contract', source_object_id: 'javascript:x', current_facts: {} })), '/finance/contracts.html');
  assert.equal(sourceHref({ source_object_type: 'desconhecido' }), null);
});

test('o sinal diz a que se refere; sem nome lido, não inventa', () => {
  assert.equal(signalSubject(signal(), names), 'Dívida líquida / EBITDA · Banco Exemplo');
  assert.equal(signalSubject(signal({ opportunity_type: 'contract_renewal', current_facts: { title: null } }), names), 'Conta garantida · Banco Exemplo');
  assert.equal(signalSubject(signal({ source_object_type: 'provider', source_object_id: PROVIDER, current_facts: {} }), { providers: names.providers }), 'Banco Exemplo');
  assert.equal(signalSubject(signal({ current_facts: { title: 'Capital de giro — Banco Exemplo' } }), names), 'Capital de giro — Banco Exemplo');
  assert.equal(signalSubject(signal(), {}), null);
});

test('lista e detalhe sem código interno', () => {
  const page = presentOpportunityPage({ rows: [signal()], summary: [], next: null, rules: [], today: '2026-12-23', names });
  assert.equal(page.rows[0].note, 'Dívida líquida / EBITDA · Banco Exemplo');
  const detail = presentOpportunityDetail({ opportunity: signal(), names, events: [{ created_at: '2026-12-23T10:00:00Z', event_type: 'opened' }] });
  const text = JSON.stringify([detail.title, detail.lines, detail.fields, detail.sections]);
  assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null|opened/);
  assert.match(text, /Abrir o período|Dívida líquida \/ EBITDA · Banco Exemplo/);
  assert.equal(detail.links[0].text, 'Abrir o período do covenant');
});

test('sinal ativo leva à ação no registro que cita; encerrado ou sem registro, não', () => {
  assert.deepEqual(signalAction(signal()), { label: 'Registrar os dados', href: `/finance/covenants.html?id=${PERIOD}` });
  assert.deepEqual(signalAction(signal({ opportunity_type: 'contract_renewal', current_facts: {} })), { label: 'Decidir a renovação', href: `/finance/contracts.html?abrir=contrato#contract-${CONTRACT}` });
  for (const status of ['acknowledged', 'under_review']) assert.ok(signalAction(signal({ status })));
  for (const status of ['actioned', 'dismissed', 'expired']) assert.equal(signalAction(signal({ status })), null);
  assert.equal(signalAction(signal({ source_object_type: 'desconhecido', source_object_id: null, current_facts: {}, opportunity_type: 'covenant_due' })), null);
  // Tipo novo sem verbo ficaria só com "Detalhe" sem ninguém perceber.
  for (const type of Object.keys(OPPORTUNITY_TYPES)) assert.ok(signalAction(signal({ opportunity_type: type })), type);
});

test('a linha traz quem responde pelo registro mais próximo do fato; sem leitura, fica sem nome', () => {
  const page = (row, owners) => presentOpportunityPage({ rows: [row], summary: [], next: null, rules: [], today: '2026-12-23', names: { ...names, plans: { [PLAN]: 'Migração da adquirência' }, owners } }).rows[0];
  assert.equal(page(signal(), { [CLAUSE]: 'juliana', [CONTRACT]: 'rafael' }).owner_id, 'juliana');
  assert.equal(page(signal({ opportunity_type: 'contract_renewal', current_facts: {} }), { [CONTRACT]: 'rafael' }).owner_id, 'rafael');
  const plan = page(signal({ opportunity_type: 'implementation_blocked', current_facts: { contract_id: CONTRACT, implementation_id: PLAN } }), { [CONTRACT]: 'rafael' });
  assert.equal(plan.note, 'Migração da adquirência · Banco Exemplo');
  // O dono do contrato não responde por um plano que a pessoa não consegue ler.
  assert.equal(plan.owner_id, null);
});
