import test from 'node:test';
import assert from 'node:assert/strict';
import { proposalCashflow, proposalCashflowMissing, proposalCashflowProblem, proposalCashflowText, proposalCompletionText, proposalDataRequest, proposalTermsText } from '../../../lib/finance/proposal-cashflow.mjs';
import { buildAmortizationSchedule } from '../../../lib/finance/amortization.mjs';
import { simulateIndexedCredit } from '../../../lib/finance/indexed-credit.mjs';
import { simulateIpcaCredit } from '../../../lib/finance/ipca-indexed-credit.mjs';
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
  assert.equal(of({ index: 'selic', index_spread: 2 }), 'index_unsupported');
  assert.equal(proposalCashflowText({ reason: 'terms_missing', missing: proposalCashflowProblem({ ...PRE, index: 'ipca' }).missing }), 'Falta a instituição informar: juros acima do IPCA.');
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

test('casos de borda: centavos fecham com o valor ofertado, taxa zero, uma parcela só, ano bissexto e carência até o último mês', () => {
  const run = (patch, on = '2027-01-15') => proposalCashflow({ terms: { ...(patch.index === 'cdi' ? CDI : PRE), ...patch }, receivedOn: on, annualDiPct: '14.9' });
  const principal = (flow) => flow.payments.reduce((sum, p) => sum + p.principal, 0n);
  for (const patch of [{ offered_amount: 1000000.01 }, { offered_amount: 333333.33, term_months: 7 }, { offered_amount: 1e12 }, { index: 'cdi', offered_amount: 333333.33, term_months: 7, grace_months: 2 }, { amortization: 'sac', term_months: 11, offered_amount: 100000.07 }]) {
    const flow = run(patch);
    assert.equal(principal(flow), cents(patch.offered_amount), JSON.stringify(patch));
    assert.ok(flow.payments.every((p) => p.principal >= 0n && p.interest >= 0n));
  }
  const free = run({ interest_rate_month: 0, term_months: 3, offered_amount: 100 });
  assert.deepEqual(free.payments.map((p) => [p.principal, p.interest]), [[3333n, 0n], [3333n, 0n], [3334n, 0n]], 'o arredondamento fica na última parcela');
  assert.deepEqual(run({ term_months: 1 }).payments.map((p) => p.due_on), ['2027-02-15']);
  assert.deepEqual(run({ term_months: 13 }, '2027-02-28').payments.map((p) => p.due_on).at(-1), '2028-03-28');
  const grace = run({ index: 'cdi', term_months: 6, grace_months: 5 });
  assert.deepEqual(grace.payments.map((p) => p.principal > 0n), [false, false, false, false, false, true]);
  // Valor que nem dá um centavo por parcela não vira cronograma.
  assert.equal(run({ offered_amount: 0.03, term_months: 12 }).ok, false);
});

test('pagamento único diz que os juros se acumulam até o vencimento; com uma parcela não há o que supor', () => {
  const bullet = (term_months) => proposalCashflow({ terms: { ...PRE, amortization: 'bullet', term_months }, receivedOn: '2027-01-15' });
  assert.equal(bullet(12).payments.length, 1);
  assert.ok(bullet(12).assumptions.includes('juros_so_no_vencimento'));
  assert.ok(!bullet(1).assumptions.includes('juros_so_no_vencimento'));
  assert.ok(!proposalCashflow({ terms: PRE, receivedOn: '2027-01-15' }).assumptions.includes('juros_so_no_vencimento'));
});

test('condições em uma linha, só com o que foi declarado', () => {
  assert.equal(proposalTermsText(CDI), 'CDI + 3,1% a.a., 36 meses, 6 meses de carência, SAC');
  assert.equal(proposalTermsText(PRE), '1,38% a.m., 24 meses, Price');
  assert.equal(proposalTermsText({ index: 'ipca', index_spread: 7, term_months: 1 }), 'IPCA + 7% a.a., 1 mês');
  assert.equal(proposalTermsText({}), '');
});

const IPCA = { offered_amount: 3000000, index: 'ipca', index_spread: 6.5, term_months: 24, grace_months: 0, amortization: 'sac', fees_amount: 0 };
const principalOf = (flow) => flow.payments.reduce((sum, p) => sum + p.principal, 0n), interestOf = (flow) => flow.payments.reduce((sum, p) => sum + p.interest, 0n);

