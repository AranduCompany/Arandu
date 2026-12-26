import test from 'node:test';
import assert from 'node:assert/strict';
import { installmentChanges } from '../../../lib/finance/twin-installment-changes.mjs';
import { facilityStates } from '../../../lib/finance/economic-twin.mjs';
import { installmentLines, installmentNotes, installmentRows, unreadText } from '../../../lib/finance/twin-changes-copy.mjs';

const T0 = '2026-11-30T23:59:59.999Z', T1 = '2026-12-24T12:00:00.000Z';
const row = (id, outstanding, over = {}) => ({ facility_id: id, name: `Operação ${id}`, currency: 'BRL', status: 'active', balance: outstanding === null ? null : { outstanding, conflict: false }, ...over });
const versions = (map) => new Map(Object.entries(map).map(([id, schedule_version]) => [id, { schedule_version }]));
const pay = (facility_id, schedule_version, ...items) => items.map(([due_on, principal_amount]) => ({ facility_id, schedule_version, due_on, principal_amount }));
const run = (over) => installmentChanges({ since: T0, until: T1, ...over });
const plain = (text) => text.replace(/\u00a0/g, ' ');
const lines = (currency) => installmentRows(currency).map((r) => [r.period, r.before, r.after, r.change].map(plain));

test('dívida alongada: a parcela sai do prazo curto e aparece no longo, com o mesmo total e a operação que explica', () => {
  const [brl] = run({ before: [row('a', '900.00')], after: [row('a', '900.00')], statesBefore: versions({ a: 1 }), statesAfter: versions({ a: 2 }),
    repayments: [...pay('a', 1, ['2027-01-15', '300.10'], ['2027-02-15', '599.90']), ...pay('a', 2, ['2027-02-15', '100.00'], ['2028-06-15', '800.00'])] }).currencies;
  assert.deepEqual(lines(brl), [['Até 90 dias', 'R$ 900,00', 'R$ 100,00', '−R$ 800,00'], ['De 1 a 2 anos', 'R$ 0,00', 'R$ 800,00', '+R$ 800,00'], ['Total a vencer', 'R$ 900,00', 'R$ 900,00', 'Igual']]);
  assert.deepEqual(installmentLines(brl).lines.map((l) => [l.operation, plain(l.text)]), [['Operação a', 'cronograma revisado. −R$ 800,00 até 90 dias e +R$ 800,00 de 1 a 2 anos.']]);
  assert.deepEqual(installmentNotes(brl), []);
});

test('a versão de antes vem do histórico do cadastro, não do maior número gravado', () => {
  const facility = { id: 'a', schedule_version: 3 };
  const history = [{ facility_id: 'a', changed_at: '2026-12-02T10:00:00Z', previous: { schedule_version: 1 } }, { facility_id: 'a', changed_at: '2026-12-10T10:00:00Z', previous: { schedule_version: 2 } }];
  const [brl] = run({ before: [row('a', '10.00')], after: [row('a', '10.00')], statesBefore: facilityStates([facility], history, T0), statesAfter: facilityStates([facility], history, T1),
    repayments: [...pay('a', 1, ['2027-01-15', '10.00']), ...pay('a', 2, ['2027-01-15', '99.00']), ...pay('a', 3, ['2030-01-15', '10.00'])] }).currencies;
  assert.deepEqual(lines(brl).map(([period, before, after]) => [period, before, after]), [['Até 90 dias', 'R$ 10,00', 'R$ 0,00'], ['Depois de 3 anos', 'R$ 0,00', 'R$ 10,00'], ['Total a vencer', 'R$ 10,00', 'R$ 10,00']]);
});

test('a passagem do tempo não é mudança: parcela vencida no intervalo é dita à parte, sem afirmar pagamento', () => {
  // Contada de 30 de novembro, a parcela de março cairia em outro prazo; contada do corte dos dois lados, não muda.
  const same = versions({ a: 1 });
  const [brl] = run({ before: [row('a', '600.00')], after: [row('a', '500.00')], statesBefore: same, statesAfter: same,
    repayments: pay('a', 1, ['2026-11-30', '7.00'], ['2026-12-15', '100.00'], ['2026-12-24', '50.00'], ['2027-03-10', '450.00']) }).currencies;
  assert.equal(brl.changed, false);
  assert.deepEqual([brl.total.after, brl.expired], ['500.00', '100.00'], 'o que vence no dia do corte ainda está a vencer; o do primeiro dia já não estava');
  assert.deepEqual(installmentNotes(brl).map(plain), ['As parcelas a vencer são as mesmas: R$ 500,00.', 'R$ 100,00 de principal previsto venceu entre os dois momentos e saiu da conta. O cronograma não diz se foi pago.']);
});

