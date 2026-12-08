import test from 'node:test';
import assert from 'node:assert/strict';
import { commonCreditScenarios, validateCommonScenario, MAX_COMMON_SCENARIOS, MAX_COMMON_PROPOSALS } from '../../../lib/finance/credit-scenario.mjs';
import { estimateCreditTotalCost } from '../../../lib/finance/products.mjs';

const pre = (rate, fees = 0, extra = {}) => ({ interest_rate_month: rate, index: 'pre', amortization: 'price', grace_months: 0, fees_amount: fees, ...extra });
const base = [{ label: 'Base', amount: 100000, term: 24 }];

test('cálculo confere com o motor de crédito no mesmo valor e prazo do cenário', () => {
  const out = commonCreditScenarios('credit', [{ id: 'a', provider_name: 'Alfa', terms: pre(2, 100) }], base);
  const expected = estimateCreditTotalCost({ offered_amount: 100000, interest_rate_month: 2, term_months: 24, fees_amount: 100, index: 'pre', amortization: 'price', grace_months: 0 });
  const row = out.scenarios[0].rows[0];
  assert.equal(row.estimate, true);
  assert.equal(row.total_cost, expected.total_cost);
  assert.equal(row.installment, expected.installment);
  assert.equal(out.scenarios[0].offered_amount, 100000);
  assert.equal(out.scenarios[0].term_months, 24);
});

test('o cenário comum substitui valor e prazo das propostas, mantendo a taxa declarada', () => {
  const terms = { ...pre(1.5), offered_amount: 999, term_months: 6 };
  const out = commonCreditScenarios('credit', [{ id: 'a', terms }], [{ amount: 50000, term: 12 }]);
  assert.equal(out.scenarios[0].rows[0].interest_rate_month, 1.5);
  assert.equal(out.scenarios[0].rows[0].total_cost > 50000, true);
});

test('indexado, amortização customizada, carência e moeda não-BRL recusam o número com motivo', () => {
  const proposals = [
    { id: 'idx', terms: { ...pre(2), index: 'cdi' } },
    { id: 'custom', terms: { ...pre(2), amortization: 'customizada' } },
    { id: 'grace', terms: { ...pre(2), grace_months: 3 } },
    { id: 'usd', currency: 'USD', terms: pre(2) }
  ];
  const rows = commonCreditScenarios('credit', proposals, base).scenarios[0].rows;
  for (const row of rows) {
    assert.equal(row.estimate, false, row.proposal_id);
    assert.equal(typeof row.reason, 'string');
    assert.equal('total_cost' in row, false);
  }
  assert.match(rows[0].reason, /CDI/);
  assert.match(rows[1].reason, /CUSTOMIZADA/);
  assert.match(rows[2].reason, /carência/);
  assert.match(rows[3].reason, /BRL/);
});

test('SAC e pagamento único entram no cenário comum com o cronograma do motor', () => {
  const proposals = [
    { id: 'price', terms: pre(2) },
    { id: 'sac', terms: { ...pre(2), amortization: 'sac' } },
    { id: 'bullet', terms: { ...pre(2), amortization: 'bullet' } }
  ];
  const rows = commonCreditScenarios('credit', proposals, base).scenarios[0].rows;
  assert.ok(rows.every((row) => row.estimate === true));
  const sac = rows[1];
  assert.equal(sac.system, 'sac');
  assert.ok(sac.installment > sac.last_installment, 'SAC começa com a parcela maior');
  assert.deepEqual(sac.inputs, { offered_amount: 100000, interest_rate_month: 2, term_months: 24, fees_amount: 0, amortization: 'sac' });
  assert.equal(rows[2].system, 'bullet');
  assert.equal(rows[2].installment, rows[2].total_cost);
});

test('campo ausente é reportado como ausência, nunca como zero', () => {
  const terms = pre(2);
  delete terms.fees_amount;
  const row = commonCreditScenarios('credit', [{ id: 'a', terms }], base).scenarios[0].rows[0];
  assert.equal(row.estimate, false);
  assert.match(row.reason, /Ausência não é zero/);
  assert.equal('total_cost' in row, false);
});

test('diferença entre estimativas só existe com duas ou mais calculáveis e não aponta vencedora', () => {
  const one = commonCreditScenarios('credit', [{ id: 'a', terms: pre(2) }, { id: 'b', terms: { ...pre(2), index: 'cdi' } }], base).scenarios[0];
  assert.equal(one.spread, null);
  assert.equal(one.estimable_count, 1);

  const two = commonCreditScenarios('credit', [{ id: 'a', terms: pre(1) }, { id: 'b', terms: pre(3) }], base).scenarios[0];
  assert.equal(two.estimable_count, 2);
  assert.equal(two.spread.difference, Math.round((two.spread.max - two.spread.min) * 100) / 100);
  assert.ok(two.spread.difference > 0);
});

