import test from 'node:test';
import assert from 'node:assert/strict';
import { endingUntil, operationEndings, operationReplacements } from '../../../lib/finance/operation-endings.mjs';
import { endingAmounts, endingAmountText, endingLine, endingPending, endingBlock, endingUnderway, replacementLabel, replacementText } from '../../../lib/finance/operation-endings-copy.mjs';

// Operação que termina em 90 dias (ARA-51, ARA-58): só registros, falta dita, nenhuma recomendação. Dados sintéticos.
const asOf = '2026-12-27';
const facility = (over = {}) => ({ id: 'f1', name: 'Ponte', kind: 'term_loan', legal_entity_id: 'e1', contract_id: 'c1', currency: 'BRL', status: 'active', maturity_on: '2027-01-15', amortization: 'price', schedule_version: 1, approved_limit: null, ...over });
const balance = (amount, over = {}) => ({ facility_id: 'f1', as_of: '2026-12-01', recorded_at: '2026-12-01T10:00:00Z', outstanding_amount: amount, used_limit_amount: null, ...over });
const due = (on, amount, over = {}) => ({ facility_id: 'f1', schedule_version: 1, due_on: on, principal_amount: amount, ...over });
const contract = { id: 'c1', status: 'active' };
const read = (over = {}) => operationEndings({ asOf, facilities: [facility()], balances: [balance('100.00')], repayments: [due('2027-01-15', '100.00')], contracts: [contract], origins: [], requests: [], ...over });
const plain = (text) => text.replace(/\u00a0/g, ' ');

test('entram as operações ativas que terminam de hoje até 90 dias depois, da mais próxima para a mais distante', () => {
  const rows = read({ facilities: [facility({ id: 'longe', maturity_on: endingUntil(asOf) }), facility({ id: 'hoje', maturity_on: asOf }), facility({ id: 'fora', maturity_on: '2027-03-28' }), facility({ id: 'ontem', maturity_on: '2026-12-26' }), facility({ id: 'quitada', status: 'closed' }), facility({ id: 'sem data', maturity_on: null })] });
  assert.equal(endingUntil(asOf), '2027-03-27');
  assert.deepEqual(rows.map((row) => [row.facility_id, row.days]), [['hoje', 0], ['longe', 90]]);
});

test('valor do último dia vem do cronograma que fecha com o saldo; sem isso, não é informado', () => {
  const [whole] = read();
  assert.deepEqual([whole.outstanding, whole.last_principal], ['100.00', '100.00']);
  assert.equal(plain(endingAmountText(whole)), 'O saldo inteiro, R$ 100,00, vence em 15/01/2027.');
  const [part] = read({ repayments: [due('2027-01-01', '40.00'), due('2027-01-15', '60.00')] });
  assert.equal(plain(endingAmountText(part)), 'Termina em 15/01/2027, com R$ 100,00 de saldo a pagar até lá, R$ 60,00 no último dia.');
  // Parcelas que somam mais que o saldo: o cronograma não serve de base.
  const [broken] = read({ repayments: [due('2027-01-15', '500.00')] });
  assert.equal(broken.last_principal, null);
  assert.equal(plain(endingAmountText(broken)), 'Termina em 15/01/2027, com R$ 100,00 de saldo a pagar até lá.');
  // Sem cronograma, só a operação declarada em parcela única vence inteira no fim.
  assert.equal(read({ repayments: [] })[0].last_principal, null);
  assert.equal(read({ repayments: [], facilities: [facility({ amortization: 'bullet' })] })[0].last_principal, '100.00');
  assert.equal(read({ repayments: null, facilities: [facility({ amortization: 'bullet' })] })[0].last_principal, null, 'cronograma que não foi lido não é cronograma que não existe');
  const [blind] = read({ repayments: null }), [none] = read({ repayments: [] });
  assert.deepEqual([endingAmounts(blind).last, endingAmounts(none).last], ['Não foi possível ler', 'Não informado']);
  assert.equal(plain(endingAmountText(blind)), 'Termina em 15/01/2027, com R$ 100,00 de saldo a pagar até lá. O cronograma não pôde ser lido agora.');
});

