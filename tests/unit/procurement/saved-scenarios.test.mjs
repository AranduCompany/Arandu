import test from 'node:test';
import assert from 'node:assert/strict';
import { combinedCalls } from '../../../lib/finance/economic-combined-scenario.mjs';
import { compareSaved, describeSaved, formFrom, latestScenarioSteps, suggestedTitle } from '../../../lib/finance/saved-scenarios.mjs';

const investigation = (extra = {}) => ({ id: 'a', title: 'Alta dos juros', state: 'open', as_of: '2026-12-23', updated_at: '2026-12-23T12:00:00Z', ...extra });
const step = (tool, args, data, extra = {}) => ({ seq: 1, tool, args, status: 'ok', executed_at: '2026-12-23T12:00:00Z', result: { data }, ...extra });

const rates = ({ base = '1000.00', delta = '50.00', label = 'Aperto', shock = '2' } = {}) => step('compare_multifactor_scenarios',
  { scenarios: [{ label: 'Base', shock_pp: '0' }, { label, shock_pp: shock }] },
  { channels: { cdi: true, ipca: false }, aggregation: null, channel_values: [
    { label: 'Base', cdi_service: base, ipca_service: null, cdi_delta: '0.00', ipca_delta: null },
    { label, cdi_service: String(Number(base) + Number(delta)), ipca_service: null, cdi_delta: delta, ipca_delta: null }] });
const fx = ({ label = 'Aperto', rate = '6' } = {}) => step('compare_fx_scenarios', { scenarios: [{ label, rate }] },
  { scenarios: [{ label: 'Base', balance_translation: { brl: '500.00', delta_vs_base_brl: '0.00' }, principal_cash_translation: null },
    { label, balance_translation: { brl: '560.00', delta_vs_base_brl: '60.00' }, principal_cash_translation: null }] }, { seq: 2 });
const ebitda = ({ shocks = [-10], declared = '100.00' } = {}) => step('compare_covenant_ebitda',
  { covenant_title: 'Alavancagem', form: 'denominator_over_ebitda', ebitda_brl: 100, denominator_brl: 300, shocks_pct: shocks },
  { covenant: { title: 'Alavancagem', operator: 'le', threshold: '3.5' }, premises: { ebitda: declared, denominator: '300.00' }, base: { ratio: '3.0000', headroom: '0.5', status: 'within_threshold' },
    scenarios: shocks.map((s) => ({ shock_pct: String(s), ratio: '3.3333', headroom: '0.1', status: 'within_threshold' })) }, { seq: 3 });

test('nome sugerido diz as hipóteses, não o tipo do formulário', () => {
  assert.equal(suggestedTitle('combined', [rates(), fx()]), 'CDI +2 p.p., Dólar a R$ 6');
  assert.equal(suggestedTitle('combined', [ebitda({ shocks: [-10, 5] })]), 'EBITDA −10% ou EBITDA +5%');
  assert.equal(suggestedTitle('combined', [{ tool: 'compare_cdi_scenarios', args: { scenarios: [{ label: 'CDI -1 p.p.', shock_pp: '-1' }, { label: 'CDI +0,5 p.p.', shock_pp: '0.5' }] } }]), 'CDI -1 p.p. ou CDI +0,5 p.p.');
  const long = Array.from({ length: 4 }, (_, i) => ({ label: `Nome ${i}`, ipca_annual_pct: `${i}.1234`, baseline: 'trailing_12m' }));
  assert.ok(suggestedTitle('ipca', [{ tool: 'compare_ipca_scenarios', args: { scenarios: long } }]).length <= 120);
});

test('lista: hipóteses por alternativa, última execução de cada cálculo e o que ficou sem resultado', () => {
  const old = rates({ shock: '1' });
  const redone = { ...rates({ shock: '3' }), seq: 5 };
  const failed = { ...fx(), seq: 6, status: 'no_coverage' };
  const item = describeSaved(investigation(), [old, redone, failed, step('get_covenants', {}, {})]);
  assert.deepEqual(item.columns.map((c) => [c.label, c.assumptions]), [['Aperto', ['CDI +3 p.p.', 'Dólar a R$ 6']]]);
  assert.equal(item.kind, 'combined');
  assert.deepEqual(item.not_calculated, ['Câmbio']);
  assert.equal(latestScenarioSteps([redone, old])[0].seq, 5);
});

