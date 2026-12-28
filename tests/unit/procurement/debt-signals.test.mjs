import test from 'node:test';
import assert from 'node:assert/strict';
import { debtSignals, exceptionSignals, missionWorkSignals, withDebt } from '../../../lib/finance/debt-signals.mjs';
import { sortSignals, sourceOf } from '../../../lib/finance/central-signals.mjs';

// A fila do Painel, com dívida e missões em andamento (ARA-58). Dados sintéticos.
const today = '2026-12-27', ENT = '00000000-0000-4000-8000-0000000000e1', nameOf = (id) => (id === ENT ? 'Vitta Logística' : 'Outra');
const ending = (id, days, more = {}) => ({ facility_id: id, operation: `Operação ${id}`, legal_entity_id: ENT, contract_id: `c-${id}`, currency: 'BRL', days, maturity_on: new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10),
  outstanding: '4200000.00', balance_state: 'known', last_principal: '4200000.00', limit: null, used: null, state: 'none', ...more });
const request = (status, more = {}) => ({ state: 'request', request: { id: 'r1', title: 'Refinanciamento', status, response: null, offers: undefined, ...more } });
const read = (debt, viewer = {}) => debtSignals({ debt: { endings: [], leftovers: [], missing: [], review: [], due: [], ...debt }, manage: true, edits: true, today, nameOf, ...viewer });
const titles = (rows) => rows.map((row) => row.title);

