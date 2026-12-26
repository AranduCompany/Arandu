import test from 'node:test';
import assert from 'node:assert/strict';
import { channelByHorizon, commonWindow, effectByHorizon, serviceByMonth } from '../../../lib/finance/multifactor-window.mjs';
import { covenantFactors, groupCovenantFactors, interestWindows } from '../../../lib/finance/covenant-scenario-factors.mjs';
import { combinedCalls, combinedShapeValid, combinedSummary, COMBINED_NOTE_COPY, COMBINED_ROW_COPY, covenantAllNature } from '../../../lib/finance/economic-combined-scenario.mjs';

const months = (values, from = '2027-01') => serviceByMonth(values.map((cents, i) => {
  const n = Number(from.slice(0, 4)) * 12 + Number(from.slice(5)) - 1 + i;
  return { month: `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}-15`, cents };
}));

test('janela comum: soma só meses dos dois canais e todos os vencimentos do mês', () => {
  assert.equal(serviceByMonth([{ month: '2027-01-05', cents: 10n }, { month: '2027-01-20', cents: 5n }]).get('2027-01'), 15n);
  const window = commonWindow({ cdi: [months([100n, 100n, 100n]), months([110n, 120n, 130n])], ipca: [months([50n, 50n], '2027-02'), months([55n, 57n], '2027-02')] });
  assert.deepEqual(window.months, ['2027-02', '2027-03']);
  assert.deepEqual([window.byScenario[0].cdi, window.byScenario[0].ipca], [0n, 0n]);
  assert.deepEqual([window.byScenario[1].cdi, window.byScenario[1].ipca], [50n, 12n]);
  assert.equal([...window.byScenario[1].monthly.values()].reduce((a, b) => a + b, 0n), 62n, 'mensal fecha com o total');
  assert.equal(commonWindow({ cdi: [months([1n])], ipca: [months([1n], '2028-01')] }), null);
});

test('efeito por horizonte acumula as mesmas diferenças e não repete prazo além do último vencimento', () => {
  const rows = channelByHorizon({ asOf: '2026-12-23', scenarios: [months(Array(10).fill(100n)), months(Array(10).fill(101n))] });
  assert.deepEqual(rows.map((r) => [r.horizon_months, r.through, r.deltas[1]]), [[3, '2027-03', 3n], [6, '2027-06', 6n], [null, '2027-10', 10n]]);
  assert.ok(rows.every((r) => r.deltas[0] === 0n));
  assert.deepEqual(effectByHorizon({ asOf: '2026-12-23', scenarios: [new Map()] }), []);
  // Primeiro vencimento depois do horizonte: a linha não aparece como zero.
  assert.deepEqual(channelByHorizon({ asOf: '2026-12-23', scenarios: [months([1n, 1n], '2027-08'), months([2n, 2n], '2027-08')] }).map((r) => r.horizon_months), [null]);
});

const COVENANT = { covenant_title: 'Dívida líquida / EBITDA', form: 'denominator_over_ebitda', ebitda_brl: '10.000.000,00', denominator_brl: '25000000' };

