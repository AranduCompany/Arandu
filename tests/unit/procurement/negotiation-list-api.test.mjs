import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleNegotiation } from '../../../lib/api/domains/finance-negotiation.mjs';
import { HttpError } from '../../../lib/api-core.mjs';

const RFQ = '00000000-0000-4000-8000-0000000000c1';
const PROVIDER = '00000000-0000-4000-8000-0000000000b1';

function fakeRes() {
  return { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; }, end(payload) { this.body = payload; }, writeHead(code) { this.statusCode = code; } };
}
function fakeReq() {
  const req = Readable.from([]);
  req.method = 'GET';
  req.headers = {};
  return req;
}

test('GET ?rfq_id lista as rodadas visíveis via fin_negotiation_list, sem exigir round_id', async () => {
  const calls = [];
  const rpcFn = async (token, name, args) => { calls.push({ name, args }); return [{ id: 'r1', state: 'open', visible: true }]; };
  const res = fakeRes();
  const handled = await handleNegotiation(fakeReq(), res, { token: 't', rpcFn, query: new URLSearchParams({ rfq_id: RFQ, provider_id: PROVIDER }) });
  assert.equal(handled, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'fin_negotiation_list');
  assert.equal(calls[0].args.p_rfq, RFQ);
  assert.equal(calls[0].args.p_provider, PROVIDER);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, true);
  assert.equal(body.rounds.length, 1);
});

test('GET ?rfq_id recusa id inválido antes de chamar o banco', async () => {
  const calls = [];
  const rpcFn = async () => { calls.push(1); return []; };
  await assert.rejects(handleNegotiation(fakeReq(), fakeRes(), { token: 't', rpcFn, query: new URLSearchParams({ rfq_id: 'nao-e-uuid' }) }), (e) => e instanceof HttpError && e.status === 400);
  assert.equal(calls.length, 0);
});

test('GET ?rfq_id com provider_id inválido é recusado (sem IDOR por formato)', async () => {
  const calls = [];
  const rpcFn = async () => { calls.push(1); return []; };
  await assert.rejects(handleNegotiation(fakeReq(), fakeRes(), { token: 't', rpcFn, query: new URLSearchParams({ rfq_id: RFQ, provider_id: '1 or 1=1' }) }), (e) => e.status === 400);
  assert.equal(calls.length, 0);
});

test('lista vazia vira array vazio, nunca erro ou "nenhuma" disfarçado de sucesso ausente', async () => {
  const res = fakeRes();
  await handleNegotiation(fakeReq(), res, { token: 't', rpcFn: async () => null, query: new URLSearchParams({ rfq_id: RFQ }) });
  assert.deepEqual(JSON.parse(res.body).rounds, []);
});

test('GET sem rfq_id nem round_id continua recusando (contrato anterior preservado)', async () => {
  await assert.rejects(handleNegotiation(fakeReq(), fakeRes(), { token: 't', rpcFn: async () => ({}), query: new URLSearchParams({}) }), (e) => e.status === 400 && e.code === 'invalid_id');
});