test('IPCA: parcelas do motor da carteira, com o índice constante; a correção fica à parte e o resto fecha com o valor ofertado', () => {
  for (const amortization of ['price', 'sac']) {
    const flow = proposalCashflow({ terms: { ...IPCA, amortization }, receivedOn: '2027-01-15', annualIpcaPct: '4.4300' });
    const engine = simulateIpcaCredit({ balance: '3000000.00', firstPaymentCompetence: '2027-02', termMonths: 24, system: amortization, spreadPctYear: '6.5', lagMonths: 0, negativeAllowed: true, assumption: { kind: 'annual_pct', value: '4.4300' } });
    assert.deepEqual(flow.payments.map((p) => [p.due_on.slice(0, 7), p.principal, p.interest]), engine.periods.map((p) => [p.period_end, p.principal_cents, p.interest_cents]), amortization);
    assert.deepEqual([flow.payments[0].due_on, flow.payments.at(-1).due_on], ['2027-02-15', '2029-01-15']);
    assert.equal(principalOf(flow) - cents(Number(flow.correction)), 300000000n);
    assert.ok(Number(flow.correction) > 0);
    assert.ok(flow.assumptions.includes('ipca_constante') && flow.assumptions.includes('ipca_corrige_todo_mes') && !flow.assumptions.includes('cdi_constante'));
  }
  assert.equal(proposalCashflow({ terms: PRE, receivedOn: '2027-01-15' }).correction, undefined, 'só a proposta em IPCA tem correção');
});

test('IPCA: a defasagem que a proposta não declara não muda nenhuma parcela, porque o índice é constante', () => {
  const at = (lagMonths) => simulateIpcaCredit({ balance: '3000000.00', firstPaymentCompetence: '2027-02', termMonths: 24, system: 'price', spreadPctYear: '6.5', lagMonths, negativeAllowed: false, assumption: { kind: 'annual_pct', value: '4.4300' } }).periods.map((p) => [p.principal_cents, p.interest_cents]);
  assert.deepEqual(at(1), at(0));
  assert.deepEqual(at(2), at(0));
});

test('IPCA com carência: juros reais pagos todo mês e o principal parado continua sendo corrigido', () => {
  const flow = proposalCashflow({ terms: { ...IPCA, grace_months: 6 }, receivedOn: '2027-01-15', annualIpcaPct: '4.43' });
  assert.equal(flow.payments.length, 24);
  assert.ok(flow.payments.slice(0, 6).every((p) => p.principal === 0n && p.interest > 0n));
  assert.ok(flow.payments[5].interest > flow.payments[0].interest, 'a base dos juros cresce com a correção');
  const updated = 3000000 * 1.0443 ** 0.5;
  assert.ok(Math.abs(Number(flow.payments[6].principal) / 100 - updated * 1.0443 ** (1 / 12) / 18) < 0.05);
  assert.equal(principalOf(flow) - cents(Number(flow.correction)), 300000000n);
});

test('IPCA em pagamento único: principal corrigido e juros reais acumulados, pagos só no vencimento', () => {
  const flow = proposalCashflow({ terms: { ...IPCA, amortization: 'bullet' }, receivedOn: '2027-01-15', annualIpcaPct: '4.43' });
  assert.equal(flow.payments.length, 1);
  assert.equal(flow.payments[0].due_on, '2029-01-15');
  assert.ok(Math.abs(Number(flow.payments[0].principal) / 100 - 3000000 * 1.0443 ** 2) < 0.2);
  assert.ok(Math.abs(Number(flow.payments[0].principal + flow.payments[0].interest) / 100 - 3000000 * (1.0443 * 1.065) ** 2) < 0.3);
  assert.ok(flow.assumptions.includes('juros_so_no_vencimento'));
});

test('IPCA: sem o acumulado não há conta; negativo é recusado porque a proposta não diz a regra; zero é zero', () => {
  const at = (annualIpcaPct, terms = IPCA) => proposalCashflow({ terms, receivedOn: '2027-01-15', annualIpcaPct });
  assert.equal(at(null).reason, 'ipca_unavailable');
  assert.equal(at('-0.2100').reason, 'ipca_negative');
  assert.match(proposalCashflowText(at('-0.2100')), /não diz se inflação negativa reduz a dívida/);
  const flat = at('0.0000');
  assert.deepEqual([flat.correction, principalOf(flat)], ['0.00', 300000000n]);
  const free = at('4.43', { ...IPCA, index_spread: 0, amortization: 'price' });
  assert.equal(interestOf(free), 0n);
  assert.equal(proposalCashflowProblem({ ...IPCA, index_spread: 101 }).reason, 'terms_missing');
});

