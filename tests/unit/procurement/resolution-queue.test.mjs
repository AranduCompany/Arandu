import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResolutionQueue, RESOLUTION_GROUPS } from '../../../lib/finance/resolution-queue.mjs';
import { windowPrincipal } from '../../../lib/finance/central-brief.mjs';
import { LADDER_REASON } from '../../../lib/finance/maturity-only.mjs';
import { eventDisposition } from '../../../lib/finance/economic-event-disposition.mjs';

// Fila de resolução (ARA-51): organiza leituras que já existem. Dados sintéticos.
const E1 = '00000000-0000-4000-8000-0000000000e1', E2 = '00000000-0000-4000-8000-0000000000e2';
const id = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const F1 = id(11), F2 = id(12), C1 = id(21), C2 = id(22), ME = id(91), OTHER = id(92);
const briefing = (over = {}) => ({ monitor: { enabled: true, note: null }, material_events: [], pending_decisions: [], in_flight: [], recent_results: [], facts: [], ...over });
const operations = (groups = {}, gaps = []) => ({ gaps, groups: { act_now: [], decide: [], reevaluate: [], running: [], review_open: [], scheduled: [], ...groups } });
const structure = (over = {}) => ({ structure: { status: 'available', operations: [
  { facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, contract_id: C1 }, { facility_id: F2, operation: 'Linha nova', legal_entity_id: E1, contract_id: C2 }], coverage: [], by_currency: [], ...over }, covenants: { status: 'available', items: [], counts: { not_measured: 0 } } });
const build = (over = {}) => buildResolutionQueue({ entity: E1, briefing: briefing(), operations: operations(), structure: structure(), investigations: [], tasks: [], viewer: { id: ME, role: 'finance_manager' }, ...over });
const mission = (n, over) => ({ mission_id: id(n), legal_entity_id: E1, objective: `Missão ${n}`, proposed_by: OTHER, ...over });

test('sem registro pendente a fila fica vazia e nada é dado como não lido', () => {
  const q = build();
  assert.deepEqual(q.items, []);
  assert.deepEqual(q.unread, []);
  assert.deepEqual(Object.keys(q.counts), RESOLUTION_GROUPS.map((g) => g.key));
});

test('leitura que faltou dentro de uma parte lida também é dita: documentos, registros novos e missões das investigações', () => {
  const inv = (progress) => ({ id: id(31), legal_entity_id: E1, title: 'Revisão', objective_kind: 'diagnosis', state: 'open', updated_at: '2026-12-20T10:00:00Z', progress: { group: 'act', title: 'Pronta', text: '', ...progress } });
  assert.deepEqual(build({ agreement: { items: [], documents_read: true }, investigations: [inv({})] }).unread, []);
  const q = build({ agreement: { items: [], documents_read: false }, investigations: [inv({ unchecked: ['balance_recorded'], missions_unread: true })] });
  assert.deepEqual(q.unread.map((text) => text.split(':')[0]).sort(), ['As missões das investigações não puderam ser lidas agora', 'Não foi possível conferir registros novos de saldo', 'Os documentos dos contratos não puderam ser lidos agora']);
});

test('missão com reavaliação devida e revisão aberta é um item só', () => {
  const q = build({ operations: operations({ reevaluate: [mission(1, { reason: 'reevaluation_due', since: '2026-12-22', note: 'Reavaliação devida: registros mudaram.' })],
    review_open: [mission(1, { reason: 'review_task_open', since: '2026-12-20' }), mission(2, { reason: 'review_task_open', since: '2026-12-20' })] }) });
  assert.deepEqual(q.items.map((i) => [i.mission_id, i.status.label]).sort(), [[id(1), 'Reavaliação devida'], [id(2), 'Revisão em aberto']]);
  assert.equal(q.items.find((i) => i.mission_id === id(1)).what, 'Reavaliação devida: registros mudaram. A revisão da equipe continua aberta.');
});

test('comparação possível entra uma vez, junto da revisão ainda aberta, com o passo de comparar', () => {
  const q = build({ operations: operations({ comparable: [mission(1, { reason: 'comparison_ready', since: '2026-12-20', note: '30 dias da aprovação completados em 20/12/2026.' })], review_open: [mission(1, { reason: 'review_task_open', since: '2026-12-10' })] }) });
  const items = q.items.filter((item) => item.kind === 'mission');
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].next, items[0].when.label, items[0].status.label], ['Comparar', 'Possível desde', 'Já dá para comparar']);
  assert.match(items[0].what, /revisão da equipe continua aberta/);
});

test('o verbo do passo é de quem pode dá-lo; para os outros, o registro abre para leitura no mesmo endereço', () => {
  const input = { operations: operations({ act_now: [mission(1, { reason: 'approved_not_executed' })], reevaluate: [mission(2, { reason: 'reevaluation_due' })], comparable: [mission(3, { reason: 'comparison_ready' })], review_open: [mission(4, { reason: 'review_task_open' })] }),
    investigations: [{ id: id(31), legal_entity_id: E1, title: 'Revisão', objective_kind: 'diagnosis', state: 'open', updated_at: '2026-12-20T10:00:00Z' }] };
  const read = (role) => build({ ...input, viewer: { id: ME, role } }).items.map((i) => [i.next, i.href]);
  assert.deepEqual(read('finance_manager').map(([next]) => next), ['Executar', 'Reavaliar', 'Comparar', 'Concluir revisão', 'Continuar']);
  // Executar missão é de quem gere; quem analisa reavalia, compara e conclui a revisão.
  assert.deepEqual(read('analyst').map(([next]) => next), ['Ver missão', 'Reavaliar', 'Comparar', 'Concluir revisão', 'Continuar']);
  for (const role of ['approver', 'viewer']) assert.deepEqual(read(role).map(([next]) => next), ['Ver missão', 'Ver missão', 'Ver missão', 'Ver missão', 'Ver investigação']);
  assert.deepEqual(read('viewer').map(([, href]) => href), read('admin').map(([, href]) => href));
});

test('leitura que falhou é dita, nunca vira ausência de pendência', () => {
  const q = build({ operations: null, structure: null, investigations: null, tasks: null });
  assert.equal(q.unread.length, 4);
  for (const text of q.unread) assert.match(text, /não p(u|ô)de/);
  assert.match(q.unread[0], /não indica que não existam/);
});

test('proposta própria fica com outra pessoa; quem não aprova só vê; estimativa vem do plano', () => {
  const decide = [mission(1, { proposed_by: ME, reason: 'awaiting_decision', since: '2026-12-20T10:00:00Z', estimate: { delta_installments: '-1250.50', horizon_months: 12 } }), mission(2, { reason: 'awaiting_decision', since: '2026-12-19T10:00:00Z' })];
  const [second, first] = build({ operations: operations({ decide }) }).items;
  assert.equal(second.next, 'Decidir');
  assert.equal(first.next, 'Ver proposta');
  assert.match(first.who, /a proposta é sua/);
  assert.deepEqual([first.figures[0].amount, first.figures[0].sign, first.figures[0].horizon_months], ['1250.50', 'down', 12]);
  assert.deepEqual(second.figures, []);
  assert.equal(build({ operations: operations({ decide }), viewer: { id: ME, role: 'analyst' } }).items[0].next, 'Ver proposta');
});

test('evento com missão na fila vira origem dela; tratado sai; falha e prazo vencido voltam', () => {
  const event = (n, state, over = {}) => ({ id: id(n), happened_at: '2026-12-18T10:00:00Z', metadata: { before: { annual_pct: '14.9000' }, after: { annual_pct: '14.1500' } },
    disposition: { ...eventDisposition({ outcome: 'proposed', attempts: 1, mission_id: id(n + 30) }), mission: { mission_id: id(n + 30), legal_entity_id: E1, objective: 'X', state } }, investigation: { status: 'none' }, ...over });
  const q = build({ operations: operations({ decide: [mission(41, { reason: 'awaiting_decision' })] }), briefing: briefing({ material_events: [event(11, 'proposed'), event(12, 'completed'), event(13, 'failed'), event(14, 'expired')] }) });
  assert.equal(q.items.find((i) => i.kind === 'mission').event.before, '14.9000');
  assert.deepEqual(q.settled_events, [id(12)]);
  assert.deepEqual(q.items.filter((i) => i.kind === 'event').map((i) => i.event_id), [id(13), id(14)]);
  // Missão ligada que a fila não trouxe: o caminho é a missão, não uma investigação nova.
  const lost = build({ operations: null, briefing: briefing({ material_events: [event(11, 'approved')] }) }).items[0];
  assert.equal(lost.next, 'Ver missão');
  assert.match(lost.href, /missions\.html/);
});

test('investigação do evento não consultada não oferece ação', () => {
  const e = { id: id(15), happened_at: '2026-12-18T10:00:00Z', metadata: {}, disposition: { ...eventDisposition(null), mission: null }, investigation: { status: 'unavailable' } };
  assert.equal(build({ briefing: briefing({ material_events: [e] }) }).items[0].next, null);
});

