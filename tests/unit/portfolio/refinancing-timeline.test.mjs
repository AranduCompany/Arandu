import test from 'node:test';
import assert from 'node:assert/strict';
import { contractingTiming, contractingTimingLines, responseTiming, responseTimingText } from '../../../lib/finance/refinancing-timeline.mjs';

const asOf = '2026-12-27', maturityOn = '2027-01-15';
const say = (deadline) => { const timing = responseTiming({ deadline, maturityOn, asOf }); return [timing?.state, responseTimingText(timing, deadline)]; };

test('prazo de resposta contra o vencimento: antes, no dia, depois, já terminado e sem prazo são coisas diferentes', () => {
  assert.deepEqual(say('2027-01-05'), ['before', 'Respostas até 05/01/2027, 10 dias antes do vencimento.']);
  assert.deepEqual(say('2027-01-14'), ['before', 'Respostas até 14/01/2027, 1 dia antes do vencimento.']);
  assert.deepEqual(say('2027-01-15'), ['late', 'O prazo de resposta é no próprio dia do vencimento.']);
  assert.deepEqual(say('2027-01-20'), ['late', 'O prazo de resposta, 20/01/2027, é 5 dias depois do vencimento.']);
  assert.deepEqual(say('2026-12-20'), ['passed', 'O prazo de resposta terminou em 20/12/2026.']);
  assert.deepEqual(say(asOf), ['before', 'Respostas até 27/12/2026, 19 dias antes do vencimento.'], 'hoje ainda vale');
  assert.deepEqual(say(null), ['missing', 'Sem prazo de resposta definido.']);
});

test('sem vencimento registrado, ou com a dívida já vencida, não há comparação', () => {
  assert.equal(responseTiming({ deadline: '2027-01-05', maturityOn: null, asOf }), null);
  assert.equal(responseTiming({ deadline: '2027-01-05', maturityOn: '2026-12-26', asOf }), null);
  assert.equal(responseTimingText(null, '2027-01-05'), '');
  assert.equal(contractingTiming({ proposals: [{ provider: 'Banco', contracting_days: 3 }], maturityOn: null, asOf }), null);
  assert.deepEqual(contractingTimingLines(null), []);
});

test('prazo para contratar: só conta o que a instituição informou, e o que falta não vira zero', () => {
  const proposals = [{ provider: 'Banco A', contracting_days: 7 }, { provider: 'Banco B', contracting_days: '30' }, { provider: 'Banco C', contracting_days: null }, { provider: 'Banco D', contracting_days: '' }, { provider: 'Banco E', contracting_days: 0 }, { provider: 'Banco F', contracting_days: 19 }];
  const timing = contractingTiming({ proposals, maturityOn, asOf });
  // Disponível no próprio dia do vencimento ainda paga a dívida; depois dele, não.
  assert.deepEqual(timing, { late: [{ provider: 'Banco B', days: 30, available_on: '2027-01-26' }], unknown: ['Banco C', 'Banco D'] });
  const lines = contractingTimingLines(timing);
  assert.deepEqual(lines, ['Banco B estima 30 dias para contratar: escolhida hoje, a operação ficaria disponível em 26/01/2027, depois do vencimento.', 'Banco C e Banco D não informaram o prazo para contratar.']);
  assert.doesNotMatch(lines.join(' '), /melhor|recomend|vantaj|atras/i);
  assert.deepEqual(contractingTimingLines(contractingTiming({ proposals: [], maturityOn, asOf })), []);
});
