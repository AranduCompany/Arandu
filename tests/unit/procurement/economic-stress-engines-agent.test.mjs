import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Perfil de serviço da dívida no Economic Agent: principal declarado, cobertura parcial, corte histórico. Sintético; sem rede.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const msg = (text) => [{ role: 'user', content: text }];

async function ask(body, provider) {
  const text = JSON.stringify(body);
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}
const iso = (d) => d.toISOString().slice(0, 10);
const monthsAhead = (n) => { const d = new Date(`${TODAY}T00:00:00Z`); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))); };
const monthStart = (back) => new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1 - back, 1)).toISOString().slice(0, 10);
const back = monthStart(2);
const pay = (o) => ({ id: `${o.facility_id}-${o.competence}`, entry_kind: 'payment', verification_status: 'verified', currency: 'BRL', principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...o });
const tool = async (name, input, text = 'Analise.') => {
  let result;
  const r = await ask({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: msg(text) }, h.scriptedProvider([h.toolCall(name, input), (o) => { result = h.lastToolResult(o); return h.answer('Lido.'); }]));
  return { r, result };
};

test('divergências: confirmada, explicável e insuficiente; nunca acusa cobrança indevida', async () => {
  h.reset();
  state.repayments.push(
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthStart(3), principal_amount: '1000.00' },
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthStart(2), principal_amount: '1000.00' },
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthStart(1), principal_amount: '1000.00' });
  state.payments.push(
    pay({ facility_id: h.FAC_CDI, competence: monthStart(3), paid_on: monthStart(3), principal_amount: '900.00' }),
    pay({ facility_id: h.FAC_CDI, competence: monthStart(1), paid_on: monthStart(1), principal_amount: '1000.00' }));
  const { r, result } = await tool('get_payment_divergences', { months: 6 }, 'Há divergências entre o que pagamos e o cronograma?');
  assert.equal(result.data.counts.confirmed_difference, 1);
  assert.equal(result.data.counts.insufficient_data, 1);
  assert.equal(result.data.matched_months, 1);
  assert.ok(result.data.items.every((i) => !('facility_id' in i)));
  const text = JSON.stringify(r);
  assert.match(text, /Diferença confirmada/);
  assert.match(text, /não prova inadimplência/);
  assert.ok(!/cobrança indevida/.test(text.replace(/não é, por si, cobrança indevida/g, '')));
  assert.equal(state.writes, 0);
});

test('liquidez: compromissos de principal declarado, sem caixa nem déficit inventados', async () => {
  h.reset();
  state.facilities.forEach((f) => { f.schedule_version = 1; });
  state.balances.length = 0;
  state.balances.push({ facility_id: h.FAC_CDI, organization_id: ORG, as_of: back, recorded_at: `${back}T12:00:00Z`, outstanding_amount: '1000000.00' });
  state.repayments.push({ facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthsAhead(1), principal_amount: '250000.00' }, { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthsAhead(2), principal_amount: '750000.00' });
  const { r, result } = await tool('get_liquidity_commitments', { horizon_months: 6 }, 'Quais são nossos compromissos futuros?');
  const brl = result.data.by_currency.find((c) => c.currency === 'BRL');
  assert.equal(brl.known_total, '1000000.00');
  assert.equal(brl.peak_months[0].share_bps, 7500);
  assert.equal(brl.cash_position.status, 'not_computable');
  assert.equal(brl.credit_availability, 'not_assessed');
  assert.ok(result.coverage_gaps.some((g) => /caixa disponível não registrado/.test(g)));
  const text = JSON.stringify(r);
  assert.match(text, /não é disponibilidade de crédito/);
  assert.ok(!/déficit de/i.test(JSON.stringify(result.data.by_currency[0].cash_position)));
  assert.equal(state.writes, 0);
});

test('liquidez: corte histórico não é comprovável', async () => {
  h.reset();
  const past = '2026-01-10';
  let result;
  await ask({ organization_id: ORG, legal_entity_id: ENT, as_of: past, messages: msg('x') }, h.scriptedProvider([h.toolCall('get_liquidity_commitments', {}), (o) => { result = h.lastToolResult(o); return h.answer('ok'); }]));
  assert.equal(result.data.status, 'historical_cutoff_not_provable');
});