test('sem cronograma não é zero: lado sem agenda não se compara, e a operação que ganhou uma não é dívida nova', () => {
  const rows = [row('a', '100.00'), row('b', '40.00')];
  const [none] = run({ before: rows, after: rows, statesBefore: versions({ a: 0, b: 0 }), statesAfter: versions({ a: 1, b: 0 }), repayments: pay('a', 1, ['2027-01-15', '100.00']) }).currencies;
  assert.deepEqual(lines(none).at(-1), ['Total a vencer', 'Sem cronograma', 'R$ 100,00', 'Não comparável']);
  assert.match(installmentLines(none).lines[0].text, /passou a ter cronograma, não é dívida nova/);
  assert.deepEqual(installmentNotes(none), ['Operações sem cronograma, fora da conta: 2 antes e 1 agora.']);
  assert.deepEqual(run({ before: rows, after: rows, statesBefore: versions({}), statesAfter: versions({}) }).currencies, [], 'sem nenhum cronograma não há seção');
  const [fresh] = run({ before: [], after: [rows[0]], statesBefore: versions({}), statesAfter: versions({ a: 1 }), repayments: pay('a', 1, ['2027-01-15', '100.00']) }).currencies;
  assert.equal(lines(fresh)[0][1], 'Nenhuma operação');
});

test('entrada, saída e moedas separadas fecham ao centavo; operação encerrada leva a agenda junto', () => {
  const before = [row('a', '100.00'), row('sai', '30.33'), row('usd', '50.00', { currency: 'USD' })], after = [row('a', '100.00'), row('sai', '0.00', { status: 'matured' }), row('entra', '70.01'), row('usd', '50.00', { currency: 'USD' })];
  const all = versions({ a: 1, sai: 1, entra: 1, usd: 1 });
  const { currencies } = run({ before, after, statesBefore: all, statesAfter: all, repayments: [...pay('a', 1, ['2027-01-15', '100.00']), ...pay('sai', 1, ['2027-01-15', '30.33']), ...pay('entra', 1, ['2027-08-15', '70.01']), ...pay('usd', 1, ['2027-01-15', '50.00'])] });
  assert.deepEqual(currencies.map((c) => [c.currency, c.changed, c.total.before, c.total.after, c.total.delta]), [['BRL', true, '130.33', '170.01', '39.68'], ['USD', false, '50.00', '50.00', '0.00']]);
  assert.deepEqual(currencies[0].operations.map((o) => [o.facility_id, o.kind, o.moves]), [['entra', 'entered', [{ key: 'd365', delta: '70.01' }]], ['sai', 'left', [{ key: 'd90', delta: '-30.33' }]]]);
  for (const c of currencies) assert.equal(c.operations.flatMap((o) => o.moves).reduce((total, move) => total + Math.round(Number(move.delta) * 100), 0), Math.round(Number(c.total.delta) * 100));
});

test('parcelas acima do saldo conhecido são avisadas; leitura que falhou é dita', () => {
  const same = versions({ a: 1 });
  const [brl] = run({ before: [row('a', '500.00')], after: [row('a', '100.00')], statesBefore: same, statesAfter: same, repayments: pay('a', 1, ['2027-01-15', '500.00']) }).currencies;
  assert.match(installmentNotes(brl).at(-1), /Em 1 operação, as parcelas a vencer somam mais que o saldo conhecido/);
  assert.match(unreadText(['installments']), /^As parcelas a vencer não puderam ser lidas agora\./);
  assert.match(unreadText(['payments', 'covenants', 'installments']), /^Os pagamentos, os covenants e as parcelas a vencer não puderam ser lidos agora\./);
});
