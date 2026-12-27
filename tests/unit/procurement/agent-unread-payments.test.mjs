// Leitura que falha ou chega cortada não vira divergência nem "não há lançamento" (ARA-31, ARA-34). Registros SINTÉTICOS.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { declaredContext, economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const due = new Date(Date.parse(`${h.TODAY}T00:00:00Z`) - 40 * 86400000).toISOString().slice(0, 10);
const payment = (id, more = {}) => ({ id, facility_id: h.FAC_CDI, entry_kind: 'payment', competence: `${due.slice(0, 7)}-01`, paid_on: due, currency: 'BRL', principal_amount: '100000.00', interest_amount: '25000.00',
  monetary_correction_amount: null, fees_amount: null, charges_amount: null, verification_status: 'unverified', recorded_at: `${due}T12:00:00Z`, ...more });
beforeEach(() => {
  h.reset(); h.installFetch();
  h.state.payments.push(payment('p1'));
  h.state.repayments.push({ facility_id: h.FAC_CDI, schedule_version: 1, due_on: due, principal_amount: '100000.00', recorded_at: `${due}T10:00:00Z` });
});
const run = (name, input = {}) => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'Empresa', asOf: h.TODAY, declared: declaredContext(), userTexts: [] })[name].execute(input);
const said = (result) => [...result.blocks.filter((block) => block.type === 'callout').map((block) => block.text), ...result.coverage_gaps].join(' ');
const statuses = (result) => result.data.reconciliation.rows.map((row) => row.status);

test('com os dois lados lidos, a parcela paga confere', async () => {
  const result = await run('get_realized_payments', { months: 6 });
  assert.deepEqual([result.coverage, statuses(result)], ['recorded_payments', ['matched']]);
  assert.doesNotMatch(said(result), /não foi comparado|não puderam/);
});

test('pagamentos não lidos: nenhuma parcela sai como "sem pagamento" e nada é negado', async () => {
  h.state.failTable = 'fin_facility_payments';
  const paid = await run('get_realized_payments', { months: 6 });
  assert.deepEqual([paid.coverage, statuses(paid)], ['unavailable', []]);
  for (const result of [paid, await run('get_financial_performance', { months: 6 })]) {
    assert.match(said(result), /não puderam ser lidos agora.*pagamentos não lidos agora/);
    assert.doesNotMatch(said(result), /nenhum pagamento lançado/i);
  }
  const costs = await run('get_financial_costs');
  assert.deepEqual([costs.data.components.interest_paid.status, costs.data.components.monetary_correction_paid.status, costs.data.components.realized_payments.status], ['not_read', 'not_read', 'not_read']);
  assert.match(said(costs), /não puderam ser lidos agora/);
  assert.doesNotMatch(said(costs), /Sem lançamento de juros|juros pagos não registrados/);
});

test('cronograma não lido: o pago continua somado e não vira "principal sem parcela"', async () => {
  h.state.failTable = 'fin_facility_repayments';
  const result = await run('get_realized_payments', { months: 6 });
  assert.equal(result.data.by_currency[0].components.principal.total, '100000.00');
  assert.deepEqual(statuses(result), []);
  assert.match(said(result), /não foi comparado com o cronograma: o cronograma não pôde ser lido/);
});

test('fonte que corta a resposta: as páginas seguintes são lidas e a soma é a de todos os pagamentos', async () => {
  for (const n of [2, 3, 4, 5]) h.state.payments.push(payment(`p${n}`));
  const uncut = await run('get_realized_payments', { months: 6 });
  h.state.serverMaxRows = 3;
  const paged = await run('get_realized_payments', { months: 6 });
  assert.equal(paged.data.by_currency[0].entries, 5);
  assert.deepEqual([paged.coverage, paged.data.by_currency, statuses(paged)], [uncut.coverage, uncut.data.by_currency, statuses(uncut)]);
});

test('corte que as páginas não resolvem é reconhecido pelo total: sem conciliação e sem comparar janelas', async () => {
  Object.assign(h.state, { serverMaxRows: 3, pagesRefused: true });
  for (const n of [2, 3, 4, 5]) h.state.payments.push(payment(`p${n}`));
  const paid = await run('get_realized_payments', { months: 6 });
  assert.deepEqual([paid.coverage, paid.data.truncated, statuses(paid)], ['truncated_source', true, []]);
  assert.match(said(paid), /devolveu só parte dos lançamentos/);
  const trend = await run('get_financial_performance', { months: 6 });
  assert.deepEqual([trend.data.previous_window, trend.data.truncated], [null, true]);
  assert.match(said(trend), /janelas não comparadas/);
  assert.match(said(await run('get_financial_costs')), /pagamentos lidos em parte/);
});

test('plano combinado: canal só é negado quando os covenants foram lidos', async () => {
  h.state.facilities = h.state.facilities.filter((row) => row.id === h.FAC_PRE);
  h.state.obligations = [];
  const note = async () => (await run('plan_investigation', { goal: 'composite' })).data.steps.find((step) => step.tool === 'compare_composite_scenarios').note;
  assert.equal(await note(), 'Nenhum canal com exposição registrada.');
  h.state.failTable = 'fin_obligations';
  assert.equal(await note(), 'Covenants não lidos agora.');
});