test('reabrir devolve ao formulário combinado as mesmas chamadas que foram guardadas', () => {
  const input = { base: { ipca_annual_pct: '4,5' }, alternatives: [{ label: 'Aperto', shock_pp: '2', ipca_annual_pct: '6', rate: '6,10' }, { label: 'Alívio', cdi_pct: '9,5' }] };
  const calls = combinedCalls(input).calls;
  const { kind, values, note } = formFrom(latestScenarioSteps(calls.map((call, i) => ({ ...call, seq: i + 1 }))));
  assert.equal(kind, 'combined');
  assert.equal(note, null);
  const again = { base: {}, alternatives: [{}, {}] };
  for (const [name, value] of Object.entries(values)) {
    const [group, a, b] = name.split('.');
    if (group === 'alternatives') again.alternatives[Number(a)][b] = value; else again[group][a] = value;
  }
  assert.deepEqual(combinedCalls(again).calls, calls);
});

test('reabrir não inventa em qual alternativa estava o EBITDA e recusa base que o formulário não representa', () => {
  assert.match(formFrom([rates(), ebitda()]).note, /EBITDA/);
  assert.equal(formFrom([ebitda({ shocks: [-10, -20] })]).note, null);
  const shifted = rates();
  shifted.args.scenarios[0].shock_pp = '1';
  assert.equal(formFrom([shifted]), null);
  assert.equal(formFrom([rates(), step('project_liquidity_position', {}, {})]), null);
  assert.deepEqual(formFrom([step('compare_refinancing_alternative', { current: { balance_brl: 100000.5, system: 'sac' }, alternative: { term_months: 24 } }, {})]).values,
    { 'current.balance_brl': '100.000,50', 'current.system': 'sac', 'alternative.term_months': '24' });
});

test('lado a lado: mesma base lê junto; cada linha copia o valor registrado', () => {
  const board = compareSaved([
    { investigation: investigation(), steps: [rates()] },
    { investigation: investigation({ id: 'b', title: 'Alívio' }), steps: [rates({ label: 'Queda', shock: '-1', delta: '-25.00' }), fx({ label: 'Queda' })] }]);
  const [service, balance] = board.rows;
  assert.equal(service.id, 'service_cdi');
  assert.equal(service.base_status, 'same');
  assert.deepEqual(service.cells.map((cells) => cells.map((cell) => cell.value)), [['50.00'], ['-25.00']]);
  assert.equal(service.bases[0].value, '1000.00');
  // Linha que só um cenário tem: o outro fica vazio, nunca zero.
  assert.equal(balance.base_status, 'single');
  assert.deepEqual(balance.cells, [[null], [{ kind: 'delta', value: '60.00' }]]);
});

test('base que mudou é dita, com o motivo, e nenhuma diferença entre cenários é devolvida', () => {
  const records = compareSaved([{ investigation: investigation(), steps: [rates()] }, { investigation: investigation({ id: 'b' }), steps: [rates({ base: '900.00' })] }]);
  assert.equal(records.rows[0].base_status, 'different_records');
  assert.deepEqual(records.rows[0].bases.map((base) => base.value), ['1000.00', '900.00']);
  const cutoff = compareSaved([{ investigation: investigation(), steps: [rates()] }, { investigation: investigation({ id: 'b', as_of: '2026-11-30' }), steps: [rates()] }]);
  assert.equal(cutoff.rows[0].base_status, 'different_cutoff');
  assert.ok(!JSON.stringify(cutoff).includes('difference'));
  // EBITDA declarado diferente é outra base, mesmo com o mesmo índice arredondado.
  const covenant = compareSaved([{ investigation: investigation(), steps: [ebitda()] }, { investigation: investigation({ id: 'b' }), steps: [ebitda({ declared: '101.00' })] }]);
  assert.equal(covenant.rows[0].base_status, 'different_records');
});