test('o que falta vira pedido: à própria instituição antes do envio, e a todas sem dizer qual proposta está incompleta', () => {
  const { index: _index, grace_months: _grace, ...partial } = PRE;
  const missing = proposalCashflowMissing(partial);
  assert.deepEqual(missing.map((item) => item.field), ['index', 'grace_months']);
  assert.equal(proposalCompletionText(missing), 'Sem indexador e carência, a empresa não consegue calcular as parcelas desta proposta. Se não há carência, informe 0.');
  // O formulário envia texto; carência "0" é resposta. Juros acima do IPCA são o campo de spread.
  assert.deepEqual(proposalCashflowMissing({ ...PRE, offered_amount: '6000000', term_months: '24', grace_months: '0' }), []);
  assert.deepEqual(proposalCashflowMissing({ ...PRE, index: 'ipca' }).map((item) => item.field), ['index_spread']);
  // Recusa que não se resolve preenchendo não vira pedido.
  for (const terms of [{ ...PRE, index: 'selic' }, { ...partial, amortization: 'customizada' }]) assert.deepEqual(proposalCashflowMissing(terms), []);

  const text = proposalDataRequest([{ provider_name: 'Banco Atlas', terms: partial }, { provider_name: 'Orbe', terms: { ...CDI, index_spread: null } }, { terms: PRE }]);
  assert.equal(text, 'Para calcularmos as parcelas, confira se a sua proposta informa: indexador, carência e percentual do CDI ou spread. Se não há carência, informe 0. Se faltar algum dado, envie uma nova versão da proposta.');
  assert.doesNotMatch(text, /Atlas|Orbe|\b[23]\b/);
  assert.equal(proposalDataRequest([{ terms: PRE }]), null);
  assert.equal(proposalDataRequest([]), null);
});

test('percentual do CDI: a taxa de cada dia útil é a do CDI vezes o percentual, e só o declarado entra na conta', () => {
  const { index_spread: _spread, ...bare } = CDI;
  const terms = { ...bare, index_percentage: '110' }, month = { ...terms, offered_amount: 1000000, term_months: 1, grace_months: 0, amortization: 'bullet' };
  const flow = (of) => proposalCashflow({ terms: of, receivedOn: '2027-01-15', annualDiPct: '14.9' });
  // Conta à parte, em ponto flutuante: dias úteis do mês, taxa diária do CDI vezes 1,1, capitalizada.
  const holidays = new Set(nationalBankHolidaysBetween('2027-01-15', '2027-02-15'));
  let days = 0;
  for (let day = Date.UTC(2027, 0, 15); day < Date.UTC(2027, 1, 15); day += 86400000) {
    const date = new Date(day);
    if (![0, 6].includes(date.getUTCDay()) && !holidays.has(date.toISOString().slice(0, 10))) days += 1;
  }
  const daily = Number((1.149 ** (1 / 252) - 1).toFixed(8)), expected = 1000000 * ((1 + daily * 1.1) ** days - 1);
  assert.ok(Math.abs(Number(flow(month).payments[0].interest) / 100 - expected) < 0.05, `${flow(month).payments[0].interest} × ${expected}`);
  // 100% do CDI mais spread é a mesma oferta que "CDI + spread"; os dois juntos somam; zero de spread é o mesmo que nenhum.
  assert.deepEqual(flow({ ...CDI, index_percentage: 100 }).payments, flow(CDI).payments);
  assert.deepEqual(flow({ ...terms, index_spread: 0 }).payments, flow(terms).payments);
  assert.ok(flow({ ...month, index_spread: 2 }).payments[0].interest > flow(month).payments[0].interest);
  assert.deepEqual(flow({ ...terms, index_percentage: 100 }).payments, flow({ ...CDI, index_spread: 0 }).payments);
  // Percentual inválido não vira 100%.
  for (const bad of [0, -1, 1001, 'abc']) assert.deepEqual(proposalCashflowProblem({ ...terms, index_percentage: bad })?.missing, ['index_spread'], String(bad));
  assert.deepEqual(proposalCashflowMissing(terms), []);
  assert.equal(proposalTermsText(terms), '110% do CDI, 36 meses, 6 meses de carência, SAC');
});
