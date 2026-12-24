import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { taskSource, inPlanOrder, groupPlanTasks } from '../../../lib/finance/task-source.mjs';
import { MILESTONE_LABELS } from '../../../lib/finance/implementation.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
const { withTaskSources } = await import('../../../lib/api/domains/finance-tasks.mjs');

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

test('origem é lida na organização, com o acesso de quem pede, e só para tarefa de contrato', async () => {
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: decodeURIComponent(String(url)), authorization: new Headers(init.headers).get('authorization') });
    const body = String(url).includes('fin_implementation_milestones') ? [{ id: id(3), plan_id: id(2), position: 4, task_id: id(10) }]
      : String(url).includes('fin_obligation_periods') ? [{ id: id(4), task_id: id(11) }] : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const rows = [{ id: id(10), related_type: 'contract' }, { id: id(11), related_type: 'contract' }, { id: id(12), related_type: 'contract' }, { id: id(13), related_type: 'rfq' }];
    const out = await withTaskSources('jwt-da-pessoa', ORG, rows);
    assert.deepEqual(out.map((row) => row.source ?? null), [{ kind: 'implementation', id: id(2), item: id(3), position: 4 }, { kind: 'covenant', id: id(4) }, null, null]);
    assert.equal(sent.length, 3);
    for (const request of sent) {
      assert.ok(request.url.includes(`organization_id=eq.${ORG}`));
      assert.equal(request.authorization, 'Bearer jwt-da-pessoa');
      assert.ok(!request.url.includes(id(13)));
    }
    sent.length = 0;
    assert.deepEqual(await withTaskSources('jwt-da-pessoa', ORG, [rows[3]]), [rows[3]]);
    assert.equal(sent.length, 0);
  } finally { globalThis.fetch = original; }
});

test('o marco tem o mesmo nome no plano e na tarefa que o banco cria para ele', () => {
  const sql = readFileSync(new URL('../../../docs/supabase-financial-implementation-task-labels.sql', import.meta.url), 'utf8');
  const stored = Object.fromEntries([...sql.matchAll(/when '([a-z_]+)' then '([^']+)'/g)].map((match) => [match[1], match[2]]));
  // "collateral" e "guarantees" têm o mesmo rótulo no banco; o plano os distingue porque podem aparecer juntos.
  assert.deepEqual({ ...MILESTONE_LABELS, collateral: 'Garantias' }, stored);
});