test('saldo que falta, que não foi lido e que é zero são três coisas diferentes', () => {
  const [missing] = read({ balances: [] }), [unread] = read({ balances: null }), [zero] = read({ balances: [balance('0.00')], repayments: [] });
  assert.deepEqual([missing, unread, zero].map((row) => [row.balance_state, row.outstanding]), [['missing', null], ['unread', null], ['known', '0.00']]);
  assert.equal(endingAmountText(missing), 'Termina em 15/01/2027, sem saldo registrado.');
  assert.equal(endingAmountText(unread), 'Termina em 15/01/2027. O saldo não pôde ser lido agora.');
  assert.equal(endingAmountText(zero), 'Termina em 15/01/2027, com saldo zerado no último registro.');
  assert.deepEqual([missing, unread, zero].map(endingPending), [true, true, false]);
});

test('linha: o limite que acaba é dito, e o uso registrado entra quando não há saldo', () => {
  const line = facility({ kind: 'revolving_credit', approved_limit: '500.00' });
  const [used] = read({ facilities: [line], balances: [balance(null, { used_limit_amount: '120.00' })], repayments: [] });
  assert.equal(plain(endingAmountText(used)), 'Termina em 15/01/2027, com R$ 120,00 de limite usado no último registro. O limite de R$ 500,00 acaba na mesma data.');
  const [idle] = read({ facilities: [line], balances: [balance('0.00')], repayments: [] });
  assert.equal(endingPending(idle), true, 'linha sem uso ainda perde a disponibilidade');
  // Limite de empréstimo a prazo é o valor contratado, não disponibilidade.
  assert.equal(read({ facilities: [facility({ approved_limit: '500.00' })] })[0].limit, null);
});

test('substituição: solicitação que mais andou, renovação iniciada, nada registrado, sem contrato e não lido', () => {
  const origins = [{ contract_id: 'c1', rfq_id: 'r1' }, { contract_id: 'c1', rfq_id: 'r2' }, { contract_id: 'c1', rfq_id: 'r3' }, { contract_id: 'outro', rfq_id: 'r4' }];
  const requests = [{ id: 'r1', title: 'Rascunho', status: 'draft', created_at: '2026-12-20' }, { id: 'r2', title: 'Capital de giro', status: 'collecting', created_at: '2026-12-01' }, { id: 'r3', title: 'Cancelada', status: 'cancelled', created_at: '2026-12-22' }, { id: 'r4', title: 'De outro contrato', status: 'contracted', created_at: '2026-12-22' }];
  const [going] = read({ origins, requests });
  assert.deepEqual([going.state, going.request.id], ['request', 'r2']);
  assert.equal(replacementText(going), 'A solicitação "Capital de giro", criada a partir do contrato, está em coleta de propostas.');
  assert.equal(read({ origins: [origins[2]], requests })[0].state, 'none', 'solicitação cancelada não substitui nada');
  assert.equal(read({ contracts: [{ id: 'c1', status: 'renewing' }] })[0].state, 'renewing');
  assert.equal(read({ facilities: [facility({ contract_id: null })] })[0].state, 'no_contract');
  for (const failed of [{ contracts: null }, { contracts: [] }, { origins: null }, { requests: null }]) assert.equal(read(failed)[0].state, 'unread');
  const [done] = read({ origins: [{ contract_id: 'c1', rfq_id: 'r4' }], requests });
  assert.deepEqual([replacementLabel(done), endingPending(done)], ['Solicitação já contratada', false]);
  const [draft] = read({ origins: [origins[0]], requests });
  assert.deepEqual([going, draft, done].map(endingUnderway), [true, false, true], 'rascunho ainda não chegou a nenhuma instituição');
  // Na linha da renovação do contrato, o estado da renovação já está escrito.
  assert.equal(replacementText(read()[0], { renewal: true }), 'Nenhuma solicitação registrada a partir do contrato.');
  assert.equal(plain(endingLine(read()[0], { where: ', no nível do grupo' })), 'Ponte, no nível do grupo: o saldo inteiro, R$ 100,00, vence em 15/01/2027. Nenhuma renovação nem solicitação registrada a partir do contrato.');
});

