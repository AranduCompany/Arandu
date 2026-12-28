import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { RENEWAL_TASK_TITLES, extractionTaskTitle, resolvesElsewhere, reviewTurn, taskOwnerId, taskSource, inPlanOrder, groupPlanTasks } from '../../../lib/finance/task-source.mjs';
import { MILESTONE_LABELS } from '../../../lib/finance/implementation.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
const { withTaskSources, filterTasksByOwner, handleFinanceTasks } = await import('../../../lib/api/domains/finance-tasks.mjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1);

test('tarefa leva ao registro que a conclui; sem registro, conclui-se na própria lista', () => {
  assert.deepEqual(taskSource({ status: 'open', source: { kind: 'implementation', id: id(2), item: id(3), position: 1 } }), { label: 'Registrar o marco', href: `/finance/implementations.html?id=${id(2)}&item=${id(3)}` });
  assert.deepEqual(taskSource({ status: 'done', source: { kind: 'covenant', id: id(4) } }), { label: 'Ver a medição', href: `/finance/covenants.html?id=${id(4)}` });
  assert.equal(taskSource({ status: 'open', source: { kind: 'performance', id: id(5) } }).label, 'Revisar o período');
  for (const source of [undefined, null, { kind: 'constructor', id: id(2) }, { kind: 'covenant', id: 'x"><script>' }, { kind: 'implementation', id: id(2), item: '../x' }]) assert.equal(taskSource({ status: 'open', source }), null);
});

test('marcos do mesmo plano e prazo seguem a ordem do plano sem deslocar as outras tarefas', () => {
  const mark = (n, position, plan = id(2), due_on = '2027-01-13') => ({ id: n, due_on, source: { kind: 'implementation', id: plan, position } });
  const rows = [mark('m7', 7), { id: 'a', due_on: '2027-01-13' }, mark('m4', 4), mark('outro', 1, id(9)), mark('m5', 5), mark('m1', 1, id(2), '2027-02-01')];
  assert.deepEqual(inPlanOrder(rows).map((row) => row.id), ['m4', 'a', 'm5', 'outro', 'm7', 'm1']);
});

test('marcos em aberto do mesmo plano viram uma pendência, com o próximo e o prazo mais próximo', () => {
  const mark = (position, title, due_on) => ({ id: id(20 + position), title: `Implantação: ${title}`, status: 'open', due_on, source: { kind: 'implementation', id: id(2), item: id(30 + position), position } });
  const measure = { id: id(40), title: 'Obrigação: DL/EBITDA', status: 'open', due_on: '2027-01-02', source: { kind: 'covenant', id: id(4) } };
  const loose = { id: id(41), title: 'Arquivar', status: 'open' };
  const out = groupPlanTasks([measure, mark(7, 'Validação', '2027-01-10'), loose, mark(4, 'Estabelecimentos', '2027-01-13')]);
  assert.deepEqual(out.map((row) => [row.task.id, row.plan?.title ?? null]), [[measure.id, null], [id(24), 'Implantação: 2 marcos em aberto'], [loose.id, null]]);
  assert.deepEqual({ ...out[1].plan, title: undefined }, { title: undefined, next: 'Estabelecimentos', due_on: '2027-01-10', label: 'Abrir o plano', href: `/finance/implementations.html?id=${id(2)}` });
  // Um marco só continua sendo a tarefa dele, com o caminho direto ao marco.
  assert.equal(groupPlanTasks([mark(8, 'Entrada em produção', null)])[0].plan, null);
});

/** Responde às leituras por tabela e guarda o que foi pedido. */
async function reading(answer, run) {
  const sent = [], original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const text = decodeURIComponent(String(url));
    sent.push({ url: text, authorization: new Headers(init.headers).get('authorization') });
    return new Response(JSON.stringify(answer(text)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try { await run(sent); } finally { globalThis.fetch = original; }
}
const [ANA, RUI] = [id(70), id(71)];

test('entrega de documento não vira medição: o verbo segue o tipo da obrigação', () => reading((url) => (
  url.includes('/fin_obligation_monitor') ? [{ id: id(4), task_id: id(11), kind: 'reporting_covenant', facts: { status: 'due_soon' } }, { id: id(5), task_id: id(12), kind: 'financial_covenant', facts: { status: 'awaiting_data' } }] : []
), async (sent) => {
  const [delivery, measure] = await withTaskSources('jwt-da-pessoa', ORG, [{ id: id(11), related_type: 'contract', status: 'open' }, { id: id(12), related_type: 'contract', status: 'open' }]);
  assert.deepEqual([taskSource(delivery).label, taskSource({ ...delivery, status: 'done' }).label], ['Registrar a entrega', 'Ver a entrega']);
  assert.equal(taskSource(measure).label, 'Registrar a medição');
  // O radar reconhece a mesma origem nos dois casos.
  assert.deepEqual([delivery.source.kind, measure.source.kind], ['covenant', 'covenant']);
  assert.ok(sent.some((request) => request.url.includes('/fin_obligation_monitor?select=id,task_id,kind,owner_id,facts')));
  assert.ok(!sent.some((request) => request.url.includes('recorded_by')), 'sem nada em revisão, não procura quem registrou');
}));

test('medida, a obrigação espera a revisão de outra pessoa, e a tarefa diz isso a cada um', () => reading((url) => (
  url.includes('/fin_obligation_monitor') ? [{ id: id(4), task_id: id(11), kind: 'financial_covenant', owner_id: ANA, facts: { status: 'under_review', has_data: true, measurement_id: id(80) } },
    { id: id(5), task_id: id(12), kind: 'reporting_covenant', facts: { status: 'under_review', has_data: true, evidence_id: id(81) } }, { id: id(6), task_id: id(13), kind: 'financial_covenant', facts: { status: 'non_compliant', has_data: true } }, { id: id(7), task_id: id(14), kind: 'financial_covenant', facts: { status: 'waived', has_data: true } }]
    : url.includes('/fin_covenant_measurements') ? [{ id: id(80), recorded_by: ANA }] : []
), async () => {
  const task = (n) => ({ id: id(n), related_type: 'contract', status: 'open', assignee_id: null });
  const [measured, delivered, broken, waived] = await withTaskSources('jwt', ORG, [task(11), task(12), task(13), task(14)]);
  assert.equal(waived.source.step, 'settled');
  assert.deepEqual(measured.source, { kind: 'covenant', id: id(4), step: 'review', by: ANA });
  // Quem gerencia e não mediu revisa; quem mediu e quem só analisa leem de quem é a vez.
  assert.deepEqual([reviewTurn(measured, 'finance_manager', RUI), reviewTurn(measured, 'admin', ANA), reviewTurn(measured, 'analyst', RUI)], [true, false, false]);
  assert.equal(taskSource(measured, 'finance_manager', null, RUI).label, 'Revisar a medição');
  assert.deepEqual([taskSource(measured, 'admin', null, ANA).label, taskSource(measured, 'admin', null, ANA).waits], ['Ver a medição', 'Medição registrada. Falta a revisão de outra pessoa.']);
  // Sem saber quem registrou, vale o papel: o banco recusa a revisão do próprio registro.
  assert.equal(delivered.source.by, null);
  assert.equal(taskSource(delivered, 'admin', null, ANA).label, 'Revisar a entrega');
  // Pedida a uma pessoa, a revisão é dela.
  assert.deepEqual([reviewTurn({ ...measured, assignee_id: RUI }, 'admin', RUI), reviewTurn({ ...measured, assignee_id: RUI }, 'admin', id(72))], [true, false]);
  assert.equal(taskSource(broken, 'admin', null, ANA).label, 'Ver o descumprimento');
  // Exceção aprovada: a tarefa que ficou aberta não pede medição de novo, e a pessoa pode concluí-la.
  const settled = { ...measured, source: { kind: 'covenant', id: id(4), step: 'settled' } };
  assert.deepEqual([taskSource(settled, 'admin', null, ANA).label, resolvesElsewhere(settled), resolvesElsewhere({ ...settled, status: 'done' }), resolvesElsewhere(measured)], ['Ver a medição', false, true, true]);
  // Fora do passo de revisão nada muda.
  assert.deepEqual([reviewTurn(broken, 'admin', ANA), reviewTurn({ ...measured, status: 'done' }, 'admin', RUI)], [null, null]);
}));

test('origem é lida na organização, com o acesso de quem pede, e só para tarefa de contrato', () => reading((url) => (
  url.includes('/fin_implementation_milestones') ? [{ id: id(3), plan_id: id(2), position: 4, task_id: id(10) }] : url.includes('/fin_obligation_monitor') ? [{ id: id(4), task_id: id(11) }] : []
), async (sent) => {
  const rows = [{ id: id(10), related_type: 'contract' }, { id: id(11), related_type: 'contract' }, { id: id(12), related_type: 'contract' }, { id: id(13), related_type: 'rfq' }];
  const out = await withTaskSources('jwt-da-pessoa', ORG, rows);
  assert.deepEqual(out.map((row) => row.source ?? null), [{ kind: 'implementation', id: id(2), item: id(3), position: 4 }, { kind: 'covenant', id: id(4) }, null, null]);
  assert.equal(sent.length, 4);
  for (const request of sent) {
    assert.ok(request.url.includes(`organization_id=eq.${ORG}`));
    assert.equal(request.authorization, 'Bearer jwt-da-pessoa');
    assert.ok(!request.url.includes(id(13)));
  }
  sent.length = 0;
  assert.deepEqual(await withTaskSources('jwt-da-pessoa', ORG, [rows[3]]), [rows[3]]);
  assert.equal(sent.length, 0);
}));

test('sem ninguém atribuído, responde quem responde pelo registro; a escolha de uma pessoa prevalece', () => reading((url) => (
  url.includes('/fin_implementation_milestones') ? [{ id: id(3), plan_id: id(2), position: 4, owner_id: RUI, task_id: id(10) }, { id: id(5), plan_id: id(2), position: 5, owner_id: RUI, task_id: id(14) }]
    : url.includes('/fin_obligation_monitor') ? [{ id: id(4), task_id: id(11), owner_id: ANA }, { id: id(6), task_id: id(15) }]
      : url.includes('/fin_provider_performance_periods') ? [{ id: id(7), owner_id: ANA, task_id: id(16) }]
        : url.includes('assignee_source=eq.manual') ? [{ id: id(16) }] : []
), async (sent) => {
  const task = (n, assignee_id = null) => ({ id: id(n), related_type: 'contract', assignee_id });
  const out = await withTaskSources('jwt', ORG, [task(10), task(11), task(12), task(14, ANA), task(15), task(16)]);
  // 12 não tem registro; 14 foi assumida por outra pessoa; 15 tem registro sem dono legível; 16 foi deixada sem responsável por escolha.
  assert.deepEqual(out.map((row) => [row.record_owner_id ?? null, taskOwnerId(row)]), [[RUI, RUI], [ANA, ANA], [null, null], [null, ANA], [null, null], [null, null]]);
  const released = sent.find((request) => request.url.includes('assignee_source=eq.manual')).url;
  assert.ok(released.includes(id(10)) && !released.includes(id(14)), 'só confere a escolha manual do que está sem ninguém');
}));

test('filtrar por responsável devolve o mesmo conjunto que a lista mostra com cada pessoa', () => reading((url) => (
  url.includes('fin_implementation_milestones!inner') ? [{ id: id(10), due_on: null }, { id: id(17), due_on: '2027-01-05' }] : url.includes('fin_obligation_periods!inner') ? [{ id: id(11), due_on: '2027-01-02' }, { id: 'x' }] : []
), async (sent) => {
  const apply = async (owner, status) => { const filters = new URLSearchParams(); await filterTasksByOwner('jwt', ORG, filters, owner, status); return Object.fromEntries(filters); };
  const ids = [id(11), id(17), id(10)].join(',');
  assert.deepEqual(await apply(ANA), { and: `(or(assignee_id.eq.${ANA},id.in.(${ids})))` });
  assert.equal(sent.length, 4);
  for (const { url } of sent) {
    assert.ok((url.includes(`owner_id=eq.${ANA}`) || url.includes('title=in.')) && url.includes('assignee_id=is.null') && url.includes('assignee_source=is.null') && url.includes('status=eq.open') && url.includes(`organization_id=eq.${ORG}`));
  }
  sent.length = 0;
  assert.deepEqual(await apply('none', null), { assignee_id: 'is.null', id: `not.in.(${ids})` });
  for (const { url } of sent) assert.ok((url.includes('owner_id=not.is.null') || url.includes('title=in.')) && !url.includes('status='));
}));

test('renovação leva ao contrato, com quem responde por ele; revisão de fatos leva à leitura mais recente do documento', () => reading((url) => (
  url.includes('/fin_contracts?') ? [{ id: id(50), owner_id: ANA }, { id: id(51), owner_id: null }]
    : url.includes('/fin_document_extractions?') ? [{ id: id(61), document: { title: 'Cédula', entity_id: id(50) } }, { id: id(60), document: { title: 'Cédula', entity_id: id(50) } }, { id: id(62), document: { title: 'Outra', entity_id: id(52) } }] : []
), async (sent) => {
  const task = (n, title, related_id, related_type = 'contract') => ({ id: id(n), title, related_type, related_id, status: 'open', assignee_id: null });
  const out = await withTaskSources('jwt', ORG, [task(10, RENEWAL_TASK_TITLES[0], id(50)), task(11, RENEWAL_TASK_TITLES[2], id(51)), task(12, RENEWAL_TASK_TITLES[1], id(59)),
    task(13, extractionTaskTitle('Cédula'), id(50)), task(14, extractionTaskTitle('Cédula'), id(52), 'rfq'), task(15, 'Revisar a minuta', id(50))]);
  assert.deepEqual(out.map((row) => [taskSource(row)?.label ?? null, taskOwnerId(row)]),
    [['Decidir a renovação', ANA], ['Decidir a renovação', null], [null, null], ['Revisar os fatos', null], [null, null], [null, null]]);
  assert.equal(taskSource(out[0]).href, `/finance/contracts.html?abrir=contrato#contract-${id(50)}`);
  assert.equal(taskSource(out[3]).href, `/finance/extractions.html?id=${id(61)}`);
  // É a pessoa quem diz que decidiu ou revisou: a tarefa mantém a caixa. Marco, medição e período se concluem pelo registro.
  assert.deepEqual([out[0], out[3], out[5]].map(resolvesElsewhere), [false, false, false]);
  assert.equal(resolvesElsewhere({ status: 'open', source: { kind: 'covenant', id: id(4) } }), true);
  for (const { url } of sent) assert.ok(url.includes(`organization_id=eq.${ORG}`));
}));

test('os títulos reconhecidos são os que o banco grava e usa para reencontrar a tarefa', () => {
  const sql = (name) => readFileSync(new URL(`../../../docs/${name}`, import.meta.url), 'utf8');
  const known = [...sql('supabase-financial-renewal-cycles.sql').matchAll(/t\.title in \(([^)]+)\)/g)].map((match) => match[1].split(', ').map((title) => title.replace(/^'|'$/g, '')));
  assert.deepEqual(known, [[...RENEWAL_TASK_TITLES]]);
  assert.ok(sql('supabase-financial-document-intelligence.sql').includes(`left('${extractionTaskTitle('')}' || d.title, 200)`));
});

test('filtrar por pessoa inclui a renovação dos contratos dela', () => reading((url) => (
  url.includes('/fin_contracts?') ? [{ id: id(50) }] : url.includes('title=in.') ? [{ id: id(10), due_on: '2027-01-05', related_id: id(50) }, { id: id(11), due_on: '2027-01-01', related_id: id(51) }] : []
), async (sent) => {
  const filters = new URLSearchParams();
  await filterTasksByOwner('jwt', ORG, filters, ANA);
  assert.equal(filters.get('and'), `(or(assignee_id.eq.${ANA},id.in.(${id(10)})))`);
  const contracts = sent.find(({ url }) => url.includes('/fin_contracts?')).url;
  assert.ok(contracts.includes(`owner_id=eq.${ANA}`) && contracts.includes(`organization_id=eq.${ORG}`) && contracts.includes(id(51)));
}));

test('sem registro com responsável, o filtro continua o de sempre', () => reading(() => [], async () => {
  const apply = async (owner) => { const filters = new URLSearchParams(); await filterTasksByOwner('jwt', ORG, filters, owner); return Object.fromEntries(filters); };
  assert.deepEqual(await apply(ANA), { assignee_id: `eq.${ANA}` });
  assert.deepEqual(await apply('none'), { assignee_id: 'is.null' });
}));

test('o marco tem o mesmo nome no plano e na tarefa que o banco cria para ele', () => {
  const sql = readFileSync(new URL('../../../docs/supabase-financial-implementation-task-labels.sql', import.meta.url), 'utf8');
  const stored = Object.fromEntries([...sql.matchAll(/when '([a-z_]+)' then '([^']+)'/g)].map((match) => [match[1], match[2]]));
  // "collateral" e "guarantees" têm o mesmo rótulo no banco; o plano os distingue porque podem aparecer juntos.
  assert.deepEqual({ ...MILESTONE_LABELS, collateral: 'Garantias' }, stored);
});

// A trava vale na API, não só na tela: concluir pela lista diria que a medição, a evidência ou a revisão existe.
async function patchTask(status, tables, extra = {}) {
  const written = [];
  let outcome;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(String(url)), table = parsed.pathname.split('/').at(-1);
    const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (table === 'fin_organizations') return reply([{ id: ORG, kind: 'BUYER' }]);
    if (table === 'fin_members') return reply([{ role: 'analyst' }]);
    if (table === 'fin_tasks' && init.method === 'PATCH') { written.push(JSON.parse(init.body)); return reply([{ id: id(10) }]); }
    if (table === 'fin_obligation_facts') { assert.deepEqual(JSON.parse(init.body), { p_period: id(4) }); return reply({ status: tables.facts }); }
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer jwt-da-pessoa');
    assert.equal(parsed.searchParams.get('organization_id'), `eq.${ORG}`);
    return reply(tables[table] ?? []);
  };
  const req = Object.assign(Readable.from([JSON.stringify({ organization_id: ORG, task_id: id(10), ...(status ? { status } : {}), ...extra })]), { method: 'PATCH', headers: { 'content-type': 'application/json' }, url: '/api/finance/tasks' });
  const res = { statusCode: 200, setHeader() {}, end(text) { outcome = JSON.parse(text); } };
  try { await handleFinanceTasks(req, res, { resource: 'tasks', token: 'jwt-da-pessoa', headers: {}, session: { user: { id: ANA } } }); }
  catch (error) { outcome = { code: error.code, status: error.status }; }
  finally { globalThis.fetch = original; }
  return { outcome, written };
}

test('tarefa de covenant, marco ou performance só muda para o estado que o registro sustenta', async () => {
  const milestone = (status, plan = 'in_progress') => ({ fin_implementation_milestones: [{ status, plan: { status: plan } }] });
  const obligation = (facts) => ({ fin_obligation_periods: [{ id: id(4) }], facts });
  const refused = [['done', milestone('planned')], ['cancelled', milestone('blocked')], ['open', milestone('completed')], ['done', obligation('awaiting_data')], ['done', obligation('under_review')],
    ['done', obligation('non_compliant')], ['open', obligation('compliant')], ['cancelled', obligation('due_soon')], ['done', { fin_provider_performance_periods: [{ status: 'open' }] }]];
  for (const [status, tables] of refused) {
    const { outcome, written } = await patchTask(status, tables);
    assert.deepEqual(outcome, { code: 'task_resolved_at_source', status: 409 }, `${status} ${JSON.stringify(tables)}`);
    assert.deepEqual(written, []);
  }
  // Acerto de uma tarefa que ficou para trás do registro.
  for (const [status, tables] of [['done', milestone('completed')], ['cancelled', milestone('planned', 'cancelled')], ['done', obligation('waived')], ['cancelled', obligation('not_applicable')], ['open', obligation('awaiting_data')], ['done', { fin_provider_performance_periods: [{ status: 'closed' }] }]]) {
    const { outcome, written } = await patchTask(status, tables);
    assert.equal(outcome.ok, true, `${status} ${JSON.stringify(tables)}`);
    assert.deepEqual(written, [{ status }]);
  }
});

test('tarefa sem registro de origem segue livre para concluir', async () => {
  const { outcome, written } = await patchTask('done', {});
  assert.equal(outcome.ok, true);
  assert.deepEqual(written, [{ status: 'done' }]);
});
