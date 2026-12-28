import test from 'node:test';
import assert from 'node:assert/strict';
import { operationLeftovers, requestSuccessors } from '../../../lib/finance/operation-leftovers.mjs';
import { leftoverBrief, leftoverLabel, leftoverLine, leftoverText } from '../../../lib/finance/operation-leftovers-copy.mjs';

// Dívida que já venceu ou já foi substituída e continua ativa (ARA-51, ARA-58): só registros, nenhuma quitação presumida. Dados sintéticos.
const asOf = '2027-01-20';
const old = (over = {}) => ({ id: 'velha', name: 'Ponte', kind: 'term_loan', legal_entity_id: 'e1', contract_id: 'c1', currency: 'BRL', status: 'active', starts_on: '2025-01-15', maturity_on: '2027-06-15', ...over });
const next = (over = {}) => ({ id: 'nova', name: 'Prefixado novo', kind: 'term_loan', legal_entity_id: 'e1', contract_id: 'c2', currency: 'BRL', status: 'active', starts_on: '2027-01-14', maturity_on: '2028-12-27', ...over });
const balance = (amount, as_of = '2027-01-05', over = {}) => ({ facility_id: 'velha', as_of, recorded_at: `${as_of}T10:00:00Z`, outstanding_amount: amount, ...over });
const chain = { origins: [{ contract_id: 'c1', rfq_id: 'r1' }], requests: [{ id: 'r1', title: 'Troca da ponte', status: 'contracted' }] };
const read = ({ facilities = [old(), next()], balances = [balance('100.00')], decisions = [{ id: 'd1', rfq_id: 'r1' }], contracts = [{ id: 'c2', decision_id: 'd1', starts_on: '2027-01-14' }], ...over } = {}) => {
  const link = { ...chain, ...over };
  return operationLeftovers({ asOf, facilities, balances, ...link, successors: requestSuccessors({ requests: link.requests, decisions, contracts, facilities }) });
};
const plain = (text) => text.replace(/\u00a0/g, ' ');

test('substituta que já começou: a antiga pede confirmação com o nome da nova, a data e o saldo que ainda soma', () => {
  const [row, ...rest] = read();
  assert.equal(rest.length, 0, 'a operação nova não entra');
  assert.deepEqual([row.facility_id, row.reason, row.since, row.matured, row.successor.facility_id, row.request, row.outstanding, row.balance_as_of], ['velha', 'replaced', '2027-01-14', false, 'nova', { id: 'r1', title: 'Troca da ponte' }, '100.00', '2027-01-05']);
  assert.equal(plain(leftoverText(row)), 'Prefixado novo começou em 14/01/2027 no lugar dela, e esta operação continua ativa, com R$ 100,00 de saldo em 05/01/2027. Se foi quitada, registre a quitação; se foi só em parte, registre o saldo que ficou. Até lá, ela continua somando na dívida, no calendário e nos cenários.');
  assert.equal(leftoverLabel(row), 'Substituída e ainda ativa');
  assert.doesNotMatch(leftoverText(row), /atraso|inadimpl|economi/i);
});

test('sem vínculo registrado, sem contratação ou antes de começar, nada é presumido', () => {
  assert.deepEqual(read({ origins: [] }), []);
  assert.deepEqual(read({ requests: [{ id: 'r1', title: 'Troca', status: 'approved' }] }), []);
  assert.deepEqual(read({ decisions: [] }), []);
  assert.deepEqual(read({ facilities: [old(), next({ starts_on: '2027-01-21' })] }), []);
  assert.deepEqual(read({ facilities: [old(), next({ status: 'cancelled' })] }), []);
  // Sem data na operação vale a do contrato assinado; sem nenhuma, não se sabe se começou.
  assert.equal(read({ facilities: [old(), next({ starts_on: null })] })[0].since, '2027-01-14');
  assert.deepEqual(read({ facilities: [old(), next({ starts_on: null })], contracts: [{ id: 'c2', decision_id: 'd1', starts_on: null }] }), []);
});

test('saldo registrado do início da substituta em diante é a confirmação do que ficou; zero também encerra o aviso', () => {
  assert.equal(read({ balances: [balance('100.00', '2027-01-13')] }).length, 1);
  assert.deepEqual(read({ balances: [balance('100.00'), balance('40.00', '2027-01-14')] }), []);
  assert.deepEqual(read({ balances: [balance('0.00')] }), []);
});