test('carteira inteira, em qualquer prazo: só aparece a operação ativa que já tem algo registrado ou que não pôde ser verificada', () => {
  const far = facility({ id: 'longe', maturity_on: '2031-01-15' }), sources = { contracts: [contract, { id: 'c2', status: 'renewing' }], origins: [{ contract_id: 'c1', rfq_id: 'r1' }], requests: [{ id: 'r1', title: 'Renovação', status: 'collecting', created_at: '2026-12-01' }] };
  const facilities = [far, facility({ id: 'renova', contract_id: 'c2' }), facility({ id: 'solta', contract_id: null }), facility({ id: 'encerrada', status: 'matured' }), facility({ id: 'invisivel', contract_id: 'c9' })];
  assert.deepEqual(operationReplacements({ facilities, ...sources }), [
    { facility_id: 'longe', state: 'request', request: { id: 'r1', title: 'Renovação', status: 'collecting' } }, { facility_id: 'renova', state: 'renewing', request: null }, { facility_id: 'invisivel', state: 'unread', request: null }]);
  for (const missing of ['contracts', 'origins', 'requests']) assert.equal(operationReplacements({ facilities: [far], ...sources, [missing]: null })[0].state, 'unread', missing);
  assert.deepEqual(operationReplacements({ facilities: [far], ...sources, origins: [] }), []);
});

test('solicitação que ainda espera resposta diz se o prazo dela cabe antes do vencimento', () => {
  const origins = [{ contract_id: 'c1', rfq_id: 'r1' }], at = (response_deadline, status = 'collecting') => read({ origins, requests: [{ id: 'r1', title: 'Capital de giro', status, created_at: '2026-12-20', response_deadline }] })[0];
  assert.equal(replacementText(at('2027-01-05')), 'A solicitação "Capital de giro", criada a partir do contrato, está em coleta de propostas. Respostas até 05/01/2027, 10 dias antes do vencimento.');
  assert.deepEqual([endingBlock(at('2027-01-05')), endingUnderway(at('2027-01-05'))], [null, true]);
  const late = at('2027-01-20');
  assert.match(replacementText(late), /está em coleta de propostas\. O prazo de resposta, 20\/01\/2027, é 5 dias depois do vencimento\.$/);
  assert.equal(replacementLabel(late), 'Solicitação em coleta de propostas; o prazo de resposta não cabe antes do vencimento');
  assert.deepEqual([endingBlock(late).kind, endingUnderway(late), endingPending(late)], ['response', false, true], 'em curso, mas não termina a tempo como está');
  assert.match(replacementText(at(null)), /Sem prazo de resposta definido\.$/);
  assert.match(replacementText(at(undefined)), /está em coleta de propostas\.$/, 'prazo que não veio na leitura não é prazo que falta');
  // Depois da coleta, o prazo de resposta já não decide nada.
  assert.match(replacementText(at('2027-01-20', 'comparing')), /está em avaliação\.$/);
  const far = facility({ id: 'longe', maturity_on: '2031-01-15' });
  const [row] = operationReplacements({ asOf: '2026-12-26', facilities: [far], contracts: [contract], origins, requests: [{ id: 'r1', title: 'Renovação', status: 'open', created_at: '2026-12-01', response_deadline: null }] });
  assert.deepEqual(row.request.response, { state: 'missing', days: null, deadline: null });
});

