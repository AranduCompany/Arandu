import test from 'node:test';
import assert from 'node:assert/strict';
import { contractSuccessors, replacedStep } from '../../../lib/finance/contract-successor.mjs';
import { debtClosed, renewalOver, replacedBy, withReplacedBy } from '../../../lib/finance/settled-contracts.mjs';
import { taskSource } from '../../../lib/finance/task-source.mjs';
import { contractExceptions } from '../../../lib/finance/contract-portfolio.mjs';
import { contractInformationQuality } from '../../../lib/finance/contract-operational.mjs';
import { resolutionWork } from '../../../lib/finance/resolution-work.mjs';
import { buildFinancialCalendar } from '../../../lib/finance/financial-calendar.mjs';

// ARA-51/ARA-58: com o contrato novo já assinado, as telas seguiam pedindo renovação, negociação ou outra concorrência.
const today = '2026-12-27', OLD = '00000000-0000-4000-8000-0000000000c1', NEW = '00000000-0000-4000-8000-0000000000c2', NEXT = { contract_id: NEW, title: 'Empréstimo prefixado', provider_name: 'Meridian', starts_on: '2027-01-14' };
const contract = (more = {}) => ({ id: OLD, product: 'credit', status: 'renewing', title: 'Ponte', provider_name: 'Orbe', owner_id: 'u1', current_version: 1, ends_on: '2027-01-15', renewal_notice_days: 60, auto_renew: false, replaced_by: [NEXT], ...more });
const SIGNED = 'Um novo contrato com Meridian, da solicitação criada a partir deste, começa em 14/01/2027.';

test('a ligação é solicitação → decisão → contrato vigente; outra solicitação em curso mantém a pergunta', () => {
  const origins = [{ contract_id: 'old', rfq_id: 'r1' }, { contract_id: 'other', rfq_id: 'r2' }], decisions = [{ id: 'd1', rfq_id: 'r1' }, { id: 'd9', rfq_id: 'r9' }];
  const signed = [{ id: 'later', decision_id: 'd1', starts_on: '2027-03-01' }, { id: 'new', decision_id: 'd1', title: 'Novo', provider_name: 'Meridian', starts_on: '2027-01-14T00:00:00Z' }, { id: 'stray', decision_id: 'd9' }, { id: 'old', decision_id: 'd1' }];
  const found = contractSuccessors({ origins, decisions, signed });
  assert.deepEqual([...found.keys()], ['old']);
  assert.deepEqual(found.get('old').map((row) => [row.contract_id, row.starts_on]), [['new', '2027-01-14'], ['later', '2027-03-01']]);
  assert.equal(contractSuccessors({ origins: [...origins, { contract_id: 'old', rfq_id: 'r3' }], decisions, signed, underway: ['r3'] }).size, 0);
});

test('a marca só vale para contrato vigente, e a dívida encerrada fala mais alto; leitura que falhou não afirma nada', () => {
  const successors = new Map([[OLD, [NEXT]]]), bare = { ...contract(), replaced_by: undefined };
  assert.deepEqual(replacedBy(withReplacedBy(bare, successors)), [NEXT]);
  assert.equal(replacedBy(withReplacedBy({ ...bare, status: 'terminated' }, successors)), null);
  assert.equal(withReplacedBy(bare, null), bare);
  const closed = contract({ debt_closed: [{ facility_id: 'f', operation: 'Ponte' }] });
  assert.deepEqual([debtClosed(closed), replacedBy(closed)], [true, null]);
});

test('o que ainda cabe a cada um: avisar, conferir quem renova sozinho, conferir o aviso ou encerrar', () => {
  const step = (more) => { const s = replacedStep(contract(more), today); return [s.kind, s.tone, s.label, s.text]; };
  const close = 'Quando a dívida deste contrato for quitada, encerre-o.';
  assert.deepEqual(step(), ['close', 'info', 'Substituto contratado', `${SIGNED} ${close}`]);
  assert.deepEqual(step({ auto_renew: true }), ['auto', 'danger', 'Aviso prévio vencido', `${SIGNED} O prazo para avisar a não renovação passou em 16/11/2026 e este contrato renova sozinho: confirme com Orbe como ele termina.`]);
  assert.deepEqual(step({ ends_on: '2027-03-20' }), ['notice', 'warning', 'Avisar a não renovação', `${SIGNED} Se este não vai ser renovado, avise Orbe até 19/01/2027.`]);
  assert.match(step({ ends_on: '2027-03-20', auto_renew: true })[3], /Sem aviso, ele renova sozinho\.$/);
  assert.deepEqual(step({ ends_on: '2028-03-20' }).slice(0, 2), ['notice', 'info'], 'prazo distante não pede ninguém agora');
  assert.deepEqual(step({ renewal_notice_days: null }).slice(0, 2), ['unknown', 'warning']);
  assert.deepEqual(step({ ends_on: '2026-12-20' }).slice(0, 2), ['expired', 'warning']);
  // O novo só começa depois do fim deste: há dias sem contrato, e isso é dito.
  assert.deepEqual(step({ ends_on: '2027-01-10' }), ['close', 'warning', 'Substituto contratado', `Um novo contrato com Meridian, da solicitação criada a partir deste, começa em 14/01/2027, depois do fim deste, em 10/01/2027. ${close}`]);
  assert.match(step({ product: 'acquiring', replaced_by: [{ ...NEXT, starts_on: '2026-12-01' }] })[3], /começou em 01\/12\/2026\. Quando este contrato deixar de ser usado, encerre-o\.$/);
  assert.equal(replacedStep(contract({ replaced_by: null }), today), null);
});