const cov = () => { state.obligations.push({ id: 'ob1', title: 'Cobertura de juros', kind: 'financial_covenant', status: 'active' }); state.covenants.push({ obligation_id: 'ob1', metric: 'interest_coverage', operator: 'ge', threshold: '1.5', unit: 'ratio', currency: null }); };

test('covenant × EBITDA: só com valores escritos pela pessoa', async () => {
  h.reset(); cov();
  const bad = await tool('compare_covenant_ebitda', { covenant_title: 'Cobertura de juros', form: 'ebitda_over_denominator', ebitda_brl: 3000000, denominator_brl: 1600000, shocks_pct: [-20] }, 'Veja o covenant de cobertura de juros sob queda do EBITDA.');
  assert.equal(bad.result.error, 'assumption_not_declared');
  assert.equal(bad.result.coverage, 'needs_user_input');
  const ok = await tool('compare_covenant_ebitda', { covenant_title: 'Cobertura de juros', form: 'ebitda_over_denominator', ebitda_brl: 3000000, denominator_brl: 1600000, shocks_pct: [-10, -25] }, 'Meu EBITDA é 3000000 e os juros são 1600000. E se cair 10 ou 25 por cento?');
  assert.equal(ok.result.data.base.ratio, '1.8750');
  const by = Object.fromEntries(ok.result.data.scenarios.map((s) => [s.shock_pct, s.status]));
  assert.equal(by['-10'], 'within_threshold');
  assert.equal(by['-25'], 'beyond_threshold');
  assert.equal(ok.result.data.break_even.change_from_declared_pct, '-20.00');
  assert.match(JSON.stringify(ok.r), /Não confirma conformidade/);
  assert.equal(state.writes, 0);
});

test('covenant × EBITDA: título inexistente não calcula', async () => {
  h.reset(); cov();
  const { result } = await tool('compare_covenant_ebitda', { covenant_title: 'Outro covenant', form: 'ebitda_over_denominator', ebitda_brl: 3000000, denominator_brl: 1600000, shocks_pct: [-10] }, 'EBITDA 3000000, juros 1600000, queda de 10.');
  assert.equal(result.error, 'covenant_not_found');
  assert.deepEqual(result.data.registered_titles, ['Cobertura de juros']);
});

test('briefing: custo pago, divergência e concentração só com registros, sem alerta inventado', async () => {
  const { buildBriefing } = await import('../../../lib/api/domains/finance-economic-agent.mjs');
  h.reset();
  state.facilities.forEach((f) => { f.schedule_version = 1; });
  state.balances.length = 0;
  state.balances.push({ facility_id: h.FAC_CDI, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T12:00:00Z`, outstanding_amount: '1000000.00' });
  const scope = { org: ORG, entity: ENT, asOf: TODAY, label: 'Sintética' };
  const empty = await buildBriefing('user-jwt', scope);
  assert.ok(!empty.facts.some((f) => ['paid_cost', 'payment_divergence'].includes(f.kind)), 'sem pagamento lançado não há fato de custo pago nem de divergência');
  state.repayments.push(
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthStart(1), principal_amount: '1000.00' },
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthsAhead(1), principal_amount: '250000.00' },
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthsAhead(2), principal_amount: '750000.00' });
  state.payments.push(pay({ facility_id: h.FAC_CDI, competence: monthStart(1), paid_on: monthStart(1), principal_amount: '900.00', interest_amount: '50.00' }));
  const b = await buildBriefing('user-jwt', scope);
  const byKind = Object.fromEntries(b.facts.map((f) => [f.kind, f]));
  assert.match(byKind.paid_cost.value, /50,00/);
  assert.match(byKind.paid_cost.detail, /Principal amortizado fica fora do custo/);
  assert.match(byKind.paid_cost.detail, /não são zero/);
  assert.match(byKind.payment_divergence.value, /1 diferença confirmada/);
  assert.deepEqual(byKind.payment_divergence.counts, { confirmed: 1, insufficient: 0, missing: 0 });
  assert.match(byKind.payment_divergence.detail, /não é, por si, cobrança indevida/);
  assert.match(byKind.commitment_concentration.detail, /não indica cobertura nem falta de caixa/);
  assert.doesNotMatch(byKind.commitment_concentration.value, /\d{4}-\d{2}/, 'mês por extenso, sem data ISO na tela');
  assert.ok(Object.values(byKind).every((f) => f.investigate.length > 10 && ['observed', 'declared'].includes(f.basis)));
  assert.equal(state.writes, 0);
});
