import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageLimit, coverageWithProposals, proposalInterest, validCdi } from '../../../lib/finance/coverage-proposals.mjs';
import { debtLimit } from '../../../lib/finance/covenant-proposals.mjs';
import { covenantStudyText } from '../../../lib/finance/dossier-effects.mjs';

const facts = { metric: 'EBITDA / despesa financeira', operator: 'ge', threshold: 2, unit: 'ratio' };
const pre = { index: 'pre', interest_rate_month: 1, offered_amount: 1000000, term_months: 24, amortization: 'price', grace_months: 6 };
const offer = (id, terms = {}, currency = 'BRL') => ({ id, provider_name: id, currency, terms: { ...pre, ...terms } });
const run = (input) => coverageWithProposals({ facts, ebitda: '4600000.00', expense: '2000000.00', months: 3, startOn: '2027-01-01', proposals: [offer('a')], ...input });
const interest = (terms, more = {}) => proposalInterest({ terms: { ...pre, ...terms }, currency: 'BRL', months: 3, startOn: '2027-01-01', ...more });

test('só cobertura mínima de despesa financeira ou juros entra; dívida, serviço da dívida e teto ficam fora', () => {
  assert.deepEqual(coverageLimit(facts), { name: 'despesa financeira' });
  assert.deepEqual(coverageLimit({ ...facts, metric: 'EBITDA / juros líquidos', operator: 'gt' }), { name: 'juros líquidos' });
  for (const other of [{ metric: 'Dívida líquida / EBITDA', operator: 'le' }, { metric: 'EBITDA / serviço da dívida (juros e principal)' }, { metric: 'EBITDA / serviço da dívida com juros' }, { operator: 'le' }, { unit: 'percent' }, { threshold: 0 }, { metric: 'Liquidez corrente' }])
    assert.equal(coverageLimit({ ...facts, ...other }), null, JSON.stringify(other));
  // Nenhuma cláusula cai nas duas contas.
  assert.equal(debtLimit(facts), null);
});

test('juros do período: só os meses informados, com carência paga todo mês e contrato mais curto que o período', () => {
  assert.deepEqual(interest({}), { ok: true, interest: 3000000n });
  assert.equal(interest({}, { months: 6 }).interest, 6000000n);
  const short = interest({ term_months: 2, grace_months: 0, amortization: 'sac' }, { months: 12 });
  assert.equal(short.interest, 1500000n, '1% de 1 mi e 1% de 500 mil, sem inventar meses depois do fim');
});

test('pagamento único: conta os juros que correram, mesmo sem pagamento no período', () => {
  assert.equal(interest({ amortization: 'bullet', grace_months: 0 }).interest, 3030100n, '1 mi × (1,01³ − 1)');
  assert.equal(interest({ amortization: 'bullet', grace_months: 0, term_months: 2 }, { months: 12 }).interest, 2010000n);
});

test('CDI: sem a premissa a proposta fica sem conta e as outras continuam; com ela, sobe junto', () => {
  const cdi = { index: 'cdi', index_spread: 3, interest_rate_month: null };
  const out = run({ proposals: [offer('c', cdi), offer('p')] });
  assert.deepEqual(out.rows.map((row) => [row.amount, row.reason]), [[null, 'cdi_unavailable'], ['30000.00', undefined]]);
  assert.match(out.rows[0].text, /informe o CDI/);
  const at = (cdiPct) => Number(run({ cdiPct, proposals: [offer('c', cdi)] }).rows[0].amount);
  assert.ok(at(10) > 0 && at(15) > at(10));
  for (const pct of [0, -1, 101, 10.12345, NaN, '10']) assert.equal(validCdi(pct), false, String(pct));
  assert.equal(run({ cdiPct: 101 }).reason, 'cdi_not_valid');
});

