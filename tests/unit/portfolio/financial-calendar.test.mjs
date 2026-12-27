import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFinancialCalendar, calendarIcs, localDay, monthRuler, monthsFrom, principalTotals } from '../../../lib/finance/financial-calendar.mjs';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ENT = id(1);
const structure = {
  ladder_status: 'available', operations: [{ facility_id: id(12), operation: 'Linha sem saldo', currency: 'BRL', outstanding: null }],
  by_currency: [
    { currency: 'BRL', ladder: { buckets: [
      { entries: [{ facility_id: id(10), operation: 'Giro', entity: 'Matriz', due_on: '2027-01-15', amount: '100.10', basis: 'schedule' }, { facility_id: id(11), operation: 'CCB', entity: 'Matriz', due_on: '2027-01-20', amount: '300.20', basis: 'final_maturity' }] },
      { entries: [{ facility_id: id(10), operation: 'Giro', entity: 'Matriz', due_on: '2027-03-15', amount: '100.10', basis: 'schedule' }, { facility_id: id(10), operation: 'Giro', entity: 'Matriz', due_on: '2028-03-15', amount: '999.00', basis: 'schedule' }] }],
    unallocated: [{ facility_id: id(13), operation: 'Fiança', amount: '50.00', reason: 'sem vencimento final nem cronograma registrado' }] } },
    { currency: 'USD', ladder: { buckets: [{ entries: [{ facility_id: id(14), operation: 'Trade', entity: 'Matriz', due_on: '2027-01-10', amount: '40.00', basis: 'schedule' }] }], unallocated: [] } }]
};
const build = (sources = {}, extra = {}) => buildFinancialCalendar({ asOf: '2026-12-23', months: 6, structure, entityNames: new Map([[ENT, 'Matriz']]), sources, ...extra });

test('meses, faixa e somas: centavos exatos, moedas separadas e o que passa do período fica fora', () => {
  assert.deepEqual(monthsFrom('2026-12-23', 3), ['2026-12', '2027-01', '2027-02']);
  const calendar = build();
  assert.equal(calendar.until, '2027-05-31');
  assert.equal(calendar.later, 1);
  assert.deepEqual(calendar.items.map((i) => [i.on, i.kind, i.title]), [['2027-01-10', 'principal', 'Trade'], ['2027-01-15', 'principal', 'Giro'], ['2027-01-20', 'maturity', 'CCB'], ['2027-03-15', 'principal', 'Giro']]);
  assert.deepEqual(principalTotals(calendar.items), [{ currency: 'BRL', amount: '500.40' }, { currency: 'USD', amount: '40.00' }]);
  const january = monthRuler(calendar)[1];
  assert.deepEqual(january, { month: '2027-01', count: 3, totals: [{ currency: 'BRL', amount: '400.30', share_bps: 7999 }, { currency: 'USD', amount: '40.00', share_bps: 10000 }] });
  assert.deepEqual(monthRuler(calendar)[2], { month: '2027-02', count: 0, totals: [] }, 'mês sem parcela não tem total zero');
});

test('o que não coube é dito com o motivo; operação sem saldo não ganha valor', () => {
  assert.deepEqual(build().outside.map((o) => [o.operation, o.amount, o.reason]), [['Fiança', '50.00', 'sem vencimento final nem cronograma registrado'], ['Linha sem saldo', null, 'sem saldo registrado']]);
});

test('fonte que falhou é nomeada e as outras continuam; sem estrutura não há principal nem zero', () => {
  const calendar = build({ tasks: null, guarantees: [] }, { structure: null });
  assert.deepEqual(calendar.unread, ['dívida', 'tarefas']);
  assert.deepEqual(principalTotals(calendar.items), []);
  assert.deepEqual(build({}, { structure: { ladder_status: 'source_unavailable', by_currency: [] } }).unread, ['dívida']);
});

