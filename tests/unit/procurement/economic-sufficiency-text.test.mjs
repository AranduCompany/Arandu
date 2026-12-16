import test from 'node:test';
import assert from 'node:assert/strict';
import { sufficiencyText } from '../../../lib/finance/economic-investigation-copy.mjs';

const next = (sufficiency) => ({ plan_stale: false, sufficiency: { executable: 5, with_result: 2, partial: 0, no_coverage: 0, error: 0, pending: 0, uncovered_in_plan: 0, complete: false, ...sufficiency } });

test('suficiência: plural e singular corretos no texto que vai à tela e ao briefing', () => {
  assert.equal(sufficiencyText(next({ partial: 2, pending: 3, uncovered_in_plan: 1 })),
    'Ainda não é suficiente para o objetivo: 2 de 5 etapas executáveis com resultado; 2 parciais; 3 por executar; 1 sem cobertura no plano.');
  assert.match(sufficiencyText(next({ partial: 1 })), /; 1 parcial\./);
  assert.match(sufficiencyText(next({ error: 2 })), /; 2 não concluídas\./);
});
