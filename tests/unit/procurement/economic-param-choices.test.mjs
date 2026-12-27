import test from 'node:test';
import assert from 'node:assert/strict';
import { choiceSources, paramChoices } from '../../../lib/finance/economic-param-choices.mjs';
import { PARAM_FORMS } from '../../../lib/finance/economic-investigation-params.mjs';
import { clauseForm, clauseReading } from '../../../lib/finance/covenant-scenario-factors.mjs';

const clauses = [{ title: 'Alavancagem', form: 'denominator_over_ebitda' }, { title: 'Cobertura', form: 'ebitda_over_denominator' }, { title: 'Liquidez corrente', form: null }];
const operations = [{ operation: 'Giro', currency: 'BRL', outstanding: '10.00' }, { operation: 'Giro', currency: 'BRL', outstanding: '20.00' }, { operation: 'Dólar', currency: 'USD', outstanding: '5.00' }, { operation: 'Sem saldo', currency: 'BRL', outstanding: null }];
const [EBITDA, DEBT, COVERAGE] = ['compare_covenant_ebitda', 'compare_proposal_debt_effect', 'compare_proposal_interest_coverage'];

test('cada conta oferece só a cláusula e a operação que ela lê', () => {
  assert.deepEqual(paramChoices(EBITDA, { clauses }).choices, { covenant_title: ['Alavancagem', 'Cobertura', 'Liquidez corrente'] });
  assert.deepEqual(paramChoices(DEBT, { clauses, operations }).choices, { covenant_title: ['Alavancagem'], settles_operation: ['Giro'] });
  assert.deepEqual(paramChoices(COVERAGE, { clauses, operations }).choices, { covenant_title: ['Cobertura'], settles_operation: ['Giro', 'Dólar', 'Sem saldo'] });
  assert.deepEqual(paramChoices('compare_fx_scenarios', { clauses, operations }), { choices: {}, notes: {}, clauses: null });
});

test('leitura que falhou volta ao texto; lista vazia é dita com o motivo', () => {
  assert.deepEqual(paramChoices(DEBT, {}), { choices: {}, notes: {}, clauses: null });
  const none = paramChoices(DEBT, { clauses: [], operations: [] });
  assert.deepEqual(none.choices, { covenant_title: [], settles_operation: [] });
  assert.match(none.notes.covenant_title, /^Nenhum limite de dívida/); assert.match(none.notes.settles_operation, /dívida nova/);
});

test('investigação de uma unidade: a cláusula da empresa entra onde os valores são informados, e fica com a empresa onde a conta soma dívida', () => {
  const company = [{ label: 'Alavancagem (Vitta)', form: 'denominator_over_ebitda' }, { label: 'Cobertura (Vitta)', form: 'ebitda_over_denominator' }];
  const debt = paramChoices(DEBT, { clauses, company, operations });
  assert.deepEqual(debt.choices.covenant_title, ['Alavancagem', 'Alavancagem (Vitta)']);
  assert.match(debt.notes.covenant_title, /valores da empresa inteira/);
  // A dívida registrada da empresa se lê pelo nome que está na lista; onde a cláusula dela não entra, também não entra aqui.
  const scoped = paramChoices(DEBT, { clauses, company: [{ ...company[0], debt: { net: true, entity: 'vitta' } }], operations });
  assert.deepEqual(scoped.clauses.find((row) => row.title === 'Alavancagem (Vitta)').debt, { net: true, entity: 'vitta' });
  assert.deepEqual(paramChoices(EBITDA, { clauses, company }).clauses, clauses);
  assert.deepEqual(paramChoices(COVERAGE, { clauses: [], company }).choices.covenant_title, ['Cobertura (Vitta)']);
  const own = paramChoices(EBITDA, { clauses: [], company });
  assert.deepEqual([own.choices.covenant_title, /investigação dela/.test(own.notes.covenant_title)], [[], true]);
  // Empresa não lida: lista vazia pareceria ausência, e a cheia diz o que não foi conferido.
  assert.equal(paramChoices(DEBT, { clauses: [], company: null }).choices.covenant_title, undefined);
  assert.match(paramChoices(DEBT, { clauses, company: null }).notes.covenant_title, /Não foi possível conferir/);
});

test('os campos da lista existem no formulário da ferramenta', () => {
  for (const tool of Object.keys(PARAM_FORMS)) for (const key of Object.keys(paramChoices(tool, { clauses, operations }).choices)) assert.ok(PARAM_FORMS[tool].fields.some((f) => f.key === key), `${tool}.${key}`);
  assert.deepEqual(choiceSources('trace_economic_impact'), { clauses: false, operations: false });
});

test('dívida de curto prazo tem fórmula, e nenhum fator do cenário a muda', () => {
  const facts = { metric: 'Dívida de curto prazo / EBITDA', operator: 'le', threshold: '1.0000', unit: 'ratio' };
  assert.equal(clauseForm(facts, 'Curto prazo'), 'denominator_over_ebitda'); assert.equal(clauseReading(facts, 'Curto prazo'), null); assert.equal(clauseForm(null), null);
});
