import test from 'node:test';
import assert from 'node:assert/strict';
import { fixedOperation, projectFixedAlternatives } from '../../../lib/finance/debt-alternatives-fixed.mjs';
import { fixedRateFlows } from '../../../lib/finance/fixed-rate-interest.mjs';
import { alternativesBlocks, alternativesBoundary, alternativesFromForm, alternativesReasonText, formFromAlternatives, indexText } from '../../../lib/finance/debt-alternatives-copy.mjs';

const day = (month, date = 15) => new Date(Date.UTC(2027, month, date)).toISOString().slice(0, 10);
const cashflows = Array.from({ length: 12 }, (_, i) => ({ due_on: day(i), principal_cents: 10000000 }));
const facility = { currency: 'BRL', rate_pct_year: '12.0000', amortization: 'sac', starts_on: '2025-01-15' };
const item = { status: 'available', outstanding: 1200000, as_of: '2026-12-20', cashflows };
const project = (alternatives, extra = {}) => projectFixedAlternatives({ facility, item, asOf: '2026-12-23', basis: 'thirty_360', alternatives, ...extra });
const one = (alternative, extra) => { const out = project([{ label: 'A', cost_brl: 0, ...alternative }], extra); assert.equal(out.ok, true, out.reason); return out; };
const n = Number;

test('hoje são as parcelas do registro, com os mesmos juros que o plano de caixa calcula', () => {
  const out = one({ term_months: 24 });
  const { flows } = fixedRateFlows({ asOf: '2026-12-23', basis: 'thirty_360', ratePctYear: '12.0000', balanceCents: 120000000n, flows: cashflows });
  assert.equal(n(out.current.interest_brl), n(flows.reduce((sum, row) => sum + row.interest, 0n)) / 100);
  assert.deepEqual([out.current.first_payment_on, out.current.last_payment_on, out.current.payments_count, out.current.term_months, out.current.system], ['2027-01-15', '2027-12-15', 12, 12, 'sac']);
  // 1,2 milhão por 22 dias de 30/360 a 12% ao ano.
  assert.equal(out.current.first_payment_brl, (100000 + Math.round(120000000 * (1.12 ** (22 / 360) - 1)) / 100).toFixed(2));
});

test('descontar pela própria taxa devolve o saldo em qualquer prazo, sistema e contagem de dias', () => {
  for (const basis of ['thirty_360', 'business_252', 'calendar_360', 'calendar_365']) {
    const out = project([{ label: 'Price', term_months: 36, system: 'price', cost_brl: 0 }, { label: 'SAC', term_months: 60, cost_brl: 0 }, { label: 'Fim', system: 'bullet', cost_brl: 0 }], { basis, discountPct: '12' });
    assert.equal(out.ok, true, out.reason);
    for (const row of [out.current, ...out.alternatives]) assert.ok(Math.abs(n(row.present_value_brl) - 1200000) < 0.5, `${basis}: ${row.present_value_brl}`);
    assert.deepEqual(out.alternatives.map((row) => row.payments_count), [36, 60, 1]);
  }
});

test('Price: a mesma parcela de meses cheios; a primeira só tem os juros desde a data de corte', () => {
  const out = one({ term_months: 24, system: 'price' }, { basis: 'business_252' });
  const paid = out.monthly.map((row) => n(row.alternatives[0]));
  assert.equal(new Set(paid.slice(1, -1)).size, 1);
  assert.ok(Math.abs(paid.at(-1) - paid[1]) < 0.24 && paid[0] < paid[1]);
});

test('Price registrado: refazer com a mesma taxa dá as mesmas parcelas, e taxa menor nunca aumenta o próximo pagamento', () => {
  // Parcelas do contrato em 30/360, com meses cheios: PMT de 1,2 milhão em 12 vezes.
  const month = 1.12 ** (1 / 12) - 1, installment = 1200000 * month / (1 - (1 + month) ** -12);
  let left = 120000000;
  const flows = cashflows.map(({ due_on: on }, i) => { const principal = i === 11 ? left : Math.round(installment * 100 - left * month); left -= principal; return { due_on: on, principal_cents: principal }; });
  const priced = { facility: { ...facility, amortization: 'price' }, item: { ...item, cashflows: flows } };
  const longer = one({ term_months: 13 }, priced), cheaper = one({ fixed_rate_pct_year: '11.9999' }, priced);
  assert.ok(n(longer.alternatives[0].first_payment_brl) < n(longer.current.first_payment_brl));
  assert.ok(n(cheaper.alternatives[0].delta.first_payment_brl) <= 0 && n(cheaper.alternatives[0].delta.first_payment_brl) > -5, cheaper.alternatives[0].delta.first_payment_brl);
  assert.ok(n(one({ fixed_rate_pct_year: '10' }, priced).alternatives[0].delta.first_payment_brl) < 0);
});

test('amortizar reduz as parcelas na mesma proporção e mantém as datas; quitar zera o que vem depois', () => {
  const out = project([{ label: 'Um terço', prepayment_brl: 400000, cost_brl: 100 }, { label: 'Quitar', prepayment_brl: 1200000, cost_brl: 0 }]);
  const [part, all] = out.alternatives;
  assert.deepEqual([part.balance_after_brl, part.upfront_brl, part.payments_count, part.last_payment_on], ['800000.00', '400100.00', 12, '2027-12-15']);
  assert.ok(Math.abs(n(part.interest_brl) - n(out.current.interest_brl) * 2 / 3) < 0.12);
  assert.equal(n(part.payments_brl), n((800000 + n(part.interest_brl)).toFixed(2)));
  assert.deepEqual([all.payments_count, all.interest_brl, all.outlay_brl], [0, '0.00', '1200000.00']);
});