test('vencimento final que passou: pede quitação ou correção do prazo, e o dia do vencimento ainda não conta', () => {
  const at = (maturity_on, over = {}) => read({ facilities: [old({ maturity_on, ...over })], origins: [] });
  assert.deepEqual(at(asOf), []);
  const [row] = at('2027-01-19');
  assert.deepEqual([row.reason, row.since, row.successor, row.request], ['matured', '2027-01-19', null, null]);
  assert.equal(plain(leftoverText(row)), 'O vencimento final passou em 19/01/2027 e a operação continua ativa, com R$ 100,00 de saldo em 05/01/2027. Se foi quitada, registre a quitação; se foi prorrogada, corrija o vencimento. Até lá, ela continua somando na dívida, no calendário e nos cenários.');
  assert.equal(plain(leftoverLine(row, { where: ', no nível do grupo' })), 'Ponte, no nível do grupo: o vencimento final passou em 19/01/2027 e a operação continua ativa, com R$ 100,00 de saldo em 05/01/2027. Se foi quitada, registre a quitação; se foi prorrogada, corrija o vencimento.');
  assert.deepEqual(at('2027-01-19', { status: 'matured' }), []);
  assert.deepEqual(at('2027-01-19', { kind: 'guarantee_line' }), [], 'garantia tem aviso próprio');
  // Saldo posterior ao vencimento não diz que o prazo mudou: a dúvida continua.
  assert.equal(read({ facilities: [old({ maturity_on: '2027-01-10' })], origins: [], balances: [balance('100.00', '2027-01-15')] }).length, 1);
});

test('vencida e substituída: vale a substituição, que diz o que aconteceu; o vencimento vai junto', () => {
  const [row] = read({ facilities: [old({ maturity_on: '2027-01-15' }), next()] });
  assert.deepEqual([row.reason, row.matured, row.maturity_on], ['replaced', true, '2027-01-15']);
  // O que ficou foi confirmado, mas o prazo passou: volta como vencida.
  assert.equal(read({ facilities: [old({ maturity_on: '2027-01-15' }), next()], balances: [balance('40.00', '2027-01-16')] })[0].reason, 'matured');
});

test('saldo que falta e saldo que não foi lido são ditos, e só o que soma diz que soma', () => {
  const [missing] = read({ balances: [] }), [unread] = read({ balances: null });
  assert.deepEqual([missing.balance_state, unread.balance_state, missing.outstanding, unread.outstanding], ['missing', 'unread', null, null]);
  assert.match(leftoverText(missing), /continua ativa, sem saldo registrado\. .* Até lá, ela continua entre as operações ativas\.$/);
  assert.match(leftoverText(unread), /o saldo não pôde ser lido agora/);
});

test('contrato com várias operações: a substituta não diz qual delas saiu, e o texto não afirma', () => {
  const rows = read({ facilities: [old(), old({ id: 'irma', name: 'Outra do contrato' }), next()], balances: [balance('100.00'), { ...balance('50.00'), facility_id: 'irma' }] });
  assert.deepEqual(rows.map((row) => [row.facility_id, row.shared]).sort(), [['irma', true], ['velha', true]]);
  assert.equal(leftoverLabel(rows[0]), 'Conferir se foi substituída');
  assert.match(leftoverText(rows[0]), /contratada a partir do contrato desta operação, que cobre outras também\. Ela continua ativa, .* se não, registre o saldo atual\./);
  assert.doesNotMatch(leftoverText(rows[0]), /no lugar dela/);
});

test('a mais antiga vem primeiro', () => {
  const rows = operationLeftovers({ asOf, facilities: [old({ id: 'b', maturity_on: '2027-01-10', contract_id: null }), old({ id: 'a', maturity_on: '2026-11-10', contract_id: null })], balances: [] });
  assert.deepEqual(rows.map((row) => row.facility_id), ['a', 'b']);
});

test('frase curta do relatório: o que houve, quanto pesa e o que falta confirmar, com a data do contrato sem ambiguidade', () => {
  const matured = { operation: 'Ponte', reason: 'matured', maturity_on: '2027-01-19', currency: 'BRL', outstanding: '100.00', balance_as_of: '2027-01-05', balance_state: 'known' };
  assert.equal(plain(leftoverBrief(matured, { contractEndedOn: '2027-01-19' })), 'Ponte: venceu em 19/01/2027 e continua ativa, com R$ 100,00 de saldo em 05/01/2027. Falta confirmar se foi quitada ou prorrogada; o contrato, que terminou na mesma data, continua aberto.');
  // Na troca, a data dita é a do crédito novo: "na mesma data" apontaria para ela.
  const replaced = { ...matured, reason: 'replaced', shared: false, successor: { operation: 'Novo', starts_on: '2027-01-14' } };
  assert.match(leftoverBrief(replaced, { contractEndedOn: '2027-01-19' }), /^Ponte: foi substituída por Novo em 14\/01\/2027 .*por inteiro; o contrato, que terminou em 19\/01\/2027, continua aberto\.$/);
  // Contrato que cobre outras operações: ninguém conclui que esta foi a substituída.
  assert.match(leftoverBrief({ ...replaced, shared: true, outstanding: null, balance_state: 'missing' }), /^Ponte: continua ativa depois de Novo começar, em 14\/01\/2027, sem saldo registrado\. Falta confirmar se foi quitada\.$/);
  assert.match(leftoverBrief({ ...matured, balance_state: 'unread', outstanding: null }), /o saldo não pôde ser lido agora/);
});
