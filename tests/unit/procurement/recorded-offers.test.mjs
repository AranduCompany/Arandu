import test from 'node:test';
import assert from 'node:assert/strict';
import { answeredText, negotiationNextStep, offersOf, receivedText, recordedAwaitsReview, recordedCounts } from '../../../lib/finance/negotiation-next-step.mjs';
import { negotiationBoard } from '../../../lib/finance/negotiation-board.mjs';
import { requestTurn } from '../../../lib/finance/request-turn.mjs';
import { resolutionWork } from '../../../lib/finance/resolution-work.mjs';

// Proposta recebida por outro canal, transcrita e conferida pela empresa, na vez de cada um (ARA-51, ARA-58). Dados sintéticos.
const TODAY = '2027-04-07';
const invite = (provider_id, status = 'invited') => ({ provider_id, status });
const recorded = (provider_id, valid_until = null) => ({ id: `x-${provider_id}`, provider_id, terms: valid_until ? { valid_until } : {} });
const rfq = (over = {}) => ({ id: 'r1', title: 'Capital de giro', product: 'credit', status: 'open', revision: 1, owner_id: 'u1', response_deadline: '2027-04-20', invites: [invite('a')], proposals: [], recorded_proposals: [], ...over });
const step = (over) => { const { actor, text, detail, code = null } = negotiationNextStep(rfq(over), TODAY); return { actor, text, detail, code }; };

test('a instituição convidada que mandou a proposta por e-mail não é mais esperada', () => {
  assert.deepEqual(step(), { actor: 'institution', text: 'Aguardando 1 de 1 instituição', detail: null, code: null });
  assert.deepEqual(step({ recorded_proposals: [recorded('a')] }), { actor: 'company', text: 'Comparar, pedir aprovação e decidir', detail: null, code: 'decide' });
  // Quem mandou por e-mail foi outra: a convidada continua sendo esperada, e a que chegou já pode ser comparada.
  assert.deepEqual(step({ recorded_proposals: [recorded('b')] }), { actor: 'institution', text: 'Aguardando 1 de 2 instituições', detail: '1 proposta recebida fora do portal já pode ser comparada', code: null });
  // Passado o prazo, não se espera mais ninguém.
  assert.deepEqual(step({ recorded_proposals: [recorded('b')], response_deadline: '2027-04-01' }), { actor: 'company', text: 'Comparar, pedir aprovação e decidir', detail: 'O prazo de resposta passou em 01/04/2027', code: 'decide' });
  // Sem convite e com proposta: convidar não é o passo que falta.
  assert.equal(step({ invites: [], recorded_proposals: [recorded('b')] }).code, 'decide');
  assert.equal(step({ invites: [] }).code, 'invite');
});

test('validade vencida da proposta registrada aparece no passo', () => {
  assert.equal(step({ recorded_proposals: [recorded('a', '2027-04-01')] }).detail, 'A validade da proposta recebida venceu: confirme com a instituição');
});

test('com propostas dos dois canais, encerra-se a coleta contando as duas', () => {
  const portal = { id: 'p1', provider_id: 'a', rfq_revision: 1 };
  const both = { status: 'collecting', invites: [invite('a', 'accepted'), invite('b')], proposals: [portal], recorded_proposals: [recorded('b')] };
  assert.deepEqual(step(both), { actor: 'company', text: 'Todas responderam: encerrar a coleta e avaliar', detail: '2 de 2 instituições com proposta, 1 fora do portal', code: 'close' });
  // Respondeu à revisão anterior no portal, e mandou a atual por e-mail: não falta versão nova dela.
  assert.equal(step({ ...both, revision: 2, recorded_proposals: [recorded('a'), recorded('b')] }).code, 'close');
  assert.equal(step({ ...both, revision: 2 }).text, 'Aguardando nova versão de 1 instituição');
  // Coleta encerrada só com registro externo: há o que comparar.
  assert.equal(step({ status: 'comparing', recorded_proposals: [recorded('a')] }).code, 'decide');
  assert.equal(step({ status: 'comparing' }).code, 'no_offers');
});

test('aberta, com o prazo vencido e nenhuma proposta, não se pede para encerrar uma coleta que não começou', () => {
  assert.deepEqual(step({ response_deadline: '2027-04-01' }), { actor: 'company', text: 'Prazo encerrado sem proposta: rever o prazo ou convidar outras', detail: 'Nenhuma instituição enviou proposta até o prazo.', code: 'no_answer' });
  // Em coleta, encerrar existe na tela.
  assert.equal(step({ status: 'collecting', response_deadline: '2027-04-01' }).code, 'close');
  const turn = requestTurn(rfq({ response_deadline: '2027-04-01' }), TODAY);
  assert.deepEqual([turn.status.label, turn.next, turn.late, turn.deadline, turn.fact, turn.turn], ['Prazo encerrado sem proposta', 'Rever prazo', true, '2027-04-01', 'Nenhuma instituição enviou proposta até o prazo.', 'Falta rever o prazo, convidar outras instituições ou cancelar.']);
});

test('contagem e frases: o canal é dito, e a mesma instituição não conta duas vezes', () => {
  const one = rfq({ invites: [invite('a'), invite('b')], proposals: [{ provider_id: 'a' }], recorded_proposals: [recorded('a'), recorded('c')] });
  const { answered, institutions, received, recorded: outside } = offersOf(one);
  assert.deepEqual({ answered, institutions, received, outside }, { answered: 2, institutions: 3, received: 3, outside: 2 });
  assert.equal(receivedText(one), '3 propostas recebidas, 2 fora do portal');
  assert.equal(receivedText(rfq({ recorded_proposals: [recorded('a')] })), '1 proposta recebida fora do portal');
  assert.equal(receivedText(rfq({ proposals: [{ provider_id: 'a' }] })), '1 proposta recebida');
  assert.equal(answeredText(one), '2 de 3 instituições com proposta, 2 fora do portal');
  assert.equal(answeredText(rfq({ proposals: [{ provider_id: 'a' }] })), '1 de 1 respondeu');
  // Lista que só traz a contagem de convites continua valendo.
  assert.equal(offersOf({ invites_count: 3 }).institutions, 3);
});