test('principal a vencer: junta o mês de maior compromisso, as parcelas e a investigação aberta sobre o mesmo tema', () => {
  const facts = [{ id: 'maturity:BRL', kind: 'maturity', title: 'Principal a vencer em 3 meses (BRL)', value: 'R$ 100,00', basis: 'declared', detail: 'Só principal.' },
    { id: 'commitment_peak:BRL', kind: 'commitment_concentration', title: 'Mês de maior compromisso', value: 'janeiro', basis: 'declared', detail: 'x' },
    { id: 'fees:BRL', kind: 'observed_cost', title: 'Tarifas', value: 'R$ 1,00', basis: 'observed', detail: 'x' }];
  const ladder = { buckets: [{ key: 'd30', entries: [{ facility_id: F1, operation: 'Giro CDI', due_on: '2027-01-15', amount: '50.00' }] }, { key: 'd90', entries: [{ facility_id: F1, operation: 'Giro CDI', due_on: '2027-02-15', amount: '50.00' }] }, { key: 'd365', entries: [{ facility_id: F2, due_on: '2027-10-15', amount: '9.00' }] }] };
  const investigations = [{ id: id(31), objective_kind: 'debt_service', title: 'Compromissos dos próximos 12 meses · corte em 01/12/2026', state: 'open', updated_at: '2026-12-10' }, { id: id(32), objective_kind: 'debt_service', title: 'Alta do CDI', state: 'open', updated_at: '2026-12-22' }];
  const q = build({ briefing: briefing({ facts }), structure: structure({ by_currency: [{ currency: 'BRL', ladder }] }), investigations });
  const [other, fact] = q.items;
  assert.equal(q.items.length, 2);
  assert.equal(fact.kind, 'fact');
  assert.equal(fact.supporting.length, 1);
  assert.equal(fact.when.at, '2027-01-15');
  assert.deepEqual(fact.operations, [F1]);
  assert.equal(fact.assign[0].due_on, '2027-01-15');
  assert.equal(fact.investigation.id, id(31));
  assert.equal(other.investigation.id, id(32));
  assert.deepEqual(q.context.map((f) => f.kind), ['observed_cost']);
});

test('principal a vencer na fila é a mesma conta de 90 dias do topo da Central, com o que ficou fora dela', () => {
  const facts = [{ id: 'maturity:BRL', kind: 'maturity', title: 'Principal a vencer em 3 meses (BRL)', value: 'R$ 1.779.117,63', basis: 'declared', detail: 'Cobertura parcial: 1 de 3 operações. Só principal, sem juros.' }];
  const bucket = (key, amount, entries) => ({ key, amount, entries, entries_total: entries.length });
  const block = { currency: 'BRL', ladder: { unallocated: [{ facility_id: id(13), operation: 'Sem data', amount: '9.00', reason: LADDER_REASON.maturity_missing }],
    buckets: [bucket('d30', '50.25', [{ facility_id: F1, operation: 'Giro CDI', due_on: '2027-01-15', amount: '50.25', basis: 'schedule' }]), bucket('d90', '100.50', [{ facility_id: F2, operation: 'Ponte', due_on: '2027-02-15', amount: '100.50', basis: 'final_maturity' }]), bucket('d180', '700.00', [])] } };
  const read = (own) => build({ briefing: briefing({ facts }), structure: structure({ by_currency: [own] }) }).items.find((i) => i.kind === 'fact');
  const fact = read(block);
  assert.deepEqual([fact.title, fact.value.replace(/\u00a0/g, ' ')], ['Principal a vencer em 90 dias (BRL)', 'R$ 150,75']);
  assert.equal(windowPrincipal(block), '150.75', 'o topo soma as mesmas duas faixas');
  assert.match(fact.what, /^Só principal, sem juros\. 1 operação sem cronograma entra com o saldo inteiro no vencimento final\. Fora da conta: 1 operação sem data\./);
  assert.doesNotMatch(fact.what, /Cobertura parcial/, 'a cobertura era da outra conta');
  // Sem a escada não há segunda conta: vale o que o resumo calculou, com o prazo dele.
  assert.deepEqual([read({ currency: 'BRL', ladder: null }).title, read({ currency: 'BRL', ladder: null }).value], [facts[0].title, facts[0].value]);
});

test('dados que faltam: uma linha por operação; cronograma sem saldo é consequência; contagem sem lista não some', () => {
  const coverage = [{ id: 'balance', label: 'Saldo', total: 3, missing_total: 1, missing: [{ facility_id: F2, operation: 'Linha nova', reason: 'nenhum saldo registrado' }] },
    { id: 'schedule', label: 'Cronograma', total: 3, missing_total: 1, missing: [{ facility_id: F2, operation: 'Linha nova', reason: 'sem saldo para conferir' }] },
    { id: 'contract', label: 'Contrato vinculado', total: 3, missing_total: 2, missing: [] }];
  const q = build({ structure: structure({ coverage }) });
  assert.equal(q.counts.data, 2);
  const row = q.items.find((i) => i.key === `data:${F2}`);
  assert.equal(row.next, 'Registrar saldo');
  assert.equal(row.gaps.length, 1);
  assert.equal(row.who, 'Sem responsável');
  assert.match(q.items.find((i) => i.key === 'coverage:contract').status.label, /Falta em 2 de 3/);
  assert.deepEqual(row.links.map((l) => l.label), ['Qualidade dos dados']);
});

test('saldos: uma operação se resolve nela; com duas ou mais a fila pede uma vez só, e o que mais falta continua na linha de cada uma', () => {
  const missing = [F1, F2].map((facility_id, i) => ({ facility_id, operation: ['Giro CDI', 'Linha nova'][i], reason: 'nenhum saldo registrado' }));
  const contract = { id: 'contract', label: 'Contrato vinculado', total: 3, missing_total: 1, missing: [{ facility_id: F2, operation: 'Linha nova', reason: 'operação sem contrato vinculado' }] };
  const data = (coverage, over = {}) => build({ structure: structure({ coverage }), ...over }).items.filter((i) => i.group === 'data' && i.key !== 'monitor');
  const never = data([{ id: 'balance', label: 'Saldo', total: 3, missing_total: 2, missing }, contract]);
  assert.deepEqual(never.map((i) => [i.key, i.title, i.status.label, i.next]), [[`data:${F2}`, 'Linha nova', 'Falta 1 dado', 'Vincular contrato'], [`balances:${E1}`, 'Saldos a registrar', '2 operações', 'Atualizar saldos']]);
  assert.match(never[1].href, /portfolio\.html\?acao=atualizar-saldos&entidade=/);
  assert.match(never[1].what, /^Falta um saldo que se possa usar em Giro CDI e Linha nova\. Sem ele/);
  // Saldo anterior a uma parcela vencida: o que falta é o saldo de hoje, e a linha diz de quando é o último.
  const reason = 'há parcelas vencidas depois do último saldo: atualize o saldo', stale = [{ id: 'schedule', label: 'Cronograma', total: 3, missing_total: 2, missing: missing.map((m) => ({ ...m, reason, fix: 'balance' })) }];
  const base = structure({ coverage: stale }), dated = { ...base, structure: { ...base.structure, operations: base.structure.operations.map((o, i) => ({ ...o, balance_as_of: i ? '2026-12-01' : '2026-11-15' })) } };
  const row = build({ structure: dated }).items.find((i) => i.key === `balances:${E1}`);
  assert.deepEqual([row.title, row.status.tone, row.when], ['Saldos a atualizar', 'warning', { at: '2026-11-15', label: 'O mais antigo é de' }]);
  assert.match(row.what, /^Há parcelas vencidas depois do último saldo de Giro CDI e Linha nova\. Até o saldo novo entrar/);
  assert.deepEqual(row.operations, [F1, F2]);
  assert.deepEqual(data(stale).map((i) => i.key), [`balances:${E1}`]);
  // Quem só consulta não recebe um passo que não pode dar.
  const seen = data(stale, { viewer: { id: ME, role: 'viewer' } })[0];
  assert.deepEqual([seen.next, /data-quality/.test(seen.href)], ['Ver o que falta', true]);
  // Tarefa já aberta para uma das operações continua reconhecida.
  const task = { id: id(81), related_type: 'contract', related_id: C2, title: 'Conferir cronograma: Linha nova', assignee_id: OTHER, assignee_name: 'Rafael', due_on: null };
  assert.equal(data(stale, { tasks: [task] })[0].who, 'Rafael');
});

test('contratos e cronogramas de várias operações: um pedido só, na tela que registra todos; o que é de uma operação só continua nela', () => {
  const F3 = id(13), F4 = id(14), names = { [F1]: 'Giro CDI', [F2]: 'Finame', [F3]: 'CCB 90', [F4]: 'Prefixada' };
  const ops = [[F1, 'cdi'], [F2, 'ipca'], [F3, 'cdi'], [F4, 'pre']].map(([facility_id, indexer]) => ({ facility_id, operation: names[facility_id], legal_entity_id: E1, contract_id: null, indexer }));
  const missing = (ids, reason, fix) => ids.map((facility_id) => ({ facility_id, operation: names[facility_id], reason, ...(fix ? { fix } : {}) }));
  const coverage = [{ id: 'indexer', label: 'Indexador', total: 4, missing_total: 0, missing: [] }, { id: 'contract', label: 'Contrato vinculado', total: 4, missing_total: 4, missing: missing([F1, F2, F3, F4], 'operação sem contrato vinculado') },
    { id: 'terms', label: 'Termos', total: 4, missing_total: 4, missing: missing([F1, F2, F3, F4], 'operação sem contrato vinculado') }, { id: 'maturity', label: 'Vencimento final', total: 4, missing_total: 1, missing: missing([F3], 'vencimento final não informado') },
    { id: 'schedule', label: 'Cronograma', total: 4, missing_total: 2, missing: missing([F1, F2], 'sem cronograma de principal registrado', 'schedule_missing') }];
  const read = (over = {}) => build({ structure: structure({ operations: ops, coverage }), manage: true, ...over }).items;
  const items = read(), act = (i) => new URL(i.href, 'https://x.example').searchParams.get('acao');
  assert.deepEqual(items.map((i) => [i.key, i.status.label, i.next, act(i)]), [[`data:${F3}`, 'Falta 1 dado', 'Informar vencimento', 'completar-operacao'], [`contracts:${E1}`, '3 operações', 'Registrar contratos', 'registrar-contratos'],
    [`schedules:${E1}`, '2 operações', 'Registrar cronogramas', 'registrar-cronogramas'], [`data:${F4}`, 'Falta 1 dado', 'Vincular contrato', 'vincular-contrato']]);
  const by = (key, rows = items) => rows.find((i) => i.key === `${key}:${E1}`);
  assert.match(by('contracts').what, /^Sem contrato vinculado: Giro CDI, Finame e CCB 90\./);
  assert.match(by('schedules').what, /^Sem cronograma de principal: Giro CDI e Finame\./);
  assert.deepEqual([by('contracts').operations, by('schedules').entity_id], [[F1, F2, F3], E1]);
  // Registrar contrato é de quem contrata; quem só edita a operação vê onde faltam e segue por operação.
  const analyst = read({ manage: false, viewer: { id: ME, role: 'analyst' } });
  assert.deepEqual([by('contracts', analyst).next, by('schedules', analyst).next], ['Ver o que falta', 'Registrar cronogramas']);
  const viewer = read({ manage: false, viewer: { id: ME, role: 'viewer' } });
  for (const key of ['contracts', 'schedules']) assert.match(by(key, viewer).href, /data-quality\.html\?entidade=/);
  // Uma operação só continua se resolvendo nela.
  const one = build({ manage: true, structure: structure({ operations: ops, coverage: [{ ...coverage[1], missing_total: 1, missing: coverage[1].missing.slice(0, 1) }] }) }).items;
  assert.deepEqual(one.map((i) => [i.key, i.next]), [[`data:${F1}`, 'Vincular contrato']]);
});