test('pendências do contrato e sinais do servidor deixam de pedir renovação', () => {
  assert.deepEqual(contractExceptions(contract({ document_reference: 'x' }), today), ['replaced']);
  assert.deepEqual(contractExceptions(contract({ document_reference: 'x', auto_renew: true }), today), ['replaced', 'past_notice']);
  const codes = contractInformationQuality({ ...contract(), organization_id: 'o', origin: 'imported' }, { today }).signals.map((row) => row.code);
  assert.deepEqual(codes, ['contract_replaced']);
});

test('Central: a linha diz o substituto e leva a ele; prazo distante não entra na fila', () => {
  const row = (more, manage = true) => resolutionWork({ approvals: [], clauses: [], contracts: [contract(more)], viewer: { role: 'admin' }, manage, today, nameOf: () => 'Ana' }).items[0];
  const close = row();
  assert.deepEqual([close.key, close.group, close.rank, close.status, close.next, close.swap], [`renewal:${OLD}`, 'act', 'open', { label: 'Substituto contratado', tone: 'info' }, 'Abrir contrato', 'close']);
  assert.match(close.what, /^Contrato com Orbe\. Um novo contrato com Meridian/);
  assert.deepEqual(close.links.map((link) => link.label), ['Ver o novo contrato']);
  assert.ok(close.links[0].href.endsWith(`#contract-${NEW}`));
  assert.deepEqual([row({ auto_renew: true }).rank, row({ ends_on: '2027-03-20' }).when, row({ ends_on: '2027-01-10' }).rank], ['late', { at: '2027-01-19', label: 'Avisar até' }, 'due']);
  assert.deepEqual([row({ ends_on: '2028-03-20' }), row({ renewal_notice_days: null, ends_on: '2027-12-01' })], [undefined, undefined]);
  assert.equal(row({}, false).next, 'Ver contrato');
});

test('calendário: aviso que perdeu a função sai; o que renova sozinho fica; tarefa assumida não some junto', () => {
  const tasks = [{ id: 't1', title: 'Revisar renovação de contrato', related_id: OLD, assignee_id: null, due_on: '2026-12-30' }, { id: 't2', title: 'Revisar renovação de contrato', related_id: OLD, assignee_id: 'u2', due_on: '2026-12-31' }];
  const kinds = (more, rows = []) => buildFinancialCalendar({ asOf: today, months: 3, sources: { contracts: [contract(more)], tasks: rows } }).items;
  const read = (more, rows) => kinds(more, rows).map((item) => [item.kind, item.note ?? null]);
  assert.deepEqual(read(), [['contract_end', 'Novo contrato já assinado com Meridian']]);
  assert.ok(read({ auto_renew: true }).some(([kind, note]) => kind === 'notice' && note === 'Novo contrato já assinado com Meridian. Sem aviso, o contrato renova sozinho'));
  assert.ok(read({ replaced_by: null }).some(([kind, note]) => kind === 'notice' && note === null));
  assert.deepEqual(read({ replaced_by: null, debt_closed: [{ facility_id: 'f', operation: 'Ponte' }] }), [['contract_end', 'Dívida já encerrada na carteira']]);
  assert.deepEqual(kinds({}, tasks).filter((item) => item.kind === 'task').map((item) => item.on), ['2026-12-31']);
});

test('tarefa de renovação leva ao contrato sem mandar decidir o que já foi decidido', () => {
  const task = { status: 'open', source: { kind: 'renewal', id: OLD } }, label = (row) => taskSource(task, 'admin', row).label;
  assert.deepEqual([label(contract()), label(contract({ replaced_by: null })), label(null)], ['Ver o contrato', 'Decidir a renovação', 'Decidir a renovação']);
  assert.equal(label(contract({ replaced_by: null, debt_closed: [{ facility_id: 'f', operation: 'Ponte' }] })), 'Ver o contrato');
  // Só a renovação depende do contrato: as outras tarefas dele continuam com o próprio passo.
  assert.equal(taskSource({ status: 'open', source: { kind: 'covenant', id: OLD } }, 'admin', contract()).label, 'Registrar a medição');
  assert.deepEqual([renewalOver(contract()), renewalOver(contract({ replaced_by: null })), renewalOver(null)], ['Novo contrato já assinado com Meridian', null, null]);
});
