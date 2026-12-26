// Estrutura alternativa dentro do plano de caixa (ARA-51): o mesmo motor da comparação e do plano, sem rede nem banco.
import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { liquidityPlan, planArgs } from '../../../lib/finance/liquidity-plan.mjs';
import { describeSaved, suggestedTitle } from '../../../lib/finance/saved-scenarios.mjs';
import { sameSchedule, structureFrom, structurePlans, structureReading, validStructureStudy } from '../../../lib/finance/structure-cash.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const FAC_IPCA = '00000000-0000-4000-8000-0000000000f9', CONTRACT_IPCA = '00000000-0000-4000-8000-0000000000c9';
const TERMS = { ...h.PREMISES, startDate: TODAY, termMonths: 24 };
const DECLARED = { premises: { [h.FAC_CDI]: TERMS, [h.FAC_CDI2]: TERMS } };
const CASH = { horizon_months: 12, cash_brl: 1500000, cash_source: 'Saldo consolidado dos bancos', inflow_monthly_brl: 200000, inflow_source: 'Orçamento aprovado de 2027', outflow_source: 'Tesouraria conferiu a lista' };
const catalog = (texts) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext({ premises: Object.fromEntries(Object.entries(DECLARED.premises).filter(([id]) => state.facilities.some((f) => f.id === id))) }), userTexts: texts });
const run = (input, texts = [JSON.stringify(input)]) => catalog(texts).project_liquidity_position.execute(input);
const compare = (input) => catalog([JSON.stringify(input)]).compare_debt_alternatives.execute(input);
const cents = (text) => { const negative = text.startsWith('-'), value = BigInt(text.replace('-', '').replace('.', '')); return negative ? -value : value; };
const monthDay = (offset, day) => { const d = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + offset); return `${d.toISOString().slice(0, 7)}-${day}`; };
const onlyCdi = () => { h.reset(); state.facilities = state.facilities.filter((f) => f.id !== h.FAC_PRE); };
function withIpca() {
  onlyCdi();
  state.facilities.push({ id: FAC_IPCA, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT_IPCA, provider_id: h.PROVIDER_A, kind: 'debenture', currency: 'BRL', indexer: 'ipca', spread_pct_year: '6.0000', approved_limit: '1500000.00',
    starts_on: monthDay(-14, '10'), maturity_on: monthDay(22, '10'), amortization: 'sac', status: 'active', name: 'Debênture IPCA', created_at: '2026-01-02T10:00:00Z', updated_at: '2026-01-02T10:00:00Z' });
  state.versions.push({ contract_id: CONTRACT_IPCA, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z',
    terms: { indexer: 'ipca', spread_pct_year: 6, ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'floor_zero', amortization: 'sac', currency: 'BRL', payment_schedule: 'Mensal; sem carência; pagamento: no fim do período' } });
  state.balances.push({ facility_id: FAC_IPCA, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T00:00:01Z`, outstanding_amount: '1200000.00' });
}
function withFixed() {
  h.reset();
  Object.assign(state.facilities.find((row) => row.id === h.FAC_PRE), { rate_pct_year: '15.0000', amortization: 'sac', starts_on: '2025-01-15', schedule_version: 1 });
  state.repayments = Array.from({ length: 10 }, (_, i) => ({ facility_id: h.FAC_PRE, organization_id: ORG, schedule_version: 1, due_on: monthDay(i + 1, '15'), principal_amount: '50000.00', recorded_at: '2026-10-01T09:00:00Z' }));
  state.balances.push({ facility_id: h.FAC_PRE, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T00:00:01Z`, outstanding_amount: '500000.00' });
}

/** Confere cada mês do plano com a comparação: saldo de hoje, menos o que a alternativa paga a mais até ali. */
function reconcile(data, comparison, index) {
  const row = data.structure.alternatives[index], other = comparison.alternatives[index];
  assert.equal(row.upfront, other.upfront_brl);
  let moved = cents(other.upfront_brl);
  for (const [i, month] of data.months.entries()) {
    for (const paid of comparison.monthly.filter((item) => item.on > TODAY && item.on.slice(0, 7) === month.month)) moved += cents(paid.alternatives[index]) - cents(paid.current);
    assert.equal(cents(row.months[i].balance), cents(month.balance) - moved, `${row.label} em ${month.month}`);
  }
  const last = data.months.at(-1).month, sum = (pick, after) => comparison.monthly.filter((item) => item.on > TODAY && (item.on.slice(0, 7) > last) === after).reduce((total, item) => total + cents(pick(item)), 0n);
  assert.deepEqual([cents(row.payments_in_period), cents(row.payments_after_period)], [sum((item) => item.alternatives[index], false), sum((item) => item.alternatives[index], true)]);
  assert.equal(cents(data.structure.current.payments_after_period), sum((item) => item.current, true));
}

