import test from 'node:test';
import assert from 'node:assert/strict';
import { stageFinding } from '../../../lib/finance/impact-transmission-copy.mjs';
import { renegotiationsOf } from '../../../lib/api/domains/finance-impact-transmission.mjs';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
const ORG = id(9), RFQ = id(1), DRAFT = id(2), CONTRACT = id(3), P1 = id(4), P2 = id(5), BANK = id(6);

/** Banco simulado só com o que esta leitura pede; qualquer outra tabela é erro. */
function tables(rows) {
  const asked = [];
  globalThis.fetch = async (url) => {
    const table = new URL(String(url)).pathname.split('/').at(-1);
    asked.push(String(url));
    if (!(table in rows)) return new Response('tabela inesperada', { status: 500 });
    return new Response(JSON.stringify(rows[table]), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': `0-${rows[table].length}/*` } });
  };
  return asked;
}
const started = [{ entity_id: CONTRACT, metadata: { rfq_id: RFQ } }, { entity_id: CONTRACT, metadata: { rfq_id: DRAFT } }];
const terms = { offered_amount: 1000000, interest_rate_month: 1.2, term_months: 24 };

test('renegociação já contratada conta as propostas que recebeu; a em rascunho fica com zero de verdade', async () => {
  const asked = tables({ fin_events: started,
    fin_rfqs: [{ id: RFQ, title: 'Ponte', status: 'contracted', response_deadline: null }, { id: DRAFT, title: 'Rascunho', status: 'draft', response_deadline: null }],
    fin_proposals: [{ id: P1, rfq_id: RFQ, provider_id: BANK, status: 'submitted', current_version: 2 }, { id: P2, rfq_id: RFQ, provider_id: BANK, status: 'withdrawn', current_version: 1 }],
    fin_proposal_versions: [{ proposal_id: P1, version: 2, terms, submitted_at: '2026-12-20T12:00:00Z', rfq_revision: 1 }], fin_providers: [{ id: BANK, name: 'Banco Teste', kind: 'bank' }], fin_external_proposal_current: [] });
  const rows = await renegotiationsOf('token', ORG, [CONTRACT]);
  // A retirada pela instituição não conta.
  assert.deepEqual(rows.map((row) => [row.rfq_id, row.status, row.proposals, row.contract_id]), [[RFQ, 'contracted', 1, CONTRACT], [DRAFT, 'draft', 0, CONTRACT]]);
  assert.ok(asked.every((url) => !/fin_decisions|fin_facilities/.test(url)), 'a contagem não depende do que entra no plano de caixa');
});

test('propostas que não puderam ser lidas derrubam a leitura, e não viram zero', async () => {
  const asked = tables({ fin_events: started, fin_rfqs: [{ id: RFQ, title: 'Ponte', status: 'contracted', response_deadline: null }], fin_external_proposal_current: [] });
  await assert.rejects(renegotiationsOf('token', ORG, [CONTRACT]));
  assert.ok(asked.some((url) => url.includes('/fin_proposals?')), 'a falha é a da leitura das propostas');
});

test('o elo separa a renegociação contratada das que seguem em curso', () => {
  const say = (saved, ...states) => stageFinding({ alternatives: { saved, renegotiations: states.map((status) => ({ status })) } }, { key: 'alternative', state: 'done' });
  assert.equal(say([], 'contracted'), '1 renegociação contratada');
  assert.equal(say([{}], 'open', 'decided', 'contracted'), '1 cenário guardado, 2 renegociações em curso e 1 renegociação contratada');
  assert.equal(say([], 'draft'), '1 renegociação em curso');
  assert.equal(say([]), 'Nenhuma estudada ainda');
});

test('sem investigação nem missão o elo diz só isso: pode haver troca já contratada, e missão não lida não vira ausência', () => {
  const say = (decision) => stageFinding({ decision, next: {} }, { key: 'decision', state: 'todo' });
  assert.equal(say({ investigation: null, missions: [] }), 'Sem investigação nem missão');
  assert.equal(say({ investigation: null, missions: undefined }), 'Sem investigação; missões não lidas');
  assert.equal(say({ investigation: undefined, missions: undefined }), 'Não lida agora');
});
