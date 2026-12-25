import test from 'node:test';
import assert from 'node:assert/strict';
import { DI_TWIN_CLASSIFICATIONS, DI_TWIN_LIMITATIONS } from '../../../lib/finance/economic-twin.mjs';
import { classificationView, CLASSIFICATION_ORDER, exposureGaps, exposureSteps, consolidatedView, limitationText, indexerLabel, missingText } from '../../../lib/finance/economic-twin-copy.mjs';

test('toda classificação do snapshot tem rótulo próprio e entra na ordem de leitura', () => {
  for (const code of DI_TWIN_CLASSIFICATIONS) {
    assert.notEqual(classificationView(code).label, 'Situação não reconhecida', code);
    assert.ok(CLASSIFICATION_ORDER.includes(code), code);
  }
  assert.equal(CLASSIFICATION_ORDER.length, DI_TWIN_CLASSIFICATIONS.length);
});

test('toda limitação declarada pelo snapshot tem texto próprio', () => {
  for (const code of DI_TWIN_LIMITATIONS) assert.notEqual(limitationText(code), 'Limitação adicional declarada pelo servidor.', code);
});

test('código desconhecido vira texto genérico, nunca o código cru', () => {
  assert.equal(classificationView('nova_situacao').label, 'Situação não reconhecida');
  assert.equal(missingText('campo_novo'), 'dado necessário ausente');
  const gaps = exposureGaps({ conflicts: ['x_y'], missing_terms: ['di_percentage', 'z_w'], reasons: ['status_matured'] });
  assert.deepEqual(gaps, ['registros em conflito', 'percentual do CDI ausente', 'dado necessário ausente', 'operação encerrada']);
  for (const text of gaps) assert.doesNotMatch(text, /_/);
  assert.equal(indexerLabel(null), 'Não informado');
  assert.equal(indexerLabel('xyz'), 'Outro');
});

test('total consolidado: ausência não vira zero e pendência não vira soma parcial', () => {
  assert.deepEqual(consolidatedView({ consolidated_di_exposure: { status: 'no_di_exposure_registered', by_currency: null } }).amounts, []);
  const partial = consolidatedView({ consolidated_di_exposure: { status: 'partial', by_currency: null, blocking: ['candidate_incomplete'] } });
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.amounts, []);
  const complete = consolidatedView({ consolidated_di_exposure: { status: 'complete', by_currency: { BRL: '1500000.00' } } });
  assert.deepEqual(complete.amounts, [{ currency: 'BRL', amount: '1500000.00' }]);
  assert.equal(consolidatedView(null).status, 'unavailable');
});

test('passo seguinte de cada operação em CDI: contrato antes dos termos, saldo à parte, conflito sem atalho', () => {
  const row = (classification, missing_terms = []) => ({ classification, missing_terms });
  assert.deepEqual(exposureSteps(row('candidate_incomplete', ['balance_known_at_cutoff', 'contract'])), ['contract', 'balance']);
  assert.deepEqual(exposureSteps(row('candidate_incomplete', ['di_calendar', 'di_percentage'])), ['terms']);
  assert.deepEqual(exposureSteps(row('candidate_incomplete', ['balance_amount_unavailable'])), ['balance']);
  assert.deepEqual(exposureSteps(row('unknown_indexer')), ['indexer']);
  for (const done of ['evidence_conflict', 'calculable_di_252', 'outside_di', 'out_of_scope']) assert.deepEqual(exposureSteps(row(done, ['contract'])), [], done);
  assert.deepEqual(exposureSteps(null), []);
});