test('choques de CDI, liquidez e condições de crédito também entram no quadro; resultado omitido ou com erro fica fora', () => {
  const cdi = step('compare_cdi_scenarios', { scenarios: [{ label: 'Um', shock_pp: '1' }, { label: 'Dois', shock_pp: '2' }] },
    { evidence: { reference: { context: { baseline_installments: '1000.00' } }, alternatives: [{ label: 'Um', incremental_installments_brl: '10.00' }, { label: 'Dois', incremental_installments_brl: null }] } });
  const board = compareSaved([{ investigation: investigation(), steps: [cdi] }, { investigation: investigation({ id: 'b' }), steps: [rates()] }]);
  assert.equal(board.rows[0].base_status, 'same');
  assert.deepEqual(board.rows[0].cells[0].map((cell) => cell.value), ['10.00', null]);

  const position = (balance) => ({ lowest: { month: '2027-03', balance }, closing: '80.00' });
  const liquidity = step('project_liquidity_position', { horizon_months: 12, cash_brl: 100, cash_source: 'Saldo dos bancos', inflow_monthly_brl: 10, inflow_source: 'Orçamento', cdi_shock_pp: '2' },
    { horizon_months: 12, known_total: '40.00', months: [{}], position: position('60.00'), scenario: { position: position('55.00') } });
  const blocked = step('project_liquidity_position', {}, { horizon_months: 12, known_total: '40.00', months: [{}], position: { status: 'not_computable' }, scenario: null });
  const cash = compareSaved([{ investigation: investigation(), steps: [liquidity] }, { investigation: investigation({ id: 'b' }), steps: [blocked] }]);
  const lowest = cash.rows.find((row) => row.id === 'liquidity_lowest');
  assert.deepEqual(lowest.cells[0].map((cell) => [cell.value, cell.month]), [['60.00', '2027-03'], ['55.00', '2027-03']]);
  assert.equal(lowest.cells[1][0].value, null);
  assert.ok(cash.scenarios[1].columns[0].assumptions.includes('caixa não declarado'));

  const omitted = compareSaved([{ investigation: investigation(), steps: [step('compare_fx_scenarios', { scenarios: [] }, { omitted: 'size' })] }, { investigation: investigation({ id: 'b' }), steps: [{ ...rates(), status: 'error' }] }]);
  assert.deepEqual(omitted.rows, []);
});

test('alternativas de estrutura: hipóteses na lista, volta ao formulário e linhas por operação', () => {
  const args = { facility_id: 'f1', cdi_pct: '12', alternatives: [{ label: 'Alongar', term_months: 36, cost_brl: 0 }, { label: 'Prefixar', fixed_rate_pct_year: '14.5', cost_brl: 2500 }] };
  const figures = (n) => ({ next_12_months_brl: `${n}.00`, interest_and_cost_brl: `${n + 1}.00`, outlay_brl: `${n + 2}.00`, present_value_brl: null });
  const structure = (name = 'Giro', id = 'f1') => step('compare_debt_alternatives', args, { operation: { facility_id: id, name }, annual_di_pct: '12', discount_pct_year: null,
    current: { outstanding_brl: '1000.00', term_months: 24, system: 'price', ...figures(100) }, alternatives: [{ label: 'Alongar', ...figures(200) }, { label: 'Prefixar', ...figures(300) }] });
  const item = describeSaved(investigation({ title: 'Giro: 36 meses' }), [structure()]);
  assert.equal(item.kind_label, 'Alternativas de estrutura');
  assert.deepEqual(item.columns.map((column) => [column.label, column.assumptions.map((text) => text.replace(/\u00a0/g, ' '))]), [['Alongar', ['36 meses', 'sem custo']], ['Prefixar', ['14,5% a.a. prefixada', 'custo de R$ 2.500,00']]]);
  assert.deepEqual(item.base_assumptions, ['CDI a 12% a.a.']);
  assert.deepEqual([item.form.kind, item.form.values.facility_id, item.form.values.rows[1].rate_kind, item.form.values.rows[1].rate_value], ['alternatives', 'f1', 'fixed', '14,5']);
  const same = compareSaved([{ investigation: investigation(), steps: [structure()] }, { investigation: investigation({ id: 'b' }), steps: [structure()] }]);
  assert.deepEqual(same.rows.map((row) => [row.id, row.label, row.base_status, row.cells.flat().map((cell) => cell.value)]), [
    ['structure_next_12', 'Caixa em 12 meses', 'same', ['200.00', '300.00', '200.00', '300.00']], ['structure_interest', 'Juros e custo até o fim', 'same', ['201.00', '301.00', '201.00', '301.00']],
    ['structure_outlay', 'Total a pagar até o fim', 'same', ['202.00', '302.00', '202.00', '302.00']]], 'sem taxa de desconto não há linha de valor presente');
  const apart = compareSaved([{ investigation: investigation(), steps: [structure()] }, { investigation: investigation({ id: 'b' }), steps: [structure('Capex', 'f2')] }]);
  assert.deepEqual(apart.rows.filter((row) => row.id === 'structure_next_12').map((row) => [row.nature, row.base_status]), [['Giro. Pagamentos e o caixa de agora', 'single'], ['Capex. Pagamentos e o caixa de agora', 'single']]);
});