test('saída não contém ranking, vencedora ou recomendação', () => {
  const out = commonCreditScenarios('credit', [{ id: 'a', terms: pre(1) }, { id: 'b', terms: pre(3) }], base);
  const json = JSON.stringify(out).toLowerCase();
  for (const word of ['rank', 'winner', 'vencedor', 'melhor', 'recomend', 'best']) {
    // "recomenda" aparece apenas na negação do aviso ("não recomenda").
    if (word === 'recomend') continue;
    assert.equal(json.includes(word), false, word);
  }
  assert.match(out.notice, /não recomenda/);
});

test('produto não-crédito e entradas inválidas são recusados', () => {
  assert.throws(() => commonCreditScenarios('acquiring', [], base), /apenas para propostas de crédito/);
  assert.throws(() => commonCreditScenarios('credit', [], []), /de 1 a 5 cenários/);
  assert.throws(() => commonCreditScenarios('credit', [], Array.from({ length: MAX_COMMON_SCENARIOS + 1 }, () => base[0])), /de 1 a 5/);
  assert.throws(() => commonCreditScenarios('credit', Array.from({ length: MAX_COMMON_PROPOSALS + 1 }, (_, i) => ({ id: String(i), terms: pre(1) })), base), /limite de 50/);
});

test('validação de cenário: valor, prazo inteiro e texto com vírgula', () => {
  assert.equal(validateCommonScenario({ amount: '10000,00', term: 12 }).ok, true);
  assert.equal(validateCommonScenario({ amount: 0, term: 12 }).ok, false);
  assert.equal(validateCommonScenario({ amount: 1000, term: 12.5 }).ok, false);
  assert.equal(validateCommonScenario({ amount: 1000, term: 601 }).ok, false);
  assert.equal(validateCommonScenario({ amount: 'abc', term: 12 }).ok, false);
  const ok = validateCommonScenario({ amount: '1500,5', term: '12', label: '   ' });
  assert.deepEqual(ok.value, { label: 'Cenário', amount: 1500.5, term: 12 });
});

test('instituição sem nome recebe rótulo neutro; lista vazia de propostas é aceita', () => {
  const out = commonCreditScenarios('credit', [{ id: 'a', terms: pre(1) }], base);
  assert.equal(out.columns[0].provider_name, 'Instituição');
  const empty = commonCreditScenarios('credit', [], base);
  assert.deepEqual(empty.scenarios[0].rows, []);
  assert.equal(empty.scenarios[0].spread, null);
});

// ---- Regressão: defeitos reportados na revisão independente da ARA-18 ----
import { scenarioProposalsFor } from '../../../lib/finance/credit-scenario.mjs';
import { externalComparisonProposal } from '../../../lib/finance/external-proposals.mjs';

const externalRow = (overrides = {}) => ({
  id: 'ext-1', rfq_id: 'rfq-1', provider_id: 'prov-1', provider_name: 'Externa Delta', current_version: 1,
  terms: pre(2), currency: null, rfq_revision: 1, recorded_at: '2026-12-01T10:00:00Z', recorded_by: 'Compradora',
  received_at: '2026-12-01T09:00:00Z', channel: 'e-mail', source_reference: 'Anexo 1', decision_allowed: true,
  ...overrides
});

test('D1: proposta externa sem moeda declarada não recebe estimativa como se fosse BRL', () => {
  const rfq = { proposals: [], external_decision_alternatives: [externalComparisonProposal(externalRow({ currency: null }))] };
  const cell = commonCreditScenarios('credit', scenarioProposalsFor(rfq), base).scenarios[0].rows[0];
  assert.equal(cell.estimate, false);
  assert.match(cell.reason, /não declarou a moeda/);
  assert.equal('total_cost' in cell, false);
});

test('D1: fluxo completo da RFQ preserva origin ao chegar ao motor', () => {
  const external = externalComparisonProposal(externalRow({ currency: 'BRL' }));
  const rfq = { proposals: [{ id: 'portal-1', provider_name: 'Portal', terms: pre(1.5) }], external_decision_alternatives: [external] };
  const list = scenarioProposalsFor(rfq);
  assert.equal(list.find((p) => p.id === 'ext-1').origin, 'buyer_recorded_external');
  const out = commonCreditScenarios('credit', list, base);
  assert.equal(out.columns.find((c) => c.id === 'ext-1').currency, 'BRL');
  assert.equal(out.scenarios[0].rows.find((r) => r.proposal_id === 'ext-1').estimate, true);
});

