import test from 'node:test';
import assert from 'node:assert/strict';
import { missionSignals, sourceCounts, sourceOf, SIGNAL_SOURCES } from '../../../lib/finance/central-signals.mjs';

const ENT = '00000000-0000-4000-8000-0000000000e1';
const mission = (over = {}) => ({ id: '00000000-0000-4000-8000-0000000000f1', legal_entity_id: ENT, state: 'proposed', objective: 'Revisar a dívida indexada ao CDI diante de aumento de 2 p.p.',
  proposed_by: 'u-rafael', proposed_by_job: null, as_of: '2026-12-18', priority: { tier: 'media', materiality_multiple: '4.2' }, ...over });

test('missão proposta vira pendência de decisão para quem pode aprovar e não a propôs', () => {
  const [item] = missionSignals([mission()], { viewer: { id: 'u-juliana', role: 'finance_manager' } });
  assert.equal(item.source, 'economic');
  assert.equal(item.kind, 'Missão');
  assert.equal(item.rank, 0);
  assert.equal(item.title, 'Decidir missão: Revisar a dívida indexada ao CDI diante de aumento de 2 p.p.');
  assert.equal(item.href, `/finance/missions.html?entidade=${ENT}&missao=00000000-0000-4000-8000-0000000000f1`);
  assert.match(item.detail, /Proposta por uma pessoa da equipe · Prioridade média · leitura com corte em 18\/12\/2026\./);
  assert.match(item.detail, /Aprovar autoriza só a tarefa interna do plano; nada é executado fora do Arandu\./);
  assert.equal(sourceOf(item), 'economic');
  assert.deepEqual(sourceCounts([item]), [{ key: 'economic', label: SIGNAL_SOURCES.economic, count: 1 }]);
});

test('segregação: quem propôs, quem só acompanha e missão fora da fila não geram pendência', () => {
  assert.deepEqual(missionSignals([mission()], { viewer: { id: 'u-rafael', role: 'finance_manager' } }), [], 'quem propôs não decide');
  assert.deepEqual(missionSignals([mission()], { viewer: { id: 'u-carlos', role: 'analyst' } }), [], 'analista não aprova');
  assert.deepEqual(missionSignals([mission()], { viewer: { id: 'u-v', role: 'viewer' } }), []);
  assert.deepEqual(missionSignals([mission()], { viewer: null }), []);
  assert.deepEqual(missionSignals([mission({ state: 'approved' })], { viewer: { id: 'u-juliana', role: 'admin' } }), []);
});

test('proposta do sistema é identificada; sem prioridade ou corte, nada é inventado; endereço inválido não vira link', () => {
  const [item] = missionSignals([mission({ proposed_by_job: 'job', priority: null, as_of: null })], { viewer: { id: 'u-juliana', role: 'admin' } });
  assert.match(item.detail, /^Proposta pelo sistema, sob política autorizada\. Aprovar autoriza/);
  assert.deepEqual(missionSignals([mission({ legal_entity_id: 'não-é-uuid' })], { viewer: { id: 'u-juliana', role: 'admin' } }), []);
});
