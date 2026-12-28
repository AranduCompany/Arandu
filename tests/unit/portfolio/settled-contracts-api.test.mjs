import test from 'node:test';
import assert from 'node:assert/strict';
import { markContracts, markSettled } from '../../../lib/api/domains/finance-operation-endings.mjs';
import { endingsUnread } from '../../../lib/finance/settled-contracts.mjs';

// Contrato sem dívida, como o servidor lê (ARA-51): começa pelas operações encerradas e só então pergunta pelas que ainda contam.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';

const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ORG = id(1);
const contract = (n, more = {}) => ({ id: id(n), product: 'credit', status: 'active', title: `Contrato ${n}`, ...more });
const operation = (n, contractId, status) => ({ id: id(n), name: `Operação ${n}`, contract_id: contractId, status });

function serve(rows, { fail = false } = {}) {
  const sent = [];
  globalThis.fetch = async (url) => {
    const at = decodeURIComponent(String(url)); sent.push(at);
    if (fail) return new Response('{}', { status: 500 });
    const states = /status=(?:eq\.(\w+)|in\.\(([\w,]+)\))/.exec(at), allowed = (states[1] ?? states[2]).split(',');
    const only = /contract_id=(?:eq\.([\w-]+)|in\.\(([\w,-]+)\))/.exec(at), ids = only && (only[1] ?? only[2]).split(',');
    const found = rows.filter((row) => allowed.includes(row.status) && (!ids || ids.includes(row.contract_id)));
    return new Response(JSON.stringify(found), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `${found.length ? `0-${found.length - 1}` : '*'}/${found.length}` } });
  };
  return sent;
}

test('marca o contrato quitado e deixa sem marca o que ainda tem operação ativa ou prevista', async () => {
  const sent = serve([operation(10, id(2), 'matured'), operation(11, id(3), 'matured'), operation(12, id(3), 'active'), operation(13, id(4), 'matured'), operation(14, id(4), 'prospective')]);
  const rows = await markSettled('token', ORG, [contract(2), contract(3), contract(4), contract(5)]);
  assert.deepEqual(rows.map((row) => row.debt_closed), [[{ facility_id: id(10), operation: 'Operação 10' }], null, null, null]);
  assert.equal(sent.length, 2);
  assert.ok(sent.every((url) => url.includes(`organization_id=eq.${ORG}`)));
});

test('nada é lido sem contrato de crédito vigente; um contrato só lê as operações dele; sem encerradas, uma leitura basta', async () => {
  let sent = serve([]);
  const others = [contract(2, { status: 'terminated' }), contract(3, { product: 'acquiring' })];
  assert.equal(await markSettled('token', ORG, others), others);
  assert.equal(sent.length, 0);
  sent = serve([]);
  assert.equal((await markSettled('token', ORG, [contract(2)]))[0].debt_closed, null);
  assert.equal(sent.length, 1);
  assert.match(sent[0], new RegExp(`contract_id=eq\\.${id(2)}`));
});

test('leitura que falha devolve os contratos sem afirmar nada', async () => {
  serve([], { fail: true });
  assert.deepEqual(await markSettled('token', ORG, [contract(2)]), [contract(2)]);
});

test('substituto assinado: a marca vem da solicitação criada a partir do contrato, e sem ela uma ida ao banco basta', async () => {
  const [RFQ, DECISION, NEW] = [id(50), id(51), id(52)], sent = [];
  const answers = { events: [{ id: id(53), entity_id: RFQ, metadata: { contract_id: id(2) } }], underway: [], fail: null };
  globalThis.fetch = async (url) => {
    const at = decodeURIComponent(String(url)); sent.push(at);
    if (answers.fail && at.includes(answers.fail)) return new Response('{}', { status: 500 });
    const rows = at.includes('fin_events?') ? answers.events : at.includes('fin_contracts?') ? [{ id: NEW, title: 'Novo', decision_id: DECISION, starts_on: '2027-01-14', provider: { name: 'Meridian' } }]
      : at.includes('fin_decisions?') ? [{ id: DECISION, rfq_id: RFQ }] : at.includes('fin_rfqs?') ? answers.underway : [];
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `${rows.length ? `0-${rows.length - 1}` : '*'}/${rows.length}` } });
  };
  const read = async () => { sent.length = 0; return (await markContracts('token', ORG, [contract(2), contract(3), contract(4, { product: 'fx' })])).map((row) => row.replaced_by); };
  assert.deepEqual(await read(), [[{ contract_id: NEW, title: 'Novo', provider_name: 'Meridian', starts_on: '2027-01-14' }], null, undefined]);
  assert.ok(sent.every((url) => url.includes(`organization_id=eq.${ORG}`)));
  // Contrato de outra instituição só é lido pela decisão daquela solicitação, nunca a organização inteira.
  assert.deepEqual(sent.filter((url) => url.includes('fin_contracts?')).map((url) => url.includes(`&decision_id=in.(${DECISION})`)), [true]);
  // Outra solicitação do mesmo contrato ainda em curso: a renovação continua sendo a pergunta.
  answers.events = [...answers.events, { id: id(54), entity_id: id(55), metadata: { contract_id: id(2) } }]; answers.underway = [{ id: id(55) }];
  assert.equal((await read())[0], null);
  answers.events = []; await read();
  assert.ok(!sent.some((url) => /fin_decisions|fin_rfqs|fin_contracts/.test(url)));
  // Falha numa leitura não derruba a outra marca nem afirma nada.
  answers.fail = 'fin_events?';
  const [failed] = await markContracts('token', ORG, [contract(2)]);
  assert.deepEqual([failed.debt_closed, 'replaced_by' in failed, failed.endings_unread], [null, false, true]);
  // A linha diz que a conferência faltou, e a tela avisa; contrato fora da pergunta não é marcado.
  assert.match(endingsUnread([failed]), /^Não foi possível conferir agora quais contratos/);
  const [ended] = await markContracts('token', ORG, [contract(2, { status: 'expired' })]);
  assert.equal('endings_unread' in ended, false);
  answers.fail = null;
  assert.equal(endingsUnread(await markContracts('token', ORG, [contract(2), contract(3)])), null);
});
