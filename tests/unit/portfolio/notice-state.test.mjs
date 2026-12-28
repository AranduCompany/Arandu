import test from 'node:test';
import assert from 'node:assert/strict';
import { renewalNotice } from '../../../lib/finance/notice-state.mjs';

const TODAY = '2026-12-28';
const days = (day) => Math.round((Date.parse(day) - Date.parse(TODAY)) / 86_400_000);
const format = { date: (day) => day.split('-').reverse().join('/'), days, relative: (day) => (days(day) < 0 ? `há ${-days(day)} dias` : `em ${days(day)} dias`) };
const notice = { event_type: 'renewal_due', object_type: 'contract', body: 'Faltam 90 dias para o fim do contrato.' };
const contract = { id: 'c', status: 'active', product: 'credit', ends_on: '2027-03-20', provider_name: 'Atlas Bank' };
const read = (own, extra = {}) => renewalNotice({ ...notice, ...extra }, own, format);

test('o aviso de renovação conta os dias de hoje, e não os do dia em que saiu', () => {
  assert.equal(read(contract).body, 'Termina em 20/03/2027, em 82 dias.');
  assert.equal(read(contract).settled, undefined);
  assert.equal(read({ ...contract, ends_on: '2026-12-20' }).body, 'Terminou em 20/12/2026, há 8 dias.');
});

test('contrato encerrado ou com outro fim resolve o aviso; substituto assinado é dito, sem dar o contrato por encerrado', () => {
  assert.equal(read({ ...contract, status: 'expired' }).settled, 'Contrato encerrado');
  assert.equal(read({ ...contract, ends_on: '2029-03-20' }).settled, 'O contrato agora termina em 20/03/2029');
  const replaced = read({ ...contract, replaced_by: [{ contract_id: 'n', provider_name: 'Meridian Financial' }] });
  assert.equal(replaced.body, 'Termina em 20/03/2027, em 82 dias. Novo contrato já assinado com Meridian Financial.');
  assert.equal(replaced.settled, undefined);
});

test('sem o contrato, a contagem gravada é dita no passado e nada é afirmado sobre hoje', () => {
  for (const own of [null, { ...contract, ends_on: null }, { ...contract, status: 'desconhecido' }]) {
    const row = read(own);
    assert.equal(row.body, 'Quando este aviso saiu, faltavam 90 dias para o fim do contrato.');
    assert.equal(row.settled, undefined);
  }
});

test('outros avisos passam como vieram, e o vencido pede a decisão só enquanto ela existe', () => {
  const other = { event_type: 'task_assigned', body: 'Faltam 90 dias para o fim do contrato.' };
  assert.equal(renewalNotice(other, contract, format), other);
  const mark = { event_type: 'renewal_due', subject: 'Enviar carta de fiança', due_on: '2027-01-05', body: 'Há um marco de contrato para acompanhar.' };
  assert.equal(renewalNotice(mark, { ...contract, status: 'expired' }, format), mark);
  const expired = 'O contrato chegou ao fim. Registre a decisão de renovação.';
  assert.equal(read({ ...contract, ends_on: '2026-12-20' }, { body: expired }).body, 'Terminou em 20/12/2026, há 8 dias. Registre a decisão de renovação.');
  assert.match(read({ ...contract, ends_on: '2026-12-20', debt_closed: [{ operation: 'Giro' }] }, { body: expired }).body, /Dívida já encerrada na carteira\.$/);
  assert.equal(read(contract, { body: expired }).settled, 'O contrato agora termina em 20/03/2027');
});
