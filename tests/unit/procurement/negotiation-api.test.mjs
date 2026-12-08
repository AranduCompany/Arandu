import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleNegotiation, mapNegotiationError, NEGOTIATION_ACTIONS } from '../../../lib/api/domains/finance-negotiation.mjs';
import { HttpError } from '../../../lib/api-core.mjs';

const ROUND = '00000000-0000-4000-8000-0000000000a1';
const PROVIDER = '00000000-0000-4000-8000-0000000000b1';
const RFQ = '00000000-0000-4000-8000-0000000000c1';
const TERMS = { offered_amount: 500000, interest_rate_month: 1.4, fees_amount: 0, term_months: 24, amortization: 'price' };

function fakeRes() {
  return { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; }, end(payload) { this.body = payload; } };
}
function fakeReq(method, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.method = method;
  req.headers = {};
  return req;
}
function recorder(result = 'ok') {
  const calls = [];
  const rpcFn = async (token, name, args) => { calls.push({ token, name, args }); return result; };
  return { calls, rpcFn };
}
const query = (params = {}) => new URLSearchParams(params);

test('GET exige round_id válido e devolve a visão do banco sem tocar em terceiros', async () => {
  const { calls, rpcFn } = recorder({ visible: false });
  await assert.rejects(handleNegotiation(fakeReq('GET'), fakeRes(), { token: 't', rpcFn, query: query({}) }), (e) => e.status === 400 && e.code === 'invalid_id');
  const ok = fakeRes();
  await handleNegotiation(fakeReq('GET'), ok, { token: 't', rpcFn, query: query({ round_id: ROUND, provider_id: PROVIDER }) });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(JSON.parse(ok.body), { ok: true, round: { visible: false } });
  assert.equal(calls[0].name, 'fin_negotiation_read');
  assert.deepEqual(calls[0].args, { p_round: ROUND, p_provider: PROVIDER });
});

test('POST exige command_id de 8 a 120 caracteres: idempotência é obrigatória', async () => {
  const { rpcFn } = recorder();
  await assert.rejects(
    handleNegotiation(fakeReq('POST', { action: 'close', round_id: ROUND, command_id: 'curto' }), fakeRes(), { token: 't', rpcFn, query: query() }),
    (e) => e instanceof HttpError && e.status === 400 && e.code === 'invalid_command_id'
  );
  await assert.rejects(
    handleNegotiation(fakeReq('POST', { action: 'close', round_id: ROUND }), fakeRes(), { token: 't', rpcFn, query: query() }),
    (e) => e.code === 'invalid_command_id'
  );
});

test('ação desconhecida é recusada; propriedades herdadas do objeto não viram ação', async () => {
  const { rpcFn } = recorder();
  for (const action of ['toString', 'constructor', '__proto__', 'drop_table']) {
    await assert.rejects(
      handleNegotiation(fakeReq('POST', { action, command_id: 'cmd-12345678', round_id: ROUND }), fakeRes(), { token: 't', rpcFn, query: query() }),
      (e) => e.code === 'unsupported_negotiation_action', action
    );
  }
});

test('oferta é validada pelo domínio antes do banco: escopo e condições obrigatórias', async () => {
  const { rpcFn, calls } = recorder();
  const base = { action: 'offer', command_id: 'cmd-offer-001', round_id: ROUND, provider_id: PROVIDER, rfq_revision: 1 };
  await assert.rejects(
    handleNegotiation(fakeReq('POST', { ...base, terms: { ...TERMS, grace_months: 3 } }), fakeRes(), { token: 't', rpcFn, query: query() }),
    (e) => e.status === 422 && e.code === 'negotiation_terms_rejected' && /fora do escopo/.test(e.message)
  );
  await assert.rejects(
    handleNegotiation(fakeReq('POST', { ...base, terms: { ...TERMS, fees_amount: undefined } }), fakeRes(), { token: 't', rpcFn, query: query() }),
    (e) => e.code === 'negotiation_terms_rejected'
  );
  assert.equal(calls.length, 0, 'termos inválidos nunca chegam ao banco');
});

