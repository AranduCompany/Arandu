import test from 'node:test';
import assert from 'node:assert/strict';
import { investigationProvenance, missionOrigin } from '../../../lib/finance/economic-mission-copy.mjs';

const link = { id: 'x', title: 'Serviço da dívida', objective_kind: 'debt_service', as_of: '2026-12-14', version: 4, premises_version: 2, step_seq: 3,
  args: { shock_pp: '1.5' }, coverage: 'partial', coverage_gaps: ['Operação sem cronograma'], computed_at: '2026-12-14T10:00:00Z', reproduced: true, methodologies: ['di-impact-v1'], confirmed_by: 'u1' };

test('origem de investigação é distinta da manual e da automática', () => {
  assert.equal(missionOrigin({ origin: { investigation: link } }).investigation, true);
  assert.equal(missionOrigin({ origin: {} }).investigation, undefined);
  assert.equal(missionOrigin({ origin_kind: 'policy', origin: { investigation: link } }).automatic, true, 'política prevalece: o motor não aceita origem de investigação');
});

test('proveniência mostra só o que o servidor gravou, sem identificadores técnicos', () => {
  const rows = investigationProvenance(link, { who: () => 'Ana' });
  const text = rows.map((r) => r.join(': ')).join('\n');
  assert.match(text, /Etapa 3: impacto de choque de 1,5 p\.p\. no CDI/);
  assert.match(text, /Parcial; 1 lacuna/);
  assert.match(text, /investigação v4; premissas v2/);
  assert.match(text, /Proposta confirmada por: Ana/);
  assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}/);
  assert.deepEqual(investigationProvenance(null), []);
});