test('responsável: só a tarefa aberta do mesmo contrato com o mesmo título conta como atribuição', () => {
  const coverage = [{ id: 'balance', label: 'Saldo', total: 2, missing_total: 1, missing: [{ facility_id: F2, operation: 'Linha nova', reason: 'x' }] }];
  const title = 'Registrar saldo: Linha nova';
  const task = (over) => ({ id: id(81), related_type: 'contract', related_id: C2, title, assignee_id: OTHER, assignee_name: 'Rafael', due_on: null, ...over });
  const who = (t) => build({ structure: structure({ coverage }), tasks: [t] }).items[0].who;
  assert.equal(who(task()), 'Rafael');
  assert.equal(who(task({ assignee_id: null, assignee_name: null })), 'Tarefa aberta, sem responsável');
  assert.equal(who(task({ related_id: C1 })), 'Sem responsável');
  assert.equal(who(task({ title: 'Outra coisa' })), 'Sem responsável');
});

test('registros que não concordam: uma linha por contrato, com a conferência atribuível; leitura sem confirmação fica à parte', () => {
  const item = (over) => ({ contract_id: C1, contract: 'Cédula Alfa', facility_id: F1, legal_entity_id: E1, field: 'spread', label: 'Spread', type: 'rate', state: 'conflict', blocks_scenarios: true, currency: 'BRL',
    sources: [{ source: 'registry', value: '3.4000', confirmed: true }, { source: 'contract', value: '3.2000', confirmed: true, version: 1 }], difference: { points: '0.2000', annual_effect: '12000.00', outstanding: '6000000.00', currency: 'BRL' }, ...over });
  const waiting = item({ contract_id: C2, contract: 'Linha nova', facility_id: F2, legal_entity_id: null, state: 'to_confirm', blocks_scenarios: false });
  const q = build({ agreement: { items: [item(), item({ field: 'end', label: 'Vencimento', type: 'date', blocks_scenarios: false, sources: [{ source: 'registry', value: '2027-03-19', confirmed: true }, { source: 'document', value: '2027-03-18', confirmed: true, page: 1 }], difference: { days: 1 } }), waiting] },
    tasks: [{ id: id(81), related_type: 'contract', related_id: C1, title: 'Conferir vencimento no documento: Cédula Alfa', assignee_id: OTHER, assignee_name: 'Rafael', due_on: null }] });
  const [first, second] = q.items;
  assert.deepEqual([q.items.length, first.title, first.status.label, second.status.label], [2, 'Cédula Alfa', 'Registros não concordam', 'Conferir a leitura']);
  assert.match(first.what, /cenários de juros não calculam/);
  assert.match(first.gaps[0], /^Spread: cadastro: 3,40% a\.a\.; contrato: 3,20% a\.a\. Diferença de 0,20/);
  assert.deepEqual([first.who, first.assign.length, second.who], ['Rafael', 2, 'Sem responsável']);
  assert.match(first.href, /data-quality\.html\?entidade=.*#divergencias$/);
  // Contrato de nível de grupo continua na fila e abre a visão do grupo.
  assert.deepEqual([second.entity_id, second.href], [null, '/finance/data-quality.html#divergencias']);
  assert.match(build({ agreement: null }).unread.join(' '), /documento, contrato e cadastro não pôde/);
});

test('saldos que não fecham em duas ou mais operações da mesma empresa são uma linha; quitação e conflito têm outro passo', () => {
  const move = (more = {}) => ({ from: { as_of: '2026-10-31', outstanding: '1000.00' }, to: { as_of: '2026-11-30', outstanding: '950.00' }, state: 'open', change: '-50.00', residual: '-50.00', reading: 'no_payment', paid: { principal: '0.00', entries: 0, unverified: 0, without_principal: 0 }, scheduled: null, months: [], assumed_day: null, ...more });
  const row = (over, more) => ({ facility_id: F1, operation: 'Giro CDI', contract_id: C1, legal_entity_id: E1, currency: 'BRL', open: 1, state: 'open', movements: [move(more)], ...over });
  const { items } = build({ balances: { operations: [row({}), row({ facility_id: F2, operation: 'Capex', contract_id: null }, { paid: { principal: '10.00', entries: 1, unverified: 0, without_principal: 0 }, reading: 'fell_more', residual: '-40.00' }),
    row({ facility_id: id(13), operation: 'Quitada' }, { settles: true, to: { as_of: '2026-11-30', outstanding: '0.00' }, residual: '-1000.00' }), row({ facility_id: id(14), operation: 'Do grupo', legal_entity_id: null })] } });
  const rows = items.filter((i) => /^balances?:/.test(i.key));
  assert.deepEqual(rows.map((i) => [i.title, i.status.label, i.next]).sort(), [['Do grupo', 'Saldo não fecha', 'Conferir saldo'], ['Quitada', 'Quitação sem pagamento lançado', 'Registrar pagamento'], ['Saldos que não fecham', '2 operações', 'Conferir saldos']]);
  const joined = rows.find((i) => i.key === `balances:open:${E1}`);
  assert.deepEqual(joined.gaps.map((line) => line.replace(/\u00a0/g, ' ')), ['Giro CDI: diferença de R$ 50,00, sem pagamento lançado, no saldo de 30/11/2026.', 'Capex: diferença de R$ 40,00, no saldo de 30/11/2026.']);
  assert.deepEqual([joined.assign.map((option) => option.title), joined.href], [['Conferir saldo de 30/11/2026: Giro CDI'], `/finance/data-quality.html?entidade=${E1}#saldos`]);
  // Sozinha, a frase da operação diz uma vez só que falta o pagamento.
  assert.equal(rows.find((i) => i.title === 'Do grupo').gaps.join(' ').match(/pagamento lançado/g).length, 1);
});

test('saldo que não fecha: vira linha própria, ou entra na divergência de pagamento que já conta a mesma história', () => {
  const move = (reading, residual) => ({ from: { as_of: '2026-10-31', outstanding: '1000.00' }, to: { as_of: '2026-11-30', outstanding: '950.00' }, state: 'open', change: '-50.00', residual, reading, paid: { principal: '100.00', entries: 1, unverified: 0, without_principal: 0 }, scheduled: null, months: [], assumed_day: null });
  const row = (over, reading, residual = '50.00') => ({ facility_id: F1, operation: 'Giro CDI', contract_id: C1, legal_entity_id: E1, currency: 'BRL', open: 1, state: 'open', movements: [move(reading, residual)], ...over });
  const divergence = { id: 'payment_divergence', kind: 'payment_divergence', title: 'Principal pago diferente do cronograma', value: 'R$ 50,00', basis: 'observed', detail: 'Uma parcela.' };
  const q = build({ briefing: briefing({ facts: [divergence] }), balances: { operations: [row({}, 'schedule'), row({ facility_id: F2, operation: 'Linha nova', contract_id: null, legal_entity_id: null }, 'no_payment'), row({ facility_id: id(13), movements: [{ ...move('x', '0.00'), state: 'closed' }] })] } });
  const fact = q.items.find((i) => i.kind === 'fact'), own = q.items.filter((i) => i.key.startsWith('balance:'));
  assert.match(fact.origin[0], /^Giro CDI: Diferença de R\$ 50,00\. O saldo acompanha o cronograma, não os pagamentos lançados$/);
  assert.deepEqual(own.map((i) => [i.title, i.entity_id, i.status.label, i.assign.length, i.href]), [['Linha nova', null, 'Saldo não fecha', 0, '/finance/data-quality.html#saldos']]);
  // Sem a divergência na fila, ou quando ela é de outra entidade, o saldo aparece por si.
  assert.deepEqual(build({ balances: { operations: [row({}, 'schedule')] } }).items.map((i) => [i.key, i.assign[0].title]), [[`balance:${F1}`, 'Conferir saldo de 30/11/2026: Giro CDI']]);
  assert.equal(build({ briefing: briefing({ facts: [divergence] }), balances: { operations: [row({ legal_entity_id: E2 }, 'schedule')] } }).items.filter((i) => i.key.startsWith('balance:')).length, 1);
  assert.match(build({ balances: null }).unread.join(' '), /saldos e pagamentos não pôde/);
  // Quitação sem lançamento: o passo abre o pagamento, e quem não registra recebe a conferência.
  const payoff = { ...row({}, 'no_payment', '-1000.00') };
  payoff.movements = [{ ...payoff.movements[0], to: { as_of: '2026-11-30', outstanding: '0.00' }, settles: true, paid: { principal: '0.00', entries: 0, unverified: 0, without_principal: 0 } }];
  const [settled] = build({ balances: { operations: [payoff] } }).items;
  assert.deepEqual([settled.status.label, settled.next, settled.href], ['Quitação sem pagamento lançado', 'Registrar pagamento', `/finance/portfolio.html?acao=registrar-pagamento&de=central#facility-${F1}`]);
  assert.match(settled.what, /A operação foi encerrada, e o pagamento da quitação não está lançado/);
  assert.equal(build({ balances: { operations: [payoff] }, viewer: { id: id(90), role: 'viewer' } }).items[0].next, 'Conferir saldo');
  // Só os juros lançados, com a última parcela igual ao saldo: a quitação não some dentro da divergência de pagamento.
  const bullet = { ...payoff, movements: [{ ...payoff.movements[0], reading: 'schedule' }] };
  assert.ok(build({ briefing: briefing({ facts: [divergence] }), balances: { operations: [bullet] } }).items.some((i) => i.status.label === 'Quitação sem pagamento lançado'));
  assert.match(build({ tasksPartial: true }).unread.join(' '), /mais tarefas abertas do que as lidas/);
  assert.deepEqual(build().unread, []);
});

test('pagamentos: falta de lançamento e falta de conferência têm passo próprio, por empresa, conforme quem lê', () => {
  const gap = (over) => ({ facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, count: 2, since: '2026-10-10', ...over });
  const pending = { missing: [gap(), gap({ facility_id: F2, operation: 'Linha nova', count: 1, since: '2026-12-10' }), gap({ facility_id: id(14), operation: 'Frota', legal_entity_id: null, count: 1, since: '2026-11-05' })],
    review: [{ facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, count: 3 }] };
  const pick = (q) => q.items.map((i) => [i.key.replace(E1, 'E1'), i.group, i.status.label, i.next, i.href.replace(E1, 'E1')]);
  const q = build({ pending, manage: true });
  assert.deepEqual(pick(q), [['payments:review:E1', 'act', '3 pagamentos', 'Conferir pagamentos', '/finance/portfolio.html?acao=conferir-pagamentos&entidade=E1'],
    ['payments:missing:E1', 'data', '3 parcelas', 'Registrar pagamentos', '/finance/portfolio.html?acao=registrar-pagamentos&entidade=E1'], ['payments:missing:group', 'data', '1 parcela', 'Registrar pagamentos', '/finance/portfolio.html?acao=registrar-pagamentos']]);
  assert.deepEqual(q.items[1].gaps, ['Giro CDI: 2 parcelas, desde 10/10/2026.', 'Linha nova: 1 parcela, desde 10/12/2026.']);
  // Quem lança não confere; quem só lê vai ao quadro.
  assert.deepEqual(pick(build({ pending, viewer: { id: ME, role: 'analyst' } })).map((row) => row[0]), ['payments:missing:E1', 'payments:missing:group']);
  assert.deepEqual(pick(build({ pending, viewer: { id: ME, role: 'viewer' } }))[0].slice(3), ['Ver contra o cronograma', '/finance/spend.html?entidade=E1#cronograma']);
  // Leitura que falhou é dita, cada uma por si; só quem confere ouve falar da conferência.
  assert.deepEqual([build({ pending: null, manage: true }).unread.length, build({ pending: { missing: [], review: null }, manage: true }).unread.length, build({ pending: { missing: [], review: null } }).unread.length], [2, 1, 0]);
});

test('divergência de pagamento: só falta de lançamento não pede investigação; sem diferença confirmada é dado que falta', () => {
  const fact = (counts) => ({ id: 'payment_divergence', kind: 'payment_divergence', title: 'Principal pago', value: '1', basis: 'observed', detail: 'x', counts });
  const pending = { missing: [{ facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, count: 2, since: '2026-10-10' }], review: [] };
  const run = (counts, more = {}) => build({ briefing: briefing({ facts: [fact(counts)] }), pending, ...more });
  assert.deepEqual(run({ confirmed: 0, insufficient: 2, missing: 2 }).items.map((i) => i.key), [`payments:missing:${E1}`]);
  const [unsure] = run({ confirmed: 0, insufficient: 3, missing: 2 }).items.filter((i) => i.kind === 'fact');
  assert.deepEqual([unsure.group, unsure.status.label, unsure.next, unsure.action, unsure.href], ['data', 'Falta dado', 'Ver o que falta', null, `/finance/spend.html?entidade=${E1}#cronograma`]);
  const [confirmed] = run({ confirmed: 1, insufficient: 2, missing: 2 }).items.filter((i) => i.kind === 'fact');
  assert.deepEqual([confirmed.group, confirmed.status.label, confirmed.next], ['investigate', 'Conferir', 'Investigar']);
  // Sem a leitura das parcelas, o fato continua na fila: nada some por falha.
  assert.ok(run({ confirmed: 0, insufficient: 2, missing: 2 }, { pending: null }).items.some((i) => i.kind === 'fact'));
  // O saldo que acompanhou o cronograma conta a mesma história e entra na linha da parcela.
  const move = { from: { as_of: '2026-10-31', outstanding: '1000.00' }, to: { as_of: '2026-11-30', outstanding: '950.00' }, state: 'open', change: '-50.00', residual: '50.00', reading: 'schedule', paid: { principal: '0.00', entries: 0, unverified: 0, without_principal: 0 }, scheduled: null, months: [], assumed_day: null };
  const q = run({ confirmed: 0, insufficient: 2, missing: 2 }, { balances: { operations: [{ facility_id: F1, operation: 'Giro CDI', contract_id: C1, legal_entity_id: E1, currency: 'BRL', open: 1, state: 'open', movements: [move] }] } });
  assert.deepEqual([q.items.length, q.items[0].origin.length], [1, 1]);
});

test('covenant fora do limite é fato para revisão; sem medição é dado que falta', () => {
  const s = structure();
  s.covenants = { status: 'available', counts: { not_measured: 1 }, items: [
    { obligation_id: id(61), title: 'Dívida líquida / EBITDA', legal_entity_id: E1, contract_id: C1, attention: 'outside_limit', next: { due_on: '2027-03-31' } },
    { obligation_id: id(62), title: 'Liquidez corrente', legal_entity_id: E1, contract_id: C1, attention: 'not_measured', next: { due_on: '2027-03-31' } },
    { obligation_id: id(63), title: 'Cobertura de juros', legal_entity_id: E1, contract_id: C1, attention: 'ok', next: { due_on: '2027-03-31' } }] };
  const q = build({ structure: s });
  assert.deepEqual(q.items.map((i) => [i.group, i.status.label]), [['investigate', 'Fora do limite'], ['data', 'Sem medição']]);
  assert.match(q.items[0].what, /não uma conclusão de descumprimento/);
});

test('covenant por EBITDA leva ao cenário já na cláusula; o do grupo mantém a empresa em foco; o que o cenário não lê não promete', () => {
  const s = structure(), limit = { operator: '≤', threshold: '2.5000', unit: 'ratio' };
  s.covenants = { status: 'available', counts: { not_measured: 0 }, items: [
    { obligation_id: id(61), title: 'Dívida líquida / EBITDA', legal_entity_id: E2, contract_id: C1, attention: 'outside_limit', metric: 'Dívida líquida / EBITDA', ...limit },
    { obligation_id: id(62), title: 'Alavancagem do grupo', legal_entity_id: null, contract_id: C1, attention: 'awaiting_data', overdue_periods: 1, metric: 'Dívida líquida / EBITDA', ...limit },
    { obligation_id: id(63), title: 'Liquidez corrente', legal_entity_id: E1, contract_id: C1, attention: 'outside_limit', metric: 'Liquidez corrente', ...limit, operator: '≥' }] };
  const link = (key) => build({ structure: s }).items.find((i) => i.key === `covenant:${id(key)}`).links.find((l) => l.label === 'Simular em um cenário')?.href;
  assert.equal(link(61), `/finance/economic-impact.html?entidade=${E2}&cenario=combined&clausula=${id(61)}`);
  assert.equal(link(62), `/finance/economic-impact.html?entidade=${E1}&cenario=combined&clausula=${id(62)}`);
  assert.equal(link(63), undefined);
});

test('medição atrasada diz desde quando venceu; o próximo prazo do contrato é de outro período', () => {
  const s = structure();
  s.covenants = { status: 'available', counts: { not_measured: 0 }, items: [{ obligation_id: id(66), title: 'Dívida líquida / EBITDA', legal_entity_id: E1, contract_id: C1, attention: 'awaiting_data', overdue_periods: 1, overdue_since: '2026-12-03', next: { due_on: '2027-03-03' } }] };
  const row = build({ structure: s }).items.find((i) => i.key === `covenant:${id(66)}`);
  assert.deepEqual(row.when, { at: '2026-12-03', label: 'Venceu em' });
  assert.match(row.what, /^1 período vencido sem medição registrada, desde 03\/12\/2026\. Falta de medição não é conformidade\.$/);
});

test('covenant do grupo não é atribuído à empresa em foco, e a exceção em vigor é tratamento já dado', () => {
  const s = structure();
  s.covenants = { status: 'available', counts: { not_measured: 0 }, items: [
    { obligation_id: id(64), title: 'Cobertura de juros', legal_entity_id: null, contract_id: C1, attention: 'outside_limit', next: null, last_measurement: { waived_until: '2027-01-19' } },
    { obligation_id: id(65), title: 'Dívida líquida / EBITDA', legal_entity_id: null, contract_id: C1, attention: 'outside_limit', next: null, last_measurement: { waived_until: null } }] };
  const [untreated, waived] = build({ structure: s }).items;
  assert.deepEqual([untreated.entity_id, untreated.status.label, untreated.when, untreated.rank], [null, 'Fora do limite', null, 'limit']);
  assert.deepEqual([waived.entity_id, waived.status.label, waived.when], [null, 'Fora do limite, com exceção', { at: '2027-01-19', label: 'Exceção até' }]);
  assert.match(waived.what, /o limite volta a valer/);
  assert.doesNotMatch(waived.reason, /sem tratamento/);
});

test('covenant que a revisão concluiu como não cumprido diz a conclusão, e não que falta concluir', () => {
  const s = structure();
  const item = (key, extra) => ({ obligation_id: id(key), title: 'Dívida líquida / EBITDA', legal_entity_id: null, contract_id: C1, attention: 'outside_limit', next: null, last_measurement: { waived_until: null, concluded: null, ...extra } });
  s.covenants = { status: 'available', counts: { not_measured: 0 }, items: [item(65, { concluded: 'non_compliant' }), item(66), item(67, { concluded: 'non_compliant', waived_until: '2027-01-19' })] };
  const [done, open, waived] = [65, 66, 67].map((key) => build({ structure: s }).items.find((i) => i.key === `covenant:${id(key)}`));
  assert.deepEqual([done.status, done.what], [{ label: 'Não conforme após revisão', tone: 'danger' }, 'A revisão concluiu que o limite não foi cumprido, e não há exceção em vigor.']);
  assert.match(done.assign[0].title, /^Tratar covenant não cumprido: /);
  assert.deepEqual([open.status.label, /não uma conclusão de descumprimento/.test(open.what)], ['Fora do limite', true]);
  assert.equal(waived.status.label, 'Fora do limite, com exceção');
});

test('covenant dentro do limite entra na fila quando uma dívida que ele mede começou depois da medição', () => {
  const s = structure(), item = (key, over = {}) => ({ obligation_id: id(key), title: 'Dívida líquida / EBITDA', legal_entity_id: E1, contract_id: C1, attention: 'ok', next: { due_on: '2027-03-31' }, metric: 'Dívida líquida / EBITDA', operator: '≤', threshold: '3.0', unit: 'ratio',
    reach: { counts: 'debt', currency: null, entities: null }, last_measurement: { period_end: '2026-09-30', value: '2.1', within_limit: true, headroom: '0.9', waived_until: null }, ...over });
  s.structure = { ...s.structure, status: 'available', operations: [{ facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, currency: 'BRL', outstanding: '2000000.00', began_on: '2026-10-15' }] };
  s.covenants = { status: 'available', counts: { not_measured: 0 }, items: [item(61), item(62, { attention: 'outside_limit' }), item(63, { last_measurement: { ...item(63).last_measurement, period_end: '2026-10-31' } }), item(64, { reach: { counts: 'interest', currency: null, entities: null } })] };
  const rows = build({ structure: s }).items.filter((i) => i.kind === 'covenant'), row = rows.find((i) => i.key === `covenant:${id(61)}`);
  assert.deepEqual(rows.map((i) => i.key).sort(), [`covenant:${id(61)}`, `covenant:${id(62)}`]);
  assert.deepEqual([row.group, row.status.label, row.next, row.when], ['investigate', 'Dívida nova depois da medição', 'Ver covenant', { at: '2027-03-31', label: 'Próximo prazo' }]);
  assert.equal(row.what.replace(/\u00a0/g, ' '), 'O índice medido ficou dentro do limite, com folga de 0,9x. A medição de 30/09/2026 não inclui 1 dívida que começou depois: Giro CDI, R$ 2.000.000,00.');
  assert.equal(row.links[0].label, 'Simular em um cenário');
  // Fora do limite, a dívida nova completa a frase em vez de abrir outra linha.
  assert.match(rows.find((i) => i.key === `covenant:${id(62)}`).what, /não uma conclusão de descumprimento\. A medição de 30\/09\/2026 não inclui 1 dívida/);
});

test('monitor do CDI só é pendência onde o CDI pode mexer na dívida', () => {
  const keys = (monitor, diRows) => build({ briefing: briefing({ monitor }), diRows }).items.map((i) => i.key);
  const paused = { enabled: false, note: null }, gap = { enabled: true, note: 'Falta um feriado.', calendar_gap: 'now' };
  for (const monitor of [paused, gap]) {
    assert.deepEqual(keys(monitor, 0), []);
    // Snapshot não lido não prova que não há CDI.
    for (const diRows of [2, null, undefined]) assert.deepEqual(keys(monitor, diRows), ['monitor']);
  }
});

test('ordem: travado, fora do limite, decisão, prazo, em andamento e dados; a entidade em foco vem antes', () => {
  const q = build({ operations: operations({ act_now: [mission(1, { reason: 'effect_unknown', since: '2026-12-20' })], review_open: [mission(3, { reason: 'review_task_open', since: '2026-12-01' })],
    decide: [mission(4, { legal_entity_id: E2, reason: 'awaiting_decision', since: '2026-01-01' }), mission(5, { reason: 'awaiting_decision', since: '2026-12-22' })] }),
  investigations: [{ id: id(33), objective_kind: 'risk', title: 'Riscos', state: 'paused', updated_at: '2026-12-22' }],
  briefing: briefing({ monitor: { enabled: false, note: null }, facts: [{ id: 'payment_divergence', kind: 'payment_divergence', title: 'Principal pago', value: '1', basis: 'observed', detail: 'x' }] }) });
  assert.deepEqual(q.items.map((i) => i.key.split(':').slice(0, 2).join(':')), [`mission:${id(1)}`, 'fact:payment_divergence', `mission:${id(5)}`, `mission:${id(4)}`, `mission:${id(3)}`, `investigation:${id(33)}`, 'monitor']);
  assert.equal(q.other_entities, 1);
  for (const item of q.items) assert.ok(item.reason && item.status.label && item.what && item.title);
});

test('investigação que virou missão não ocupa a fila de novo; a que falta trabalho diz o passo', () => {
  const inv = (n, progress) => ({ id: id(n), objective_kind: 'risk', title: `Risco ${n}`, state: 'open', updated_at: '2026-12-22', progress });
  const inMission = inv(41, { group: 'mission', title: 'Missão: aguardando aprovação', text: 'x', tone: 'accent', mission: { id: id(4), legal_entity_id: E1, state: 'proposed' } });
  const working = inv(42, { group: 'act', title: 'Há registro novo para usar', text: 'Refaça a análise.', tone: 'warning', mission: null });
  const decide = operations({ decide: [mission(4, { reason: 'awaiting_decision', since: '2026-12-22' })] });
  const q = build({ operations: decide, investigations: [inMission, working, inv(43, null)] });
  assert.deepEqual(q.items.map((i) => i.key.split(':').slice(0, 2).join(':')), [`mission:${id(4)}`, `investigation:${id(42)}`, `investigation:${id(43)}`]);
  assert.deepEqual(q.items[1].status, { label: 'Há registro novo para usar', tone: 'warning' });
  assert.match(q.items[1].what, /Refaça a análise\.$/);
  assert.equal(q.items[2].status.label, 'Em andamento');
  // A fila de missões não foi lida e ninguém mais mostra a missão: a investigação continua à vista.
  assert.ok(build({ operations: null, investigations: [inMission] }).items.some((i) => i.key === `investigation:${id(41)}`));
});

test('investigações que só precisam ser refeitas com o registro novo viram uma linha; a que está parada em outra coisa continua com a dela', () => {
  const inv = (n, over = {}) => ({ id: id(n), objective_kind: 'risk', title: `Risco ${n}`, state: 'open', as_of: '2026-12-20', updated_at: `2026-12-2${n - 40}T10:00:00Z`, progress: { group: 'act', title: 'Há registro novo para usar', text: 'Refaça a análise.', tone: 'accent', mission: null, redo: true }, ...over });
  const keys = (rows) => build({ investigations: rows }).items.map((i) => i.key);
  assert.deepEqual(keys([inv(41)]), [`investigation:${id(41)}`], 'uma só fica com o nome e o passo dela');
  const [group, other, ...rest] = build({ investigations: [inv(41), inv(42), inv(43, { state: 'paused' })] }).items.toSorted((a, b) => b.key.localeCompare(a.key));
  assert.deepEqual([group.key, group.title, group.status.label, group.next, group.href, group.origin, group.when.at, rest], [`investigations:redo:${E1}`, 'Investigações com registro novo', '2 investigações', 'Ver investigações', `/finance/investigations.html?entidade=${E1}`, ['Risco 42', 'Risco 41'], '2026-12-21', []]);
  assert.equal(other.key, `investigation:${id(43)}`);
  assert.deepEqual(build({ investigations: Array.from({ length: 7 }, (_, n) => inv(41 + n)) }).items[0].origin.at(-1), 'Mais 2');
});

test('investigações com o mesmo nome, corte e passo ocupam uma linha, a mais recente, e as outras continuam ao alcance', () => {
  const step = { group: 'act', title: 'Os registros novos ficam fora deste corte', text: 'x', tone: 'warning', mission: null };
  const inv = (n, over = {}) => ({ id: id(n), objective_kind: 'full_review', title: 'Revisão completa', as_of: '2026-12-25', state: 'open', updated_at: `2026-12-25T18:0${n - 50}:00Z`, progress: step, ...over });
  const q = build({ investigations: [inv(51), inv(53), inv(52), inv(54, { as_of: '2026-12-24' }), inv(55, { state: 'paused' }), inv(56, { objective_kind: 'risk' }), inv(57, { progress: { ...step, title: 'Falta o plano' } })] });
  const rows = q.items.filter((i) => i.kind === 'investigation'), first = rows.find((i) => i.key === `investigation:${id(53)}`);
  assert.deepEqual(rows.map((i) => i.key).sort(), [53, 54, 55, 56, 57].map((n) => `investigation:${id(n)}`));
  assert.deepEqual(first.repeats.map((r) => [r.id, r.href]), [52, 51].map((n) => [id(n), `/finance/investigations.html?entidade=${E1}&investigacao=${id(n)}`]));
  assert.ok(rows.filter((i) => i !== first).every((i) => i.repeats.length === 0));
  // Já com outra de corte posterior: some como linha e fica na dela. Se a mais recente já terminou, não há o que pedir.
  const older = (n, newer) => inv(n, { progress: { ...step, group: 'older', title: 'Já há uma mais recente', newer: { id: id(newer) } } });
  const next = build({ investigations: [older(51, 53), older(52, 58), inv(53, { as_of: '2026-12-27', title: 'Revisão completa · corte em 27/12/2026' })] }).items.filter((i) => i.kind === 'investigation');
  assert.deepEqual(next.map((i) => [i.key, i.repeats.map((r) => [r.id, r.earlier])]), [[`investigation:${id(53)}`, [[id(51), true]]]]);
});

test('medição atrasada: o prazo do período seguinte não é sugerido para a tarefa do período vencido', () => {
  const s = structure(), row = (n, attention) => ({ id: id(n), obligation_id: id(n), title: `Cláusula ${n}`, legal_entity_id: E1, contract_id: C1, attention, overdue_periods: 1, next: { due_on: '2027-03-03' } });
  s.covenants = { status: 'available', counts: { not_measured: 1 }, items: [row(61, 'awaiting_data'), row(62, 'not_measured')] };
  assert.deepEqual(build({ structure: s }).items.filter((i) => i.kind === 'covenant').map((i) => [i.key, i.assign[0].due_on]), [[`covenant:${id(61)}`, null], [`covenant:${id(62)}`, '2027-03-03']]);
});

test('dado que falta: cada lacuna leva ao formulário que a completa, e só as ações conhecidas abrem pela URL', async () => {
  const { dataStep } = await import('../../../lib/finance/resolution-queue.mjs');
  const { requestedOperationAction, OPERATION_ACTIONS } = await import('../../../lib/finance/intent-actions.mjs');
  const o = { facility_id: '00000000-0000-4000-8000-0000000000f1', contract_id: '00000000-0000-4000-8000-0000000000c1' };
  for (const gap of ['balance', 'indexer', 'maturity', 'schedule', 'contract', 'chave-nova']) {
    const url = new URL(dataStep(gap, o, 'central').href, 'https://x.example');
    assert.deepEqual(requestedOperationAction(url.search, url.hash)?.facility_id, o.facility_id, gap);
    assert.ok(OPERATION_ACTIONS.includes(url.searchParams.get('acao')), gap);
  }
  assert.match(dataStep('terms', o).href, /contracts\.html\?abrir=termos#contract-/, 'abre já no formulário de termos');
  assert.match(dataStep('conflict', o).href, /contracts\.html\?abrir=contrato#contract-/);
  assert.match(dataStep('terms', o, null, false).href, /abrir=contrato#contract-/, 'quem só consulta não recebe formulário');
  // Sem contrato, os termos dependem de vincular um: o passo vai para a operação, não para um contrato inexistente.
  assert.match(dataStep('terms', { ...o, contract_id: null }).href, /acao=vincular-contrato/);
  assert.equal(dataStep('terms', { ...o, contract_id: null }).verb, 'Vincular contrato');
  assert.equal(requestedOperationAction('?acao=apagar-tudo', `#facility-${o.facility_id}`), null);
  assert.equal(requestedOperationAction('?acao=registrar-saldo', '#facility-x'), null);
});

test('dado que falta: o passo é o da lacuna que resolve, e a consequência não é contada como outra', () => {
  const s = structure(), missing = (reason, more = {}) => ({ facility_id: F2, operation: 'Linha nova', reason, ...more });
  s.structure.coverage = [{ id: 'contract', label: 'Contrato vinculado', total: 3, missing_total: 1, missing: [missing('operação sem contrato vinculado')] },
    { id: 'terms', label: 'Termos', total: 3, missing_total: 1, missing: [missing('operação sem contrato vinculado')] }];
  const read = () => build({ structure: s }).items.filter((i) => i.key === `data:${F2}`).map((i) => [i.status.label, i.gaps, i.next, new URL(i.href, 'https://x.example').searchParams.get('acao')]);
  assert.deepEqual(read(), [['Falta 1 dado', ['Operação sem contrato vinculado.'], 'Vincular contrato', 'vincular-contrato']]);
  // Cronograma que não confere porque o saldo é antigo: abrir o cronograma não resolve nada.
  s.structure.coverage = [{ id: 'schedule', label: 'Cronograma', total: 3, missing_total: 1, missing: [missing('há parcelas vencidas depois do último saldo: atualize o saldo', { fix: 'balance' })] }];
  assert.deepEqual(read(), [['Falta 1 dado', ['Há parcelas vencidas depois do último saldo: atualize o saldo.'], 'Registrar saldo', 'registrar-saldo']]);
  // Cronograma que não existe é registrado, não conferido; a tarefa já aberta com o título de antes continua reconhecida.
  s.structure.coverage[0].missing = [{ facility_id: F1, operation: 'Giro CDI', reason: 'sem cronograma de principal registrado', fix: 'schedule_missing' }];
  const row = build({ structure: s }).items.find((i) => i.key === `data:${F1}`);
  assert.deepEqual([row.next, row.assign.map((a) => a.title)], ['Registrar cronograma', ['Conferir cronograma: Giro CDI']]);
  // Quem só consulta chega ao registro, sem um botão que não abriria nada.
  const read_only = build({ structure: s, viewer: { id: 'v', role: 'viewer' } }).items.find((i) => i.key === `data:${F1}`);
  assert.deepEqual([read_only.next, read_only.href], ['Ver operação', `/finance/portfolio.html#facility-${F1}`]);
});

test('missões paradas seguem a ordem da fila do servidor, não a do prazo', () => {
  const m = (n, reason, until = null) => ({ mission_id: `00000000-0000-4000-8000-0000000000d${n}`, legal_entity_id: E1, objective: `Missão ${n}`, reason, until });
  const { items } = buildResolutionQueue({ entity: E1, briefing: { material_events: [], pending_decisions: [], recent_results: [], in_flight: [], facts: [] },
    operations: { groups: { act_now: [m(1, 'effect_unknown'), m(2, 'approval_expiring', '2026-12-23T12:00:00Z')], decide: [], reevaluate: [], review_open: [] }, gaps: [] } });
  assert.deepEqual(items.filter((i) => i.kind === 'mission').map((i) => i.title), ['Missão 1', 'Missão 2']);
});

test('cenário guardado só pede alguém quando os registros mudaram depois do cálculo', () => {
  const saved = (n) => ({ id: id(n), title: `Plano ${n}`, objective_kind: 'debt_service', state: 'open', as_of: '2026-12-20', updated_at: '2026-12-20T10:00:00Z', progress: { group: 'saved', title: 'Cenário guardado', text: '', tone: 'neutral' } });
  const change = (n, over = {}) => ({ id: id(n), since: '2026-12-20T10:00:00.000Z', reopens: true, unread: [], operations: [], covenants: [], ...over });
  const investigations = [saved(51), saved(52)];
  assert.deepEqual(build({ investigations, savedChanges: [change(51), change(52)] }).items, [], 'registros iguais: nada a fazer');
  const q = build({ investigations, savedChanges: [change(51), change(52, { operations: [{ facility_id: F1, name: 'Giro CDI', lines: ['Saldo de R$ 10,00 para R$ 8,00.'] }], covenants: [{ period_id: null, name: 'Alavancagem', lines: ['Nova medição.'] }] })] });
  assert.equal(q.items.length, 1);
  const [item] = q.items;
  assert.deepEqual([item.kind, item.group, item.status.label, item.next, item.reason], ['scenario', 'investigate', 'Registros mudaram', 'Calcular de novo', 'Trabalho já começado']);
  assert.equal(item.what, '1 operação e 1 covenant mudaram desde este cenário. O resultado pode ou não mudar.');
  assert.deepEqual(item.origin, ['Giro CDI: Saldo de R$ 10,00 para R$ 8,00', 'Alavancagem: Nova medição']);
  assert.equal(item.href, `/finance/economic-impact.html?entidade=${E1}&reabrir=${id(52)}`);
  assert.deepEqual(item.operations, [F1]);
  // Cálculos que não cabem num formulário só: o caminho é a investigação.
  const mixed = build({ investigations: [saved(51)], savedChanges: [change(51, { reopens: false, operations: [{ facility_id: F1, name: 'Giro CDI', lines: ['Spread de 1% para 2%.'] }] })] }).items[0];
  assert.deepEqual([mixed.next, mixed.links], ['Abrir investigação', []]);
  // Vários na mesma situação são um pedido só, que leva à lista deles.
  const moved = { operations: [{ facility_id: F1, name: 'Giro CDI', lines: ['Saldo novo.'] }] };
  const several = build({ investigations, savedChanges: [change(51, { ...moved, since: '2026-12-10T10:00:00.000Z' }), change(52, moved)] }).items;
  assert.deepEqual(several.map((i) => [i.key, i.title, i.status.label, i.next, i.href, i.operations, i.when.at]), [[`scenarios:${E1}`, 'Cenários guardados', 'Registros mudaram', 'Ver cenários', `/finance/economic-impact.html?entidade=${E1}#guardados`, [F1], '2026-12-10T10:00:00.000Z']]);
  assert.deepEqual([several[0].what, several[0].origin.toSorted()], ['2 cenários foram calculados antes de os registros mudarem. O resultado de cada um pode ou não mudar.', ['Plano 51: 1 operação mudou', 'Plano 52: 1 operação mudou']]);
  // Conferência que falhou é dita, sem inventar pendência.
  const failed = build({ investigations, savedChanges: null });
  assert.deepEqual([failed.items.length, failed.unread.length], [0, 1]);
  assert.match(failed.unread[0], /cenários guardados/);
});

test('garantia vencida ou perto de terminar com a dívida em aberto entra na fila; as outras ficam no mapa', () => {
  const g = (n, over) => ({ id: id(n), title: `Garantia ${n}`, facility_ids: [F1], ends_before: [], ends_on: null, attention: 'no_end', ...over });
  const base = structure();
  base.as_of = '2026-12-26';
  base.structure.operations[0].maturity_on = '2027-12-20';
  base.guarantees = { status: 'available', unlinked: 0, items: [
    g(51, { attention: 'expired', ends_on: '2026-11-30' }), g(52, { attention: 'ends_before_debt', ends_on: '2027-03-26', ends_before: [F1] }),
    g(53, { attention: 'ends_before_debt', ends_on: '2027-03-27', ends_before: [F1] }), g(54, { attention: 'dated', ends_on: '2027-01-10' }), g(55)] };
  const q = build({ structure: base });
  assert.deepEqual(q.items.map((i) => [i.title, i.group, i.status.label, i.when.label, i.when.at]), [['Garantia 51', 'act', 'Garantia vencida', 'Venceu em', '2026-11-30'], ['Garantia 52', 'act', 'Termina antes da dívida', 'Vale até', '2027-03-26']]);
  assert.match(q.items[1].what, /Termina em 26\/03\/2027, antes de Giro CDI \(20\/12\/2027\)/);
  assert.deepEqual(q.items[1].assign.map((o) => [o.contract_id, o.title, o.due_on]), [[C1, 'Conferir garantia: Garantia 52', '2027-03-26']]);
  assert.deepEqual(q.items[1].operations, [F1]);
  assert.doesNotMatch(JSON.stringify(q.items.map((i) => i.what)), /suficien|descobert/);
  // Falha de leitura é dita; corte passado não é falha.
  assert.deepEqual(build({ structure: { ...base, guarantees: { status: 'unavailable', reason: 'source_unavailable' } } }).unread, ['As garantias não puderam ser lidas agora.']);
  assert.deepEqual(build({ structure: { ...base, guarantees: { status: 'unavailable', reason: 'historical_cutoff_not_provable' } } }).unread, []);
});

test('operação que termina completa a renovação que já está na fila; sem ela, tem linha própria com o próximo passo de quem lê', () => {
  const ending = (over = {}) => ({ facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, contract_id: C1, currency: 'BRL', maturity_on: '2027-01-15', days: 19, outstanding: '4200000.00', balance_state: 'known', used: null, last_principal: '4200000.00', limit: null, state: 'none', request: null, ...over });
  const at = (...items) => ({ ...structure(), endings: { status: 'available', items } });
  const renewal = { key: `renewal:${C1}`, kind: 'renewal', group: 'decide', rank: 'late', entity_id: E1, title: 'Contrato com Banco Alfa', status: { label: 'Aviso prévio vencido', tone: 'danger' }, what: 'Falta decidir.', href: '/x', next: 'Decidir renovação' };
  const joined = build({ structure: at(ending()), work: { items: [renewal], unread: [] }, manage: true });
  assert.deepEqual(joined.items.map((i) => i.key), [`renewal:${C1}`], 'um problema, uma linha');
  assert.match(joined.items[0].what, /^Falta decidir\. Giro CDI: o saldo inteiro, R\$\s4\.200\.000,00, vence em 15\/01\/2027\. Nenhuma solicitação registrada a partir do contrato\.$/);
  assert.deepEqual([joined.items[0].operations, joined.items[0].next], [[F1], 'Decidir renovação']);

  const [own] = build({ structure: at(ending()), manage: true }).items;
  assert.deepEqual([own.key, own.group, own.status.label, own.when.at, own.next, own.href], [`ending:${F1}`, 'decide', 'Termina sem substituição registrada', '2027-01-15', 'Preparar solicitação', `/finance/new-rfq.html?refinance=${F1}`]);
  assert.deepEqual(own.links.map((l) => l.label), ['Ver contrato', 'Ver no plano de caixa']);
  assert.equal(build({ structure: at(ending()) }).items[0].next, 'Ver contrato', 'quem não cria solicitação recebe um passo que consegue dar');
  const [going] = build({ structure: at(ending({ state: 'request', request: { id: id(71), title: 'Capital de giro', status: 'comparing' } })), manage: true }).items;
  assert.deepEqual([going.group, going.next, going.href, going.status.tone], ['act', 'Ver solicitação', `/finance/rfq.html?id=${id(71)}`, 'info']);
  const [draft] = build({ structure: at(ending({ state: 'request', request: { id: id(71), title: 'Capital de giro', status: 'draft' } })), manage: true }).items;
  assert.deepEqual([draft.status, draft.next], [{ label: 'Solicitação em rascunho', tone: 'warning' }, 'Ver solicitação'], 'rascunho não conta como substituição em andamento');
  // Em coleta, mas com prazo de resposta que não deixa dia para contratar antes do vencimento: continua pedindo alguém.
  const [late] = build({ structure: at(ending({ state: 'request', request: { id: id(71), title: 'Capital de giro', status: 'collecting', response: { state: 'late', days: 5, deadline: '2027-01-20' } } })), manage: true }).items;
  assert.deepEqual([late.group, late.rank, late.status, late.next], ['act', 'due', { label: 'Prazo de resposta não cabe antes do vencimento', tone: 'warning' }, 'Rever prazo de resposta']);
  assert.match(late.what, /O prazo de resposta, 20\/01\/2027, é 5 dias depois do vencimento\.$/);
  // Propostas na mesa: o passo é compará-las. Se nenhuma fica pronta a tempo, a linha deixa de contar como em andamento.
  const offers = (over) => ({ received: 1, reviewing: 0, unknown: 0, choice: null, late: [], ...over }), late1 = [{ provider: 'Meridian', days: 30, available_on: '2027-01-26' }];
  const table = (request, manage = true) => { const [i] = build({ structure: at(ending({ state: 'request', request: { id: id(71), title: 'Capital de giro', status: 'comparing', ...request } })), manage }).items; return [i.rank, i.status.label, i.status.tone, i.next, i.href.split('?')[1]]; };
  assert.deepEqual(table({ offers: offers() }), ['open', 'Substituição em andamento', 'info', 'Ver propostas', `id=${id(71)}#comparacao`]);
  assert.deepEqual(table({ offers: offers({ late: late1 }) }), ['due', 'Nenhuma proposta fica pronta antes do vencimento', 'warning', 'Ver propostas', `id=${id(71)}#comparacao`]);
  // Todas vencidas: só a instituição diz se ainda valem, e o passo é abrir a comparação, onde se pergunta a ela.
  assert.deepEqual(table({ offers: offers({ expired: 1, standing: 0 }) }), ['due', 'Validade da proposta venceu', 'warning', 'Ver propostas', `id=${id(71)}#comparacao`]);
  assert.deepEqual(table({ status: 'collecting', response: { state: 'passed', days: null, deadline: '2026-12-20' }, offers: offers({ received: 0 }) }), ['due', 'Sem proposta para avaliar', 'warning', 'Rever prazo de resposta', `id=${id(71)}`]);
  assert.equal(table({ status: 'collecting', response: { state: 'passed', days: null, deadline: '2026-12-20' }, offers: offers({ received: 0 }) }, false)[3], 'Ver solicitação');
  assert.deepEqual(table({ status: 'decided', offers: offers({ late: late1, choice: { provider: 'Meridian', available_on: '2027-01-26', late: true } }) }), ['due', 'Escolhida só fica pronta depois do vencimento', 'warning', 'Ver solicitação', `id=${id(71)}`]);
  // Na linha da renovação em curso, o passo passa a ser a solicitação; prazo que cabe só acrescenta o caminho até ela.
  const going2 = { ...renewal, group: 'act', rank: 'open', status: { label: 'Renovação em andamento', tone: 'info' }, record: { ref: 'contrato:1' }, next: 'Acompanhar renovação' };
  const merged = (response, base = going2, manage = true) => build({ structure: at(ending({ state: 'request', request: { id: id(71), title: 'Capital de giro', status: 'collecting', response } })), work: { items: [base], unread: [] }, manage }).items;
  const [tight, ...rest] = merged({ state: 'late', days: 5, deadline: '2027-01-20' });
  assert.deepEqual([tight.key, tight.rank, tight.reason, tight.status.label, tight.next, tight.href, tight.record, tight.links.map((l) => l.label), rest], [`renewal:${C1}`, 'due', late.reason, 'Prazo de resposta não cabe antes do vencimento', 'Rever prazo de resposta', `/finance/rfq.html?id=${id(71)}`, null, ['Ver contrato'], []]);
  assert.equal(merged({ state: 'late', days: 5, deadline: '2027-01-20' }, going2, false)[0].next, 'Ver solicitação');
  const [fits] = merged({ state: 'before', days: 10, deadline: '2027-01-05' });
  assert.deepEqual([fits.status.label, fits.next, fits.links.map((l) => l.label)], ['Renovação em andamento', 'Acompanhar renovação', ['Ver solicitação']]);
  // Aviso prévio vencido continua sendo o mais grave da linha.
  const [overdue] = merged({ state: 'late', days: 5, deadline: '2027-01-20' }, renewal);
  assert.deepEqual([overdue.status, overdue.next, overdue.href, overdue.links.map((l) => l.label)], [renewal.status, 'Rever prazo de resposta', `/finance/rfq.html?id=${id(71)}`, ['Ver contrato']], 'e o passo é o que ainda pode ser feito');
  const [loose] = build({ structure: at(ending({ contract_id: null, state: 'no_contract' })), manage: true }).items;
  assert.deepEqual([loose.group, loose.next, loose.assign], ['data', 'Vincular contrato', []]);

  // Já contratada ou quitada não pede ninguém; leitura que falhou é dita.
  assert.deepEqual(build({ structure: at(ending({ state: 'request', request: { id: id(71), title: 'X', status: 'contracted' } }), ending({ facility_id: F2, outstanding: '0.00', last_principal: null })) }).items, []);
  assert.match(build({ structure: { ...structure(), endings: { status: 'unavailable' } } }).unread.join(' '), /operações terminam em 90 dias\. Isso não indica que nenhuma termine/);
});

test('duas operações que parecem a mesma dívida: uma linha, antes das lacunas e da quitação, com o valor em dúvida', () => {
  const coverage = [{ id: 'balance', label: 'Saldo', total: 2, missing_total: 1, missing: [{ facility_id: F2, operation: 'Giro CDI', reason: 'saldo antigo' }] }];
  const twins = (over = {}, more = {}) => ({ ...structure({ coverage, operations: [{ facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, contract_id: C1, currency: 'BRL', outstanding: '100.00' },
    { facility_id: F2, operation: 'Giro CDI', legal_entity_id: E1, contract_id: null, currency: 'BRL', outstanding: '100.00', ...over }], repeated: [{ facility_id: F2, first: { facility_id: F1, operation: 'Giro CDI' } }] }), ...more });
  const items = build({ structure: twins() }).items;
  assert.deepEqual(items.map((i) => i.key), [`repeated:${F2}`], 'completar os dados do registro que pode sair não vira outra linha');
  const [own] = items;
  assert.deepEqual([own.group, own.status, own.next, own.href, own.operations], ['data', { label: 'Parece repetida', tone: 'warning' }, 'Comparar registros', `/finance/portfolio.html?acao=comparar-operacao&de=central#facility-${F2}`, [F2, F1]]);
  assert.match(own.what, /^Dois registros têm a mesma instituição, moeda e valor\. Se for a mesma dívida, R\$\s100,00 contam duas vezes no total\.$/);
  // Sem saldo nada está em dobro ainda; com nomes diferentes, os dois são ditos.
  assert.match(build({ structure: twins({ outstanding: null, operation: 'Giro BB' }) }).items[0].what, /^“Giro BB” e “Giro CDI” têm .* ela vai contar duas vezes quando tiver saldo\.$/);
  // Quem só consulta chega à operação. Num corte passado a leitura não afirma nada.
  const [reader] = build({ structure: twins(), viewer: { id: id(90), role: 'viewer' } }).items;
  assert.deepEqual([reader.next, reader.href], ['Ver operação', `/finance/portfolio.html#facility-${F2}`]);
  assert.deepEqual(build({ structure: structure({ repeated: null }) }).items, []);
});

test('dívida vencida ou já substituída que continua ativa: uma linha, com a quitação como passo e as lacunas junto', () => {
  const row = (over = {}) => ({ facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, contract_id: C1, currency: 'BRL', reason: 'replaced', since: '2027-01-14', matured: false, maturity_on: '2027-02-15', successor: { facility_id: F2, operation: 'Prefixado', starts_on: '2027-01-14' }, shared: false, request: null, outstanding: '100.00', balance_as_of: '2027-01-05', balance_state: 'known', ...over });
  const ending = { facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, contract_id: C1, currency: 'BRL', maturity_on: '2027-02-15', days: 30, outstanding: '100.00', balance_state: 'known', used: null, last_principal: '100.00', limit: null, state: 'none', request: null };
  const at = (items, more = {}) => ({ ...structure(more), leftovers: { status: 'available', items }, endings: { status: 'available', items: [ending] } });
  const coverage = [{ id: 'balance', label: 'Saldo', total: 2, missing_total: 1, missing: [{ facility_id: F1, operation: 'Giro CDI', reason: 'saldo antigo' }] }];
  const items = build({ structure: at([row()], { coverage }), manage: true }).items;
  assert.deepEqual(items.map((i) => i.key), [`leftover:${F1}`], 'o fim da operação e a lacuna dela não viram outras linhas');
  const [own] = items;
  assert.deepEqual([own.group, own.status, own.next, own.href, own.when, own.operations], ['act', { label: 'Substituída e ainda ativa', tone: 'warning' }, 'Registrar quitação', `/finance/portfolio.html?acao=encerrar-operacao&de=central#facility-${F1}`, { at: '2027-01-14', label: 'Substituta começou em' }, [F1]]);
  assert.match(own.what, /^Prefixado começou em 14\/01\/2027 no lugar dela, e esta operação continua ativa, com R\$\s100,00 de saldo em 05\/01\/2027\. Se foi quitada, registre a quitação; se foi só em parte, registre o saldo que ficou\.$/);
  assert.deepEqual([own.origin, own.gaps], [['Até lá, ela continua somando na dívida, no calendário e nos cenários'], ['Saldo antigo.']]);
  assert.deepEqual(own.links, [{ label: 'Registrar o saldo que ficou', href: `/finance/portfolio.html?acao=registrar-saldo&de=central#facility-${F1}` }, { label: 'Ver a substituta', href: `/finance/portfolio.html#facility-${F2}` }]);
  // Quem não registra na carteira recebe um passo que consegue dar.
  const [reader] = build({ structure: at([row()]), viewer: { id: id(90), role: 'viewer' } }).items;
  assert.deepEqual([reader.next, reader.href, reader.links.map((l) => l.label)], ['Ver operação', `/finance/portfolio.html#facility-${F1}`, ['Ver a substituta']]);
  const [late] = build({ structure: at([row({ reason: 'matured', since: '2026-12-01', maturity_on: '2026-12-01', successor: null, contract_id: null })]) }).items;
  assert.deepEqual([late.status.label, late.when.label, late.reason, late.assign, late.links[0].label], ['Vencida e ainda ativa', 'Venceu em', 'Prazo vencido', [], 'Corrigir o vencimento']);
  assert.match(build({ structure: { ...structure(), leftovers: { status: 'unavailable' } } }).unread.join(' '), /Não foi possível verificar se há dívida vencida ou já substituída que continua ativa/);
  // O contrato da mesma dívida que também terminou: o passo dele vem depois deste, e a linha é uma só.
  const contract = (swap, over = {}) => ({ key: `renewal:${C1}`, kind: 'renewal', swap, entity_id: E1, title: 'Giro CDI', group: 'data', rank: 'late', status: { label: 'Vigência encerrada', tone: 'warning' }, what: 'x', when: { at: '2027-01-15', label: 'Terminou em' }, who: 'Helena Duarte', next: 'Atualizar contrato', href: '/finance/contracts.html#x', links: [], ...over });
  const joined = (swap, over) => build({ structure: at([row(over)]), manage: true, work: { items: [contract(swap)], unread: [] } }).items;
  const [both, ...others] = joined('expired');
  assert.deepEqual([both.key, others.length, both.who, both.links.at(-1)], [`leftover:${F1}`, 0, 'Helena Duarte', { label: 'Atualizar contrato', href: '/finance/contracts.html#x' }]);
  assert.match(both.what, /registre o saldo que ficou\. O contrato dela terminou em 15\/01\/2027 e continua aberto no registro: encerre-o depois da quitação\.$/);
  assert.match(joined('ended', { reason: 'matured', since: '2027-01-15', maturity_on: '2027-01-15', successor: null })[0].what, /encerre-o depois da quitação, ou registre nele a prorrogação\.$/);
  // Contrato ainda dentro da vigência: a linha da dívida não fala dele. O de outra dívida continua com a própria linha.
  assert.doesNotMatch(joined('close')[0].what, /O contrato dela/);
  assert.deepEqual(joined('expired', { contract_id: null }).map((i) => i.key), [`leftover:${F1}`, `renewal:${C1}`]);
});

test('covenants sem medição: a linha de resumo conta só os que ainda não têm linha própria', () => {
  const s = structure(), row = (n, attention, more = {}) => ({ id: id(n), obligation_id: id(n), title: `Cláusula ${n}`, legal_entity_id: E1, contract_id: C1, attention, overdue_periods: 0, next: null, last_measurement: null, ...more });
  const summary = (not_measured, items, work) => build({ structure: { ...s, covenants: { status: 'available', counts: { not_measured }, items } }, work }).items.find((i) => i.key === 'covenants:not-measured');
  assert.equal(summary(2, [row(61, 'awaiting_data'), row(62, 'not_measured')]), undefined, 'atrasado e nunca medido já tem a linha dele');
  assert.equal(summary(3, [row(61, 'awaiting_data'), row(62, 'not_measured')]).status.label, '1 sem medição');
  // Prazo próximo entra pelo acompanhamento de covenants; sem ele, a contagem continua dizendo que falta medir.
  const clause = { key: `clause:${id(63)}`, kind: 'clause', obligation_id: id(63), entity_id: E1, title: 'Cláusula 63', group: 'data', rank: 'due', status: { label: 'Falta a medição', tone: 'warning' }, what: 'x' };
  assert.equal(summary(1, [row(63, 'due_soon')], { items: [clause], unread: [] }), undefined);
  assert.match(summary(1, [row(63, 'due_soon')]).what, /^1 covenant sem medição registrada\./);
});

test('principal a vencer diz quanto dele é o fim de uma operação, e a tarefa criada por um lado vale no outro', () => {
  const by_currency = [{ currency: 'BRL', ladder: { buckets: [{ key: 'd90', entries: [{ facility_id: F1, operation: 'Giro CDI', due_on: '2027-01-15', amount: '4200000.00' }] }] } }];
  const facts = [{ id: 'maturity:BRL', kind: 'maturity', title: 'Principal a vencer em 3 meses (BRL)', value: 'R$ 4.475.308,35', basis: 'declared', detail: 'Só principal, sem juros.' }];
  const endings = { status: 'available', items: [{ facility_id: F1, operation: 'Giro CDI', legal_entity_id: E1, contract_id: C1, currency: 'BRL', maturity_on: '2027-01-15', outstanding: '4200000.00', balance_state: 'known', last_principal: '4200000.00', limit: null, state: 'none', request: null }] };
  const q = build({ briefing: briefing({ facts }), structure: { ...structure({ by_currency }), endings } });
  const fact = q.items.find((i) => i.kind === 'fact'), own = q.items.find((i) => i.kind === 'ending');
  assert.match(fact.what, /^Só principal, sem juros\. Inclui o fim de Giro CDI, R\$\s4\.200\.000,00 em 15\/01\/2027\.$/);
  assert.equal(fact.assign[0].title, own.assign[0].title);
});