test('um pedido vira uma chamada por motor; fator que a alternativa não muda fica igual à base', () => {
  const plan = combinedCalls({ base: { ipca_annual_pct: '4,5' }, covenant: COVENANT, alternatives: [
    { label: 'Estresse', shock_pp: '+2', ipca_annual_pct: '7', rate: '6,20', ebitda_pct: '-15' }, { label: 'Só câmbio', shock_pct: '10' }, { label: ' ', shock_pp: '' }] });
  assert.deepEqual(plan.labels, ['Base', 'Estresse', 'Só câmbio']);
  assert.deepEqual(plan.calls.map((c) => c.tool), ['compare_multifactor_scenarios', 'compare_fx_scenarios', 'compare_covenant_ebitda']);
  assert.deepEqual(plan.calls[0].args.scenarios, [{ label: 'Base', shock_pp: '0', ipca_annual_pct: '4,5' }, { label: 'Estresse', shock_pp: '2', ipca_annual_pct: '7' }, { label: 'Só câmbio', shock_pp: '0', ipca_annual_pct: '4,5' }]);
  assert.deepEqual(plan.calls[1].args.scenarios, [{ label: 'Estresse', rate: '6,20' }, { label: 'Só câmbio', shock_pct: '10' }]);
  assert.deepEqual(plan.calls[2].args, { covenant_title: COVENANT.covenant_title, form: COVENANT.form, ebitda_brl: 10000000, denominator_brl: 25000000, shocks_pct: [-15], scenarios: [{ label: 'Estresse', ebitda_pct: -15 }, { label: 'Só câmbio', ebitda_pct: 0 }] });
  assert.deepEqual(plan.ebitda_shocks, [0, -15, 0]);
  assert.deepEqual(combinedCalls({ alternatives: [{ label: 'CDI 12', cdi_pct: '12' }] }).calls.map((c) => c.step), ['rates']);
});

test('hipótese incompleta ou fora da faixa vira texto claro, sem cálculo', () => {
  const errors = (input) => combinedCalls(input).errors?.join(' ') ?? '';
  assert.match(errors({ alternatives: [{ label: 'A' }] }), /ao menos uma alternativa/);
  assert.match(errors({ alternatives: [{ label: 'A', ipca_annual_pct: '7' }] }), /IPCA da base/);
  assert.match(errors({ base: { ipca_annual_pct: '4' }, alternatives: [{ label: 'A', shock_pp: '1' }] }), /IPCA de ao menos uma alternativa/);
  assert.match(errors({ alternatives: [{ label: 'A', ebitda_pct: '-10' }] }), /escolha o covenant/);
  assert.match(errors({ covenant: { form: 'x' }, alternatives: [{ label: 'A', shock_pp: '1' }] }), /Para levar o cenário ao covenant/);
  assert.match(errors({ base: { ipca_annual_pct: '4' }, covenant: COVENANT, alternatives: [{ label: 'A', ipca_annual_pct: '7' }] }), /variação do EBITDA, do CDI ou do dólar/);
  assert.match(errors({ covenant: { ...COVENANT, denominator_months: '5' }, alternatives: [{ label: 'A', shock_pp: '1' }] }), /escolha 3, 6 ou 12 meses/);
  assert.match(errors({ alternatives: [{ label: 'base', shock_pp: '1' }] }), /já está em uso/);
  assert.match(errors({ alternatives: [{ shock_pp: '1' }] }), /falta o nome/);
  assert.match(errors({ alternatives: [{ label: 'A', shock_pp: '1', cdi_pct: '12' }] }), /não os dois/);
  assert.match(errors({ alternatives: [{ label: 'A', rate: '60' }] }), /dólar: informe um número entre 1 e 20/);
  assert.match(errors({ alternatives: [{ label: 'A', shock_pp: 'dois' }] }), /choque no CDI/);
  assert.equal(combinedShapeValid({ alternatives: [{ label: 'A', hedge: '1' }] }), false);
  assert.equal(combinedShapeValid({ alternatives: Array(4).fill({ label: 'A' }) }), false);
  assert.equal(combinedShapeValid({ alternatives: [{ label: { a: 1 } }] }), false);
  assert.equal(combinedShapeValid(null), false);
});

