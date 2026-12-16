// Evento material → investigação: estado mostrado na Central, origem no relatório e data de referência sem look-ahead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { eventInvestigation } from '../../../lib/finance/economic-event-disposition.mjs';
import { originLines, EVENT_ORIGIN_LIMIT } from '../../../lib/finance/economic-investigation-copy.mjs';
import { eventInvestigations, eventReferenceDate } from '../../../lib/api/domains/finance-economic-agent.mjs';

const ORG = '00000000-0000-4000-8000-000000000001';
const ENT = '00000000-0000-4000-8000-000000000002';
const OTHER_ENT = '00000000-0000-4000-8000-000000000003';
const EV1 = '00000000-0000-4000-8000-0000000000e1';
const EV2 = '00000000-0000-4000-8000-0000000000e2';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

test('ativa tem prioridade sobre consolidada; cancelada não conta; leitura que falhou não vira "sem investigação"', () => {
  const rows = [
    { id: 'c', state: 'consolidated', created_at: '2026-12-10T10:00:00Z', title: 'Concluída' },
    { id: 'p', state: 'paused', created_at: '2026-12-01T10:00:00Z', title: 'Interrompida' },
    { id: 'x', state: 'cancelled', created_at: '2026-12-15T10:00:00Z', title: 'Cancelada' }
  ];
  const linked = eventInvestigation(rows);
  assert.equal(linked.status, 'linked');
  assert.equal(linked.investigation.id, 'p');
  assert.equal(linked.label, 'Investigação interrompida');
  assert.equal(eventInvestigation(rows.filter((r) => r.state !== 'paused')).investigation.id, 'c');
  const none = eventInvestigation([{ id: 'x', state: 'cancelled' }]);
  assert.equal(none.status, 'none');
  assert.match(none.text, /não significa sem risco/);
  const failed = eventInvestigation(null, { available: false });
  assert.equal(failed.status, 'unavailable');
  assert.match(failed.text, /não indica que não haja/);
  assert.equal(eventInvestigation(undefined).status, 'unavailable', 'resposta inválida é "não consultada"');
  for (const value of [linked, none, failed]) assert.doesNotMatch(`${value.label} ${value.text}`, /open|paused|consolidated|cancelled|undefined|null/);
});

test('leitor do briefing: filtra organização, entidade e eventos; falha de leitura é "não consultada" por evento', async () => {
  let path = null;
  const read = async (_token, p) => { path = p; return [
    { id: 'i1', legal_entity_id: ENT, state: 'open', title: 'Evento', created_at: '2026-12-01', origin_event_id: EV1 },
    // Linha de outra entidade (não deveria vir do banco): nunca é associada ao evento desta entidade.
    { id: 'i2', legal_entity_id: OTHER_ENT, state: 'open', title: 'Outra', created_at: '2026-12-02', origin_event_id: EV2 }
  ]; };
  const map = await eventInvestigations('t', ORG, ENT, [{ id: EV1 }, { id: EV2 }, { id: 'não-uuid' }], read);
  assert.match(path, new RegExp(`organization_id=eq.${ORG}&legal_entity_id=eq.${ENT}&origin_event_id=in.\\(${EV1},${EV2}\\)`));
  assert.equal(map.get(EV1).investigation.id, 'i1');
  assert.equal(map.get(EV2).status, 'none');
  const broken = await eventInvestigations('t', ORG, ENT, [{ id: EV1 }], async () => { throw new Error('PGRST'); });
  assert.equal(broken.get(EV1).status, 'unavailable');
  assert.equal((await eventInvestigations('t', ORG, ENT, [{ id: EV1 }], async () => ({ rows: [] }))).get(EV1).status, 'unavailable');
  assert.equal((await eventInvestigations('t', ORG, ENT, [], read)).size, 0);
});

test('origem no relatório: só o que o evento registrou, sem UUID nem data ISO, e com a ressalva de impacto', () => {
  const investigation = { origin_event_id: EV1, origin: { kind: 'economic_event', event_id: EV1, reference_date: '2026-11-02', capture: 'a'.repeat(64),
    baseline_capture: 'b'.repeat(64), exposures: 3, threshold_cents: 100000, evidence_hash: 'c'.repeat(64) } };
  const lines = originLines(investigation);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /data de referência 02\/11\/2026/);
  assert.match(lines[1], /3 exposições avaliadas, ao menos uma com variação de R\$ 1\.000,00 ou mais/);
  assert.equal(lines[2], EVENT_ORIGIN_LIMIT);
  for (const line of lines) { assert.doesNotMatch(line, UUID); assert.doesNotMatch(line, /\d{4}-\d{2}-\d{2}/); }
  // Ausente, inconsistente ou de outro tipo: nenhuma linha (nada inventado).
  assert.deepEqual(originLines({}), []);
  assert.deepEqual(originLines({ origin_event_id: EV1, origin: { ...investigation.origin, event_id: EV2 } }), []);
  assert.deepEqual(originLines({ origin_event_id: EV1, origin: { ...investigation.origin, kind: 'user' } }), []);
  // Campos faltando não viram zero nem "undefined".
  const sparse = originLines({ origin_event_id: EV1, origin: { kind: 'economic_event', event_id: EV1 } });
  assert.equal(sparse.length, 3);
  assert.doesNotMatch(sparse.join(' '), /undefined|null|NaN|R\$ 0/);
});

test('data de referência do evento: coleta em São Paulo; sem coleta válida, o registro; nada é inventado', () => {
  assert.equal(eventReferenceDate({ metadata: { collected_at: '2026-11-03T02:30:00Z' }, happened_at: '2026-11-03T09:00:00Z' }), '2026-11-02');
  assert.equal(eventReferenceDate({ metadata: { collected_at: '2026-11-03T15:00:00Z' } }), '2026-11-03');
  assert.equal(eventReferenceDate({ metadata: { collected_at: 'não é data' }, happened_at: '2026-11-13T14:00:00Z' }), '2026-11-13');
  assert.equal(eventReferenceDate({ metadata: {} }), null);
  assert.equal(eventReferenceDate(null), null);
});