test('nova taxa mantém as parcelas de principal; em Price mensal, refaz a parcela fixa', () => {
  const sac = one({ fixed_rate_pct_year: '10' });
  assert.ok(n(sac.alternatives[0].interest_brl) < n(sac.current.interest_brl));
  assert.deepEqual(sac.alternatives[0].changes, { rate: { kind: 'fixed', annual_pct: '10' } });
  const price = one({ fixed_rate_pct_year: '10' }, { facility: { ...facility, amortization: 'price' } });
  assert.equal(new Set(price.monthly.slice(1, -1).map((row) => row.alternatives[0])).size, 1);
  const free = one({ fixed_rate_pct_year: '0' }, { facility: { ...facility, amortization: 'price' } }).alternatives[0];
  assert.deepEqual([free.interest_brl, free.payments_brl], ['0.00', '1200000.00']);
  assert.equal(project([{ label: 'A', fixed_rate_pct_year: '12.00', cost_brl: 0 }]).reason, 'alternative_without_change');
});

test('parcelas que não são mensais: hoje segue o registro; novo prazo vira parcela mensal no mesmo dia', () => {
  const quarterly = { ...item, cashflows: [2, 5, 8, 11].map((month) => ({ due_on: day(month), principal_cents: 30000000 })) };
  const out = one({ term_months: 6 }, { item: quarterly });
  assert.deepEqual([out.current.payments_count, out.current.term_months, out.current.first_payment_on], [4, 12, '2027-03-15']);
  assert.deepEqual([out.alternatives[0].payments_count, out.alternatives[0].first_payment_on, out.alternatives[0].last_payment_on], [6, '2027-01-15', '2027-06-15']);
  // Dia 31: o mês curto vence no último dia.
  const last = { ...item, cashflows: [{ due_on: '2027-01-31', principal_cents: 120000000 }] };
  assert.deepEqual(one({ term_months: 3 }, { item: last }).monthly.map((row) => row.on), ['2026-12-31', '2027-01-31', '2027-02-28']);
  // Registro mensal que só começa daqui a mais de um mês: a primeira parcela nova não vem antes da registrada.
  const later = { ...item, cashflows: Array.from({ length: 12 }, (_, i) => ({ due_on: day(i, 28), principal_cents: 10000000 })) };
  assert.deepEqual([one({ term_months: 24 }, { item: later }).current.term_months, one({ term_months: 24 }, { item: later }).alternatives[0].first_payment_on], [12, '2027-01-28']);
});

test('registro sem sistema: mudar o prazo pede o sistema, e o texto diz por quê', () => {
  const bare = { facility: { ...facility, amortization: null } };
  assert.equal(one({ prepayment_brl: 100000 }, bare).current.system, 'registered');
  const refused = project([{ label: 'Alongar', term_months: 24, cost_brl: 0 }], bare);
  assert.equal(refused.reason, 'system_required');
  assert.match(alternativesReasonText(refused.reason, refused.label), /“Alongar”: o registro não diz o sistema/);
  assert.equal(one({ term_months: 24, system: 'sac' }, bare).alternatives[0].payments_count, 24);
});

test('o que falta no registro sai pelo nome, e nada é calculado', () => {
  const status = (f, i = item) => fixedOperation({ facility: { ...facility, ...f }, item: i, asOf: '2026-12-23' }).status;
  assert.equal(status({ rate_pct_year: null }), 'rate_missing');
  assert.equal(status({ starts_on: '2027-01-10' }), 'not_started');
  assert.equal(status({ currency: 'USD' }), 'incomplete');
  assert.equal(status({}, { ...item, outstanding: null }), 'incomplete');
  assert.equal(status({}, { ...item, status: 'unavailable', cashflows: [] }), 'schedule_short');
  assert.equal(status({}, { ...item, outstanding: 1300000 }), 'schedule_short');
  const reason = (extra) => project([{ label: 'A', term_months: 24, cost_brl: 0 }], extra).reason;
  assert.equal(reason({ basis: undefined }), 'basis_required');
  assert.equal(reason({ item: { ...item, outstanding: 1300000 } }), 'fixed_schedule_short');
  assert.equal(projectFixedAlternatives().reason, 'operation_not_calculable');
});

test('texto e formulário: contagem de dias na leitura, sem índice, e a escolha obrigatória volta igual', () => {
  const { ok: _ok, ...values } = project([{ label: 'Alongar', term_months: 24, cost_brl: 0 }]);
  const data = { operation: { facility_id: 'f', name: 'Frota' }, ...values };
  assert.equal(indexText(data), 'juros em meses de 30 dias, base 360, contagem informada por você');
  assert.match(alternativesBoundary(data), /correm da data de corte e são pagos junto com cada parcela de principal\. Novo prazo ou sistema refaz as parcelas uma vez por mês/);
  assert.doesNotMatch(JSON.stringify(alternativesBlocks(data, 't')), /CDI|IPCA/);
  const rows = [{ term_months: '24', cost_brl: '0' }];
  assert.deepEqual(alternativesFromForm({ rows, fixed_rate_basis: '' }).errors, ['Escolha como o contrato conta os juros desta operação prefixada.']);
  const { args } = alternativesFromForm({ rows, fixed_rate_basis: 'calendar_365' });
  assert.deepEqual(args, { alternatives: [{ label: '24 meses', term_months: 24, cost_brl: 0 }], fixed_rate_basis: 'calendar_365' });
  assert.equal(formFromAlternatives(args).fixed_rate_basis, 'calendar_365');
});
