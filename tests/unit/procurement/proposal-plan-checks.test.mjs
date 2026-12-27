import test from 'node:test';
import assert from 'node:assert/strict';
import { plansNotAlike, proposalAmountChecks, proposalDateChecks, proposalReplaceChecks, settlementReading } from '../../../lib/finance/proposal-plan-checks.mjs';

const at = { receivedOn: '2027-01-15', asOf: '2026-12-24' };
const codes = (rows) => rows.map((row) => row.code);

test('validade: antes do crédito avisa, no mesmo dia ou não informada não', () => {
  assert.deepEqual(proposalDateChecks({ validUntil: '2027-01-14' }, at).map((row) => row.text), ['A proposta vale até 14/01/2027, antes do crédito em 15/01/2027. Confirme com a instituição se as condições continuam.']);
  assert.match(proposalDateChecks({ validUntil: '2026-12-20' }, at)[0].text, /^A proposta venceu em 20\/12\/2026\./);
  for (const validUntil of ['2027-01-15', '2027-06-30', null, undefined, '', 'a combinar']) assert.deepEqual(proposalDateChecks({ validUntil }, at), [], String(validUntil));
});

test('prazo de contratação: crédito antes do que a instituição estima', () => {
  assert.equal(proposalDateChecks({ contractingDays: 30 }, at)[0].text, 'A instituição estima 30 dias para contratar: o crédito sairia a partir de 23/01/2027.');
  assert.deepEqual(proposalDateChecks({ contractingDays: 22 }, at), [], 'o próprio dia serve');
  assert.deepEqual(codes(proposalDateChecks({ contractingDays: '30', validUntil: '2027-01-10' }, at)), ['expired_before_credit', 'credit_too_soon']);
  for (const contractingDays of [0, null, '', -3, 2.5, 'dez']) assert.deepEqual(proposalDateChecks({ contractingDays }, at), [], String(contractingDays));
  assert.deepEqual(proposalDateChecks({ contractingDays: 30 }, { receivedOn: '', asOf: '2026-12-24' }), []);
});

test('crédito líquido × quitação, sem tratar tarifa desconhecida como zero', () => {
  assert.deepEqual(proposalAmountChecks({ gross: '1000000.00', fees: '10000.00' }), []);
  assert.equal(proposalAmountChecks({ gross: '1000000.00', fees: '10000.00' }, { amount: '1000000.00' })[0].text, 'O crédito menos as tarifas fica R$ 10.000,00 abaixo do valor para quitar; a diferença sai do caixa.');
  assert.deepEqual(proposalAmountChecks({ gross: '1000000.00', fees: '10000.00' }, { amount: '990000.00' }), [], 'igual cobre');
  assert.equal(proposalAmountChecks({ gross: '1000000.00', fees: null }, { amount: '1000000.01' })[0].text, 'O crédito fica R$ 0,01 abaixo do valor para quitar; a diferença sai do caixa.');
  assert.deepEqual(codes(proposalAmountChecks({ gross: '100.00', fees: '100.00' }, { amount: '1.00' })), ['fees_take_credit']);
});

test('quitação × principal que restaria: abaixo dele a dívida não some', () => {
  const read = (amount, principal = 245000000n) => settlementReading({ amount, principal, on: '2027-01-15' });
  assert.deepEqual([read('2400000.00').covers, read('2400000.00').principal], [false, '2450000.00']);
  assert.match(read('2400000.00').text, /R\$ 50\.000,00 menor que o principal que ainda restaria em 15\/01\/2027 \(R\$ 2\.450\.000,00\).*parte da dívida continua/);
  assert.match(read('2500000.00').text, /Quitar custa R\$ 50\.000,00 além dele/);
  assert.match(read('2450000.00').text, /sem juros até a data nem multa/);
  assert.equal(read('1.00', 0n), null);
  assert.equal(read('1.00', null), null);
});

test('valores ou prazos diferentes não se comparam pelo saldo no fim', () => {
  const row = (gross, last_payment_on) => ({ gross, last_payment_on });
  assert.equal(plansNotAlike([row('1.00', '2029-01-15'), row('1.00', '2029-01-15')]), false);
  assert.equal(plansNotAlike([row('1.00', '2029-01-15'), row('2.00', '2029-01-15')]), true);
  assert.equal(plansNotAlike([row('1.00', '2029-01-15'), row('1.00', '2030-01-15')]), true);
});

test('dívida que a solicitação troca: avisa só enquanto o plano ainda paga as duas', () => {
  const old = (facility_id, maturity_on = '2028-01-15') => ({ facility_id, operation: `Operação ${facility_id}`, maturity_on }), on = { receivedOn: '2027-01-14' };
  assert.deepEqual(proposalReplaceChecks([], on), []);
  assert.deepEqual(proposalReplaceChecks(undefined, on), []);
  assert.deepEqual(proposalReplaceChecks([old('a')], { ...on, settledId: 'a' }), [], 'quitada no estudo');
  assert.deepEqual(proposalReplaceChecks([old('a', '2027-01-14')], on), [], 'já vencida na data do crédito');
  assert.equal(proposalReplaceChecks([old('a', null)], on).length, 1, 'vencimento desconhecido não prova que acabou');
  assert.deepEqual(proposalReplaceChecks([old('a'), old('b')], on), [{ code: 'replaced_still_counted', facility_id: 'a', operation: 'Operação a',
    text: 'A solicitação é para substituir Operação a e Operação b. Sem a quitação, as parcelas delas continuam na conta ao lado das novas.' }]);
  assert.match(proposalReplaceChecks([old('a'), old('b')], { ...on, settledId: 'a' })[0].text, /substituir Operação b\. Sem a quitação, as parcelas dela/);
});
