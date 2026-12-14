import test from 'node:test';
import assert from 'node:assert/strict';
import { covenantEbitdaSensitivity } from '../../../lib/finance/covenant-ebitda-sensitivity.mjs';

const base = { covenant: { operator: 'ge', threshold: '1.5', unit: 'ratio', title: 'Cobertura de juros' }, form: 'ebitda_over_denominator', ebitda_amount: '3000000.00', ebitda_source: 'Balancete sintético DEMO', denominator_amount: '1600000.00', denominator_source: 'Juros declarados DEMO', shocks_pct: ['-10', '-20', '-25'] };

// Referência independente: aritmética racional em ponto flutuante, só para conferir (tolerância 1e-4).
const ref = (ebitda, d, shock, form) => { const e = ebitda * (1 + shock / 100); return form === 'ebitda_over_denominator' ? e / d : d / e; };

test('cobertura: razão, folga e cruzamento do limite batem com a referência independente', () => {
  const r = covenantEbitdaSensitivity(base);
  assert.equal(r.ok, true);
  assert.equal(r.base.ratio, '1.8750');
  for (const s of r.scenarios) assert.ok(Math.abs(Number(s.ratio) - ref(3000000, 1600000, Number(s.shock_pct), base.form)) < 1e-4, s.shock_pct);
  const byShock = Object.fromEntries(r.scenarios.map((s) => [s.shock_pct, s]));
  assert.equal(byShock['-20'].status, 'within_threshold');
  assert.equal(byShock['-20'].headroom, '0.0000');
  assert.equal(byShock['-25'].status, 'beyond_threshold');
  assert.equal(byShock['-25'].crosses_threshold, true);
  assert.equal(r.break_even.ebitda_at_threshold, '2400000.00');
  assert.equal(r.break_even.change_from_declared_pct, '-20.00');
});

test('alavancagem (dívida ÷ EBITDA ≤ limite): queda do EBITDA piora o índice', () => {
  const r = covenantEbitdaSensitivity({ ...base, covenant: { operator: 'le', threshold: '3.0', unit: 'ratio' }, form: 'denominator_over_ebitda', denominator_amount: '6000000.00', shocks_pct: ['0', '-10', '-40'] });
  assert.equal(r.base.ratio, '2.0000');
  const by = Object.fromEntries(r.scenarios.map((s) => [s.shock_pct, s]));
  for (const s of r.scenarios) assert.ok(Math.abs(Number(s.ratio) - ref(3000000, 6000000, Number(s.shock_pct), 'denominator_over_ebitda')) < 1e-4);
  assert.equal(by['-40'].status, 'beyond_threshold');
  assert.equal(by['-10'].status, 'within_threshold');
  assert.equal(r.break_even.ebitda_at_threshold, '2000000.00');
  assert.equal(r.break_even.change_from_declared_pct, '-33.33');
});

test('premissas ausentes recusam o cálculo; EBITDA nunca é estimado', () => {
  for (const [patch, reason] of [[{ ebitda_amount: undefined }, 'ebitda_not_declared'], [{ ebitda_source: 'curto' }, 'ebitda_source_missing'], [{ denominator_amount: '10' }, 'denominator_not_declared'], [{ denominator_source: '' }, 'denominator_source_missing'], [{ shocks_pct: [] }, 'shocks_not_declared'], [{ shocks_pct: ['abc'] }, 'shocks_not_declared'], [{ form: 'x' }, 'form_unsupported'], [{ covenant: { operator: 'ge', threshold: '1.5', unit: 'percent' } }, 'covenant_not_supported'], [{ covenant: { operator: 'ge', threshold: '1.00001', unit: 'ratio' } }, 'threshold_not_supported']]) {
    assert.equal(covenantEbitdaSensitivity({ ...base, ...patch }).reason, reason, reason);
  }
});

test('queda de 100% zera o EBITDA: índice indefinido, nunca infinito ou zero; fora da faixa é recusado', () => {
  const r = covenantEbitdaSensitivity({ ...base, shocks_pct: ['-100', '-150'] });
  const by = Object.fromEntries(r.scenarios.map((s) => [s.shock_pct, s]));
  assert.equal(by['-100'].status, 'ebitda_not_positive');
  assert.equal(by['-100'].ratio, null);
  assert.equal(by['-150'].status, 'shock_out_of_range');
});

test('denominador não positivo e EBITDA base não positivo não geram razão', () => {
  assert.equal(covenantEbitdaSensitivity({ ...base, denominator_amount: '0.00' }).base.status, 'denominator_not_positive');
  assert.equal(covenantEbitdaSensitivity({ ...base, ebitda_amount: '0.00' }).base.status, 'ebitda_not_positive');
  assert.equal(covenantEbitdaSensitivity({ ...base, ebitda_amount: '0.00' }).break_even, null);
});

test('resultado é simulado, rotulado e não afirma conformidade', () => {
  const r = covenantEbitdaSensitivity(base);
  assert.equal(r.nature, 'simulated');
  assert.ok(r.limitations.includes('nao_confirma_conformidade') && r.limitations.includes('sem_hipotese_causal_receita_ebitda'));
  assert.ok(!JSON.stringify(r).includes('conforme"'));
});