test('quadro copia os motores: linha só existe com cálculo e naturezas não se somam', () => {
  const plan = { labels: ['Base', 'Alta'], ebitda_shocks: [0, -20] };
  const rates = { channels: { cdi: true, ipca: false }, aggregation: null, channel_values: [{ cdi_service: '100.00', cdi_delta: '0.00', ipca_delta: null }, { cdi_service: '112.00', cdi_delta: '12.00', ipca_delta: null }] };
  const fx = { scenarios: [{ balance_translation: { brl: '500.00', delta_vs_base_brl: '0.00' }, principal_cash_translation: null }, { balance_translation: { brl: '600.00', delta_vs_base_brl: '100.00' }, principal_cash_translation: null }] };
  const ebitda = { covenant: { title: 'Alavancagem', operator: 'le', threshold: '3' }, base: { ratio: '2.5000', headroom: '-0.5000', status: 'within_threshold' }, scenarios: [{ shock_pct: '-20', ratio: '3.1250', headroom: '0.1250', status: 'beyond_threshold' }] };
  const board = combinedSummary(plan, { rates, fx, ebitda });
  assert.deepEqual(board.rows.map((r) => r.id), ['service_cdi', 'fx_balance', 'covenant']);
  assert.deepEqual(board.notes, ['denominator_not_read'], 'o título não diz o que está no denominador');
  assert.deepEqual(board.rows[0].cells, [{ kind: 'base', value: '100.00' }, { kind: 'delta', value: '12.00' }]);
  assert.deepEqual(board.rows[2].cells.map((c) => [c.value, c.status]), [['2.5000', 'within'], ['3.1250', 'beyond']]);
  assert.ok(board.rows.every((r) => COMBINED_ROW_COPY[r.id]));
  assert.deepEqual(combinedSummary(plan, {}).rows, []);
});

test('quadro sem a taxa oficial do dólar: valor à taxa informada, nunca apresentado como variação', () => {
  const fx = { scenarios: [{ kind: 'baseline_unavailable', balance_translation: null, principal_cash_translation: null }, { kind: 'absolute_rate', balance_translation: { brl: '600.00', delta_vs_base_brl: null }, principal_cash_translation: null }] };
  const { rows } = combinedSummary({ labels: ['Base', 'Alta'], ebitda_shocks: null }, { fx });
  assert.deepEqual(rows, [{ id: 'fx_balance', unit: 'brl', cells: [{ kind: 'unread', value: null }, { kind: 'total', value: '600.00' }] }]);
});

// ---- Covenant com todos os fatores do cenário.
const D = (rows, extra = {}) => ({ scenarios: rows.map((delta, i) => ({ kind: i ? 'absolute_rate' : 'baseline', balance_translation: { brl: '0.00', delta_vs_base_brl: delta, operations: 1, operations_without_value: 0, ...extra }, principal_cash_translation: null })) });
const DEBT = { covenant: { title: 'Dívida líquida / EBITDA', metric: null, operator: 'le', threshold: '3', group_level: false }, form: { name: 'denominator_over_ebitda' }, premises: { ebitda: '10000000.00', denominator: '25000000.00' },
  base: { ratio: '2.5000', headroom: '-0.5000', status: 'within_threshold' }, scenarios: [{ shock_pct: '-15', ratio: '2.9412', headroom: '-0.0588', status: 'within_threshold' }] };
const COVER = { covenant: { title: 'Cobertura de juros', metric: 'EBITDA / Despesa financeira', operator: 'ge', threshold: '2', group_level: false }, form: { name: 'ebitda_over_denominator' }, premises: { ebitda: '1000000.00', denominator: '450000.00' },
  base: { ratio: '2.2222', headroom: '0.2222', status: 'within_threshold' }, scenarios: [] };
const CDI = (deltas, { incomplete = 0, single = 0, service = deltas } = {}) => ({ channels: { cdi: true, ipca: false }, channel_values: service.map((cdi_delta) => ({ cdi_service: '1.00', cdi_delta, ipca_delta: null })),
  cdi_interest: { incomplete, windows: [3, 6, 12].map((months) => ({ months, through: '2027-12-25', at_maturity: single, deltas: months === 12 ? deltas : deltas.map(() => '0.00') })) } });
const cellsOf = (result) => result.cells.map((cell) => [cell.value, cell.denominator, cell.status]);

