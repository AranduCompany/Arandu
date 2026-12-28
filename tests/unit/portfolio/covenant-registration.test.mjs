import test from 'node:test';
import assert from 'node:assert/strict';
import { clauseUse, KIND_NOTES, LIMIT_WORDS, MEASURES, obligationInput, obligationProblem, periodEnd, shownFields } from '../../../lib/finance/covenant-registration.mjs';
import { OBLIGATION_KINDS, OPERATORS } from '../../../lib/finance/covenants.mjs';
import { clauseReading } from '../../../lib/finance/covenant-scenario-factors.mjs';

const TODAY = '2026-12-28';
const base = { contract_id: 'c', kind: 'financial_covenant', measure: 'net_debt', operator: 'le', threshold: 3.5, title: 'Dívida líquida / EBITDA', source_clause: 'Dívida líquida sobre EBITDA de até 3,5 vezes.', source_reference: 'Cláusula 9.1',
  frequency: 'quarterly', first_period_start: '2026-10-01', first_period_end: null, first_due_on: '2027-02-15', grace_days: 0, due_soon_days: 30, owner_id: null };

test('todo tipo e todo sentido do limite têm explicação em palavras', () => {
  assert.deepEqual(Object.keys(KIND_NOTES).sort(), Object.keys(OBLIGATION_KINDS).sort());
  assert.deepEqual(Object.keys(LIMIT_WORDS).sort(), Object.keys(OPERATORS).sort());
});

test('o fim do período é a véspera do seguinte, com o mês curto no último dia, como no banco', () => {
  assert.equal(periodEnd('2026-10-01', 'quarterly'), '2026-12-31');
  assert.equal(periodEnd('2027-01-31', 'monthly'), '2027-02-27');
  assert.equal(periodEnd('2028-02-29', 'annually'), '2029-02-27');
  assert.equal(periodEnd('2026-10-01', 'once'), null);
  assert.equal(periodEnd('2026-02-31', 'monthly'), null);
  assert.equal(periodEnd('', 'monthly'), null);
});

test('só aparecem os campos que o tipo e a medida pedem', () => {
  const on = (choice) => Object.entries(shownFields(choice)).filter(([, shown]) => shown).map(([key]) => key);
  assert.deepEqual(on({ kind: 'document_delivery', frequency: 'annually' }), []);
  assert.deepEqual(on({ kind: 'document_delivery', frequency: 'once' }), ['first_period_end']);
  assert.deepEqual(on({ kind: 'financial_covenant', measure: '', frequency: 'monthly' }), ['measure']);
  assert.deepEqual(on({ kind: 'financial_covenant', measure: 'interest', frequency: 'monthly' }), ['measure', 'operator', 'threshold']);
  assert.deepEqual(on({ kind: 'financial_covenant', measure: 'other', unit: 'amount', frequency: 'monthly' }), ['measure', 'metric', 'unit', 'currency', 'operator', 'threshold']);
});

test('a medida conhecida vira a fórmula em vezes, e o fim do período é preenchido; limite e sentido são os digitados', () => {
  const input = obligationInput(base);
  assert.equal(input.metric, 'Dívida líquida / EBITDA');
  assert.equal(input.unit, 'ratio');
  assert.equal(input.first_period_end, '2026-12-31');
  assert.deepEqual([input.operator, input.threshold], ['le', 3.5]);
  assert.ok(!('measure' in input) && !('currency' in input));
  assert.equal(obligationProblem(input, TODAY), null);
});

test('trocar para uma entrega de documento não envia a medida deixada no formulário', () => {
  const input = obligationInput({ ...base, kind: 'document_delivery', metric: 'Dívida', unit: 'amount', currency: 'BRL', frequency: 'once', first_period_end: '2026-12-31' });
  assert.deepEqual(['metric', 'operator', 'threshold', 'unit', 'currency', 'measure'].filter((key) => key in input), []);
  assert.equal(input.first_period_end, '2026-12-31');
  assert.equal(obligationProblem(input, TODAY), null);
});

test('moeda só acompanha limite em dinheiro', () => {
  const other = { ...base, measure: 'other', metric: 'Caixa mínimo', unit: 'amount', currency: 'BRL', operator: 'ge', threshold: 5000000 };
  assert.equal(obligationInput(other).currency, 'BRL');
  assert.equal('currency' in obligationInput({ ...other, unit: 'percent' }), false);
  assert.equal(obligationProblem(obligationInput({ ...other, currency: null }), TODAY).key, 'currency');
});

test('o que o banco recusaria é dito antes, no campo certo', () => {
  const problem = (change) => obligationProblem(obligationInput({ ...base, ...change }), TODAY);
  assert.deepEqual(problem({ source_clause: 'Dívida líquida / EBITDA < 3,5' }), { key: 'source_clause', text: 'Troque os sinais de maior e menor por palavras, como "no máximo". O texto não aceita < nem >.' });
  assert.equal(problem({ title: 'ab' }).key, 'title');
  assert.equal(problem({ source_reference: '9' }).key, 'source_reference');
  assert.equal(problem({ threshold: null }).key, 'threshold');
  assert.equal(problem({ operator: null }).key, 'operator');
  assert.equal(problem({ first_period_start: '2021-12-27' }).key, 'first_period_start');
  assert.equal(problem({ first_period_start: '2021-12-28', first_due_on: '2027-02-15' }), null);
  assert.deepEqual(problem({ first_due_on: '2026-12-30' }), { key: 'first_due_on', text: 'O prazo de entrega não pode ser antes do fim do período, em 31/12/2026.' });
  assert.equal(problem({ frequency: 'once', first_period_end: '2026-09-30' }).key, 'first_period_end');
  assert.equal(problem({ measure: 'other', metric: null }).key, 'metric');
});

test('a tela diz se os cenários leem a cláusula, com a leitura que eles usam', () => {
  const use = (change) => clauseUse(obligationInput({ ...base, ...change }));
  for (const [measure, operator] of [['net_debt', 'le'], ['gross_debt', 'lt'], ['interest', 'ge']]) {
    assert.ok(clauseReading({ metric: MEASURES[measure], unit: 'ratio', operator, threshold: 2 }, ''), measure);
    assert.match(use({ measure, operator }), /^Os cenários sabem ler esta cláusula/, measure);
  }
  assert.match(use({ measure: 'other', metric: 'Liquidez corrente', unit: 'ratio', operator: 'ge', title: 'Liquidez corrente' }), /^Esta medida é acompanhada/);
  assert.equal(use({ threshold: null }), null);
  assert.equal(use({ kind: 'document_delivery' }), null);
});
