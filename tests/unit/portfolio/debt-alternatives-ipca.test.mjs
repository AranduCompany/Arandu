import test from 'node:test';
import assert from 'node:assert/strict';
import { projectIpcaAlternatives } from '../../../lib/finance/debt-alternatives.mjs';
import { simulateIpcaCredit } from '../../../lib/finance/ipca-indexed-credit.mjs';
import { alternativeRows, alternativesBlocks, alternativesBoundary, alternativesFromForm, alternativesReasonText, formFromAlternatives, hypothesisTexts, indexText, rateText } from '../../../lib/finance/debt-alternatives-copy.mjs';

const contract = { balance: '1000000.00', firstPaymentCompetence: '2027-01', termMonths: 24, system: 'sac', spreadPctYear: '6', lagMonths: 1, negativeAllowed: false };
const exposure = { classification: 'calculable_ipca', facility_id: 'i1', balance: { outstanding: '1000000.00', as_of: '2026-12-20' }, starts_on: '2024-12-15', payment_day: '15', contract };
// Índice publicado até novembro; dezembro em diante é hipótese.
const observations = [['2026-10', '0.30'], ['2026-11', '0.50']].map(([competence, value]) => ({ competence, value, known_at: '2026-12-10T12:00:00.000Z', basis: 'observed' }));
const project = (alternatives, extra = {}) => projectIpcaAlternatives({ exposure, asOf: '2026-12-23', observations, cutoff: '2026-12-23T23:59:59.999Z', annualIpcaPct: '4.5', alternatives, ...extra });
const one = (alternative, extra) => { const out = project([{ label: 'A', cost_brl: 0, ...alternative }], extra); assert.equal(out.ok, true, out.reason); return out; };
const n = Number;
const reais = (value) => n(value) / 100;

test('hoje é a mesma projeção do motor de IPCA, com a correção junto dos juros e o saldo como principal', () => {
  const out = one({ term_months: 36 });
  const { totals } = simulateIpcaCredit({ ...contract, observations, assumption: { kind: 'annual_pct', value: '4.5' } });
  assert.equal(n(out.current.payments_brl), reais(totals.service_cents));
  assert.equal(n(out.current.interest_brl), reais(totals.interest_cents + totals.correction_cents));
  assert.equal(n(out.current.payments_brl), n((1000000 + n(out.current.interest_brl)).toFixed(2)), 'pagamentos = saldo + juros + correção');
  assert.deepEqual([out.current.first_payment_on, out.current.last_payment_on], ['2027-01-15', '2028-12-15']);
  assert.deepEqual(out.current.rate, { kind: 'ipca', spread_pct_year: '6' });
  assert.equal(out.annual_ipca_pct, '4.5');
});

test('mês com índice publicado usa o publicado; o resto usa a hipótese, e o resultado diz até onde vai o publicado', () => {
  const lag2 = { ...exposure, contract: { ...contract, lagMonths: 2 } };
  assert.equal(project([{ label: 'A', term_months: 36, cost_brl: 0 }]).published_through, null, 'defasagem de um mês: janeiro usa dezembro, ainda sem índice');
  const read = one({ term_months: 36 }, { exposure: lag2 }), blind = one({ term_months: 36 }, { exposure: lag2, observations: [] });
  assert.equal(read.published_through, '2026-11');
  assert.equal(blind.published_through, null);
  assert.ok(n(read.current.first_payment_brl) > n(blind.current.first_payment_brl), '0,50% publicado é mais que 4,5% em 12 meses');
  const gap = project([{ label: 'A', term_months: 36, cost_brl: 0 }], { exposure: lag2, observations: [{ ...observations[1], competence: '2026-12' }] });
  assert.deepEqual([gap.ok, gap.reason, gap.detail], [false, 'engine_rejected', 'observation_missing'], 'mês publicado que falta não vira hipótese');
});

test('amortizar, prazo, sistema, juros reais e prefixada: cada diferença fecha em centavos com a estrutura de hoje', () => {
  const out = project([
    { label: 'Amortizar', prepayment_brl: 400000, cost_brl: 5000.5 }, { label: 'Alongar', term_months: 48, system: 'price', cost_brl: 0 }, { label: 'Juros', real_rate_pct_year: '5,25'.replace(',', '.'), cost_brl: 0 }
  ]);
  assert.equal(out.ok, true);
  const [pay, longer, rate] = out.alternatives;
  assert.deepEqual([pay.balance_after_brl, pay.upfront_brl, longer.payments_count], ['600000.00', '405000.50', 48]);
  assert.deepEqual(rate.changes, { rate: { kind: 'ipca', spread_pct_year: '5.25' } });
  assert.ok(n(rate.interest_brl) < n(out.current.interest_brl) && n(longer.interest_brl) > n(out.current.interest_brl));
  for (const row of out.alternatives) for (const key of ['next_12_months_brl', 'outlay_brl']) assert.equal(row.delta[key], (n(row[key]) - n(out.current[key])).toFixed(2), `${row.label}: ${key}`);
  assert.equal(out.monthly.length, 48);
  assert.deepEqual(out.monthly.at(-1).current, '0.00', 'depois do último vencimento a estrutura de hoje não paga');
});

