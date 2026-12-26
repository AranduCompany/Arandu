// Cada estrutura de uma operação contra um covenant (ARA-51): índice conferido por conta própria, sem rede nem banco.
import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { covenantFromForm, covenantNote, formFromCovenant, structureClause, structureCovenant, validCovenantStudy } from '../../../lib/finance/structure-covenant.mjs';
import { compareSaved, describeSaved } from '../../../lib/finance/saved-scenarios.mjs';
import { projectFixedAlternatives } from '../../../lib/finance/debt-alternatives-fixed.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const DEBT = '00000000-0000-4000-8000-0000000000d1', NET = '00000000-0000-4000-8000-0000000000d2', COVER = '00000000-0000-4000-8000-0000000000d3', OTHER = '00000000-0000-4000-8000-0000000000d4';
const CLAUSES = [[DEBT, 'Alavancagem máxima', 'Dívida bruta / EBITDA', 'le', '3.0000'], [NET, 'Alavancagem líquida', 'Dívida líquida / EBITDA', 'le', '2.5000'], [COVER, 'Cobertura de juros', 'EBITDA / despesa financeira', 'ge', '2.0000'], [OTHER, 'Liquidez corrente', 'Ativo circulante / passivo circulante', 'ge', '1.2000']];
const factsOf = (id) => { const [, , metric, operator, threshold] = CLAUSES.find((row) => row[0] === id); return { metric, operator, threshold, unit: 'ratio', currency: null }; };
const TERMS = { ...h.PREMISES, startDate: TODAY, termMonths: 24, system: 'sac' };
function setup() {
  h.reset();
  state.obligations = CLAUSES.map(([id, title]) => ({ id, organization_id: ORG, legal_entity_id: ENT, title, kind: 'financial_covenant', status: 'active' }));
  state.covenants = CLAUSES.map(([id]) => ({ obligation_id: id, organization_id: ORG, ...factsOf(id) }));
}
const compare = (input, { texts = [JSON.stringify(input)], asOf = TODAY } = {}) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf, declared: declaredContext({ premises: { [h.FAC_CDI]: { ...TERMS, startDate: asOf } } }),
  userTexts: texts, fetchSgs: h.fetchSgs, now: () => new Date(`${TODAY}T15:00:00Z`) }).compare_debt_alternatives.execute(input);
const cents = (text) => Math.round(Number(text) * 100);
const ALTERNATIVES = [{ label: 'Amortizar', prepayment_brl: 700000, cost_brl: 5000 }, { label: 'Alongar', term_months: 48, cost_brl: 0 }];

test('dívida bruta: só a amortização muda o índice, e a folga fecha com a conta feita à mão', async () => {
  setup();
  const result = await compare({ facility_id: h.FAC_CDI, alternatives: ALTERNATIVES, covenant: { covenant_title: 'alavancagem máxima', ebitda_brl: 2000000, debt_brl: 6400000, ebitda_drop_pct: 10 } });
  assert.equal(result.error, undefined, JSON.stringify(result.data));
  const { covenant } = result.data;
  assert.deepEqual([covenant.kind, covenant.net, covenant.limit], ['debt', false, '≤ 3x']);
  assert.deepEqual(covenant.rows.map((row) => [row.label, row.after]), [['Hoje', '6400000.00'], ['Amortizar', '5700000.00'], ['Alongar', '6400000.00']]);
  // 6,4 mi ÷ 2,0 mi = 3,2x (400 mil acima de 6,0 mi); 5,7 ÷ 2,0 = 2,85x (300 mil de folga); com EBITDA de 1,8 mi o teto é 5,4 mi.
  assert.deepEqual(covenant.rows.map((row) => row.cases.map((c) => [Number(c.ratio), c.within, cents(c.room) / 100])), [
    [[3.2, false, -400000], [3.5556, false, -1000000]], [[2.85, true, 300000], [3.1667, false, -300000]], [[3.2, false, -400000], [3.5556, false, -1000000]]]);
  assert.deepEqual(covenant.to_limit, { amount: '400000.00', within_balance: true });
  assert.match(covenantNote(covenant), /Para chegar ao limite, a dívida bruta precisa cair R\$\s400\.000,00\. Não confirma conformidade/);
  const table = result.blocks.find((block) => block.title?.startsWith('Alavancagem máxima'));
  assert.deepEqual(table.columns.map((column) => column.label), ['Estrutura', 'Dívida bruta', 'EBITDA informado', 'EBITDA 10% menor']);
  assert.match(table.rows[1].c0, /^2,85x, folga de R\$\s300\.000,00$/);
  assert.match(table.rows[1].c1, /^3,17x, acima do limite em R\$\s300\.000,00$/);
  assert.ok(result.sources.some((row) => row.source_id === `covenant:${DEBT}` && row.basis === 'declared'));
});