test('operação em CDI: cada mês do plano muda exatamente o que a comparação mostra, e o que vence depois fica dito', async () => {
  onlyCdi();
  const alternatives = [{ label: 'Alongar', term_months: 48, cost_brl: 5000 }, { label: 'Amortizar', prepayment_brl: 700000, cost_brl: 0 }];
  const result = await run({ ...CASH, restructure: { facility_id: h.FAC_CDI, alternatives } });
  assert.equal(result.error, undefined, JSON.stringify(result.data));
  const { data: comparison } = await compare({ facility_id: h.FAC_CDI, alternatives });
  for (const index of [0, 1]) reconcile(result.data, comparison, index);
  assert.deepEqual(result.data.months, (await run(CASH)).data.months, 'a dívida de hoje não muda com o estudo');
  const { alternatives: [longer], current } = result.data.structure;
  assert.ok(cents(longer.payments_in_period) < cents(current.payments_in_period) && cents(longer.payments_after_period) > cents(current.payments_after_period));
  assert.equal(result.data.structure.alternatives[1].upfront, '700000.00');
  assert.equal(state.writes, 0);
});

test('operação em IPCA e prefixada: a mesma conferência, com o índice e a contagem de dias do plano', async () => {
  withIpca();
  const longer = [{ label: 'Alongar', term_months: 48, cost_brl: 0 }, { label: 'Prefixar', fixed_rate_pct_year: '11', cost_brl: 1500 }];
  const ipca = await run({ ...CASH, restructure: { facility_id: FAC_IPCA, alternatives: longer } });
  assert.equal(ipca.error, undefined, JSON.stringify(ipca.data));
  const inIpca = (await compare({ facility_id: FAC_IPCA, alternatives: longer })).data;
  for (const index of [0, 1]) reconcile(ipca.data, inIpca, index);
  withFixed();
  const fixed = [{ label: 'Alongar', term_months: 24, cost_brl: 0 }, { label: 'Quitar', prepayment_brl: 500000, cost_brl: 0 }];
  const asked = { ...CASH, restructure: { facility_id: h.FAC_PRE, alternatives: fixed } };
  const missing = await run(asked);
  assert.deepEqual([missing.error, missing.data.reason], ['structure_not_applied', 'basis_required']);
  const pre = await run({ ...asked, fixed_rate_basis: 'business_252' });
  assert.equal(pre.error, undefined, JSON.stringify(pre.data));
  const comparison = (await compare({ facility_id: h.FAC_PRE, fixed_rate_basis: 'business_252', alternatives: fixed })).data;
  for (const index of [0, 1]) reconcile(pre.data, comparison, index);
  assert.deepEqual([pre.data.structure.alternatives[1].payments_in_period, pre.data.structure.alternatives[1].payments_after_period], ['0.00', '0.00'], 'quitada não paga mais nada');
});

test('com estresse, cada estrutura é refeita na mesma taxa; a que virou prefixada não sente o choque nas parcelas dela', async () => {
  onlyCdi();
  const alternatives = [{ label: 'Alongar', term_months: 48, cost_brl: 0 }, { label: 'Prefixar', fixed_rate_pct_year: '14.5', cost_brl: 0 }];
  const result = await run({ ...CASH, cdi_shock_pp: '3', inflow_drop_pct: 10, restructure: { facility_id: h.FAC_CDI, alternatives } });
  assert.equal(result.error, undefined, JSON.stringify(result.data));
  const { data } = result, drop = (view, moved) => cents(view.closing) - cents(moved.closing);
  const today = drop(data.position, data.scenario.position), [longer, fixed] = data.structure.alternatives.map((row) => drop(row.position, row.stressed.position));
  assert.ok(fixed < longer && fixed < today, `${fixed} ${longer} ${today}`);
  // Sem a operação estudada, o choque pesa o mesmo: a prefixada sente só o das outras operações e o da entrada.
  onlyCdi();
  state.facilities = state.facilities.filter((f) => f.id !== h.FAC_CDI);
  const others = (await run({ ...CASH, cdi_shock_pp: '3', inflow_drop_pct: 10 })).data;
  assert.equal(fixed, drop(others.position, others.scenario.position));
});