// ARA-51: a solicitação "em avaliação" parecia em andamento mesmo quando nenhuma proposta recebida cabia antes do vencimento.
test('propostas recebidas contra o vencimento: só o prazo que a instituição informou, e o que impede é dito', () => {
  const origins = [{ contract_id: 'c1', rfq_id: 'r1' }], offer = (provider, contracting_days) => ({ provider, contracting_days });
  const at = (offers, { status = 'comparing', response_deadline = null } = {}) => read({ origins, requests: [{ id: 'r1', title: 'Giro', status, created_at: '2026-12-20', response_deadline }], offers: offers && new Map([['r1', { received: [], reviewing: 0, choice: null, ...offers }]]) })[0];
  const said = (row) => replacementText(row).replace(/^.*?(está em avaliação|está em coleta de propostas|já tem a escolha registrada)\. ?/, ''), state = (row) => [endingBlock(row)?.kind ?? null, endingUnderway(row)];
  // Vencimento em 15/01/2027, 19 dias depois da data: no próprio dia ainda cabe.
  const fits = at({ received: [offer('Meridian', '19'), offer('Orbe', '20')] });
  assert.deepEqual([said(fits), ...state(fits)], ['2 propostas recebidas, 1 com contratação só depois do vencimento (escolhida hoje: Orbe em 16/01/2027).', null, true]);
  const late = at({ received: [offer('Meridian', '30'), offer('Orbe', '45')] });
  assert.deepEqual([said(late), ...state(late)], ['2 propostas recebidas, e nenhuma ficaria pronta antes do vencimento (escolhida hoje: Meridian em 26/01/2027 e Orbe em 10/02/2027).', 'offers', false]);
  assert.equal(replacementLabel(late), 'Solicitação em avaliação; nenhuma proposta ficaria pronta antes do vencimento');
  assert.equal(said(at({ received: [offer('Meridian', '30')] })), 'Uma proposta recebida, que não ficaria pronta antes do vencimento (escolhida hoje: Meridian em 26/01/2027).');
  // Prazo que a instituição não informou é dito e não conta como atraso.
  const silent = at({ received: [offer('Meridian', '30'), offer('Orbe', null)] });
  assert.deepEqual([said(silent), ...state(silent)], ['2 propostas recebidas, 1 com contratação só depois do vencimento (escolhida hoje: Meridian em 26/01/2027); 1 sem prazo para contratar informado.', null, true]);
  // Com o prazo de resposta aberto, outra instituição ainda pode responder.
  const waiting = at({ received: [offer('Meridian', '30')] }, { status: 'collecting', response_deadline: '2027-01-05' });
  assert.deepEqual(state(waiting), [null, true]);
  assert.match(said(waiting), /^Respostas até 05\/01\/2027, 10 dias antes do vencimento\. Uma proposta recebida, que não ficaria pronta/);
  const closed = at({}, { status: 'collecting', response_deadline: '2026-12-20' });
  assert.deepEqual([said(closed), endingBlock(closed).label, endingUnderway(closed)], ['O prazo de resposta terminou em 20/12/2026. Nenhuma proposta recebida.', 'Sem proposta para avaliar', false]);
  // A que a empresa registrou e ainda não conferiu pode mudar a resposta: é dita, e nada é dado como parado.
  const recorded = at({ reviewing: 1 });
  assert.deepEqual([said(recorded), ...state(recorded)], ['Nenhuma proposta recebida. Uma proposta registrada pela empresa ainda não entrou na comparação.', null, true]);
});