test('dívida líquida: amortizar com o caixa não muda o índice; só o custo da mudança entra', async () => {
  setup();
  const { data } = await compare({ facility_id: h.FAC_CDI, alternatives: ALTERNATIVES, covenant: { covenant_title: 'Alavancagem líquida', ebitda_brl: 2000000, debt_brl: 5200000 } });
  assert.deepEqual(data.covenant.rows.map((row) => [row.after, row.change]), [['5200000.00', '0.00'], ['5205000.00', '5000.00'], ['5200000.00', '0.00']]);
  // Não se diz quanto amortizar: com caixa próprio, amortizar não resolve a dívida líquida.
  assert.equal(data.covenant.to_limit, null);
  assert.match(covenantNote(data.covenant), /Amortizar com o caixa não muda a dívida líquida/);
});

test('cobertura: troca os juros da operação no período pelos de cada estrutura, somados à parte pelas parcelas do quadro', async () => {
  setup();
  const input = { facility_id: h.FAC_CDI, alternatives: ALTERNATIVES, covenant: { covenant_title: 'Cobertura de juros', ebitda_brl: 2000000, interest_expense_brl: 900000, period_months: 12 } };
  const { data } = await compare(input);
  assert.deepEqual([data.covenant.kind, data.covenant.limit, data.covenant.declared.months], ['coverage', '≥ 2x', 12]);
  // Em 24 parcelas SAC mais juros, os juros de 12 meses são o que se pagou no período menos 12 parcelas de principal.
  const { through } = data.covenant.declared, twelve = data.monthly.filter((row) => row.on <= through), paid = (pick) => twelve.reduce((sum, row) => sum + cents(pick(row)), 0);
  assert.equal(twelve.length, 12);
  assert.equal(data.current.system, 'sac');
  const interest = (pick, { balance, term }) => paid(pick) - Math.round(cents(balance) * 12 / term), now = interest((row) => row.current, { balance: data.current.outstanding_brl, term: 24 });
  const expected = [now, ...data.alternatives.map((row, i) => interest((month) => month.alternatives[i], { balance: row.balance_after_brl, term: row.term_months }))];
  for (const [i, own] of expected.entries()) assert.ok(Math.abs(cents(data.covenant.rows[i].after) - (90000000 + own - now)) <= 12, `linha ${i}: ${data.covenant.rows[i].after}`);
  assert.ok(cents(data.covenant.rows[1].after) < 90000000, 'amortizar reduz os juros do período');
  assert.ok(cents(data.covenant.rows[2].after) > 90000000, 'alongar aumenta os juros do período');
  assert.match(covenantNote(data.covenant), /em 12 meses, informados por você\. Troca, nessa despesa, os juros desta operação até \d\d\/\d\d\/\d{4} pelos de cada estrutura/);
  // A comparação em si não muda por causa do covenant.
  const { data: alone } = await compare({ facility_id: h.FAC_CDI, alternatives: ALTERNATIVES });
  assert.deepEqual(alone.alternatives, data.alternatives);
  assert.equal(alone.covenant, undefined);
});