test('D1: externa declarada em moeda não-BRL é recusada, sem conversão', () => {
  const out = commonCreditScenarios('credit', [externalComparisonProposal(externalRow({ currency: 'USD' }))], base);
  assert.equal(out.scenarios[0].rows[0].estimate, false);
  assert.match(out.scenarios[0].rows[0].reason, /BRL/);
});

test('D1: proposta do portal sem moeda continua BRL (comportamento preservado)', () => {
  const out = commonCreditScenarios('credit', [{ id: 'p', terms: pre(2) }], base);
  assert.equal(out.scenarios[0].rows[0].estimate, true);
});

test('scenarioProposalsFor não duplica por id; portal prevalece; entrada vazia devolve lista vazia', () => {
  const ext = externalComparisonProposal(externalRow());
  const list = scenarioProposalsFor({ proposals: [{ id: 'ext-1', terms: pre(1) }], external_decision_alternatives: [ext] });
  assert.equal(list.length, 1);
  assert.equal(list[0].origin, undefined);
  assert.deepEqual(scenarioProposalsFor({}), []);
});

test('D2: 0,001 é recusado (arredondaria para zero) em todas as entradas', () => {
  const checked = validateCommonScenario({ amount: 0.001, term: 12 });
  assert.equal(checked.ok, false);
  assert.match(checked.reason, /0,01/);
  assert.equal(validateCommonScenario({ amount: '0,001', term: 12 }).ok, false);
  assert.throws(() => commonCreditScenarios('credit', [], [{ amount: 0.001, term: 12 }]), /0,01/);
});

test('D2: 0,004 também é recusado depois do arredondamento; 0,005 vira 0,01', () => {
  assert.equal(validateCommonScenario({ amount: 0.004, term: 12 }).ok, false);
  const half = validateCommonScenario({ amount: 0.005, term: 12 });
  assert.equal(half.ok, true);
  assert.equal(half.value.amount, 0.01);
});

test('valores fracionários em vírgula e ponto são normalizados a centavos', () => {
  assert.equal(validateCommonScenario({ amount: '1234,56', term: 12 }).value.amount, 1234.56);
  assert.equal(validateCommonScenario({ amount: 1234.565, term: 12 }).value.amount, 1234.57);
});

test('limites monetários: teto de 1 trilhão aceito; acima recusado; NaN e infinito recusados', () => {
  assert.equal(validateCommonScenario({ amount: 1e12, term: 12 }).ok, true);
  assert.equal(validateCommonScenario({ amount: 1e12 + 1, term: 12 }).ok, false);
  assert.equal(validateCommonScenario({ amount: Number.NaN, term: 12 }).ok, false);
  assert.equal(validateCommonScenario({ amount: Number.POSITIVE_INFINITY, term: 12 }).ok, false);
  assert.equal(validateCommonScenario({ amount: 'abc', term: 12 }).ok, false);
});

test('coerência no mínimo: R$ 0,01 em 1 mês, taxa 2% a.m. → parcela e total = 0,01 (sem valor negativo ou não finito)', () => {
  const row = commonCreditScenarios('credit', [{ id: 'p', terms: pre(2, 0) }], [{ amount: 0.01, term: 1 }]).scenarios[0].rows[0];
  assert.equal(row.estimate, true);
  assert.equal(row.installment, 0.01);
  assert.equal(row.total_cost, 0.01);
});

test('carência hipotética comum não altera oferta e alimenta cronograma e VP', async () => {
  const { buildAmortizationSchedule, presentValueSchedule } = await import('../../../lib/finance/amortization.mjs');
  const terms = pre(1, 0, { amortization: 'sac', grace_months: 3 });
  const out = commonCreditScenarios('credit', [{ id: 'a', terms }, { id: 'b', terms: pre(1, 0, { amortization: 'bullet' }) }], [{ amount: 1000, term: 4, graceMonths: 2 }]);
  const [row, bullet] = out.scenarios[0].rows;
  assert.equal(terms.grace_months, 3);
  assert.equal(row.declared_grace_months, 3);
  assert.equal(row.total_cost, 1035);
  assert.equal(bullet.estimate, false);
  const input = { system: row.inputs.amortization, principal: row.inputs.offered_amount, monthlyRatePct: row.inputs.interest_rate_month, termMonths: row.inputs.term_months, feesAmount: row.inputs.fees_amount, grace: row.inputs.grace };
  assert.equal(buildAmortizationSchedule(input).totals.total_cost, row.total_cost);
  assert.equal(presentValueSchedule(input, 1).total, 1000);
  assert.equal(validateCommonScenario({ amount: 1000, term: 4, graceMonths: 4 }).ok, false);
  assert.equal(validateCommonScenario({ amount: 1000, term: 4, graceMonths: -1 }).ok, false);
});
