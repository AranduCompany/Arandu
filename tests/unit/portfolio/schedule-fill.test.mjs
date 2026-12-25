import test from 'node:test';
import assert from 'node:assert/strict';
import { FILL_SYSTEMS, fillSchedule, fillSystemsFor, installmentsUntil, scheduleCheck } from '../../../lib/finance/schedule-fill.mjs';

const TODAY = '2026-12-25', cents = (items) => items.reduce((sum, item) => sum + Math.round(item.principal_amount * 100), 0);

test('SAC: partes iguais, centavos na última, e o dia 31 volta depois de fevereiro', () => {
  const { items } = fillSchedule({ system: 'sac', total: '980000.01', first: '2027-01-31', count: 7 });
  assert.deepEqual(items.map((item) => item.due_on), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30', '2027-07-31']);
  assert.deepEqual([items[0].principal_amount, items.at(-1).principal_amount, cents(items)], [140000, 140000.01, 98000001]);
  assert.deepEqual(fillSchedule({ system: 'sac', total: 300, first: '2027-01-15', count: 3, every: 6 }).items.map((item) => item.due_on), ['2027-01-15', '2027-07-15', '2028-01-15']);
});

test('Price: o principal cresce e soma o total; só existe com taxa fixa informada', () => {
  // Referência independente: prestação A = P·i/(1 − (1+i)^−n); principal da primeira = A − P·i.
  const P = 980000, i = 0.012, n = 36, first = P * i / (1 - (1 + i) ** -n) - P * i;
  const { items } = fillSchedule({ system: 'price', total: P, first: '2027-01-10', count: n, monthlyRate: '1.2' });
  assert.ok(Math.abs(items[0].principal_amount - first) < 0.011, `${items[0].principal_amount} x ${first}`);
  assert.ok(items.every((item, k) => k === 0 || item.principal_amount > items[k - 1].principal_amount));
  assert.equal(cents(items), P * 100);
  assert.match(fillSchedule({ system: 'price', total: P, first: '2027-01-10', count: n }).reason, /taxa mensal do contrato/);
  assert.equal(fillSchedule({ system: 'price', total: P, first: '2027-01-10', count: n, monthlyRate: 1, every: 3 }).ok, false);
  assert.deepEqual([fillSystemsFor('cdi'), fillSystemsFor('ipca')], [['sac', 'bullet'], ['sac', 'bullet']], 'taxa variável: o principal da Price muda com o índice');
  assert.deepEqual(fillSystemsFor('pre'), Object.keys(FILL_SYSTEMS));
});

test('parcela única vai inteira para o vencimento', () => {
  assert.deepEqual(fillSchedule({ system: 'bullet', total: '2400000.50', first: '2028-06-30' }).items, [{ due_on: '2028-06-30', principal_amount: 2400000.5 }]);
});

test('nada é presumido: cada dado que falta é pedido pelo nome', () => {
  const ok = { system: 'sac', total: 100, first: '2027-01-15', count: 2 };
  for (const [change, text] of [[{ system: '' }, /Escolha como/], [{ total: '' }, /principal a distribuir/], [{ total: 0 }, /principal a distribuir/], [{ total: 10.001 }, /2 casas/], [{ first: '' }, /primeira parcela/], [{ first: '2027-02-30' }, /primeira parcela/],
    [{ count: NaN }, /1 a 600/], [{ count: 601 }, /1 a 600/], [{ every: 2 }, /Periodicidade/], [{ system: 'bullet', first: '' }, /data do vencimento/]]) assert.match(fillSchedule({ ...ok, ...change }).reason, text, JSON.stringify(change));
});

test('número de parcelas sugerido é o que cabe até o vencimento registrado', () => {
  assert.equal(installmentsUntil('2027-01-15', '2028-06-30'), 18);
  assert.equal(installmentsUntil('2027-01-31', '2027-02-28'), 2);
  assert.equal(installmentsUntil('2027-01-15', '2028-06-30', 6), 3);
  for (const none of [['2027-01-15', null], ['', '2028-06-30'], ['2028-07-01', '2028-06-30'], ['2027-01-15', '2099-01-01']]) assert.equal(installmentsUntil(...none), null, String(none));
});

test('conferência com o saldo segue a regra do calendário: fecha, falta, passa, repetida e sem saldo', () => {
  const items = [{ due_on: '2027-01-15', principal_amount: 60 }, { due_on: '2027-02-15', principal_amount: 40 }];
  const check = (outstanding, list = items, as_of = '2026-11-30') => scheduleCheck(list, { today: TODAY, balance: { as_of, recorded_at: '2026-12-01T00:00:00Z', outstanding_amount: outstanding } });
  assert.deepEqual([check('100.00').left_cents, check('100.00').reasons], [0, []]);
  assert.equal(check('130.00').left_cents, 3000);
  assert.deepEqual(check('90.00').reasons, ['principal_exceeds_balance']);
  assert.equal(check('100.00', [...items, items[0]]).repeated, '2027-01-15');
  assert.deepEqual([scheduleCheck(items, { today: TODAY }).left_cents, scheduleCheck(items, { today: TODAY }).reasons], [null, ['balance_missing_or_invalid']]);
  // Parcela vencida depois do saldo: não se sabe se foi paga, e ela não conta como futura.
  const late = check('100.00', [{ due_on: '2026-12-15', principal_amount: 10 }, ...items]);
  assert.deepEqual([late.past, late.future_cents, late.reasons], [1, 10000, ['payments_since_balance_unknown']]);
});
