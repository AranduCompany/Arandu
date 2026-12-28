import test from 'node:test';
import assert from 'node:assert/strict';
import { expiredText, ownValidityAdvice, proposalValidity, requestValidity, validityAdvice, validityLine, validityQuestion } from '../../../lib/finance/proposal-validity.mjs';
import { negotiationBoard } from '../../../lib/finance/negotiation-board.mjs';
import { negotiationNextStep } from '../../../lib/finance/negotiation-next-step.mjs';

// Validade da proposta lida igual por quem compara, aprova e decide (ARA-51). Dados sintéticos.
const TODAY = '2027-01-20';
const row = (valid_until, more = {}) => ({ id: 'p1', provider_id: 'a', provider_name: 'Atlas', version: 1, rfq_revision: 1, terms: { valid_until }, ...more });

test('vencida, perto de vencer e longe; sem validade não é nem uma coisa nem outra', () => {
  assert.deepEqual(proposalValidity({ valid_until: '2027-01-19' }, TODAY), { on: '2027-01-19', days: -1, expired: true, soon: false });
  // No próprio dia ela ainda vale.
  assert.deepEqual(proposalValidity({ valid_until: TODAY }, TODAY), { on: TODAY, days: 0, expired: false, soon: true });
  assert.equal(proposalValidity({ valid_until: '2027-01-26' }, TODAY).soon, false);
  for (const terms of [null, {}, { valid_until: '' }, { valid_until: 'em breve' }]) { assert.equal(proposalValidity(terms, TODAY), null); assert.equal(validityLine(proposalValidity(terms, TODAY)), null); }
  assert.equal(validityLine(proposalValidity({ valid_until: '2027-01-19' }, TODAY)), 'A validade da proposta venceu em 19/01/2027.');
  assert.equal(validityLine(proposalValidity({ valid_until: TODAY }, TODAY)), 'A proposta vale até 20/01/2027, hoje.');
  assert.equal(validityLine(proposalValidity({ valid_until: '2027-03-01' }, TODAY)), null);
});

test('o pedido de aprovação usa as condições que ele preservou, e reconhece fonte externa', () => {
  const rfq = { proposals: [row('2027-02-10')] };
  assert.equal(requestValidity({ proposal_id: 'p1', snapshot: { terms: { valid_until: '2027-01-10' } } }, rfq, TODAY).expired, true);
  // Linha enxuta do Painel não traz as condições: vale a proposta apontada; sem ela, não se afirma nada.
  assert.equal(requestValidity({ proposal_id: 'p1' }, rfq, TODAY).on, '2027-02-10');
  assert.equal(requestValidity({ proposal_id: 'outra' }, rfq, TODAY), null);
  assert.deepEqual(requestValidity({ external_proposal_id: 'x', snapshot: { selected_source: { terms: { valid_until: '2027-01-01' } }, terms: { valid_until: '2027-05-01' } } }, rfq, TODAY), { on: '2027-01-01', days: -19, expired: true, soon: false, external: true });
});

test('o que fazer muda com a etapa e o canal, sem mandar aprovar nem recusar', () => {
  const expired = { on: '2027-01-19', days: -1, expired: true, soon: false };
  assert.match(validityAdvice(expired, 'collecting'), /ela pode enviar uma nova versão pelo portal/);
  assert.match(validityAdvice(expired, 'comparing'), /a coleta precisa ser reaberta/);
  assert.match(validityAdvice({ ...expired, external: true }, 'comparing'), /registre a nova versão que ela enviar/);
  assert.match(validityAdvice(expired, 'decided'), /antes de assinar/);
  assert.equal(validityAdvice({ ...expired, expired: false, soon: true }, 'comparing'), null);
  // À dona da proposta: nova versão só enquanto a coleta aceita; depois, a conversa.
  assert.match(ownValidityAdvice('open'), /envie uma nova versão com outra data/); assert.match(ownValidityAdvice('comparing'), /diga à empresa na conversa/);
  for (const status of ['collecting', 'comparing', 'decided']) assert.doesNotMatch(validityAdvice(expired, status), /aprove|rejeite|retirada|não vale/i);
});