test('oferta válida chama a função do banco com token, comando e termos normalizados', async () => {
  const { rpcFn, calls } = recorder('ok');
  const res = fakeRes();
  await handleNegotiation(fakeReq('POST', { action: 'offer', command_id: 'cmd-offer-002', round_id: ROUND, provider_id: PROVIDER, rfq_revision: 1, expected_version: 4, terms: { ...TERMS, amortization: 'SAC' } }), res, { token: 'tok', rpcFn, query: query() });
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].token, 'tok');
  assert.equal(calls[0].name, 'fin_negotiation_submit_offer');
  assert.equal(calls[0].args.p_command, 'cmd-offer-002');
  assert.equal(calls[0].args.p_expected, 4);
  assert.equal(calls[0].args.p_terms.amortization, 'sac', 'normaliza a amortização');
});

test('criação exige solicitação de crédito pelo banco e instituições sem repetição', async () => {
  const create = NEGOTIATION_ACTIONS.create;
  assert.throws(() => create({ rfq_id: RFQ, number: 1, deadline: '2030-01-01T00:00:00Z', institutions: [PROVIDER, PROVIDER] }), (e) => e.code === 'duplicate_institution');
  assert.throws(() => create({ rfq_id: RFQ, number: 1, deadline: 'não é data', institutions: [PROVIDER] }), (e) => e.code === 'invalid_deadline');
  assert.throws(() => create({ rfq_id: RFQ, number: 0, deadline: '2030-01-01T00:00:00Z', institutions: [PROVIDER] }), (e) => e.code === 'invalid_round_number');
  const ok = create({ rfq_id: RFQ, number: 1, deadline: '2030-01-01T00:00:00Z', institutions: [PROVIDER] });
  assert.equal(ok.name, 'fin_negotiation_create');
  assert.equal(ok.args.p_approval_required, true, 'aprovação exigida por padrão');
});

test('decisão e aprovação validam situação, e cancelamento exige motivo', () => {
  assert.throws(() => NEGOTIATION_ACTIONS.approval({ round_id: ROUND, provider_id: PROVIDER, approval_id: '00000000-0000-4000-8000-0000000000d1', status: 'talvez' }), (e) => e.code === 'invalid_approval_status');
  assert.throws(() => NEGOTIATION_ACTIONS.cancel({ round_id: ROUND, reason: '   ' }), (e) => e.code === 'cancel_reason_required');
  const decided = NEGOTIATION_ACTIONS.decide({ round_id: ROUND, provider_id: PROVIDER });
  assert.equal(decided.args.p_approval, null, 'aprovação é enviada ao banco, que decide se é exigida');
});

test('ponte corporativa: vincular e decidir validam o corpo e delegam ao banco', () => {
  const link = NEGOTIATION_ACTIONS.link_proposals({ round_id: ROUND, expected_version: 4 });
  assert.deepEqual(link, { name: 'fin_negotiation_link_proposals', args: { p_round: ROUND, p_expected: 4 } });
  const decide = NEGOTIATION_ACTIONS.decide_corporate({ round_id: ROUND, provider_id: PROVIDER, rationale: '  menor custo total  ', criteria: { weights: { cost: 1 } } });
  assert.equal(decide.name, 'fin_negotiation_decide_corporate');
  assert.deepEqual(decide.args, { p_round: ROUND, p_provider: PROVIDER, p_criteria: { weights: { cost: 1 } }, p_rationale: 'menor custo total', p_expected: null });
  assert.deepEqual(NEGOTIATION_ACTIONS.decide_corporate({ round_id: ROUND, provider_id: PROVIDER }).args.p_criteria, {});
  assert.equal(NEGOTIATION_ACTIONS.decide_corporate({ round_id: ROUND, provider_id: PROVIDER }).args.p_rationale, null);
  assert.throws(() => NEGOTIATION_ACTIONS.decide_corporate({ round_id: ROUND, provider_id: PROVIDER, criteria: [1] }), (e) => e.code === 'invalid_criteria');
  assert.throws(() => NEGOTIATION_ACTIONS.decide_corporate({ round_id: ROUND, provider_id: PROVIDER, rationale: 'x'.repeat(4001) }), (e) => e.code === 'invalid_rationale');
  assert.throws(() => NEGOTIATION_ACTIONS.decide_corporate({ round_id: ROUND }), (e) => /provider_id/.test(String(e.message)) || e.status === 400);
});