// ARA-51: "2 propostas recebidas" com a validade vencida aparecia como substituição em andamento.
test('proposta com a validade vencida não garante a troca: é dita e, sem outra de pé, a linha pede atenção', () => {
  const origins = [{ contract_id: 'c1', rfq_id: 'r1' }], offer = (provider, contracting_days, valid_until) => ({ provider, contracting_days, valid_until });
  const at = (offers, { status = 'comparing', response_deadline = null } = {}) => read({ origins, requests: [{ id: 'r1', title: 'Giro', status, created_at: '2026-12-20', response_deadline }], offers: new Map([['r1', { received: [], reviewing: 0, choice: null, ...offers }]]) })[0];
  const said = (row) => replacementText(row).replace(/^.*?(está em avaliação|está em coleta de propostas|já tem a escolha registrada)\. ?/, ''), state = (row) => [endingBlock(row)?.label ?? null, endingUnderway(row)];
  const all = at({ received: [offer('Meridian', '5', '2026-12-20'), offer('Orbe', null, '2026-12-25')] });
  assert.deepEqual([said(all), ...state(all)], ['2 propostas recebidas; 1 sem prazo para contratar informado. A validade das 2 propostas venceu: confirme com as instituições se as condições continuam valendo.', 'Validade das propostas venceu', false]);
  assert.equal(replacementLabel(all), 'Solicitação em avaliação; a validade das propostas venceu');
  const one = at({ received: [offer('Meridian', '5', '2026-12-20')] });
  assert.deepEqual([said(one), ...state(one)], ['Uma proposta recebida. A validade da proposta recebida venceu: confirme com a instituição se as condições continuam valendo.', 'Validade da proposta venceu', false]);
  // Uma de pé basta: o fato é dito e a substituição segue em andamento. No último dia ainda vale; sem data informada, não conta contra.
  for (const standing of [offer('Orbe', '5', '2026-12-27'), offer('Orbe', '5', null)]) {
    const some = at({ received: [offer('Meridian', '5', '2026-12-20'), standing] });
    assert.deepEqual([said(some), ...state(some)], ['2 propostas recebidas. A validade de 1 das 2 propostas venceu: confirme com a instituição se as condições continuam valendo.', null, true]);
  }
  // Uma venceu e a outra não cabe no prazo: nenhuma serve como está.
  assert.deepEqual(state(at({ received: [offer('Meridian', '5', '2026-12-20'), offer('Orbe', '45', '2027-01-30')] })), ['Nenhuma proposta válida cabe no prazo', false]);
  // Nenhuma cabe no prazo: esse continua sendo o motivo, mesmo com validade vencida.
  assert.deepEqual(state(at({ received: [offer('Meridian', '45', '2026-12-20')] })), ['Nenhuma proposta fica pronta antes do vencimento', false]);
  // Com o prazo de resposta aberto, a instituição ainda pode mandar outra versão.
  assert.deepEqual(state(at({ received: [offer('Meridian', '5', '2026-12-20')] }, { status: 'collecting', response_deadline: '2027-01-05' })), [null, true]);
  const chosen = (valid_until) => at({ choice: { ...offer('Meridian', '5', valid_until), decided_on: '2026-12-22' } }, { status: 'decided' });
  assert.match(replacementText(chosen('2026-12-24')), /ficaria pronta em 27\/12\/2026, até o vencimento\. A validade dela venceu em 24\/12\/2026: confirme com a instituição se as condições continuam valendo antes de assinar\.$/);
  assert.deepEqual([...state(chosen('2026-12-24')), ...state(chosen('2026-12-31'))], ['Validade da escolhida venceu', false, null, true]);
});

test('escolha registrada: o prazo conta do dia dela; leitura que falhou não vira "nenhuma recebida"', () => {
  const origins = [{ contract_id: 'c1', rfq_id: 'r1' }], requests = [{ id: 'r1', title: 'Giro', status: 'decided', created_at: '2026-12-01', response_deadline: null }];
  const at = (contracting_days, decided_on = '2026-12-22') => read({ origins, requests, offers: new Map([['r1', { received: [{ provider: 'Meridian', contracting_days }], reviewing: 0, choice: { provider: 'Meridian', contracting_days, decided_on } }]]) })[0];
  assert.match(replacementText(at('24')), /já tem a escolha registrada\. A proposta escolhida, de Meridian, ficaria pronta em 15\/01\/2027, até o vencimento\.$/);
  assert.match(replacementText(at('25')), /ficaria pronta em 16\/01\/2027, depois do vencimento\.$/);
  assert.deepEqual([at('24'), at('25'), at(null)].map((row) => [endingBlock(row)?.kind ?? null, endingUnderway(row)]), [[null, true], ['choice', false], [null, true]]);
  assert.match(replacementText(at(null)), /A proposta escolhida, de Meridian, não informa o prazo para contratar\.$/);
  const [unread] = read({ origins, requests, offers: null }), [draft] = read({ origins, requests: [{ ...requests[0], status: 'draft' }], offers: null });
  assert.match(replacementText(unread), /As propostas recebidas não puderam ser lidas agora\.$/);
  assert.equal(endingBlock(unread), null);
  assert.doesNotMatch(replacementText(draft), /propostas recebidas/, 'rascunho não foi enviado a ninguém');
});
