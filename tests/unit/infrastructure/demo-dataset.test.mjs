import test from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../../../scripts/demo/dataset.mjs';
import { validateDataset } from '../../../lib/demo/dataset-validator.mjs';
import { buildManifest, MANIFEST_PATH, GOLDEN_PDF_INPUT } from '../../../scripts/demo/dataset-manifest.mjs';
import { demoPdf } from '../../../scripts/demo/pdf.mjs';
import fs from 'node:fs';
import crypto from 'node:crypto';

const clone = () => structuredClone({ ...mod });

test('dataset real da demonstração é válido (sem violações)', () => {
  assert.deepEqual(validateDataset({ ...mod }), []);
});

test('manifesto declarativo confere com fontes e PDF golden', () => {
  const committed = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  assert.deepEqual(buildManifest(process.cwd()), committed);
});

test('gerador de PDF é determinístico (mesma entrada, mesmo binário)', () => {
  const a = crypto.createHash('sha256').update(demoPdf(GOLDEN_PDF_INPUT)).digest('hex');
  const b = crypto.createHash('sha256').update(demoPdf(GOLDEN_PDF_INPUT)).digest('hex');
  assert.equal(a, b);
});

test('validador recusa dataset ausente', () => {
  assert.deepEqual(validateDataset(null), ['dataset_missing']);
});

const adversarial = [
  ['e-mail em domínio real', (d) => { d.BUYERS.helena.email = 'helena@vittafoods.com.br'; }, /real_email_domain/],
  ['CPF no conteúdo', (d) => { d.COMPANY.profile[0][1] = '123.456.789-09'; }, /cpf_like/],
  ['CNPJ no conteúdo', (d) => { d.COMPANY.profile[0][1] = '12.345.678/0001-90'; }, /cnpj_like/],
  ['vencedor não convidado', (d) => { d.RFQ_CREDIT.winner = 'nexo'; }, /winner_not_invited:credit/],
  ['vencedor sem proposta', (d) => { d.RFQ_CREDIT.winner = 'orbe'; d.RFQ_CREDIT.proposals.orbe = undefined; }, /winner_without_proposal:credit/],
  ['valor do vencedor abaixo da demanda', (d) => { d.RFQ_CREDIT.proposals.atlas.at(-1).terms.offered_amount = 1000; }, /winner_amount_below_demand:credit/],
  ['proposta de instituição não convidada', (d) => { d.RFQ_OPEN.proposals.atlas = [{ terms: { offered_amount: 1 } }]; }, /proposal_not_invited:openCredit:atlas/],
  ['chave de RFQ duplicada', (d) => { d.RFQ_OPEN.key = 'credit'; }, /rfq_key_duplicate/],
  ['peso negativo', (d) => { d.RFQ_CREDIT.weights.cet_year = -5; }, /weight_invalid:credit/],
  ['pesos somando zero', (d) => { for (const k of Object.keys(d.RFQ_CREDIT.weights)) d.RFQ_CREDIT.weights[k] = 0; }, /weight_sum_zero:credit/],
  ['contrato inexistente no ciclo de vida', (d) => { d.LIFECYCLE.spend[0].contract = 'ghost'; }, /contract_unknown:spend\[0\]:ghost/],
  ['responsável de tarefa inexistente', (d) => { d.TASKS[0].assignee = 'ghost'; }, /persona_unknown:task.assignee:ghost/],
  ['autor de comentário inexistente', (d) => { d.COMMENTS.creditToAtlas[0] = 'ghost'; }, /persona_unknown:comment.creditToAtlas:ghost/],
  ['menção a persona inexistente', (d) => { d.COMMENTS.creditInternal[0][2] = ['ghost']; }, /persona_unknown:comment.creditInternal.mention:ghost/],
  ['instituição de facility desconhecida', (d) => { d.LIFECYCLE.facility.provider = 'ghost'; }, /facility_provider_unknown/],
  ['datas não inteiras', (d) => { d.RFQ_DRAFT.start = '-1'; }, /rfq_dates_invalid:draft/]
];

for (const [label, mutate, expected] of adversarial) {
  test(`caso adversarial recusado: ${label}`, () => {
    const d = clone();
    mutate(d);
    const errors = validateDataset(d);
    assert.ok(errors.some((e) => expected.test(e)), `esperado ${expected}, obtido ${JSON.stringify(errors)}`);
  });
}
