import test from 'node:test';
import assert from 'node:assert/strict';
import { taskSource } from '../../../lib/finance/task-source.mjs';
import { buildResolutionQueue } from '../../../lib/finance/resolution-queue.mjs';
import { investigationTrail } from '../../../lib/finance/resolution-trail.mjs';

// Quem só lê recebe o caminho de leitura, não uma ação que o servidor recusa. Papéis: os que o banco aceita em cada registro.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const E1 = id(1);

test('tarefa: o nome do caminho é o que o papel pode fazer no registro, e o endereço é o mesmo', () => {
  const label = (kind, role, more = {}) => taskSource({ status: 'open', source: { kind, id: id(2), ...more } }, role).label;
  const table = {
    implementation: ['Registrar o marco', 'Registrar o marco', 'Ver o marco', 'Ver o marco'],
    covenant: ['Registrar a medição', 'Registrar a medição', 'Ver a medição', 'Ver a medição'],
    // Fechar o período e decidir a renovação são de quem gere.
    performance: ['Revisar o período', 'Ver o período', 'Ver o período', 'Ver o período'],
    renewal: ['Decidir a renovação', 'Ver o contrato', 'Ver o contrato', 'Ver o contrato'],
    extraction: ['Revisar os fatos', 'Revisar os fatos', 'Ver os fatos', 'Ver os fatos']
  };
  for (const [kind, expected] of Object.entries(table)) assert.deepEqual(['finance_manager', 'analyst', 'approver', 'viewer'].map((role) => label(kind, role)), expected, kind);
  assert.equal(label('covenant', 'viewer', { delivery: true }), 'Ver a entrega');
  const task = { status: 'open', source: { kind: 'renewal', id: id(3) } };
  assert.equal(taskSource(task, 'viewer').href, taskSource(task, 'admin').href);
});

const facts = [{ id: 'm', kind: 'maturity', title: 'Vencimentos em 90 dias', value: 'R$ 10,00', basis: 'declared', detail: 'x' }, { id: 'd', kind: 'payment_divergence', title: 'Pagamentos diferentes', value: '1', basis: 'observed', detail: 'x', counts: { confirmed: 1 } }];
const event = { id: id(9), happened_at: '2026-12-20T10:00:00Z', investigation: { status: 'none', label: 'Sem investigação', tone: 'neutral' } };
const queue = (role, over = {}) => buildResolutionQueue({ entity: E1, briefing: { monitor: { enabled: true, note: null }, material_events: [event], pending_decisions: [], in_flight: [], recent_results: [], facts, ...over },
  operations: { gaps: [], groups: {} }, structure: { structure: { status: 'available', operations: [], coverage: [], by_currency: [] }, covenants: { status: 'available', items: [], counts: {} } }, investigations: [], tasks: [], viewer: { id: id(8), role } });
const steps = (q) => Object.fromEntries(q.items.map((i) => [i.key.split(':')[0] === 'event' ? 'event' : i.fact.kind, [i.next, i.action ?? null, i.href]]));

test('Central: quem não abre investigação recebe a leitura do mesmo assunto', () => {
  const manager = steps(queue('finance_manager')), reader = steps(queue('viewer'));
  assert.deepEqual([manager.event.slice(0, 2), manager.maturity.slice(0, 2)], [['Abrir investigação', 'start-event'], ['Investigar', 'investigate-fact']]);
  assert.deepEqual(reader.event, ['Ver exposição ao CDI', null, `/finance/twin.html?entidade=${E1}#cdi`]);
  assert.deepEqual(reader.maturity, ['Ver vencimentos', null, `/finance/twin.html?entidade=${E1}#vencimentos`]);
  assert.deepEqual(reader.payment_divergence, ['Ver cronograma pago', null, `/finance/spend.html?entidade=${E1}#cronograma`]);
  // O que está na fila é o mesmo para os dois: muda só o que cada um pode fazer.
  assert.deepEqual(queue('viewer').items.map((i) => [i.key, i.group, i.title]), queue('finance_manager').items.map((i) => [i.key, i.group, i.title]));
  // O caminho principal não se repete como link de apoio.
  for (const item of queue('viewer').items) assert.ok(!(item.links ?? []).some((link) => link.href === item.href), item.key);
});

test('investigação: quem só lê sabe de quem é o próximo passo, sem instrução que não pode seguir', () => {
  const info = { id: 'i', title: 'Giro', state: 'open', as_of: '2026-12-20', premises_version: 1, objective_kind: 'refinancing' };
  const look = (role, more = {}) => investigationTrail({ investigation: info, viewer: { id: 'v', role }, ...more }).headline;
  const input = { next: { planned: true, plan_stale: false, steps: [{ tool: 'compare_cdi_scenarios', ready: true, status: 'needs_input', needs_input: true, outcome: 'pending' }], sufficiency: { executable: 1, with_result: 0, partial: 0 } } };
  assert.deepEqual([look('analyst', input).title, look('analyst', input).action], ['Faltam valores seus', 'input']);
  assert.deepEqual([look('viewer', input).title, look('viewer', input).action], ['Faltam valores', null]);
  assert.match(look('viewer').text, /cabe a quem analisa, gerencia ou administra/);
  assert.equal(look('viewer').title, look('analyst').title, 'a situação é a mesma; muda de quem é o passo');
  // O que falta nos registros é leitura: a lista continua a um toque para quem só lê.
  const partial = { next: { planned: true, plan_stale: false, steps: [{ tool: 'get_debt_service', ready: true, status: 'available', done: true, coverage: 'partial', outcome: 'partial' }], sufficiency: { executable: 1, with_result: 1, partial: 1 } } };
  assert.deepEqual([look('analyst', partial).action, look('viewer', partial).action], ['data', 'data']);
  // Parada por falta de dado: o motivo é informação, e fica.
  const stopped = { next: { planned: true, plan_stale: false, steps: [{ tool: 'get_debt_service', ready: true, status: 'no_coverage', outcome: 'no_coverage', note: 'Nenhum saldo registrado.' }], sufficiency: { executable: 0, with_result: 0, partial: 0, uncovered_in_plan: 1 } } };
  assert.equal(look('analyst', stopped).title, 'Parada por falta de dado');
  assert.match(look('viewer', stopped).text, /Nenhum saldo registrado\..*cabe a quem analisa/);
  // Situação que não pede escrita fica como estava.
  assert.equal(look('viewer', { investigation: { ...info, state: 'cancelled', cancel_reason: 'Duplicada' } }).text, 'Duplicada');
});