test('dívida ÷ EBITDA: o dólar do cenário soma à dívida declarada e pode passar um limite que o EBITDA sozinho não passa', () => {
  const plan = { labels: ['Base', 'Estresse'], ebitda_shocks: [0, -15] };
  const { rows, notes } = combinedSummary(plan, { ebitda: DEBT, fx: D(['0.00', '1000000.00']), rates: { channels: { cdi: true, ipca: true }, channel_values: [{}, {}] } });
  const [alone, all] = ['covenant', 'covenant_all'].map((id) => rows.find((row) => row.id === id));
  assert.deepEqual([alone.cells[1].value, alone.cells[1].status], ['2.9412', 'within']);
  assert.deepEqual(cellsOf(all), [['2.5000', '25000000.00', 'within'], ['3.0588', '26000000.00', 'beyond']]);
  assert.deepEqual([all.left_out, notes], [['cdi', 'ipca'], undefined]);
  assert.match(covenantAllNature(all), /Supõe que a dívida declarada inclui essas operações; não entra na conta: CDI e inflação$/);
  // Câmbio pedido e não calculado: o índice parado não passa por resultado do cenário.
  const failed = combinedSummary({ labels: ['Base', 'Dólar'], ebitda_shocks: [0, 0], calls: [{ step: 'fx' }, { step: 'ebitda' }] }, { ebitda: DEBT });
  assert.deepEqual([failed.rows.map((row) => row.id), failed.notes], [['covenant'], ['factors_unread']]);
  assert.equal(combinedSummary({ labels: ['Base', 'A'], ebitda_shocks: [0, -15], calls: [{ step: 'ebitda' }] }, { ebitda: DEBT }).notes, undefined);
  // Só o dólar muda: a linha do EBITDA repetiria a base e não aparece.
  assert.deepEqual(combinedSummary({ labels: ['Base', 'Dólar'], ebitda_shocks: [0, 0] }, { ebitda: DEBT, fx: D(['0.00', '1000000.00']) }).rows.map((row) => row.id), ['fx_balance', 'covenant_all']);
});

test('EBITDA ÷ juros: usa os juros em CDI da mesma quantidade de meses da despesa e pede o período quando falta', () => {
  const all = covenantFactors({ shocks: [0, 0], ebitda: COVER, months: 12, rates: CDI(['0.00', '100000.00']) });
  assert.deepEqual([all.kind, all.months, cellsOf(all)], ['interest', 12, [['2.2222', '450000.00', 'within'], ['1.8182', '550000.00', 'beyond']]]);
  assert.deepEqual(covenantFactors({ shocks: [0, 0], ebitda: COVER, rates: CDI(['0.00', '100000.00']) }), { ok: false, reason: 'period_missing' });
  assert.deepEqual(covenantFactors({ shocks: [0, 0], ebitda: COVER, months: 12, fx: D(['0.00', '1.00']) }), { ok: false, reason: 'interest_not_reached' });
  // Queda maior que a despesa declarada não vira índice.
  assert.deepEqual(cellsOf(covenantFactors({ shocks: [0, 0], ebitda: COVER, months: 12, rates: CDI(['0.00', '-450000.00']) }))[1], [null, '0.00', 'not_comparable']);
});