test('recusas: condição que a pessoa não escreveu, alternativa sem mudança, operação alheia e mistura com outros estudos', async () => {
  onlyCdi();
  const one = (extra, id = h.FAC_CDI) => ({ ...CASH, restructure: { facility_id: id, alternatives: [{ label: 'A', cost_brl: 0, ...extra }] } });
  const input = one({ term_months: 48 });
  assert.equal((await run(input, [JSON.stringify(CASH)])).error, 'assumption_not_declared');
  const same = await run(one({ term_months: 24 }));
  assert.deepEqual([same.error, same.data.reason], ['structure_not_applied', 'alternative_without_change']);
  assert.match(same.data.message, /“A”: não muda nada/);
  assert.equal((await run(one({ term_months: 48 }, '00000000-0000-4000-8000-00000000dead'))).data.reason, 'operation_not_found');
  const { validate } = catalog([]).project_liquidity_position;
  if (validate) {
    assert.ok(validate(input));
    assert.ok(!validate({ ...input, line_loss: { month: TODAY.slice(0, 7), institutions: ['Banco A'] } }));
  }
  assert.ok(!validStructureStudy({ facility_id: h.FAC_CDI, alternatives: [{ label: 'A', term_months: 48 }] }), 'o custo é obrigatório, inclusive zero');
  assert.ok(!validStructureStudy({ facility_id: h.FAC_CDI, alternatives: [{ label: 'A', cost_brl: 0 }], hedge: 1 }));
});

test('se a estrutura de hoje não for a do plano, a troca é recusada em vez de mostrar a diferença dos cálculos', () => {
  const flows = [{ due_on: '2027-01-10', principal: 900n, interest: 100n }, { due_on: '2027-02-10', principal: 900n, interest: 50n }], rows = [{ on: '2027-01-10', payment: 1000, principal: 900, interest: 100 }, { on: '2027-02-10', payment: 950, principal: 900, interest: 50 }];
  assert.ok(sameSchedule(rows, flows, '2026-12-26'));
  assert.ok(sameSchedule([{ on: '2026-12-10', payment: 10, principal: 10, interest: 0 }, ...rows], flows, '2026-12-26'), 'parcela até o corte fica fora nos dois lados');
  assert.ok(!sameSchedule(rows.slice(1), flows, '2026-12-26'));
  assert.ok(!sameSchedule([rows[0], { ...rows[1], payment: 951, interest: 51 }], flows, '2026-12-26'));
  const refused = structurePlans({ facility_id: 'x', operation: 'x', asOf: '2026-12-26', study: { schedules: [rows.slice(1)], alternatives: [], current: {} }, part: { channel: 'cdi', flows }, project: () => assert.fail('não calcula') });
  assert.deepEqual(refused, { ok: false, reason: 'structure_not_reconciled' });
});