test('covenants: período encerrado ou cancelado não é prazo; vencido em aberto continua', () => {
  const row = (n, status, due, more = {}) => ({ id: id(n), title: `C${n}`, kind: 'financial_covenant', legal_entity_id: ENT, due_on: due, facts: { status, has_data: false }, ...more });
  const calendar = build({ covenants: [row(20, 'awaiting_data', '2026-12-01'), row(21, 'compliant', '2027-01-05'), row(22, 'waived', '2027-01-05'), row(23, 'not_due', '2027-02-01', { cancellation_reason: 'x' }), row(24, 'not_due', '2027-02-01', { kind: 'document' })],
    waivers: [{ period_id: id(22), valid_until: '2027-01-17', title: 'C22', legal_entity_id: ENT }] }, { structure: { ladder_status: 'available', by_currency: [], operations: [] } });
  assert.deepEqual(calendar.items.map((i) => [i.title, i.kind, i.overdue]), [['C20', 'covenant', true], ['C22', 'waiver', false], ['C24', 'obligation', false]]);
  assert.equal(calendar.items[0].record, `covenant:${id(20)}`);
  // O que a pessoa já concluiu não volta a aparecer como revisão que falta.
  const measured = (n, status) => row(n, status, '2026-12-01', { facts: { status, has_data: true } });
  assert.deepEqual(build({ covenants: [measured(25, 'under_review'), measured(26, 'non_compliant')] }, { structure: null }).items.map((i) => i.note), ['Dados registrados, falta revisar', 'Não conforme após revisão, sem exceção em vigor']);
  assert.equal(calendar.items[0].entity, 'Matriz');
});

test('tarefa que a rotina abriu para um covenant aparece uma vez, no covenant; a de período encerrado continua', () => {
  const row = (n, status, task) => ({ id: id(n), title: `C${n}`, kind: 'financial_covenant', due_on: '2027-01-05', task_id: id(task), facts: { status } });
  const tasks = [id(50), id(51), id(52)].map((task) => ({ id: task, title: `T${task.slice(-2)}`, due_on: '2027-01-05' }));
  assert.deepEqual(build({ covenants: [row(20, 'awaiting_data', 50), row(21, 'compliant', 51)], tasks }, { structure: null }).items.map((i) => i.title), ['C20', 'T51', 'T52']);
  assert.equal(build({ covenants: null, tasks }, { structure: null }).items.length, 3, 'sem ler covenants, nenhuma tarefa some');
});

test('tarefa de renovação não repete o aviso prévio que o contrato já traz', () => {
  const contracts = [{ id: id(30), title: 'Capital de giro', status: 'active', ends_on: '2027-04-30', renewal_notice_days: 60 }, { id: id(31), title: 'Sem aviso', status: 'active', ends_on: '2027-04-30', renewal_notice_days: null }];
  const task = (n, contract, title = 'Revisar renovação do contrato antes do aviso prévio') => ({ id: id(n), title, due_on: '2027-03-01', related_id: id(contract) });
  const tasks = [task(50, 30), task(51, 31), task(52, 30, 'Pedir a minuta')];
  assert.deepEqual(build({ contracts, tasks }, { structure: null }).items.filter((i) => i.kind !== 'contract_end').map((i) => [i.kind, i.title]).sort(),
    [['notice', 'Capital de giro'], ['task', 'Pedir a minuta'], ['task', 'Revisar renovação do contrato antes do aviso prévio']]);
  assert.equal(build({ contracts: null, tasks }, { structure: null }).items.length, 3, 'sem ler contratos, nenhuma tarefa some');
  assert.equal(build({ contracts, tasks }, { structure: null }).endings_unread, null);
  assert.match(build({ contracts: [{ ...contracts[0], endings_unread: true }], tasks }, { structure: null }).endings_unread, /algum pode aparecer pedindo renovação sem precisar/);
  // Quem assumiu a tarefa responde pelo aviso; o término continua com o dono do contrato.
  const owned = build({ contracts: [{ ...contracts[0], owner_id: 'dona' }], tasks: [{ ...tasks[0], assignee_id: 'rafael' }] }, { structure: null });
  assert.deepEqual(owned.items.map((i) => [i.kind, i.owner_id]), [['notice', 'rafael'], ['contract_end', 'dona']]);
  // Aviso depois do período do calendário não aparece: a tarefa, que cabe nele, continua.
  assert.deepEqual(build({ contracts: [{ ...contracts[0], ends_on: '2029-04-30' }], tasks: [tasks[0]] }, { structure: null }).items.map((i) => i.kind), ['task']);
});