test('ponte corporativa: erros do banco viram mensagens seguras, sem ids nem texto interno', () => {
  const cases = [
    ['round is under corporate approval', 409, 'negotiation_under_corporate_approval'],
    ['proposals already linked', 409, 'negotiation_link_state'],
    ['proposals are not linked to this round', 409, 'negotiation_link_state'],
    ['proposals can only be linked for a closed round (state open)', 409, 'negotiation_link_state'],
    ['negotiated offer is no longer the current proposal', 409, 'negotiation_offer_superseded'],
    ['approval required or stale', 422, 'negotiation_approval_mismatch'],
    ['decision already recorded', 409, 'negotiation_decision_exists'],
    ['proposal version changed', 409, 'negotiation_proposal_changed'],
    ['segregation of duties: the approval requester cannot decide', 403, 'negotiation_segregation_of_duties']
  ];
  for (const [raw, status, code] of cases) {
    const mapped = mapNegotiationError({ message: raw });
    assert.equal(mapped.status, status, raw);
    assert.equal(mapped.code, code, raw);
    assert.doesNotMatch(mapped.message, /fin_|proposal_id|relation/i);
  }
});

test('GET ?view=decision devolve o estado da decisão corporativa pela RPC própria', async () => {
  const calls = [];
  const res = { statusCode: 0, headers: {}, writeHead(code) { this.statusCode = code; }, setHeader() {}, end(chunk) { this.body = chunk; } };
  await handleNegotiation({ method: 'GET' }, res, { token: 't', headers: {}, query: new URLSearchParams({ round_id: ROUND, view: 'decision' }),
    rpcFn: async (token, name, args) => { calls.push([name, args]); return { visible: true, linked: false, providers: [] }; } });
  assert.deepEqual(calls, [['fin_negotiation_decision_state', { p_round: ROUND }]]);
  assert.equal(JSON.parse(res.body).decision.visible, true);
});

test('erros do banco viram mensagens seguras e códigos estáveis; texto interno nunca vaza', () => {
  const cases = [
    ['command id reused with different content or actor', 409, 'negotiation_command_conflict'],
    ['round version changed: expected 3, current 4', 409, 'negotiation_version_conflict'],
    ['rfq revision changed: reopen the round', 409, 'negotiation_revision_changed'],
    ['forbidden', 403, 'negotiation_forbidden'],
    ['segregation of duties: the requester cannot approve their own round', 403, 'negotiation_segregation_of_duties'],
    ['segregation of duties: the approver cannot decide', 403, 'negotiation_segregation_of_duties'],
    ['institution not invited to this round', 403, 'negotiation_institution_not_allowed'],
    ['final offer worsens: interest_rate_month', 422, 'negotiation_bafo_worsens'],
    ['approval required', 422, 'negotiation_approval_mismatch'],
    ['deadline must be in the future', 422, 'negotiation_deadline_invalid'],
    ['round not found', 404, 'negotiation_not_found'],
    ['round decided cannot be cancelled', 409, 'negotiation_state_conflict'],
    ['relation "fin_negotiation_rounds" does not exist', 422, 'negotiation_refused']
  ];
  for (const [raw, status, code] of cases) {
    const mapped = mapNegotiationError({ message: raw });
    assert.equal(mapped.status, status, raw);
    assert.equal(mapped.code, code, raw);
    assert.equal(mapped.message.includes('relation'), false, 'texto interno do banco não atravessa a API');
    assert.equal(mapped.message.includes('fin_negotiation'), false);
  }
});

test('erro de banco na visão de uma instituição sem acesso não vaza existência de rodada', async () => {
  const rpcFn = async () => { throw Object.assign(new Error('round not found'), {}); };
  await assert.rejects(
    handleNegotiation(fakeReq('GET'), fakeRes(), { token: 't', rpcFn, query: query({ round_id: ROUND }) }),
    (e) => e.status === 404 && e.code === 'negotiation_not_found'
  );
});

test('método não suportado é recusado', async () => {
  await assert.rejects(handleNegotiation(fakeReq('DELETE'), fakeRes(), { token: 't', rpcFn: recorder().rpcFn, query: query({ round_id: ROUND }) }), (e) => e.status === 405);
});