test('conta incompleta só diz a situação quando o que falta não pode mudá-la', () => {
  const status = (deltas, extra) => covenantFactors({ shocks: deltas.map(() => 0), ebitda: COVER, months: 12, rates: CDI(deltas, extra) }).cells.map((cell) => cell.status);
  assert.deepEqual(status(['0.00', '10000.00', '100000.00', '-10000.00'], { incomplete: 1 }), ['within', 'partial', 'beyond', 'within']);
  // Juros pagos só no vencimento: nada cai na janela, mas o CDI mudou.
  assert.deepEqual(status(['0.00', '0.00'], { single: 1, service: ['0.00', '5000.00'] }), ['within', 'partial']);
  const group = { ...DEBT, covenant: { ...DEBT.covenant, group_level: true } };
  const all = covenantFactors({ shocks: [0, 0], ebitda: group, fx: D(['0.00', '1000000.00']) });
  assert.deepEqual([all.group, all.cells.map((cell) => cell.status)], [true, ['within', 'partial']]);
  assert.match(covenantAllNature({ ...all, denominator_kind: all.kind, window: null }), /covenant do grupo: só entram as operações desta empresa/);
  // Dívida de uma unidade (filial) é da empresa: fora da conta, a situação não é dita. A de outro fator não muda este índice.
  const nature = (units, extra) => { const row = covenantFactors({ shocks: [0, 0], ebitda: { ...DEBT, covenant: { ...DEBT.covenant, units } }, fx: D(['0.00', '1000000.00'], extra) }); return [row.partial, row.cells[1].status, covenantAllNature({ ...row, denominator_kind: row.kind, window: null }).split('; ')[1]]; };
  assert.deepEqual(nature({ fx: 2, cdi: 0 }), [2, 'partial', 'parcial: 2 operações ficaram fora (em unidades desta empresa)']);
  assert.deepEqual(nature({ fx: 1, cdi: 0 }, { operations_without_value: 1 }), [2, 'partial', 'parcial: 2 operações ficaram fora (1 em unidades desta empresa)']);
  assert.deepEqual(nature({ fx: 0, cdi: 3 }), [0, 'within', undefined]);
});

test('cláusula ou taxa que não se lê fica sem conta, com o motivo', () => {
  const reason = (ebitda, input) => covenantFactors({ shocks: [0, 0], ebitda, months: 12, ...input }).reason;
  const named = (title, base = DEBT) => ({ ...base, covenant: { ...base.covenant, title, metric: null } });
  assert.equal(reason(named('Alavancagem'), { fx: D(['0.00', '1.00']) }), 'denominator_not_read');
  assert.equal(reason(named('Dívida de curto prazo / EBITDA'), { fx: D(['0.00', '1.00']) }), 'denominator_not_read');
  assert.equal(reason(named('EBITDA / Serviço da dívida', COVER), { rates: CDI(['0.00', '1.00']) }), 'denominator_not_read');
  assert.equal(reason({ ...DEBT, form: { name: 'ebitda_over_denominator' } }, { fx: D(['0.00', '1.00']) }), 'denominator_not_read', 'fórmula escolhida ao contrário da cláusula');
  assert.equal(reason(DEBT, { rates: CDI(['0.00', '1.00']) }), 'debt_not_reached');
  assert.equal(reason(DEBT, { fx: { scenarios: [{ kind: 'baseline_unavailable', balance_translation: null }, { balance_translation: { brl: '1.00', delta_vs_base_brl: null } }] } }), 'fx_base_unread');
  assert.equal(reason(DEBT, { fx: { scenarios: [{ kind: 'baseline', balance_translation: null }, { balance_translation: null }] } }), 'fx_balance_missing');
  for (const key of ['denominator_not_read', 'debt_not_reached', 'interest_not_reached', 'period_missing', 'interest_unread', 'fx_base_unread', 'fx_balance_missing', 'factors_unread']) assert.ok(COMBINED_NOTE_COPY[key], key);
});

test('janelas de juros: soma o que vence em cada período, contra a base, e conta o pagamento único que fica depois', () => {
  const reading = (interest) => ({ coverage: { incomplete_count: 2 }, exposures: { eligible: [{ impact: { single_payment_on: '2028-01-10' } }, { impact: {} }] },
    maturities: [['2026-12-25', '9.00'], ['2027-01-31', interest], ['2027-05-31', interest], ['2027-12-25', interest], ['2027-12-26', interest]].map(([period_end, alternative_interest]) => ({ period_end, alternative_interest })) });
  const out = interestWindows({ asOf: '2026-12-25', readings: [reading('10.00'), reading('12.50')] });
  assert.equal(out.incomplete, 2);
  assert.deepEqual(out.windows.map((w) => [w.months, w.through, w.at_maturity, w.deltas]), [[3, '2027-03-25', 1, ['0.00', '2.50']], [6, '2027-06-25', 1, ['0.00', '5.00']], [12, '2027-12-25', 1, ['0.00', '7.50']]]);
  assert.equal(interestWindows({ asOf: '2026-12-25', readings: [reading('10.00'), { maturities: null }] }), null);
});

