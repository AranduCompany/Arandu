import test from 'node:test';
import assert from 'node:assert/strict';
import { presentOpportunityDetail, presentOpportunityPage, whyText } from '../../../lib/finance/opportunity-presenter.mjs';

// ARA-58: o sinal guardava "25 dias" do dia em que a regra rodou, não dizia quando ela rodou e mandava decidir uma renovação já resolvida.
const C = '00000000-0000-4000-8000-0000000000c1', facts = (left) => ({ contract_id: C, notice_date: '2027-01-19', ends_on: '2027-03-20', days_to_notice: left });
const signal = (more = {}) => ({ id: 's1', opportunity_type: 'contract_renewal', status: 'open', rule_version: 1, rule_snapshot: { parameters: { lead_days: 90 } }, facts_snapshot: facts(31), current_facts: facts(25),
  source_object_type: 'contract', source_object_id: C, deadline: '2027-01-19', opened_at: '2026-12-19T09:15:00Z', last_seen_at: '2026-12-25T09:15:00Z', possible_action: 'open_sourcing', reopen_count: 0, ...more });
const page = (rows, today, names) => presentOpportunityPage({ rows, summary: [], next: null, rules: [], today, names });
const why = (row, today, names) => page([row], today, names).rows[0].cells[1];

test('os dias são contados de hoje, não do dia em que a regra rodou', () => {
  assert.match(why(signal(), '2026-12-27'), /^Aviso prévio em 19\/01\/2027 \(em 23 dias\); contrato termina em 20\/03\/2027/);
  assert.deepEqual(['2027-01-18', '2027-01-19', '2027-01-20'].map((today) => why(signal(), today).match(/\((.*?)\)/)[1]), ['em 1 dia', 'hoje', 'há 1 dia']);
  // Contrato que já terminou é dito no passado.
  assert.match(why(signal(), '2027-04-02'), /^Aviso prévio em 19\/01\/2027 \(há 73 dias\); contrato terminou em 20\/03\/2027/);
  assert.match(whyText('guarantee_review', { ends_on: '2027-03-20' }, { lead_days: 60 }, '2027-04-02'), /^Garantia terminou em 20\/03\/2027 \(há 13 dias\)/);
  assert.match(whyText('guarantee_review', { ends_on: '2027-04-02' }, { lead_days: 60 }, '2027-04-02'), /^Garantia termina em 02\/04\/2027 \(hoje\)/);
  // Encerrado é passado: ficam só as datas.
  assert.doesNotMatch(why(signal({ status: 'expired' }), '2027-05-01'), /\((em|há|hoje)/);
  assert.doesNotMatch(whyText('facility_maturity', { maturity_on: '2027-01-15', days_to_maturity: 9 }, { lead_days: 30 }), /dias\);/);
});

test('covenant com prazo que já passou não é "prazo próximo" nem pede registro antes do vencimento', () => {
  const due = signal({ opportunity_type: 'covenant_due', current_facts: { due_on: '2027-01-01' }, deadline: '2027-01-01', rule_snapshot: { parameters: { lead_days: 30 } } });
  assert.match(why(due, '2026-12-28'), /está próximo.*antes do vencimento/);
  assert.equal(why(due, '2027-01-20'), 'O prazo do covenant era 01/01/2027 (há 19 dias). Registre os dados do período e anexe a evidência.');
});

test('o detalhe só mostra "Quando disparou" se o fato mudou, não porque um dia passou', () => {
  const labels = (row) => presentOpportunityDetail({ opportunity: row, today: '2026-12-27' }).fields[0].items.map(([label]) => label);
  assert.ok(!labels(signal()).includes('Quando disparou'));
  assert.ok(labels(signal({ facts_snapshot: { ...facts(31), notice_date: '2027-01-29' } })).includes('Quando disparou'));
});

test('verificação das regras atrasada é dita; de ontem para hoje é o ritmo normal', () => {
  const late = (rows, today) => page(rows, today).cards[0].items.map((item) => [item.title, item.tag.text]);
  assert.deepEqual(late([signal(), signal({ last_seen_at: '2026-12-26T18:00:00Z' })], '2026-12-27'), [['Regras verificadas pela última vez em 25/12/2026', 'Verificação atrasada']]);
  assert.deepEqual([late([signal()], '2026-12-26'), late([], '2026-12-27'), late([signal({ status: 'expired' })], '2026-12-27')], [[], [], []]);
});

test('renovação já resolvida: o sinal diz por quê, leva ao contrato e não oferece outra solicitação', () => {
  const names = { over: { [C]: 'Novo contrato já assinado com Meridian' } }, row = page([signal()], '2026-12-27', names).rows[0];
  assert.match(row.cells[1], /Novo contrato já assinado com Meridian: não há renovação a decidir\.$/);
  assert.equal(row.action.label, 'Ver o contrato');
  const detail = (given) => presentOpportunityDetail({ opportunity: signal(), today: '2026-12-27', names: given });
  assert.deepEqual([detail(names), detail({})].map((d) => [d.lines.length, d.actions.some((a) => a.post === 'opportunities/rfq')]), [[1, false], [2, true]]);
  // Sem a conferência o sinal segue como estava, e diz o que não foi visto.
  const unseen = page([signal()], '2026-12-27', { over_unread: [C] }).rows[0];
  assert.match(unseen.cells[1], /Não foi possível conferir agora se este contrato já foi quitado ou tem um novo já assinado\.$/);
  assert.equal(unseen.action.label, 'Decidir a renovação');
  // Só a renovação muda: outro sinal do mesmo contrato continua com o próprio passo.
  assert.equal(page([signal({ opportunity_type: 'contract_without_sourcing' })], '2026-12-27', names).rows[0].action.label, 'Ver o contrato');
  assert.doesNotMatch(why(signal({ opportunity_type: 'contract_without_sourcing', current_facts: { starts_on: '2025-01-01' } }), '2026-12-27', names), /renovação a decidir/);
});
