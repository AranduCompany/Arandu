import test from 'node:test';
import assert from 'node:assert/strict';
import { chosenText, closingMessage, closingNotice, institutionOutcome, unanswered } from '../../../lib/finance/process-closing.mjs';

const accepted = [{ status: 'accepted' }];
const said = (over = {}) => ({ visibility: 'provider_visible', author_is_provider: false, created_at: '2026-12-27T12:00:00Z', ...over });

test('aviso do fim: só depois da decisão, só para quem aceitou o convite, e só conta mensagem da empresa às instituições', () => {
  assert.equal(closingNotice({ status: 'comparing', invites: accepted, comments: [], since: null }), null);
  assert.equal(closingNotice({ status: 'contracted', invites: [{ status: 'invited' }, { status: 'declined' }], comments: [], since: '2026-12-27T10:00:00Z' }), null);
  const at = (comments) => closingNotice({ status: 'contracted', invites: accepted, comments, since: '2026-12-27T10:00:00Z' });
  assert.deepEqual(at([]), { state: 'pending' });
  assert.deepEqual(at([said({ visibility: 'internal' }), said({ author_is_provider: true }), said({ created_at: '2026-12-26T12:00:00Z' })]), { state: 'pending' });
  assert.deepEqual(at([said(), said({ created_at: '2026-12-27T15:00:00Z' })]), { state: 'told', at: '2026-12-27T15:00:00Z' });
  // Conversa que não pôde ser lida, ou fim sem data: não se afirma que ninguém escreveu.
  assert.deepEqual(at(null), { state: 'unknown' });
  assert.deepEqual(closingNotice({ status: 'cancelled', invites: accepted, comments: [], since: null }), { state: 'unknown' });
});

test('mensagem do fim vai a todas as convidadas: não diz quem foi escolhido nem cita condições', () => {
  assert.equal(closingMessage('comparing'), null);
  assert.match(closingMessage('contracted'), /encerrado/);
  assert.match(closingMessage('cancelled'), /cancelada/);
  for (const status of ['decided', 'contracted', 'cancelled']) assert.doesNotMatch(closingMessage(status), /escolhid|vencedor|taxa|R\$/i);
});

test('portal: cancelada é dita; decidida diz que o resultado não aparece ali; quem sabe o resultado não recebe essa frase', () => {
  const row = { version: 2, rfq_status: 'contracted' };
  assert.equal(institutionOutcome(row).text, 'Sua última versão (v2) continua registrada para a empresa. O portal não mostra se ela foi escolhida: para saber, pergunte à empresa na conversa desta página.');
  assert.equal(institutionOutcome({ ...row, selected: false }).text, 'Sua última versão (v2) continua registrada para a empresa.');
  assert.deepEqual(institutionOutcome({ version: 0, rfq_status: 'decided' }), { title: 'Esta solicitação não está mais recebendo propostas.', text: 'Nenhuma proposta foi enviada.' });
  assert.equal(institutionOutcome({ version: 1, rfq_status: 'cancelled' }).title, 'A empresa cancelou esta solicitação.');
  // Em avaliação ainda não há resultado a informar.
  assert.doesNotMatch(institutionOutcome({ version: 1, rfq_status: 'comparing' }).text, /escolhida/);
});

test('rodada decidida: só quem foi escolhido recebe a decisão, e a tela não deduz nada para os outros', () => {
  assert.equal(chosenText({ number: 2, your_decision: { offer_version: 3 } }), 'A empresa decidiu pela sua oferta (v3 da rodada 2).');
  assert.equal(chosenText({ number: 2, state: 'decided', your_decision: null }), null);
});

test('convite sem proposta depois da coleta deixa de aparecer como "preparando"', () => {
  assert.deepEqual(['accepted', 'invited', 'declined'].map((status) => unanswered({ status })?.detail ?? null), ['Aceitou o convite e não enviou proposta', 'Não aceitou o convite', null]);
});