test('só conta o registro conferido, para a revisão atual e com o material disponível', () => {
  const row = { state: 'reviewed', rfq_revision_matches: true, document_id: null };
  assert.equal(recordedCounts(row), true);
  for (const over of [{ state: 'pending_review' }, { state: 'withdrawn' }, { rfq_revision_matches: false }, { document_id: 'd1', document_available: false }]) assert.equal(recordedCounts({ ...row, ...over }), false, JSON.stringify(over));
  assert.equal(recordedCounts({ ...row, document_id: 'd1', document_available: true }), true);
});

test('transcrita e não conferida: o passo é conferir, antes de esperar, comparar ou encerrar sem ela', () => {
  const unconfirmed_proposals = [{ id: 'x1', provider_id: 'a' }];
  assert.deepEqual(step({ unconfirmed_proposals }), { actor: 'company', text: 'Conferir a proposta transcrita', detail: 'Ela só entra na comparação e na decisão depois de conferida com o material recebido.', code: 'confer' });
  assert.equal(step({ unconfirmed_proposals: [...unconfirmed_proposals, { id: 'x2', provider_id: 'b' }] }).text, 'Conferir as 2 propostas transcritas');
  for (const status of ['open', 'collecting', 'comparing']) assert.equal(step({ status, unconfirmed_proposals, response_deadline: '2027-04-01', recorded_proposals: [recorded('b')] }).code, 'confer', status);
  // Aprovação em andamento, escolha feita ou processo encerrado: não se volta atrás por causa dela.
  assert.equal(step({ unconfirmed_proposals, pending_approval: true }).actor, 'approver');
  assert.equal(step({ status: 'comparing', unconfirmed_proposals, decision_id: 'd1', recorded_proposals: [recorded('b')] }).code, 'decide');
  assert.deepEqual([step({ status: 'decided', unconfirmed_proposals }).code, step({ status: 'cancelled', unconfirmed_proposals }).code], ['contract', null]);
  // Ela não conta como resposta em lugar nenhum enquanto espera.
  assert.deepEqual([offersOf(rfq({ unconfirmed_proposals })).answered, receivedText(rfq({ unconfirmed_proposals }))], [0, '0 propostas recebidas']);
  const turn = requestTurn(rfq({ unconfirmed_proposals, recorded_proposals: [recorded('b')] }), TODAY);
  assert.deepEqual([turn.status.label, turn.next, turn.href, turn.deadline, turn.fact], ['Transcrição a conferir', 'Conferir', '/finance/rfq.html?id=r1#propostas', null, '1 proposta recebida fora do portal foi transcrita; 1 proposta recebida fora do portal para comparar.']);
  assert.deepEqual([{ state: 'pending_review', rfq_revision_matches: true }, { state: 'preparing', rfq_revision_matches: true }, { state: 'pending_review', rfq_revision_matches: false }].map(recordedAwaitsReview), [true, false, false]);
});

test('quadro de respostas: a vez deixa de ser da instituição que já tem proposta registrada', () => {
  const externals = (over = {}) => [{ id: 'x1', provider_id: 'a', provider_name: 'Atlas', state: 'reviewed', current_version: 1, rfq_revision_matches: true, terms: {}, ...over }];
  const row = (rows, request = rfq()) => { const [first] = negotiationBoard({ rfq: request, invites: [{ ...invite('a'), provider_name: 'Atlas' }], externals: rows, today: TODAY }).rows; return [first.ball, first.status]; };
  assert.deepEqual(row([]), ['institution', 'Convite ainda não aceito']);
  assert.deepEqual(row(externals()), ['none', 'Proposta externa conferida']);
  assert.deepEqual(row(externals(), rfq({ response_deadline: '2027-04-01' })), ['company', 'Proposta externa conferida']);
  // Sem conferência, a vez é da empresa; de outra revisão, a instituição continua sendo esperada.
  assert.equal(row(externals({ state: 'pending_review' }))[0], 'company');
  assert.equal(row(externals({ rfq_revision_matches: false }))[0], 'institution');
});

test('Central: proposta por e-mail entra na fila, e a aprovação dada em solicitação aberta cobra a decisão', () => {
  const work = (over) => resolutionWork({ approvals: [], clauses: [], contracts: [], viewer: { id: 'u1', role: 'finance_manager' }, manage: true, today: TODAY, nameOf: () => 'Diego Freitas', ...over }).items;
  const [item] = work({ rfqs: [rfq({ recorded_proposals: [recorded('a'), { ...recorded('b'), id: 'x-2' }] })] });
  assert.deepEqual([item.group, item.next, item.href, item.what], ['decide', 'Comparar', '/finance/rfq.html?id=r1#comparacao', '2 propostas recebidas fora do portal. Falta comparar, pedir aprovação e decidir.']);
  const approved = { id: 'ap1', rfq_id: 'r1', proposal_id: null, external_proposal_id: 'x-a', status: 'approved', stale: false, requested_by: 'u1', requested_at: '2027-04-06T12:00:00Z', snapshot: { terms: { institution: 'Banco Horizonte' } }, steps: [] };
  const items = work({ approvals: [approved], rfqs: [rfq({ recorded_proposals: [recorded('a')] })] });
  assert.deepEqual(items.map((i) => [i.key, i.next, i.status.label]), [['approval:ap1', 'Registrar decisão', 'Aprovada']]);
});
