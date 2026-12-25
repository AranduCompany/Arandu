import test from 'node:test';
import assert from 'node:assert/strict';
import { channelByHorizon, commonWindow, effectByHorizon, serviceByMonth } from '../../../lib/finance/multifactor-window.mjs';
import { combinedCalls, combinedShapeValid, combinedSummary, COMBINED_ROW_COPY } from '../../../lib/finance/economic-combined-scenario.mjs';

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
  assert.deepEqual(plan.calls[2].args, { covenant_title: COVENANT.covenant_title, form: COVENANT.form, ebitda_brl: 10000000, denominator_brl: 25000000, shocks_pct: [-15] });
  assert.deepEqual(plan.ebitda_shocks, [0, -15, 0]);
  assert.deepEqual(combinedCalls({ alternatives: [{ label: 'CDI 12', cdi_pct: '12' }] }).calls.map((c) => c.step), ['rates']);
});

test('hipótese incompleta ou fora da faixa vira texto claro, sem cálculo', () => {
  const errors = (input) => combinedCalls(input).errors?.join(' ') ?? '';
  assert.match(errors({ alternatives: [{ label: 'A' }] }), /ao menos uma alternativa/);
  assert.match(errors({ alternatives: [{ label: 'A', ipca_annual_pct: '7' }] }), /IPCA da base/);
  assert.match(errors({ base: { ipca_annual_pct: '4' }, alternatives: [{ label: 'A', shock_pp: '1' }] }), /IPCA de ao menos uma alternativa/);
  assert.match(errors({ alternatives: [{ label: 'A', ebitda_pct: '-10' }] }), /escolha o covenant/);
  assert.match(errors({ covenant: { form: 'x' }, alternatives: [{ label: 'A', shock_pp: '1' }] }), /variação do EBITDA/);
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