test('prefixada não leva correção: não depende do IPCA e, na mesma taxa total, vale o mesmo que o índice constante', () => {
  const fixed = (annualIpcaPct) => one({ fixed_rate_pct_year: '10.77' }, { annualIpcaPct, observations: [] }).alternatives[0];
  assert.equal(fixed('4.5').payments_brl, fixed('9').payments_brl);
  // 1,06 × 1,045 = 1,1077. A soma nominal difere, porque a correção do IPCA é paga mais tarde; o valor presente é o saldo nas duas.
  const out = one({ fixed_rate_pct_year: '10.77' }, { observations: [], discountPct: '10.77' });
  assert.ok(n(out.current.interest_brl) > n(out.alternatives[0].interest_brl));
  for (const row of [out.current, out.alternatives[0]]) assert.ok(Math.abs(n(row.present_value_brl) - 1000000) < 0.5, row.present_value_brl);
});

test('quitar agora: só o caixa de hoje, sem parcelas nem juros; sem taxa de desconto não há valor presente', () => {
  const out = one({ prepayment_brl: 1000000, cost_brl: 0 }), [row] = out.alternatives;
  assert.deepEqual([row.balance_after_brl, row.upfront_brl, row.interest_brl, row.payments_count, row.last_payment_on], ['0.00', '1000000.00', '0.00', 0, null]);
  assert.equal(out.current.present_value_brl, null);
});

test('recusa o que não calcula: índice trocado, taxa igual, operação incompleta ou que ainda não começou', () => {
  const reason = (alternative, extra) => project([{ label: 'A', cost_brl: 0, ...alternative }], extra).reason;
  assert.equal(reason({ spread_pct_year: '2' }), 'rate_invalid', 'spread do CDI não entra em operação em IPCA');
  assert.equal(reason({ di_percentage: '110' }), 'rate_invalid');
  assert.equal(reason({ real_rate_pct_year: '5', fixed_rate_pct_year: '12' }), 'rate_invalid');
  assert.equal(reason({ real_rate_pct_year: '6.00' }), 'alternative_without_change');
  assert.equal(reason({ term_months: 121 }), 'term_invalid');
  assert.equal(reason({ term_months: 36 }, { exposure: { ...exposure, classification: 'candidate_incomplete', contract: null } }), 'operation_not_calculable');
  assert.equal(reason({ term_months: 36 }, { exposure: { ...exposure, starts_on: '2027-01-10' } }), 'schedule_not_at_cutoff');
  assert.equal(projectIpcaAlternatives().reason, 'operation_not_calculable');
});

test('texto: taxa, origem do índice, linhas e limite falam de IPCA e correção; o CDI não aparece', () => {
  assert.equal(rateText({ kind: 'ipca', spread_pct_year: '6.5' }), 'IPCA + 6,5% a.a.');
  assert.deepEqual(hypothesisTexts({ real_rate_pct_year: '5.25', cost_brl: 0 }), ['IPCA + 5,25% a.a.', 'sem custo']);
  const { ok: _ok, ...values } = project([{ label: 'Prefixar', fixed_rate_pct_year: '12', cost_brl: 0 }]);
  const data = { operation: { facility_id: 'i1', name: 'Debênture' }, ipca: { annual_pct: '4.5', basis: 'observed', from: '2025-12', through: '2026-11', published_through: '2026-11', index_read: true }, ...values };
  assert.equal(indexText(data), 'IPCA publicado até 11/2026 e, depois, 4,5% em 12 meses, acumulado de 12/2025 a 11/2026');
  assert.equal(indexText({ ...data, ipca: { ...data.ipca, basis: 'declared', published_through: null, index_read: false } }), 'IPCA de 4,5% em 12 meses, informado por você, sem ler o índice publicado');
  assert.match(alternativesBoundary(data), /o IPCA fica constante até o fim\. A taxa prefixada é convertida em doze meses iguais\./);
  assert.ok(alternativeRows(data).some((row) => row.label === 'Juros, correção e custo até o fim'));
  assert.doesNotMatch(JSON.stringify([alternativesBlocks(data, 't'), alternativeRows(data)]), /CDI/);
  assert.match(alternativesReasonText('index_mismatch'), /IPCA para operação em IPCA/);
});

test('formulário: o spread sobre o IPCA e o IPCA informado vão e voltam iguais', () => {
  const { args } = alternativesFromForm({ rows: [{ rate_kind: 'real', rate_value: '5,25', cost_brl: '0' }], ipca_pct: '4,2' });
  assert.deepEqual(args, { alternatives: [{ label: 'Novo spread', real_rate_pct_year: '5.25', cost_brl: 0 }], ipca_pct: '4.2' });
  const form = formFromAlternatives({ facility_id: 'i1', ...args });
  assert.deepEqual([form.ipca_pct, form.cdi_pct, form.rows[0].rate_kind, form.rows[0].rate_value], ['4,2', '', 'real', '5,25']);
});