test('leitura: diz se o mês apertado se resolve, o que ainda falta e o que passa a vencer depois', async () => {
  onlyCdi();
  const alternatives = [{ label: 'Alongar', term_months: 60, cost_brl: 0 }, { label: 'Amortizar', prepayment_brl: 1000000, cost_brl: 0 }];
  // Entrada menor que o serviço: hoje o caixa acaba no período; amortizar antes piora.
  const tight = { ...CASH, cash_brl: 400000, inflow_monthly_brl: 125000, restructure: { facility_id: h.FAC_CDI, alternatives } };
  const plan = liquidityPlan((await run(tight)).data);
  assert.ok(plan.base.first_negative_month, JSON.stringify(plan.base));
  const [longer, prepaid] = structureReading(plan);
  assert.match(longer, /^Com “Alongar”, o saldo deixa de ficar abaixo de zero até [a-z]{3}\/\d{4}: o menor saldo é R\$\s[\d.,]+, em .*Depois de .* a operação ainda paga R\$\s[\d.,]+; hoje, R\$\s[\d.,]+\.$/);
  assert.match(prepaid, /^Com “Amortizar”, o saldo ainda fica abaixo de zero: no pior mês, .*, faltam R\$\s[\d.,]+\. Hoje faltam R\$\s[\d.,]+ em /);
  assert.equal(plan.months[0].restructured.length, 2);
  assert.doesNotMatch(JSON.stringify([longer, prepaid]), /melhor|recomend|economia/i);
  const roomy = liquidityPlan((await run({ ...tight, cash_brl: 5000000 })).data);
  assert.match(structureReading(roomy)[0], /^Com “Alongar”, o menor saldo é .* Hoje é /);
  // Caixa de hoje cobre tudo, mas não a amortização de agora: a mudança é que cria o aperto.
  const caused = liquidityPlan((await run({ ...tight, cash_brl: 900000, inflow_monthly_brl: 190000 })).data);
  assert.equal(caused.base.first_negative_month, null);
  assert.match(structureReading(caused)[1], /passa a ficar abaixo de zero em .*, o que não acontece com a estrutura de hoje/);
  assert.deepEqual(structureReading(liquidityPlan((await run({ restructure: tight.restructure })).data)), [], 'sem saldo não há frase');
});

test('blocos do agente: linhas e série de cada estrutura, o que muda e o limite da leitura', async () => {
  onlyCdi();
  const result = await run({ ...CASH, restructure: { facility_id: h.FAC_CDI, alternatives: [{ label: 'Alongar', term_months: 48, cost_brl: 0 }] } });
  const summary = result.blocks.find((block) => block.title === 'Saldo de caixa sob as suas premissas');
  assert.ok(summary.rows.some((row) => row.scenario === 'Com Alongar'));
  assert.ok(result.blocks.find((block) => block.type === 'chart').series.some((series) => series.label === 'Com Alongar'));
  const table = result.blocks.find((block) => /outra forma de pagar$/.test(block.title ?? ''));
  assert.deepEqual(table.rows.map((row) => [row.label, row.changes]), [['Hoje', 'Como está registrada'], ['Alongar', 'Prazo de 48 meses']]);
  assert.ok(result.blocks.some((block) => /não é oferta nem recomendação/.test(block.text ?? '')));
  assert.doesNotMatch(JSON.stringify(result.blocks), /[0-9a-f]{8}-[0-9a-f]{4}|melhor|economia/i);
});

test('formulário e guardado: a estrutura vai, volta e aparece com o nome e as hipóteses; com propostas ou perda, avisa', async () => {
  const study = { facility_id: h.FAC_CDI, alternatives: [{ label: 'Alongar', term_months: 48, cost_brl: 1234.5 }, { label: 'Spread', spread_pct_year: '1.25', cost_brl: 0 }] };
  const values = { cash_brl: '1.500.000,00', cash_source: 'Saldo consolidado dos bancos', horizon_months: '12' };
  const { args } = planArgs(values, [], null, null, { ...study, operation: 'Capital de giro' });
  assert.deepEqual(args.restructure, study);
  assert.match(planArgs(values, [], null, { institutions: ['Banco A'], month: '2027-03' }, study).errors.join(' '), /Uma pergunta por vez/);
  onlyCdi();
  const saved = describeSaved({ id: 'i1', title: 't', state: 'concluded', as_of: TODAY }, [{ seq: 1, tool: 'project_liquidity_position', status: 'ok', args, executed_at: null }]);
  assert.deepEqual(structureFrom(saved.form.values), study);
  assert.equal(saved.form.values.cash_brl, '1.500.000,00');
  assert.deepEqual(saved.columns.map((column) => column.label), ['Taxas atuais', 'Com Alongar', 'Com Spread']);
  assert.deepEqual(saved.columns[1].assumptions.slice(0, 2), ['48 meses', 'custo de R$\u00a01.234,50']);
  assert.match(suggestedTitle('liquidity', [{ tool: 'project_liquidity_position', args }]), /^12 meses, estruturas “Alongar” ou “Spread”, caixa de/);
  assert.equal(structureFrom({ 'restructure.facility_id': h.FAC_CDI }), null);
});
