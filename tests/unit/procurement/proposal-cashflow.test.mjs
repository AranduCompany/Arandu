import test from 'node:test';
import assert from 'node:assert/strict';
import { proposalCashflow, proposalCashflowProblem, proposalCashflowText, proposalTermsText } from '../../../lib/finance/proposal-cashflow.mjs';
import { buildAmortizationSchedule } from '../../../lib/finance/amortization.mjs';
import { simulateIndexedCredit } from '../../../lib/finance/indexed-credit.mjs';
import { nationalBankHolidaysBetween } from '../../../lib/finance/brazil-bank-holidays.mjs';

const cents = (value) => BigInt(value.toFixed(2).replace('.', ''));
const PRE = { offered_amount: 6000000, interest_rate_month: 1.38, index: 'pre', term_months: 24, grace_months: 0, amortization: 'price', fees_amount: 45000 };
const CDI = { offered_amount: 12000000, index: 'cdi', index_spread: 3.1, term_months: 36, grace_months: 6, amortization: 'sac', fees_amount: 60000 };

test('prefixada: cada parcela é a do motor de amortização, na data mensal do crédito', () => {
  const flow = proposalCashflow({ terms: PRE, receivedOn: '2027-01-15' });
  const schedule = buildAmortizationSchedule({ system: 'price', principal: 6000000, monthlyRatePct: 1.38, termMonths: 24, feesAmount: 0 });
  assert.equal(flow.ok, true);
  assert.deepEqual(flow.payments.map((p) => [p.principal, p.interest]), schedule.rows.map((r) => [cents(r.amortization), cents(r.interest_paid)]));
  assert.deepEqual([flow.payments[0].due_on, flow.payments[1].due_on, flow.payments.at(-1).due_on], ['2027-02-15', '2027-03-15', '2029-01-15']);
  assert.equal(flow.payments.reduce((sum, p) => sum + p.principal, 0n), 600000000n);
  assert.deepEqual([flow.gross, flow.fees], ['6000000.00', '45000.00']);
});

test('CDI com carência: só juros nos primeiros meses e, depois, o cronograma do motor indexado sobre o mesmo principal', () => {
  const flow = proposalCashflow({ terms: CDI, receivedOn: '2027-01-15', annualDiPct: '14.9000' });
  assert.equal(flow.ok, true);
  assert.equal(flow.payments.length, 36);
  assert.ok(flow.payments.slice(0, 6).every((p) => p.principal === 0n && p.interest > 0n));
  const rest = simulateIndexedCredit({ startDate: '2027-07-15', termMonths: 30, system: 'sac', principal: 12000000, feesAmount: 0, mode: 'projection', annualDiPct: '14.9', percentage: '100', annualSpreadPct: '3.1',
    holidays: nationalBankHolidaysBetween('2027-01-15', '2030-01-15'), source: 'teste' });
  assert.deepEqual(flow.payments.slice(6).map((p) => [p.due_on, p.principal, p.interest]), rest.schedule.rows.map((r, i) => [rest.periods[i].end, cents(r.amortization), cents(r.interest_paid)]));
  assert.equal(flow.payments.reduce((sum, p) => sum + p.principal, 0n), 1200000000n);
  assert.ok(flow.assumptions.includes('cdi_constante') && flow.assumptions.includes('carencia_com_juros_pagos'));
});

test('tarifa não informada continua desconhecida e a hipótese é dita', () => {
  const { fees_amount: _fees, ...terms } = PRE;
  const flow = proposalCashflow({ terms, receivedOn: '2027-01-15' });
  assert.equal(flow.fees, null);
  assert.ok(flow.assumptions.includes('tarifas_nao_informadas'));
  assert.equal(proposalCashflow({ terms: { ...PRE, fees_amount: 0 }, receivedOn: '2027-01-15' }).fees, '0.00', 'zero declarado é zero');
});

test('o que a instituição não declarou impede a conta e é nomeado; nada é presumido', () => {
  const missing = proposalCashflowProblem({ offered_amount: 1000000, index: 'cdi', term_months: 12, amortization: 'sac' });
  assert.deepEqual(missing, { reason: 'terms_missing', missing: ['index_spread', 'grace_months'] });
  assert.equal(proposalCashflowText(missing), 'Falta a instituição informar: spread sobre o CDI e carência.');
  const of = (patch, currency) => proposalCashflowProblem({ ...PRE, ...patch }, currency)?.reason;
  assert.equal(of({ index: 'ipca' }), 'index_unsupported');
  assert.equal(of({ amortization: 'customizada' }), 'system_unsupported');
  assert.equal(of({ term_months: 121 }), 'term_unsupported');
  assert.equal(of({ grace_months: 24 }), 'grace_invalid');
  assert.equal(of({ amortization: 'bullet', grace_months: 3 }), 'grace_with_bullet');
  assert.equal(of({}, 'USD'), 'currency_unsupported');
  assert.equal(of({}, null), 'currency_unsupported', 'moeda não identificada não vira real');
  assert.equal(of({}), undefined);
  assert.equal(proposalCashflow({ terms: CDI, receivedOn: '2027-01-15' }).reason, 'cdi_unavailable');
  for (const day of ['2027-01-29', '2027-02-30', '', undefined]) assert.equal(proposalCashflow({ terms: PRE, receivedOn: day }).reason, 'received_on_invalid', String(day));
  assert.equal(proposalCashflowText({ reason: 'codigo_novo' }), 'O cálculo não aceita os termos desta proposta.');
});

test('condições em uma linha, só com o que foi declarado', () => {
  assert.equal(proposalTermsText(CDI), 'CDI + 3,1% a.a., 36 meses, 6 meses de carência, SAC');
  assert.equal(proposalTermsText(PRE), '1,38% a.m., 24 meses, Price');
  assert.equal(proposalTermsText({ index: 'ipca', index_spread: 7, term_months: 1 }), 'IPCA + 7% a.a., 1 mês');
  assert.equal(proposalTermsText({}), '');
});
