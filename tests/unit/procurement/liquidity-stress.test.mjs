import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { droppedInflow, inflowMargin, marginText, stressText, validInflowDrop } from '../../../lib/finance/liquidity-stress.mjs';
import { liquidityPlan, lossReading, missingTasks, planArgs } from '../../../lib/finance/liquidity-plan.mjs';
import { compareSaved, formFrom, suggestedTitle } from '../../../lib/finance/saved-scenarios.mjs';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { ownGaps } from '../../../lib/finance/group-level-debt.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Estresse do plano de caixa: queda das entradas, choque no CDI e a folga que sobra (ARA-51). Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const ALFA = 'Banco Sintético Alfa', RFQ = '00000000-0000-4000-8000-000000000a01', FROM_B = '00000000-0000-4000-8000-000000000b02';
const monthAt = (n) => { const d = new Date(`${TODAY}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 7); };
const TERMS = { ...h.PREMISES, startDate: `${TODAY.slice(0, 7)}-01` };
const CDI = { offered_amount: 2000000, index: 'cdi', index_spread: 3, term_months: 12, grace_months: 2, amortization: 'sac' };
const INPUT = { horizon_months: 12, cash_brl: 1500000, cash_source: 'Saldo consolidado dos bancos', inflow_monthly_brl: 400000, inflow_source: 'Orçamento aprovado de 2027', outflow_source: 'Tesouraria conferiu a lista' };
const tool = (texts) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext({ premises: { [h.FAC_CDI]: TERMS, [h.FAC_CDI2]: TERMS } }), userTexts: texts }).project_liquidity_position;
const run = (input, texts = [JSON.stringify(input)]) => tool(texts).execute(input);
const cents = (value) => { const v = BigInt(String(value).replace(/[-.]/g, '')); return String(value).startsWith('-') ? -v : v; };
function setup() {
  h.reset();
  state.facilities = state.facilities.filter((f) => f.id !== h.FAC_PRE);
  state.rfqs = [{ id: RFQ, title: 'Capital de giro 2027', status: 'comparing' }];
  state.proposals = [{ id: FROM_B, rfq_id: RFQ, provider_id: h.PROVIDER_B, status: 'submitted', current_version: 1 }];
  state.proposalVersions = [{ proposal_id: FROM_B, version: 1, terms: CDI }];
}
const path = (...balances) => balances.map((balance, i) => ({ month: `2027-0${i + 1}`, balance }));

test('folga: o mês que limita é o de menor saldo por entrada recebida, e o arredondamento nunca promete a mais', () => {
  // Menor saldo em fev (300), mas mai aguenta menos por mês: 500 ÷ 4 = 125.
  assert.deepEqual(inflowMargin({ path: path('900.00', '300.00', '700.00', '600.00', '500.00'), monthlyInflow: '1000.00' }), { state: 'room', monthly: '125.00', pct: 12.5, month: '2027-05' });
  assert.deepEqual(inflowMargin({ path: path('0.00', '10.00', '10.01'), monthlyInflow: '30.00' }), { state: 'room', monthly: '5.00', pct: 16.6, month: '2027-03' });
  assert.deepEqual(inflowMargin({ path: path('100.00', '100.00'), monthlyInflow: '50.00', floor: '100.00' }), { state: 'room', monthly: '0.00', pct: 0, month: '2027-02' });
  assert.deepEqual(inflowMargin({ path: path('900.00', '900.00'), monthlyInflow: '50.00' }), { state: 'covered' });
  assert.deepEqual(inflowMargin({ path: path('10.00', '5.00', '-10.01', '-12.00'), monthlyInflow: '50.00' }), { state: 'short', monthly: '5.01', month: '2027-03' });
  assert.deepEqual(inflowMargin({ path: path('90.00', '900.00'), monthlyInflow: '50.00', floor: '100.00' }), { state: 'before_inflow', month: '2027-01' });
  for (const input of [{ path: path('1.00', '1.00'), monthlyInflow: null }, { path: path('1.00', '1.00'), monthlyInflow: '0.00' }, { path: path('1.00'), monthlyInflow: '1.00' }, { path: null, monthlyInflow: '1.00' }]) assert.equal(inflowMargin(input), null, 'sem entrada não há folga a medir');
});

test('a folga calculada é o limite: usá-la inteira encosta no mínimo e um centavo a mais passa dele', async () => {
  setup();
  const input = { ...INPUT, minimum_cash_brl: 200000 };
  const { data } = await run(input), margin = data.position.inflow_margin;
  assert.equal(margin.state, 'room');
  const at = async (monthly) => (await run({ ...input, inflow_monthly_brl: Number(monthly) })).data.position;
  const left = cents('400000.00') - cents(margin.monthly);
  assert.equal((await at(`${left / 100n}.${String(left % 100n).padStart(2, '0')}`)).first_month_below_minimum, null);
  assert.equal((await at(`${(left - 1n) / 100n}.${String((left - 1n) % 100n).padStart(2, '0')}`)).first_month_below_minimum, margin.month);
});

test('queda das entradas: tira o mesmo valor de cada mês e não mexe na dívida nem nos recebimentos pontuais', async () => {
  setup();
  const input = { ...INPUT, events: [{ month: monthAt(2), label: 'Venda de ativo', inflow_brl: 90000 }] };
  const { data, error } = await run({ ...input, inflow_drop_pct: 12.5 });
  assert.equal(error, undefined);
  assert.deepEqual(data.months, (await run(input)).data.months, 'o plano sem estresse não muda');
  assert.deepEqual([data.scenario.cdi_shock_pp, data.scenario.inflow_drop_pct, data.scenario.position.monthly_inflow], [null, 12.5, '350000.00']);
  data.scenario.months.forEach((m, i) => { assert.equal(cents(data.months[i].balance) - cents(m.balance), BigInt(i) * 5000000n, m.month); assert.equal(m.known_total, data.months[i].known_total); });
  assert.equal(droppedInflow('0.05', 50), '0.03');
  assert.equal(droppedInflow('100.00', 100), '0.00');
});

test('os dois estresses juntos somam o efeito de cada um, no plano, na perda e na proposta no lugar', async () => {
  setup();
  const study = { ...INPUT, line_loss: { month: monthAt(3), institutions: [ALFA] }, funding: { proposal_ids: [FROM_B], received_on: `${monthAt(2)}-15` } };
  const cases = { rate: { cdi_shock_pp: '2' }, drop: { inflow_drop_pct: 20 }, both: { cdi_shock_pp: '2', inflow_drop_pct: 20 } }, seen = {};
  for (const [name, patch] of Object.entries(cases)) seen[name] = (await run({ ...study, ...patch })).data;
  const views = { plano: (d) => [d.position, d.scenario.position], perda: (d) => [d.line_loss.institutions[0].position, d.line_loss.institutions[0].stressed.position],
    proposta: (d) => [d.funding.proposals[0].position, d.funding.proposals[0].stressed.position], troca: (d) => [d.funding.proposals[0].with_loss.position, d.funding.proposals[0].with_loss.stressed.position] };
  for (const [name, pick] of Object.entries(views)) {
    const effect = (key) => { const [base, worse] = pick(seen[key]); return cents(worse.closing) - cents(base.closing); };
    assert.equal(effect('drop'), -8000000n * 11n, `${name}: 20% de 400 mil em 11 meses`);
    assert.ok(effect('rate') < 0n, name);
    assert.equal(effect('both'), effect('rate') + effect('drop'), name);
  }
  // Em CDI, a proposta também sente a taxa: o efeito nela é maior que o da dívida atual sozinha.
  const own = (key, pick) => { const [base, worse] = pick(seen[key]); return cents(worse.closing) - cents(base.closing); };
  assert.ok(own('rate', views.proposta) < own('rate', views.plano));
});

test('sem CDI para o choque, a queda das entradas não aparece sozinha com o nome dos dois', async () => {
  setup();
  state.facilities = state.facilities.map((f) => ({ ...f, indexer: 'pre' }));
  const result = await run({ ...INPUT, cdi_shock_pp: '2', inflow_drop_pct: 20 });
  assert.equal(result.data.scenario, null);
  assert.ok(result.coverage_gaps.some((gap) => /^choque no CDI não aplicado: .*; a queda das entradas também ficou fora, porque as duas valem juntas$/.test(gap)), result.coverage_gaps.join(' | '));
});

test('a queda precisa ser da pessoa, ter entrada mensal e caber em 100%', async () => {
  setup();
  assert.equal((await run({ ...INPUT, inflow_drop_pct: 20 }, [JSON.stringify(INPUT)])).error, 'assumption_not_declared');
  const valid = async (value) => (await tool([]).schema.validate(value)).success;
  assert.equal(await valid({ ...INPUT, inflow_drop_pct: 20 }), true);
  const { inflow_monthly_brl: _i, inflow_source: _s, ...without } = INPUT;
  assert.equal(await valid({ ...without, inflow_drop_pct: 20 }), false);
  for (const bad of [0, -5, 100.5, 0.001, '20', Number.NaN]) { assert.equal(validInflowDrop(bad), false); assert.equal(await valid({ ...INPUT, inflow_drop_pct: bad }), false); }
  assert.match(planArgs({ horizon_months: '12', inflow_drop_pct: '20' }).errors.join(' '), /informe também a entrada líquida por mês/);
  assert.match(planArgs({ horizon_months: '12', inflow_monthly_brl: '400.000', inflow_source: INPUT.inflow_source, inflow_drop_pct: '120' }).errors.join(' '), /percentual de 0,01 a 100/);
});

test('textos: um nome para o estresse em toda parte, folga sem promessa e ida e volta do guardado', async () => {
  setup();
  assert.equal(stressText({ cdi_shock_pp: '2', inflow_drop_pct: 12.5 }), 'CDI +2 p.p. e entradas −12,5%');
  assert.equal(stressText({ cdi_shock_pp: '-1.5' }), 'CDI −1,5 p.p.');
  assert.equal(stressText({ cdi_shock_pp: '0', inflow_drop_pct: null }), '');
  assert.deepEqual(marginText({ state: 'room', monthly: '125000.00', pct: 31.2, month: '2027-03' }, '100.00'), { main: '31,2%', note: `até ${brl('125000.00')} por mês; limite em mar/2027` });
  assert.deepEqual(marginText({ state: 'short', monthly: '5.01', month: '2027-03' }), { main: `Faltam ${brl('5.01')}`, note: 'por mês para não ficar abaixo de zero; limite em mar/2027' });
  assert.equal(marginText({ state: 'covered' }).main, 'Toda a entrada');
  assert.match(marginText({ state: 'before_inflow', month: '2027-01' }, '1.00').note, /já está abaixo do mínimo em jan\/2027, antes das entradas/);
  const { args } = planArgs({ horizon_months: '12', cash_brl: '1.500.000', cash_source: INPUT.cash_source, inflow_monthly_brl: '400.000', inflow_source: INPUT.inflow_source, outflow_source: INPUT.outflow_source, cdi_shock_pp: '2', inflow_drop_pct: '20' });
  const result = await run(args), plan = liquidityPlan(result.data);
  assert.equal(plan.stressed.label, 'CDI +2 p.p. e entradas −20%');
  assert.deepEqual(plan.base.margin, result.data.position.inflow_margin);
  const table = result.blocks.find((b) => b.title === 'Saldo de caixa sob as suas premissas');
  assert.deepEqual(table.rows.map((r) => [r.scenario, r.margin === '—']), [['Taxas atuais', false], ['CDI +2 p.p. e entradas −20%', true]]);
  assert.match(result.sources[0].methodology, /inflow-margin-v1/);
  const step = { seq: 1, tool: 'project_liquidity_position', status: 'ok', args, executed_at: '2026-12-25T12:00:00Z', result: { data: result.data } };
  assert.deepEqual(planArgs(formFrom([step]).values).args, args);
  assert.deepEqual(compareSaved([{ investigation: { id: '1', title: 'P', as_of: TODAY, state: 'open' }, steps: [step] }]).scenarios[0].columns.map((c) => c.label), ['Taxas atuais', 'CDI +2 p.p. e entradas −20%']);
  // O nome sugerido separa o plano estressado do plano sem estresse, mesmo quando o resto é igual.
  assert.match(suggestedTitle('liquidity', [step]), /^12 meses, CDI \+2 p\.p\. e entradas −20%, caixa de /);
  assert.match(suggestedTitle('liquidity', [{ ...step, args: { ...args, cdi_shock_pp: undefined, inflow_drop_pct: undefined } }]), /^12 meses, caixa de /);
  // O que só acontece sob estresse entra na mesma frase; o que já acontece sem ele não se repete.
  const outcome = (lowest, extra = {}) => ({ lowest: { month: '2027-03', balance: lowest }, closing: lowest, first_negative_month: null, first_month_below_minimum: null, below_minimum: null, ...extra });
  const reading = (seen, moved) => lossReading({ base: outcome('900.00'), stressed: { label: 'entradas −20%' }, loss: { institutions: [{ institution: ALFA, outcome: seen, stressed: moved }] } })[0];
  const negative = outcome('-10.00', { first_negative_month: '2027-02' }), short = outcome('50.00', { below_minimum: '50.00', first_month_below_minimum: '2027-02' });
  assert.match(reading(outcome('500.00'), negative), /em mar\/2027\. Com entradas −20%, fica abaixo de zero em fev\/2027\.$/);
  assert.match(reading(outcome('500.00'), short), /Com entradas −20%, fica abaixo do mínimo em fev\/2027\.$/);
  assert.doesNotMatch(reading(short, short), /Com entradas/);
  assert.doesNotMatch(reading(negative, negative), /Com entradas/);
  // Guardado antes desta leitura não tem folga: a tela não inventa.
  const { inflow_margin: _m, ...older } = result.data.position;
  assert.equal(liquidityPlan({ ...result.data, position: older }).base.margin, null);
});

test('plano bloqueado: cronograma que não fecha com o saldo pede correção, não cadastro', async () => {
  setup();
  const only = { ...INPUT, minimum_cash_brl: 100000 }, PRE = 'Operação prefixada';
  h.reset();
  state.facilities = [{ ...state.facilities.find((f) => f.id === h.FAC_PRE), name: PRE, schedule_version: 1 }];
  state.repayments = [{ facility_id: h.FAC_PRE, schedule_version: 1, due_on: `${monthAt(2)}-15`, principal_amount: '900000.00' }];
  const { data, coverage_gaps: gaps } = await run(only), plan = liquidityPlan(data);
  assert.equal(plan.base, null, 'o saldo continua sem conta');
  assert.deepEqual(data.coverage.not_covered_detail, [{ facility_id: h.FAC_PRE, operation: PRE, reason_text: 'as parcelas declaradas somam mais que o saldo' }]);
  assert.ok(gaps.includes(`${PRE}: as parcelas declaradas somam mais que o saldo`));
  const missing = plan.missing.flatMap((reason) => missingTasks(reason, plan.coverage));
  assert.ok(missing.includes(`corrigir o registro de ${PRE}: as parcelas declaradas somam mais que o saldo`), missing.join(' | '));
  // Sem cronograma nenhum, ou num plano guardado antes do motivo por operação, a tarefa é registrar.
  state.repayments = [];
  const absent = liquidityPlan((await run(only)).data);
  assert.ok(absent.missing.flatMap((reason) => missingTasks(reason, absent.coverage)).includes(`cronograma ou condições de ${PRE}`));
  const { not_covered_detail: _d, ...older } = data.coverage, stored = liquidityPlan({ ...data, coverage: older });
  assert.ok(stored.missing.flatMap((reason) => missingTasks(reason, stored.coverage)).includes(`cronograma ou condições de ${PRE}`));
  // Saldo anterior a uma parcela vencida: a tarefa é uma só para todas, e não é corrigir cadastro.
  const row = (operation, reason_text) => ({ facility_id: operation, operation, reason_text }), since = 'há parcelas vencidas depois do último saldo: atualize o saldo';
  const rows = [row('Giro A', since), row('Frota', null), row('Giro B', since), row('Dólar', 'as parcelas declaradas somam mais que o saldo')];
  assert.deepEqual(missingTasks('4 operação(ões) sem cronograma nem cálculo de serviço', { not_covered: rows.map((r) => r.operation), not_covered_detail: rows }),
    ['atualizar o saldo de Giro A, Giro B: há parcelas vencidas depois do último saldo', 'cronograma ou condições de Frota', 'corrigir o registro de Dólar: as parcelas declaradas somam mais que o saldo']);
});

test('plano de caixa: dívida no nível do grupo é dita, não entra na conta, e a leitura que falha não vira ausência', async () => {
  setup();
  const alone = await run(INPUT);
  assert.ok(!alone.coverage_gaps.some((gap) => /nível do grupo/.test(gap)));
  const id = '00000000-0000-4000-8000-0000000000f8';
  state.facilities.push({ ...state.facilities[0], id, name: 'Debênture da controladora', legal_entity_id: null, contract_id: null });
  state.balances.push({ facility_id: id, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T00:00:01Z`, outstanding_amount: '6000000.00' });
  const result = await run(INPUT);
  assert.ok(result.coverage_gaps.includes('1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: R$ 6.000.000,00 de saldo.'), JSON.stringify(result.coverage_gaps));
  assert.deepEqual([result.coverage, result.data], [alone.coverage, alone.data]);
  state.failTable = 'fin_facility_history';
  assert.ok((await run(INPUT)).coverage_gaps.includes('não foi possível verificar se há operação no nível do grupo ou nas unidades desta empresa'));
});

test('plano de caixa: dívida de uma unidade da empresa é dita pelo nome, com o saldo, e não entra na conta', async () => {
  setup();
  const alone = await run(INPUT), id = '00000000-0000-4000-8000-0000000000f8', unit = '00000000-0000-4000-8000-0000000000e8';
  state.entities.push({ id: unit, legal_name: 'Filial Campinas Ltda.', short_name: 'Campinas', parent_id: h.ENT });
  state.facilities.push({ ...state.facilities[0], id, name: 'Giro da filial', legal_entity_id: unit, contract_id: null });
  state.balances.push({ facility_id: id, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T00:00:01Z`, outstanding_amount: '750000.00' });
  const result = await run(INPUT), said = '1 operação em unidade desta empresa (Campinas) fica fora desta leitura: R$ 750.000,00 de saldo.';
  assert.ok(result.coverage_gaps.includes(said), JSON.stringify(result.coverage_gaps));
  assert.deepEqual([result.coverage, result.data], [alone.coverage, alone.data]);
  assert.deepEqual(ownGaps(result.coverage_gaps), ownGaps(alone.coverage_gaps), 'o aviso não deixa a conta da empresa parcial');
});