test('pagamento único: os juros do período correm mesmo sem parcela nele', async () => {
  setup();
  const covenant = { covenant_title: 'Cobertura de juros', ebitda_brl: 2000000, interest_expense_brl: 900000, period_months: 6 };
  const { data } = await compare({ facility_id: h.FAC_CDI, alternatives: [{ label: 'Pagamento único', system: 'bullet', cost_brl: 0 }], covenant });
  assert.equal(data.monthly.filter((row) => row.on <= data.covenant.declared.through && Number(row.alternatives[0])).length, 0);
  assert.ok(cents(data.covenant.rows[1].after) > 90000000, 'sem amortizar no período, os juros são maiores que os de hoje');
});

test('prefixada com parcelas semestrais: contam os juros corridos até o fim do período, e não só os pagos', () => {
  // 1,2 mi a 12% a.a. em 30/360, parcelas em seis e doze meses; o período é de três.
  const facility = { currency: 'BRL', rate_pct_year: '12', amortization: null, starts_on: '2026-01-10' }, asOf = '2026-06-10';
  const item = { status: 'available', outstanding: 1200000, as_of: asOf, cashflows: [{ due_on: '2026-12-10', principal_cents: 60000000 }, { due_on: '2027-06-10', principal_cents: 60000000 }] };
  const out = projectFixedAlternatives({ facility, item, asOf, basis: 'thirty_360', alternatives: [{ label: 'Amortizar', prepayment_brl: 400000, cost_brl: 0 }], interestMonths: 3 });
  assert.equal(out.ok, true, JSON.stringify(out));
  // Juros compostos em 90 de 360 dias: saldo × (1,12^0,25 − 1).
  const quarter = 1.12 ** 0.25 - 1;
  assert.equal(out.period_interest.through, '2026-09-10');
  for (const [i, balance] of [1200000, 800000].entries()) assert.ok(Math.abs(Number(out.period_interest.amounts[i]) - balance * quarter) < 0.02, out.period_interest.amounts[i]);
});

test('o que a pessoa não escreveu, a cláusula errada e o corte passado não viram conta', async () => {
  setup();
  const base = { facility_id: h.FAC_CDI, alternatives: ALTERNATIVES }, limit = { covenant_title: 'Alavancagem máxima', ebitda_brl: 2000000, debt_brl: 6400000 };
  assert.equal((await compare({ ...base, covenant: limit }, { texts: [JSON.stringify(base), 'EBITDA de 2.000.000'] })).error, 'assumption_not_declared');
  const expense = { covenant_title: 'Cobertura de juros', ebitda_brl: 2000000, interest_expense_brl: 900000, period_months: 12 };
  assert.equal((await compare({ ...base, covenant: expense }, { texts: [JSON.stringify(base), 'EBITDA de 2.000.000 e despesa de 900.000'] })).error, 'assumption_not_declared');
  assert.equal((await compare({ ...base, covenant: expense }, { texts: [JSON.stringify(base), 'EBITDA de 2.000.000 e despesa de 900.000 em 12 meses'] })).error, undefined);
  const missing = await compare({ ...base, covenant: { ...limit, covenant_title: 'Liquidez corrente' } });
  assert.equal(missing.error, 'covenant_not_found');
  assert.match(missing.data.message, /Registrados: .*Alavancagem máxima/);
  assert.doesNotMatch(missing.data.message, /Liquidez corrente/);
  assert.equal((await compare({ ...base, covenant: limit }, { asOf: '2026-01-15' })).error, 'covenant_historical');
  // Valor do lado errado e amortização maior que a dívida: a comparação continua, e o motivo aparece no lugar do covenant.
  for (const [covenant, reason] of [[{ ...expense, covenant_title: 'Alavancagem máxima' }, 'covenant_side_mismatch'], [{ ...limit, debt_brl: 300000 }, 'covenant_debt_below_prepayment']]) {
    const result = await compare({ ...base, covenant });
    assert.deepEqual([result.error, result.coverage, result.data.covenant.ok, result.data.covenant.reason], [undefined, 'partial', false, reason]);
    assert.ok(result.blocks.at(-1).text.length > 40);
  }
});