test('dívida que termina sem substituta entra com valor, prazo e o passo; a que já anda não é cobrada de novo', () => {
  const { items, unread } = read({ endings: [ending('A', 19), ending('B', 60), ending('C', 20, request('contracted')), ending('D', 20, request('collecting')), ending('E', 40, { state: 'renewing' })] });
  assert.deepEqual(items.map((i) => [i.title, i.rank, i.due, i.cta, i.href]), [
    ['Termina sem substituição registrada: Operação A', 1, 19, 'Preparar solicitação', '/finance/new-rfq.html?refinance=A'], ['Termina sem substituição registrada: Operação B', 2, 60, 'Preparar solicitação', '/finance/new-rfq.html?refinance=B']]);
  assert.match(items[0].detail, /^Vitta Logística · O saldo inteiro, R\$\s4\.200\.000,00, vence em 15\/01\/2027\. Nenhuma renovação nem solicitação/);
  assert.equal(items[0].secondary.href, `/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  assert.deepEqual([sourceOf(items[0]), unread], ['debt', false]);
});

test('processo que não termina a tempo é dito mesmo em andamento; sem contrato, o passo é vincular', () => {
  const late = request('comparing', { offers: { received: 1, reviewing: 0, late: [{ provider: 'Meridian', available_on: '2027-02-01' }], unknown: 0, choice: null } });
  const { items } = read({ endings: [ending('A', 19, late), ending('B', 25, { state: 'no_contract', contract_id: null }), ending('C', 28, request('draft'))] });
  assert.deepEqual(items.map((i) => [i.title, i.href]), [['Nenhuma proposta fica pronta antes do vencimento: Operação A', '/finance/rfq.html?id=r1#comparacao'], ['Vincular contrato: Operação B', '/finance/portfolio.html?acao=vincular-contrato#facility-B'],
    ['Substituição ainda em rascunho: Operação C', '/finance/rfq.html?id=r1']]);
});

test('proposta com a validade vencida, sem outra de pé, aparece no Painel com o caminho para a comparação', () => {
  const at = (standing) => read({ endings: [ending('A', 19, request('comparing', { offers: { received: 2, reviewing: 0, late: [], unknown: 0, choice: null, expired: 2 - standing, standing } }))] }).items;
  assert.deepEqual(at(0).map((i) => [i.title, i.cta, i.href]), [['Validade das propostas venceu: Operação A', 'Ver propostas', '/finance/rfq.html?id=r1#comparacao']]);
  assert.deepEqual(at(1), [], 'com uma de pé, o processo já tem a própria linha');
});

test('cada papel recebe só o passo que pode dar', () => {
  const debt = { endings: [ending('A', 19), ending('B', 25, { state: 'no_contract' })], leftovers: [{ facility_id: 'L', operation: 'Antiga', legal_entity_id: null, contract_id: 'c-L', reason: 'matured', since: '2026-12-15', maturity_on: '2026-12-15', currency: 'BRL', outstanding: null, balance_state: 'missing' }],
    missing: [{ facility_id: 'M', operation: 'M', legal_entity_id: ENT, count: 2, since: '2026-11-15' }], review: [{ facility_id: 'M', operation: 'M', legal_entity_id: ENT, count: 1 }, { facility_id: 'N', operation: 'N', legal_entity_id: null, count: 2 }] };
  assert.deepEqual(titles(read(debt).items), ['Vencida e ainda ativa: Antiga', 'Termina sem substituição registrada: Operação A', 'Vincular contrato: Operação B', 'Registrar 2 parcelas vencidas sem pagamento lançado', 'Conferir 3 pagamentos lançados por outra pessoa']);
  assert.deepEqual(titles(read(debt, { manage: false }).items), ['Vencida e ainda ativa: Antiga', 'Vincular contrato: Operação B', 'Registrar 2 parcelas vencidas sem pagamento lançado'], 'analista não prepara solicitação nem confere pagamento');
  assert.deepEqual(read(debt, { manage: false, edits: false }).items, []);
  const [old, , , missing, review] = read(debt).items;
  assert.deepEqual([old.why, old.rank, old.due, old.href], ['Venceu há 12 dias', 1, -12, '/finance/portfolio.html?acao=encerrar-operacao#facility-L']);
  assert.match(old.detail, /^Nível de grupo · O vencimento final passou em 15\/12\/2026 .*sem saldo registrado\. Confirme se foi quitada\.$/);
  assert.equal(missing.href, `/finance/portfolio.html?acao=registrar-pagamentos&entidade=${ENT}`);
  assert.match(missing.detail, /a mais antiga venceu em 15\/11\/2026 · falta de registro não prova que a parcela não foi paga/);
  assert.equal(review.href, '/finance/portfolio.html?acao=conferir-pagamentos', 'em mais de uma empresa, a tela abre sem filtro');
});

test('leitura que falhou é avisada, e nunca vira "nada pendente"; quem não confere não é avisado da conferência', () => {
  for (const key of ['endings', 'leftovers', 'missing', 'review']) assert.equal(read({ [key]: null }).unread, true, key);
  assert.equal(read({ review: null }, { manage: false }).unread, false);
  assert.equal(read({ endings: [ending('A', 10, { state: 'unread' })] }).unread, true);
});

test('muitas operações viram três linhas e um resumo com o total que falta', () => {
  const { items } = read({ endings: Array.from({ length: 9 }, (_, i) => ending(`F${i}`, 10 + i)) });
  assert.deepEqual([items.length, items[3].title, items[3].href], [4, 'Mais 6 operações terminam em 90 dias', '/finance/calendar.html']);
  assert.equal(read({ endings: Array.from({ length: 4 }, (_, i) => ending(`F${i}`, 10 + i)) }).items.length, 4, 'uma só a mais aparece inteira, em vez de "mais 1"');
});

test('um assunto, uma linha: renovação recebe o valor, contrato substituído cede à quitação, tarefa cede à missão', () => {
  const debt = read({ endings: [ending('A', 80)], leftovers: [{ facility_id: 'L', operation: 'Antiga', legal_entity_id: ENT, contract_id: 'c-L', reason: 'replaced', since: '2026-12-20', shared: false, successor: { facility_id: 'S', operation: 'Nova', starts_on: '2026-12-20' }, currency: 'BRL', outstanding: '10.00', balance_state: 'known', balance_as_of: '2026-12-01' }] });
  const work = missionWorkSignals({ groups: { review_open: [{ mission_id: '00000000-0000-4000-8000-0000000000f1', legal_entity_id: ENT, reason: 'review_task_open', objective: 'Revisar divergências.', task_id: 't1' }] }, tasks: [{ id: 't1', assignee_id: 'me' }], viewer: { id: 'me' }, edits: true, executes: true, nameOf });
  const before = [{ kind: 'Renovação', renews: 'c-A', title: 'Decidir renovação: Atlas', detail: 'Crédito' }, { kind: 'Contrato', renews: 'c-L', title: 'Encerrar contrato substituído: Orbe' }, { kind: 'Tarefa', taskId: 't1', title: 'Revisar' }, { kind: 'Tarefa', taskId: 't2', title: 'Outra' }];
  const after = withDebt(before, debt, work);
  assert.deepEqual(titles(after), ['Decidir renovação: Atlas', 'Outra', 'Substituída e ainda ativa: Antiga', 'Concluir revisão: Revisar divergências.']);
  assert.deepEqual(after.at(-1).covers, ['t1'], 'a tarefa coberta também sai de "Outras tarefas"');
  assert.match(after[0].detail, /^Crédito · Operação A: o saldo inteiro, R\$\s4\.200\.000,00, vence em/);
  // Sem a renovação na lista, a operação aparece por conta própria; o rascunho dela não aparece duas vezes.
  assert.deepEqual(titles(withDebt([], read({ endings: [ending('A', 80)] }))), ['Termina sem substituição registrada: Operação A']);
  assert.deepEqual(titles(withDebt([{ kind: 'Rascunho', rfq: 'r1', title: 'Revisar e abrir: Refinanciamento' }], read({ endings: [ending('A', 20, request('draft'))] }))), ['Substituição ainda em rascunho: Operação A']);
});

test('troca em curso que não chega a tempo: prazo de resposta e aviso prévio do mesmo contrato entram na linha dela', () => {
  const expired = request('collecting', { response: { state: 'passed', deadline: '2026-11-07' }, offers: { received: 1, reviewing: 0, late: [], unknown: 0, expired: 1, standing: 0, valid_until: ['2026-12-09'], choice: null } });
  const rows = () => [
    { kind: 'Prazo', rfq: 'r1', settledBy: 'comparison', due: -50, late: 'Prazo de resposta terminou', rank: 1, tone: 'warning', title: 'Prazo encerrado: Refinanciamento' },
    { kind: 'Prazo', rfq: 'r2', settledBy: 'comparison', due: -3, late: 'Prazo de resposta terminou', rank: 1, tone: 'warning', title: 'Prazo encerrado: Outra' },
    { kind: 'Convites', rfq: 'r1', title: 'Convide instituições: Refinanciamento' },
    { kind: 'Renovação', renews: 'c-A', settledBy: 'request', due: -6, late: 'Aviso prévio venceu', fact: 'O aviso prévio do contrato com Atlas venceu em 21 de dez de 2026.', covers: ['t9'], tone: 'danger', title: 'Aviso prévio vencido: Atlas', detail: 'x' }];
  const after = withDebt(rows(), read({ endings: [ending('A', 24, expired)] }));
  assert.deepEqual(titles(after), ['Prazo encerrado: Outra', 'Convide instituições: Refinanciamento', 'Validade da proposta venceu: Operação A']);
  const row = after.at(-1);
  assert.deepEqual([row.due, row.why, row.tone, row.covers], [-50, 'Prazo de resposta terminou há 50 dias', 'danger', ['t9']]);
  assert.match(row.detail, /O aviso prévio do contrato com Atlas venceu em 21 de dez de 2026\.$/);
  // Sem solicitação em curso, o aviso prévio continua pedindo a decisão, com o valor da dívida.
  const alone = withDebt([{ kind: 'Renovação', renews: 'c-A', due: -6, title: 'Aviso prévio vencido: Atlas', detail: 'Vence em 24 dias.' }], read({ endings: [ending('A', 24)] }));
  assert.deepEqual(titles(alone), ['Aviso prévio vencido: Atlas']);
  // A que já anda a tempo não tem linha própria: a solicitação e a renovação ficam como estão.
  assert.deepEqual(titles(withDebt(rows(), read({ endings: [ending('A', 24, request('collecting'))] }))), titles(rows()));
});

const installment = (id, days, more = {}) => ({ facility_id: id, operation: `Operação ${id}`, legal_entity_id: ENT, currency: 'BRL', due_on: new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10), principal: '250000.00', last: false, ...more });

test('parcelas dos próximos dias: uma linha, sem somar e sem repetir a operação que já aparece terminando', () => {
  const [one] = read({ due: [installment('A', 3)] }).items;
  assert.deepEqual([one.title, one.due, one.href, one.record.id], ['Parcela a pagar: Operação A', 3, `/finance/calendar.html?entidade=${ENT}`, 'A']);
  assert.match(one.detail, /^Vitta Logística · R\$\s250\.000,00 de principal em 30\/12\/2026\. Os juros não entram neste valor\.$/);
  const [many] = read({ due: [installment('A', 0), installment('B', 2, { currency: 'USD', legal_entity_id: null }), installment('C', 4), installment('D', 7)] }).items;
  assert.deepEqual([many.title, many.due, many.href], ['4 parcelas a pagar em 7 dias', 0, '/finance/calendar.html']);
  assert.match(many.detail, /^Operação A, R\$\s250\.000,00 de principal em 27\/12\/2026; Operação B, US\$\s250\.000,00 .*; Operação C, .*; e mais 1\. Os juros não entram nestes valores\.$/);
  assert.deepEqual(titles(read({ endings: [ending('A', 5)], due: [installment('A', 5, { last: true })] }).items), ['Termina sem substituição registrada: Operação A']);
  // Com a substituta contratada, a operação não aparece terminando: a última parcela continua sendo dita.
  assert.deepEqual(titles(read({ endings: [ending('A', 5, request('contracted'))], due: [installment('A', 5, { last: true })] }).items), ['Parcela a pagar: Operação A']);
  assert.deepEqual([read({ due: null }).unread, read({ due: [installment('A', 3)] }, { edits: false }).items.length], [true, 0]);
});

test('exceção de covenant espera quem decide, e a tarefa do período não aparece à parte', () => {
  const row = (n) => ({ id: `p${n}`, title: `Cláusula ${n}`, legal_entity_id: ENT, task_id: `t${n}` });
  const own = exceptionSignals({ exceptions: [row(1)], manage: true, nameOf });
  assert.deepEqual(own.map((i) => [i.title, i.kind, i.why, i.cta, i.href, sourceOf(i)]), [['Decidir a exceção: Cláusula 1', 'Decisão', 'Espera a sua decisão', 'Decidir', '/finance/covenants.html?id=p1', 'contract']]);
  assert.match(own[0].detail, /^Vitta Logística · .*não muda o resultado medido\.$/);
  assert.deepEqual(titles(withDebt([{ kind: 'Tarefa', taskId: 't1', title: 'Obrigação: Cláusula 1' }], undefined, own)), ['Decidir a exceção: Cláusula 1']);
  assert.equal(exceptionSignals({ exceptions: [1, 2, 3, 4, 5].map(row), manage: true, nameOf }).at(-1).title, 'Mais 2 exceções esperam a sua decisão');
  assert.deepEqual([exceptionSignals({ exceptions: [row(1)], manage: false }), exceptionSignals({ exceptions: null, manage: true })], [[], []]);
});

test('tarefa sem responsável que a missão já mostra não é contada de novo', () => {
  const work = missionWorkSignals({ groups: { review_open: [{ mission_id: '00000000-0000-4000-8000-0000000000f1', legal_entity_id: ENT, reason: 'review_task_open', objective: 'Revisar.', task_id: 't1' }] }, tasks: [{ id: 't1', assignee_id: null }], viewer: { id: 'me' }, edits: true, executes: true, nameOf });
  const triage = (ids) => ({ kind: 'Atribuição', unassignedIds: ids, titleOf: (n) => `${n} sem responsável`, title: `${ids.length} sem responsável` });
  assert.deepEqual(titles(withDebt([triage(['t1', 't2'])], undefined, work)), ['1 sem responsável', 'Concluir revisão: Revisar.']);
  assert.deepEqual(titles(withDebt([triage(['t1'])], undefined, work)), ['Concluir revisão: Revisar.']);
  assert.deepEqual(titles(withDebt([triage(['t2'])], undefined, work)), ['1 sem responsável', 'Concluir revisão: Revisar.']);
});

test('missões em andamento: executar é de quem aprova, reavaliar de quem edita, revisão de quem tem a tarefa', () => {
  const m = (n, reason, more = {}) => ({ mission_id: `00000000-0000-4000-8000-0000000000f${n}`, legal_entity_id: ENT, objective: `Missão ${n}`, reason, ...more });
  const groups = { act_now: [m(1, 'approved_not_executed')], reevaluate: [m(2, 'reevaluation_due', { note: 'Chegou saldo novo.' })], comparable: [m(2, 'comparison_ready')], review_open: [m(3, 'review_task_open', { task_id: 't3' }), m(4, 'review_task_open', { task_id: 't4' }), m(5, 'review_task_open', { task_id: 't5' })] };
  const look = (viewer) => missionWorkSignals({ groups, tasks: [{ id: 't3', assignee_id: 'me' }, { id: 't4', assignee_id: null }, { id: 't5', assignee_id: 'other' }], viewer: { id: 'me' }, nameOf, ...viewer });
  const all = look({ edits: true, executes: true });
  assert.deepEqual(titles(all), ['Executar: Missão 1', 'Reavaliar: Missão 2', 'Concluir revisão: Missão 3', 'Concluir revisão: Missão 4'], 'uma linha por missão; a revisão de outra pessoa fica com ela');
  assert.deepEqual([all[0].rank, all[0].why, all[1].detail], [1, 'Aprovada, falta executar', 'Vitta Logística · Chegou saldo novo.']);
  assert.deepEqual(titles(look({ edits: true, executes: false })), ['Reavaliar: Missão 2', 'Concluir revisão: Missão 3', 'Concluir revisão: Missão 4']);
  assert.deepEqual(look({ edits: false, executes: false }), []);
  assert.deepEqual(titles(sortSignals([...all].reverse()))[0], 'Executar: Missão 1');
});
