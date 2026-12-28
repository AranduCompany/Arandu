import test from 'node:test';
import assert from 'node:assert/strict';
import { covenantFxStep, covenantShockStep, shockLabel } from '../../../lib/finance/covenant-shock-step.mjs';
import { combinedCalls } from '../../../lib/finance/economic-combined-scenario.mjs';

// Do resultado de Juros ao covenant: só oferece a conta quando o CDI pode mudar o índice da cláusula registrada.
const COVER = { title: 'Cobertura de juros', form: 'ebitda_over_denominator', factor: 'cdi' }, DEBT = { title: 'Alavancagem', form: 'denominator_over_ebitda', factor: 'fx' };
const registered = (...clauses) => ({ covenants: clauses.map((row) => row.title), clauses });

test('covenant de juros recebe o choque já preenchido; o de dívida é explicado sem mandar a uma conta que não muda', () => {
  const step = covenantShockStep(registered(COVER, DEBT), ['1.0000']);
  assert.deepEqual([step.kind, step.shocks, step.title, step.label], ['bring', ['1'], 'Cobertura de juros', 'Levar +1 p.p. ao covenant']);
  assert.match(step.text, /O índice ainda não foi calculado/);
  const debt = covenantShockStep(registered(DEBT), ['1']);
  assert.equal(debt.kind, 'none'); assert.match(debt.text, /“Alavancagem”: a cláusula lê a dívida na data de corte.*não muda o índice/);
  // Cláusula que o texto não explica pode ser de juros: a conta é oferecida, sem escolher por ela.
  assert.deepEqual([covenantShockStep(registered(DEBT, { title: 'Índice', form: null, factor: null }), ['1']).kind, covenantShockStep(registered(COVER, { ...COVER, title: 'Outra' }), ['1']).title], ['bring', null]);
});

test('sem covenant leva ao registro; leitura que falhou não vira "nenhum"; choque zero não oferece nada', () => {
  assert.equal(covenantShockStep({ covenants: [], clauses: [] }, ['1']).kind, 'register');
  // Só as unidades têm cláusula: registrar outra na empresa não é o próximo passo.
  const above = covenantShockStep({ covenants: [], clauses: [], unit_clauses: [], company_clauses: [{ id: 'x', title: 'Cobertura', company: 'Vitta' }] }, ['1']);
  assert.deepEqual([above.kind, /empresa inteira/.test(above.text)], ['none', true]);
  const away = covenantShockStep({ covenants: [], clauses: [], unit_clauses: [{ id: 'x', title: 'Cobertura', unit: 'Campinas' }] }, ['1']);
  assert.equal(away.kind, 'none'); assert.match(away.text, /são de unidades desta empresa/);
  for (const factors of [null, {}, { covenants: null, clauses: null }, { covenants: ['X'], clauses: null }]) assert.equal(covenantShockStep(factors, ['1']).kind, 'bring');
  assert.equal(covenantShockStep(registered(COVER), ['0', '0.0000']), null);
});

test('vários choques: até três por vez, sem repetir, e o nome serve para o cenário combinado', () => {
  const step = covenantShockStep(registered(COVER), ['-1', '1.5', '1.5000', '2', '0', '5']);
  assert.deepEqual([step.shocks, step.label], [['-1', '1,5', '2'], 'Levar 3 choques ao covenant']);
  assert.match(step.text, /Cabem 3 choques por vez: \+5 p\.p\. fica de fora/);
  const plan = combinedCalls({ alternatives: step.shocks.map((shock) => ({ label: shockLabel(shock), shock_pp: shock })) });
  assert.equal(plan.errors, undefined, JSON.stringify(plan.errors));
  assert.deepEqual(plan.labels, ['Base', 'CDI -1 p.p.', 'CDI +1,5 p.p.', 'CDI +2 p.p.']);
});

test('dólar: a cláusula que lê a dívida recebe os cenários; a de juros e a falta da taxa oficial são explicadas', () => {
  const rate = { label: 'Dólar a 6,20', rate: '6,20' }, shock = { label: 'Alta', shock_pct: '10' };
  const step = covenantFxStep(registered(COVER, DEBT), [rate]);
  assert.deepEqual([step.kind, step.dollars, step.title, step.label], ['bring', [rate], 'Alavancagem', 'Levar “Dólar a 6,20” ao covenant']);
  assert.match(step.text, /dívida lida por “Alavancagem”\. O índice ainda não foi calculado/);
  const interest = covenantFxStep(registered(COVER), [rate]);
  assert.equal(interest.kind, 'none'); assert.match(interest.text, /lê a despesa financeira.*ainda não calcula os juros em dólar/);
  // Sem a taxa oficial o cenário combinado também não teria a variação: melhor dizer antes de pedir EBITDA e dívida.
  const unread = covenantFxStep(registered(DEBT), [rate], { baseRead: false });
  assert.equal(unread.kind, 'none'); assert.match(unread.text, /taxa oficial desta data de corte não foi lida/);
  assert.deepEqual([covenantFxStep({ covenants: [], clauses: [] }, [rate]).kind, covenantFxStep({ covenants: [], unit_clauses: [{ id: 'x' }] }, [rate]).kind], ['register', 'elsewhere']);
  for (const factors of [null, {}, { covenants: null }, registered({ ...DEBT, factor: null })]) assert.deepEqual([covenantFxStep(factors, [rate]).kind, covenantFxStep(factors, [rate]).title], ['bring', null]);
  assert.equal(covenantFxStep(registered(DEBT), [{ label: 'Igual', shock_pct: '0' }]), null);
  const many = covenantFxStep(registered(DEBT), [rate, shock, { label: 'Zero', shock_pct: '0,0' }, { label: 'Queda', shock_pct: '-10' }, { label: 'Pico', rate: '7' }]);
  assert.deepEqual([many.dollars.map((row) => row.label), many.label], [['Dólar a 6,20', 'Alta', 'Queda'], 'Levar 3 cenários ao covenant']);
  assert.match(many.text, /Cabem 3 cenários por vez: “Pico” fica de fora/);
  assert.equal(combinedCalls({ alternatives: many.dollars }).errors, undefined);
});