test('operação em IPCA: dívida tem conta, despesa de juros não', () => {
  const study = { current: { rate: { kind: 'ipca' }, outstanding_brl: '1200000.00' }, alternatives: [{ label: 'Amortizar', prepayment_brl: '200000.00', cost_brl: '0.00' }] };
  assert.equal(structureCovenant({ facts: factsOf(COVER), title: 'Cobertura', values: { ebitda_brl: 100, interest_expense_brl: 10, period_months: 12 }, study }).reason, 'covenant_ipca_expense');
  const debt = structureCovenant({ facts: factsOf(DEBT), title: 'Alavancagem', values: { ebitda_brl: 1000000, debt_brl: 5000000 }, study });
  assert.deepEqual(debt.to_limit, { amount: '2000000.00', within_balance: false });
  assert.match(covenantNote(debt), /precisa cair R\$\s2\.000\.000,00, mais do que o saldo desta operação\./);
  assert.equal(structureClause({ ...factsOf(DEBT), metric: 'Dívida de curto prazo / EBITDA' }, 'Curto prazo'), null);
});

test('formulário: cláusula escolhida exige os valores dela, e o guardado volta igual', () => {
  const debt = { title: 'Alavancagem máxima', kind: 'debt', name: 'Dívida bruta' }, expense = { title: 'Cobertura de juros', kind: 'coverage', name: 'Despesa financeira' };
  assert.deepEqual(covenantFromForm({ clause: null, ebitda: '10' }), {});
  assert.deepEqual(covenantFromForm({ clause: debt, ebitda: '2.000.000', value: '6.400.000,00', drop: '12,5' }).covenant, { covenant_title: 'Alavancagem máxima', ebitda_brl: 2000000, debt_brl: 6400000, ebitda_drop_pct: 12.5 });
  assert.equal(covenantFromForm({ clause: debt }).errors.length, 2);
  assert.deepEqual(covenantFromForm({ clause: expense, ebitda: '1', value: '0', months: '' }).errors, ['Covenant: escolha o período do EBITDA e da despesa.']);
  const value = covenantFromForm({ clause: expense, ebitda: '2.000.000', value: '900.000', months: '12' }).covenant;
  assert.ok(validCovenantStudy(value));
  assert.deepEqual(formFromCovenant(value), { title: 'Cobertura de juros', ebitda: '2.000.000,00', value: '900.000,00', months: '12', drop: '' });
  assert.equal(validCovenantStudy({ ...value, debt_brl: 1 }), false);
});

test('cenário guardado: o covenant vira linhas do quadro, com as premissas e o índice de cada estrutura', async () => {
  setup();
  const args = { facility_id: h.FAC_CDI, alternatives: ALTERNATIVES, covenant: { covenant_title: 'Alavancagem máxima', ebitda_brl: 2000000, debt_brl: 6400000, ebitda_drop_pct: 10 } };
  const { data } = await compare(args), steps = [{ seq: 1, tool: 'compare_debt_alternatives', status: 'ok', executed_at: `${TODAY}T12:00:00Z`, args, result: { data } }];
  const investigation = { id: h.FAC_CDI, title: 'Amortizar ou alongar', state: 'open', as_of: TODAY };
  const saved = describeSaved(investigation, steps);
  assert.match(saved.base_assumptions.join('; '), /covenant “Alavancagem máxima”: EBITDA de R\$\s2\.000\.000,00, dívida do covenant de R\$\s6\.400\.000,00, EBITDA 10% menor/);
  assert.deepEqual(saved.form.values.covenant, { title: 'Alavancagem máxima', ebitda: '2.000.000,00', value: '6.400.000,00', months: '', drop: '10' });
  const rows = compareSaved([{ investigation, steps }]).rows.filter((row) => row.id.startsWith('structure_covenant'));
  assert.deepEqual(rows.map((row) => row.label), ['Índice do covenant', 'Índice do covenant, EBITDA menor']);
  assert.match(rows[0].nature, /^Alavancagem máxima, limite ≤ 3x\./);
  assert.match(rows[0].bases[0].value, /^3,2x, acima do limite/);
  assert.match(rows[0].cells[0][0].value, /^2,85x, folga/);
});