test('índice, limite exato e queda do EBITDA saem do mesmo motor da folga', () => {
  const out = run({ ebitda: '4060000.00', ebitdaDropPct: 10 });
  assert.deepEqual([out.today[0].ratio, out.today[0].within, out.today[0].room], ['2.0300', true, '30000.00']);
  assert.deepEqual([out.rows[0].expense_after, out.rows[0].cases[0].ratio, out.rows[0].cases[0].within, out.rows[0].cases[0].room], ['2030000.00', '2.0000', true, '0.00']);
  assert.equal(out.rows[0].cases[1].within, false);
  assert.equal(run({ ebitda: '4060000.00', facts: { ...facts, operator: 'gt' } }).rows[0].cases[0].within, false);
  assert.deepEqual(run({ expense: '0' }).today, [{ key: 'declared', ratio: null, within: true, room: null }]);
});

test('juros da operação quitada só saem quando informados, e nunca passam da despesa', () => {
  assert.equal(run().declared.payoff_interest, null);
  assert.equal(run({ payoffInterest: '50000.00' }).rows[0].expense_after, '1980000.00');
  assert.equal(run({ payoffInterest: '2000000.01' }).reason, 'payoff_interest_above_expense');
});

test('entrada ausente ou fora da faixa é recusada; proposta sem dado ou em outra moeda diz o motivo sem número', () => {
  for (const input of [{ ebitda: '0' }, { ebitda: null }, { expense: '' }, { expense: '-1.00' }, { payoffInterest: 'x' }]) assert.equal(run(input).reason, 'values_not_declared', JSON.stringify(input));
  for (const months of [null, 0, 4, 24]) assert.equal(run({ months }).reason, 'period_not_declared');
  assert.equal(run({ facts: { ...facts, operator: 'le' } }).reason, 'covenant_not_supported');
  const out = run({ proposals: [offer('a', { interest_rate_month: null }), offer('b', {}, 'USD'), offer('c', {}, null), offer('d', { index: 'ipca' }), offer('e', { amortization: 'bullet', grace_months: 3 })] });
  assert.ok(out.rows.every((row) => row.amount === null && row.cases === undefined && row.text.length > 10 && !/plano/.test(row.text)), JSON.stringify(out.rows));
  assert.match(out.rows[0].text, /taxa mensal/);
  // A correção pelo IPCA pode ou não ser despesa financeira: quem diz é o contrato, e a conta não escolhe por ele.
  assert.deepEqual([out.rows[3].reason, /correção da dívida/.test(out.rows[3].text)], ['index_unsupported', true]);
  assert.equal(run({ proposals: [offer('s', { index: 'selic' })] }).rows[0].text, 'A conta aceita propostas prefixadas ou em CDI; esta usa outro indexador.');
});

test('dossiê: as premissas, o período e os juros somados aparecem na frase', () => {
  const study = run({ cdiPct: 14.9, payoffInterest: '50000.00', proposals: [offer('Atlas'), offer('Orbe', { interest_rate_month: null })] });
  const text = covenantStudyText({ study, title: 'Cobertura de juros', limit: '≥ 2x', settled: 'Giro' }), plain = (value) => value.replace(/\u00a0/g, ' ');
  assert.equal(plain(text.premises), 'Valores informados nesta sessão: valores de um trimestre, EBITDA de R$ 4.600.000,00, despesa financeira de R$ 2.000.000,00, CDI de 14,9% ao ano, quitação de Giro, com R$ 50.000,00 de juros a menos.');
  assert.equal(plain(text.lines[1]), 'Com Atlas, mais R$ 30.000,00 de juros no período: 2,32x, dentro do limite, com folga de R$ 320.000,00 de despesa.');
  const below = covenantStudyText({ study: run({ ebitda: '3900000.00' }), title: 'Cobertura de juros', limit: '≥ 2x' });
  assert.match(plain(below.lines[0]), /abaixo do mínimo, com R\$ 50\.000,00 de despesa além do que ele permite/);
  assert.match(text.lines[2], /^Orbe: falta a instituição informar/);
});