test('contratos: aviso prévio e término são marcos distintos; sem término conta como sem data', () => {
  const contract = (n, more) => ({ id: id(n), title: `K${n}`, status: 'active', ends_on: '2027-04-30', renewal_notice_days: 60, ...more });
  const calendar = build({ contracts: [contract(30, { auto_renew: true }), contract(31, { renewal_notice_days: 0 }), contract(32, { renewal_notice_days: null }), contract(33, { ends_on: null }), contract(34, { status: 'ended' }), contract(35, { ends_on: '2027-01-10' })] }, { structure: null });
  assert.deepEqual(calendar.items.map((i) => [i.on, i.title, i.kind, i.note ?? null]), [
    ['2026-11-11', 'K35', 'notice', null], ['2027-01-10', 'K35', 'contract_end', null], ['2027-03-01', 'K30', 'notice', 'Sem aviso, o contrato renova sozinho'],
    ['2027-04-30', 'K30', 'contract_end', null], ['2027-04-30', 'K31', 'contract_end', null], ['2027-04-30', 'K32', 'contract_end', 'Aviso prévio não informado']]);
  assert.equal(calendar.items[0].overdue, true);
  assert.equal(calendar.items[0].entity, 'Nível de grupo');
});

test('aprovação usa a etapa ativa mais próxima, no dia de São Paulo; tarefa sem prazo não vira atraso', () => {
  assert.equal(localDay('2027-01-06T01:30:00Z'), '2027-01-05');
  assert.equal(localDay('2027-01-06'), '2027-01-06');
  assert.equal(localDay(null), null);
  const calendar = build({ approvals: [{ id: id(40), rfq_id: id(41), title: 'Giro', expires_at: '2027-02-01T12:00:00Z', stages: [{ status: 'active', due_at: '2027-01-06T01:30:00Z' }, { status: 'pending', due_at: '2026-12-24T12:00:00Z' }] }],
    tasks: [{ id: id(42), title: 'Conferir', due_on: null }] }, { structure: null });
  assert.deepEqual(calendar.items.map((i) => [i.on, i.kind]), [['2027-01-05', 'approval']]);
  assert.deepEqual(calendar.undated, { task: 1 });
});

test('arquivo de agenda: dia inteiro, texto escapado, linhas até 75 octetos e sem identificador interno', () => {
  const text = calendarIcs([{ kind: 'principal', on: '2027-01-31', title: 'Giro; linha, vigente — Capital de giro do Nordeste com carência e correção', entity: 'Matriz', amount: '100.10', currency: 'BRL', note: null }], { stamp: '2026-12-23T12:00:00.000Z', amountText: () => 'R$ 100,10' });
  const lines = text.split('\r\n');
  assert.ok(lines.every((line) => Buffer.byteLength(line) <= 75));
  const open = text.replace(/\r\n /g, '');
  assert.match(open, /DTSTART;VALUE=DATE:20270131\r\nDTEND;VALUE=DATE:20270201\r\nSUMMARY:Parcela de principal: Giro\\; linha\\, vigente/);
  assert.match(open, /DESCRIPTION:R\$ 100\\,10 de principal\\, sem juros\\nMatriz/);
  assert.doesNotMatch(open, /[0-9a-f]{8}-[0-9a-f]{4}/);
});

test('recorte inválido é recusado', () => { assert.throws(() => build({}, { months: 7 })); assert.throws(() => build({}, { asOf: 'hoje' })); });

test('operação sem cronograma que vence depois do período é nomeada, e a que vence dentro dele diz que o saldo é inteiro', () => {
  const whole = { facility_id: id(11), operation: 'CCB', currency: 'BRL', outstanding: '300.20', maturity_on: '2027-01-20', maturity_only: true };
  const fleet = { facility_id: id(15), operation: 'Frota', currency: 'BRL', outstanding: '980000.00', maturity_on: '2029-09-15', maturity_only: true };
  const calendar = build({}, { structure: { ...structure, operations: [...structure.operations, whole, fleet] } });
  assert.deepEqual(calendar.unscheduled.map((o) => [o.operation, o.amount, o.maturity_on]), [['Frota', '980000.00', '2029-09-15']]);
  assert.match(calendar.items.find((i) => i.title === 'CCB').note, /Sem cronograma/);
  assert.equal(calendar.items.find((i) => i.title === 'Giro').note ?? null, null);
  assert.deepEqual(principalTotals(calendar.items), principalTotals(build().items), 'o aviso não muda nenhum total');
  assert.deepEqual(build().unscheduled, []);
  assert.deepEqual(build({}, { structure: null }).unscheduled, []);
});
