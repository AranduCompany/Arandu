import test from 'node:test';
import assert from 'node:assert/strict';
import { journeyForFact, JOURNEYS } from '../../../lib/finance/economic-investigation-copy.mjs';

// Sem modelo, um fato do briefing abre a investigação salva que o examina com as ferramentas determinísticas do plano.
test('cada fato do briefing abre a jornada salva com as ferramentas que o examinam', () => {
  assert.equal(journeyForFact('maturity').kind, 'debt_service');
  assert.equal(journeyForFact('commitment_concentration').kind, 'debt_service');
  for (const kind of ['observed_cost', 'paid_cost', 'payment_divergence']) assert.equal(journeyForFact(kind).kind, 'costs');
  for (const kind of ['maturity', 'observed_cost']) assert.ok(JOURNEYS.includes(journeyForFact(kind)), 'só jornadas do catálogo');
});

test('fato desconhecido não ganha jornada inventada', () => {
  for (const kind of [undefined, null, '', 'qualquer', '__proto__', 'constructor']) assert.equal(journeyForFact(kind), null);
});