test('contagem das vencidas e pergunta às instituições, que não diz de quem é', () => {
  const two = [row('2027-01-19'), row('2027-02-01', { id: 'p2', provider_id: 'b', provider_name: 'Orbe' })];
  assert.equal(expiredText([row(null)], TODAY), null);
  assert.equal(expiredText([row('2027-01-19')], TODAY), 'A validade da proposta recebida venceu');
  assert.equal(expiredText(two, TODAY), 'A validade de 1 das 2 propostas venceu');
  assert.equal(expiredText([two[0], { ...two[1], terms: { valid_until: '2027-01-02' } }], TODAY), 'A validade das 2 propostas venceu');
  const ask = (status, proposals = two) => validityQuestion({ status, proposals }, TODAY);
  assert.match(ask('collecting'), /envie uma nova versão da proposta/); assert.match(ask('comparing'), /reabrirmos a coleta/);
  assert.doesNotMatch(ask('comparing'), /Atlas|Orbe/);
  assert.equal(ask('decided'), null); assert.equal(ask('collecting', [two[1]]), null); assert.equal(validityQuestion(null, TODAY), null);
});

test('próximo passo: antes de encerrar a coleta, a validade vencida aparece; rascunho com prazo passado pede o prazo', () => {
  const invites = [{ provider_id: 'a', status: 'accepted' }];
  const step = (rfq) => negotiationNextStep({ status: 'collecting', revision: 1, invites, proposals: [row('2027-01-19')], ...rfq }, TODAY);
  assert.deepEqual(step(), { actor: 'company', text: 'Todas responderam: encerrar a coleta e avaliar', detail: '1 de 1 respondeu. A validade da proposta recebida venceu: confirme com a instituição ou peça nova versão antes de encerrar.', code: 'close' });
  assert.equal(step({ proposals: [row('2027-02-19')] }).detail, '1 de 1 respondeu');
  assert.match(step({ response_deadline: '2027-01-10' }).detail, /antes de encerrar\.$/);
  assert.equal(step({ status: 'comparing' }).detail, 'A validade da proposta recebida venceu: confirme com a instituição.');
  assert.equal(step({ status: 'comparing', proposals: [row(null)] }).detail, null);
  // Quem lê "os outros convites fecharam" não perde a frase, e ela não ganha ponto duplo.
  const closed = [...invites, { provider_id: 'b', status: 'declined' }];
  assert.equal(step({ invites: closed, proposals: [row('2027-02-19')] }).detail, '1 de 2 respondeu. Os outros convites fecharam sem proposta.');
  assert.match(step({ invites: closed }).detail, /fecharam sem proposta\. A validade/);
  const demand = { amount: 5000000, purpose: 'capital_de_giro', term_months: 24 };
  const draft = (response_deadline) => negotiationNextStep({ status: 'draft', product: 'credit', demand, response_deadline, invites }, TODAY);
  assert.deepEqual(draft('2027-01-19'), { actor: 'company', text: 'Rever o prazo de resposta antes de abrir', detail: 'O prazo informado no rascunho passou em 19/01/2027.', code: 'deadline' });
  assert.equal(draft(TODAY).text, 'Abrir para propostas'); assert.equal(draft(null).text, 'Abrir para propostas');
});

test('quadro de respostas: a nota da validade é uma frase', () => {
  const { rows } = negotiationBoard({ rfq: { status: 'comparing', revision: 1 }, invites: [], proposals: [row('2027-01-19')], today: TODAY });
  assert.deepEqual(rows[0].notes, ['A validade da proposta do portal venceu em 19/01/2027.']);
  assert.deepEqual(rows[0].channels[0].validity, { expired: true, soon: false, text: 'validade venceu em 19/01/2027' });
});
