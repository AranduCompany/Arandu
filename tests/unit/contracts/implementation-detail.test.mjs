import test from 'node:test';
import assert from 'node:assert/strict';
import { presentImplementationDetail } from '../../../lib/finance/implementation-presenter.mjs';

const plan = { id: 'p', contract_id: 'c', title: 'Implantação', status: 'in_progress', starts_on: '2026-10-01', target_go_live: '2026-12-01', owner_id: 'u', version: 1 };
const kinds = ['credentials', 'integration', 'go_live'];
const milestones = (...states) => states.map((status, i) => ({ id: `m${i}`, kind: kinds[i], position: i + 1, status, due_on: '2026-11-20', owner_id: 'u', version: 1, ...(status === 'blocked' ? { blocker: 'Sem terminais' } : {}) }));
const dependencies = [{ milestone_id: 'm1', depends_on_id: 'm0' }, { milestone_id: 'm2', depends_on_id: 'm1' }];
const issue = { id: 'i', title: 'Remessa atrasada', status: 'open', due_on: '2026-11-10' };
const detail = (extra = {}) => presentImplementationDetail({ plan, milestones: milestones('completed', 'planned', 'planned'), dependencies, issues: [], acceptances: [], members: [{ user_id: 'u', role: 'admin', display_name: 'Rafael' }], today: '2026-11-15', ...extra });
const section = (d, title) => d.sections.find((s) => s.title === title);

test('próximo passo: impedimento, depois marco bloqueado, depois o marco livre, depois o aceite', () => {
  assert.deepEqual(detail().lines, ['Próximo passo: concluir Integração, com a evidência.']);
  assert.deepEqual(detail({ milestones: milestones('completed', 'blocked', 'planned') }).lines, ['Próximo passo: destravar Integração.']);
  assert.deepEqual(detail({ milestones: milestones('completed', 'blocked', 'planned'), issues: [issue] }).lines, ['Próximo passo: resolver o impedimento “Remessa atrasada”.']);
  assert.deepEqual(detail({ plan: { ...plan, status: 'ready_for_acceptance' }, milestones: milestones('completed', 'completed', 'completed') }).lines, ['Próximo passo: registrar o aceite, com a evidência da entrada em operação.']);
  // Plano encerrado não pede nada.
  for (const status of ['accepted', 'cancelled']) assert.deepEqual(detail({ plan: { ...plan, status } }).lines, []);
});

test('cada marco aberto tem a própria ação e diz o que espera; o rodapé fica com o que é do plano', () => {
  const d = detail();
  const rows = section(d, 'Marcos').items;
  const waits = (row) => row.details.filter((text) => text.startsWith('Espera'));
  assert.deepEqual(rows.map(waits), [[], [], ['Espera a conclusão de Integração']]);
  const ids = new Set(d.sections.flatMap((s) => s.items).map((row) => row.id));
  const own = d.actions.filter((a) => a.item);
  assert.deepEqual(own.map((a) => a.fixed.milestone_id), ['m1', 'm2']);
  // Ação ligada a um item que a tela não mostra sumiria do painel.
  assert.ok(own.every((a) => ids.has(a.item)));
  assert.deepEqual(d.actions.filter((a) => !a.item).map((a) => a.label), ['Registrar impedimento', 'Cancelar plano']);
});

test('impedimento aberto vem antes dos marcos e marco vencido aparece como atrasado', () => {
  assert.deepEqual(detail().sections.map((s) => s.title), ['Marcos', 'Impedimentos', 'Aceite']);
  assert.deepEqual(detail({ issues: [issue] }).sections.map((s) => s.title), ['Impedimentos', 'Marcos', 'Aceite']);
  const late = section(detail({ today: '2026-11-25' }), 'Marcos').items.map((row) => row.tag.text);
  assert.deepEqual(late, ['Concluído com evidência', 'Atrasado', 'Atrasado']);
});
