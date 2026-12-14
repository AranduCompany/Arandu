import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScenarioBoard } from '../../../lib/finance/scenario-board.mjs';

const it = (o) => ({ nature: 'debt_service', channel: 'cdi', scenario: 'CDI +2 p.p.', role: 'scenario', metric: 'Juros em 12 meses', currency: 'BRL', unit: 'BRL', value: '1000.00', horizon: '12 meses', as_of: '2026-12-14', source: 'cdi-debt-service-v1', coverage: 'completa', ...o });

test('agrupa por natureza e nunca produz total entre canais', () => {
  const r = buildScenarioBoard({ asOf: '2026-12-14', items: [it(), it({ channel: 'ipca', scenario: 'IPCA 8%', value: '500.00' }), it({ nature: 'translated_balance', channel: 'fx', metric: 'Saldo em reais', unit: 'BRL', value: '2000.00', horizon: 'no corte' })], unmodeled: ['hedge', 'hedge', 'receita'] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.groups.map((g) => g.nature), ['debt_service', 'translated_balance']);
  assert.ok(r.groups.every((g) => g.aggregation === 'not_valid_across_channels'));
  assert.equal(JSON.stringify(r).includes('"total"'), false);
  assert.deepEqual(r.unmodeled, ['hedge', 'receita']);
  assert.equal(r.groups[0].cross_channel_comparison, 'same_horizon_and_unit');
});

test('horizontes ou unidades diferentes na mesma natureza são sinalizados', () => {
  const diff = buildScenarioBoard({ asOf: '2026-12-14', items: [it(), it({ channel: 'ipca', horizon: '3 meses' })] });
  assert.equal(diff.groups[0].cross_channel_comparison, 'horizons_differ');
  const units = buildScenarioBoard({ asOf: '2026-12-14', items: [it(), it({ channel: 'ipca', unit: 'pontos percentuais' })] });
  assert.equal(units.groups[0].cross_channel_comparison, 'units_differ');
});

test('item sem fonte, horizonte, cobertura ou com corte futuro é recusado e listado', () => {
  const r = buildScenarioBoard({ asOf: '2026-12-14', items: [it({ source: '' }), it({ horizon: undefined }), it({ coverage: ' ' }), it({ as_of: '2027-01-01' }), it({ nature: 'x' }), it({ channel: 'palpite' }), it({ role: 'previsao' }), it()] });
  assert.equal(r.rejected.length, 7);
  assert.deepEqual(r.rejected.map((x) => x.missing_or_invalid[0]), ['source', 'horizon', 'coverage', 'as_of', 'nature', 'channel', 'role']);
  assert.equal(r.groups[0].rows.length, 1);
});

test('valor ausente permanece nulo (não vira zero) e corte inválido é recusado', () => {
  const r = buildScenarioBoard({ asOf: '2026-12-14', items: [it({ value: null, coverage: 'sem saldo registrado' })] });
  assert.equal(r.groups[0].rows[0].value, null);
  assert.equal(buildScenarioBoard({ asOf: 'x' }).reason, 'invalid_as_of');
});
