import test from 'node:test';
import assert from 'node:assert/strict';
import { covenantRoom, ebitdaRatio, hasRoom } from '../../../lib/finance/covenant-room.mjs';

const leverage = { metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio' };
const coverage = { metric: 'EBITDA / despesa financeira', operator: 'ge', threshold: '2', unit: 'ratio' };

test('a razão vem do texto da cláusula', () => {
  assert.deepEqual(ebitdaRatio(leverage), { form: 'denominator_over_ebitda', other: 'Dívida líquida' });
  assert.deepEqual(ebitdaRatio({ metric: 'indice', title: 'Cobertura de juros (EBITDA / despesa financeira)' }), { form: 'ebitda_over_denominator', other: 'despesa financeira' });
  for (const metric of ['Liquidez corrente', 'Ativo / Passivo', 'EBITDA / EBITDA', '(EBITDA - capex) / serviço da dívida', 'Dívida + arrendamento / EBITDA', null]) assert.equal(ebitdaRatio({ metric }), null, String(metric));
  assert.equal(hasRoom({ ...leverage, unit: 'percent' }), false);
  assert.equal(hasRoom({ ...leverage, operator: 'eq' }), false);
});

test('cobertura abaixo do limite: quanto o EBITDA sobe ou a despesa cai', () => {
  const out = covenantRoom({ facts: coverage, ebitda: '4600000.00', other: '2550000.00' });
  assert.equal(out.ok, true);
  assert.equal(out.ratio, '1.8039');
  assert.equal(out.within, false);
  assert.deepEqual(out.ebitda, { declared: '4600000.00', at_limit: '5100000.00', change: '500000.00', change_pct: '10.87' });
  assert.deepEqual(out.other, { declared: '2550000.00', at_limit: '2300000.00', change: '-250000.00' });
});

test('alavancagem com folga: quanto a dívida ainda cabe e quanto o EBITDA pode cair', () => {
  const out = covenantRoom({ facts: leverage, ebitda: '19700000.00', other: '41300000.00' });
  assert.equal(out.within, true);
  assert.deepEqual([out.other.at_limit, out.other.change], ['49250000.00', '7950000.00']);
  assert.deepEqual([out.ebitda.at_limit, out.ebitda.change], ['16520000.00', '-3180000.00']);
});

test('o outro lado arredonda para baixo e nunca passa do limite', () => {
  const out = covenantRoom({ facts: { ...coverage, threshold: '3' }, ebitda: '100.00', other: '40.00' });
  assert.equal(out.other.at_limit, '33.33');
  assert.equal(covenantRoom({ facts: { ...coverage, threshold: '3' }, ebitda: '100.00', other: out.other.at_limit }).within, true);
});

test('índice que só passa pelo arredondamento é apontado e não serve de medição', () => {
  const out = covenantRoom({ facts: leverage, ebitda: '10000000.00', other: '25000100.00' });
  assert.equal(out.ratio, '2.5000');
  assert.equal(out.within, false);
  assert.equal(out.ratio_conclusive, false);
});

test('fora da forma suportada ou sem valor positivo não há número', () => {
  assert.deepEqual(covenantRoom({ facts: { ...leverage, metric: 'Liquidez corrente' }, title: 'Liquidez', ebitda: '1.00', other: '1.00' }), { ok: false, reason: 'covenant_not_supported' });
  assert.deepEqual(covenantRoom({ facts: leverage, ebitda: '0.00', other: '1.00' }), { ok: false, reason: 'ebitda_not_positive' });
  assert.deepEqual(covenantRoom({ facts: leverage, ebitda: '10', other: '1.00' }), { ok: false, reason: 'ebitda_not_declared' });
  assert.deepEqual(covenantRoom({ facts: { ...leverage, threshold: '-1' }, ebitda: '1.00', other: '1.00' }), { ok: false, reason: 'threshold_not_supported' });
});