test('câmbio guardado sem a taxa oficial: mesma dívida em dólar é a mesma base; ao lado de um que leu a taxa, a linha avisa', () => {
  const unread = (label, brl, usd = '100.00') => step('compare_fx_scenarios', { scenarios: [{ label, rate: '6' }] }, { operations: [{ operation: 'Pré-pagamento', outstanding_usd: usd, horizon_principal_usd: null }],
    scenarios: [{ label: 'Base', kind: 'baseline_unavailable', balance_translation: null, principal_cash_translation: null }, { label, kind: 'absolute_rate', balance_translation: { brl, delta_vs_base_brl: null }, principal_cash_translation: null }] });
  const status = (a, b) => compareSaved([{ investigation: investigation(), steps: [a] }, { investigation: investigation({ id: 'b' }), steps: [b] }]).rows[0];
  const same = status(unread('Seis', '600.00'), unread('Sete', '700.00'));
  assert.equal(same.base_status, 'same');
  assert.deepEqual(same.cells.flat(), [{ kind: 'total', value: '600.00' }, { kind: 'total', value: '700.00' }]);
  assert.equal(status(unread('Seis', '600.00'), fx()).base_status, 'rate_unread');
  assert.equal(status(unread('Seis', '600.00'), unread('Sete', '1400.00', '200.00')).base_status, 'different_records');
});

test('covenant com todos os fatores: guardado leva o EBITDA para a coluna do seu cenário, volta ao formulário e entra na comparação', () => {
  const input = { alternatives: [{ label: 'Aperto', rate: '6', ebitda_pct: '-10' }, { label: 'Só dólar', shock_pct: '20' }],
    covenant: { covenant_title: 'Dívida líquida / EBITDA', form: 'denominator_over_ebitda', ebitda_brl: '100', denominator_brl: '300', denominator_months: '12' } };
  const [fxCall, ebitdaCall] = combinedCalls(input).calls;
  const move = (delta) => ({ balance_translation: { brl: '500.00', delta_vs_base_brl: delta, operations: 1, operations_without_value: 0 }, principal_cash_translation: null });
  const steps = (declared = '300.00') => [step(fxCall.tool, fxCall.args, { scenarios: [move('0.00'), move('60.00'), move('100.00')] }),
    step(ebitdaCall.tool, ebitdaCall.args, { covenant: { title: 'Dívida líquida / EBITDA', metric: null, operator: 'le', threshold: '3.5', group_level: false }, form: { name: 'denominator_over_ebitda' }, premises: { ebitda: '100.00', denominator: declared },
      base: { ratio: '3.0000', headroom: '-0.5', status: 'within_threshold' }, scenarios: [{ shock_pct: '-10', ratio: '3.3333', headroom: '-0.1', status: 'within_threshold' }] }, { seq: 2 })];
  const item = describeSaved(investigation(), steps());
  assert.deepEqual(item.columns.map((c) => [c.label, c.assumptions]), [['Aperto', ['Dólar a R$ 6', 'EBITDA −10%']], ['Só dólar', ['Dólar +20%']]]);
  assert.equal(item.form.note, null, 'o registro diz em qual alternativa está o EBITDA');
  const again = { alternatives: [{}, {}] };
  for (const [name, value] of Object.entries(item.form.values)) { const [group, a, b] = name.split('.'); if (group === 'alternatives') again.alternatives[Number(a)][b] = value; else (again[group] ??= {})[a] = value; }
  assert.deepEqual(combinedCalls(again).calls.map((call) => call.args), [fxCall.args, ebitdaCall.args]);
  const board = compareSaved([{ investigation: investigation(), steps: steps() }, { investigation: investigation({ id: 'b' }), steps: steps('301.00') }]);
  const all = board.rows.find((row) => row.id === 'covenant_all');
  assert.deepEqual([all.label, all.base_status, all.cells[0].map((cell) => [cell.value, cell.status])], ['Dívida líquida / EBITDA, com todos os fatores', 'different_records', [['4.0000', 'beyond'], ['4.0000', 'beyond']]]);
  assert.deepEqual([item.form.values['covenant.ebitda_brl'], item.form.values['covenant.denominator_brl']], ['100,00', '300,00'], 'valor em reais volta como se escreve');
  // Só o covenant guardado: volta ao formulário próprio, que não tem cenário nem período.
  assert.deepEqual(Object.keys(formFrom([steps()[1]]).values).sort(), ['covenant_title', 'denominator_brl', 'ebitda_brl', 'form', 'shocks_pct']);
  // Cenários com outros nomes não se misturam.
  const other = steps(); other[0] = { ...other[0], args: { scenarios: [{ label: 'Outro', rate: '6' }, { label: 'Só dólar', shock_pct: '20' }] } };
  assert.ok(!compareSaved([{ investigation: investigation(), steps: other }]).rows.some((row) => row.id === 'covenant_all'));
});
