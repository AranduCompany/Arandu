import test from 'node:test';
import assert from 'node:assert/strict';
import { eventDispositions } from '../../../lib/api/domains/finance-economic-agent.mjs';

const ORG = '00000000-0000-4000-8000-000000000001';
const ENT = '00000000-0000-4000-8000-000000000002';
const EV = (n) => `00000000-0000-4000-8000-0000000000e${n}`;
const MISSION = '00000000-0000-4000-8000-0000000000a1';
const events = [{ id: EV(1) }, { id: EV(2) }, { id: EV(3) }];

const missionRow = { id: MISSION, legal_entity_id: ENT, state: 'proposed', objective: 'Revisar o serviço da dívida', origin: {}, origin_kind: 'policy' };

// Leitor injetado: responde por tabela e registra as consultas, para provar o escopo (organização e entidade) de cada leitura.
function reader({ intake, missions }) {
  const calls = [];
  const read = async (_token, resource) => {
    calls.push(resource);
    const answer = resource.startsWith('fin_economic_mission_intake?') ? intake : missions;
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { read, calls };
}

test('registro gravado, evento ainda sem registro e missão ligada: cada evento recebe só o que foi gravado', async () => {
  const { read, calls } = reader({
    intake: [{ event_id: EV(1), outcome: 'proposed', mission_id: MISSION, attempts: 1, processed_at: '2026-12-16T12:00:00Z', next_attempt_at: null },
      { event_id: EV(2), outcome: 'skipped_not_authorized', mission_id: null, attempts: 1, processed_at: '2026-12-16T12:00:00Z', next_attempt_at: null }],
    missions: [missionRow]
  });
  const map = await eventDispositions('jwt', ORG, ENT, events, read);
  const proposed = map.get(EV(1));
  assert.equal(proposed.outcome, 'proposed');
  assert.equal(proposed.mission.mission_id, MISSION);
  assert.equal(proposed.mission.state, 'proposed');
  assert.equal(proposed.mission.state_label, 'Aguardando aprovação');
  assert.equal(proposed.mission.legal_entity_id, ENT);
  const notAuthorized = map.get(EV(2));
  assert.equal(notAuthorized.outcome, 'skipped_not_authorized');
  assert.equal(notAuthorized.mission, null, 'sem missão gravada, nada é ligado por coincidência');
  const pending = map.get(EV(3));
  assert.equal(pending.status, 'pending');
  assert.equal(pending.mission, null);
  // Escopo: toda leitura filtra organização e (no registro) entidade; os eventos entram como lista de UUIDs validados.
  assert.equal(calls.length, 2);
  assert.match(calls[0], new RegExp(`organization_id=eq\\.${ORG}&legal_entity_id=eq\\.${ENT}&event_id=in\\.\\(${EV(1)},${EV(2)},${EV(3)}\\)`));
  assert.match(calls[1], new RegExp(`organization_id=eq\\.${ORG}&id=in\\.\\(${MISSION}\\)`));
});

test('falha ao ler o registro vira "não consultado" para todos os eventos, nunca "sem proposta"', async () => {
  for (const intake of [new Error('PostgREST fora'), { not: 'array' }]) {
    const { read } = reader({ intake, missions: [] });
    const map = await eventDispositions('jwt', ORG, ENT, events, read);
    assert.equal(map.size, 3);
    for (const d of map.values()) { assert.equal(d.status, 'unavailable'); assert.equal(d.outcome, null); assert.equal(d.mission, null); }
  }
});

test('missão ligada que não pôde ser lida mantém a ligação e declara o estado não consultado', async () => {
  const failed = await eventDispositions('jwt', ORG, ENT, [events[0]], reader({
    intake: [{ event_id: EV(1), outcome: 'duplicate', mission_id: MISSION, attempts: 1 }], missions: new Error('PostgREST fora') }).read);
  const a = failed.get(EV(1));
  assert.equal(a.outcome, 'duplicate');
  assert.equal(a.mission.mission_id, MISSION);
  assert.equal(a.mission.state, null);
  assert.equal(a.mission.objective, null);
  assert.equal(a.mission.state_label, 'Estado não consultado');
  // Leitura ok, mas a missão não aparece (fora do acesso de quem lê): não se mostra estado nem título.
  const hidden = await eventDispositions('jwt', ORG, ENT, [events[0]], reader({
    intake: [{ event_id: EV(1), outcome: 'duplicate', mission_id: MISSION, attempts: 1 }], missions: [] }).read);
  assert.equal(hidden.get(EV(1)).mission.state, null);
  assert.equal(hidden.get(EV(1)).mission.state_label, 'Missão fora do seu acesso');
});

test('identificadores que não são UUID não chegam à consulta; sem eventos não há leitura', async () => {
  const { read, calls } = reader({ intake: [], missions: [] });
  assert.equal((await eventDispositions('jwt', ORG, ENT, [], read)).size, 0);
  assert.equal(calls.length, 0);
  await eventDispositions('jwt', ORG, ENT, [{ id: EV(1) }, { id: "x') or (1=1" }], read);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0], /1=1/);
  assert.match(calls[0], new RegExp(`event_id=in\\.\\(${EV(1)}\\)`));
});

test('falhas e adiamentos mantêm tentativas e próxima tentativa do registro', async () => {
  const { read } = reader({ intake: [
    { event_id: EV(1), outcome: 'failed', mission_id: null, attempts: 2, processed_at: '2026-12-16T12:00:00Z', next_attempt_at: '2026-12-16T12:10:00Z' },
    { event_id: EV(2), outcome: 'dead', mission_id: null, attempts: 5, processed_at: '2026-12-16T12:00:00Z', next_attempt_at: null }], missions: [] });
  const map = await eventDispositions('jwt', ORG, ENT, events, read);
  assert.equal(map.get(EV(1)).attempts, 2);
  assert.equal(map.get(EV(1)).next_attempt_at, '2026-12-16T12:10:00Z');
  assert.equal(map.get(EV(2)).attempts, 5);
  assert.equal(map.get(EV(2)).next_attempt_at, null);
});