test('covenant do grupo: soma as empresas, conta o que faltou e só conclui quando a falta não muda a situação', () => {
  const varied = { fx: true, cdi: false, ipca: false }, shocks = [0, 0];
  const group = (parts, missing = 0, threshold = '3') => groupCovenantFactors({ shocks, varied, missing, parts, ebitda: { ...DEBT, covenant: { ...DEBT.covenant, threshold, group_level: true } } });
  const [a, b] = [{ name: 'A', operations: 1, fx: D(['0.00', '1000000.00']) }, { name: 'B', operations: 2, fx: D(['0.00', '2000000.00']) }];
  const both = group([a, b]), alone = covenantFactors({ shocks, ebitda: DEBT, fx: D(['0.00', '3000000.00']) });
  assert.deepEqual(both.cells, alone.cells, 'duas empresas dão o mesmo que uma só com a soma');
  assert.deepEqual([both.partial, both.group, both.companies.map((row) => row.added[1])], [0, false, ['1000000.00', '2000000.00']]);
  // Falta operação: dentro do limite não se afirma; além do limite, a parte que falta só pioraria.
  const short = [a, { name: 'B', operations: 2, fx: null }];
  assert.deepEqual([group(short, 1, '9').partial, group(short, 1, '9').cells.map((cell) => cell.status)], [3, ['within', 'partial']]);
  assert.equal(group(short, 1, '0.5').cells[1].status, 'beyond');
  assert.equal(group([{ name: 'B', operations: 2, fx: null }]), null, 'sem nenhuma empresa calculada não há conta do grupo');
  // Dólar oficial não lido: o motivo chega à tela no lugar de um índice que parece completo.
  const unread = { scenarios: [{ kind: 'baseline_unavailable', balance_translation: null }, { kind: 'absolute_rate', balance_translation: { brl: '7.00', delta_vs_base_brl: null, operations: 1, operations_without_value: 0 } }] };
  assert.deepEqual(group([{ name: 'A', operations: 1, fx: null }, { name: 'B', operations: 2, fx: unread }]), { ok: false, reason: 'fx_base_unread' });
  // Só a coluna em que o dólar muda fica em aberto; além do limite só com o EBITDA continua dito.
  const calls = [{ step: 'fx', args: { scenarios: [{ label: 'Dólar', shock_pct: '10' }, { label: 'EBITDA', shock_pct: '0' }] } }, { step: 'ebitda' }];
  const withoutFactor = (ebitda, whole, shocksOf = [0, 0, 0]) => combinedSummary({ labels: ['Base', 'Dólar', 'EBITDA'], ebitda_shocks: shocksOf, calls }, { ebitda: { ...ebitda, base: { shock_pct: '0', status: 'within_threshold' }, scenarios: [{ shock_pct: '-50', status: 'beyond_threshold' }] } }, { group: whole })
    .rows.find((row) => row.id === 'covenant').cells.map((cell) => cell.status);
  assert.deepEqual(withoutFactor(DEBT, { ok: false, reason: 'fx_base_unread' }), ['within', 'partial', 'within']);
  assert.deepEqual(withoutFactor(DEBT, { ok: false, reason: 'fx_base_unread' }, [0, -50, 0]), ['within', 'beyond', 'within']);
  assert.deepEqual(withoutFactor({ ...DEBT, covenant: { ...DEBT.covenant, units: { fx: 1 } } }, null), ['within', 'partial', 'within'], 'unidade em dólar que não pôde ser lida');
  assert.deepEqual(withoutFactor(DEBT, null), ['within', 'within', 'within'], 'sem operação ligada à cláusula, o dólar não muda o índice');
  assert.deepEqual(group([{ name: 'A', operations: 1, fx: null, reason: 'fx_base_unread' }]), { ok: false, reason: 'fx_base_unread' }, 'variação em % sem taxa oficial: o motor nem calcula');
});
