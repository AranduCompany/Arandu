import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { movementLines, originText, reconciliationTaskTitle } from '../../../lib/finance/balance-reconciliation-copy.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/balance-reconciliation (ARA-34): escopo, só leitura, pagamentos e cronograma como fontes à parte, tarefa já aberta.
// Rede simulada; RLS está testada no banco.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
const balance = (as_of, outstanding_amount, more = {}) => ({ facility_id: h.FAC_CDI, organization_id: h.ORG, as_of, recorded_at: `${as_of}T12:00:00Z`, outstanding_amount, source: 'import', source_reference: `Planilha carteira ${as_of}.xlsx, linha 3`, ...more });
beforeEach(() => {
  h.reset(); h.installFetch();
  h.state.facilities[0].name = 'Capital de giro';
  h.state.balances = [balance('2026-08-31', '2700000.00'), balance('2026-09-30', '2600000.00'), balance('2026-10-31', '2550000.00')];
  h.state.payments = ['2026-09-15', '2026-10-15'].map((paid_on) => ({ id: paid_on, facility_id: h.FAC_CDI, entry_kind: 'payment', paid_on, principal_amount: '100000.00', currency: 'BRL', schedule_due_on: null, verification_status: 'unverified' }));
});
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const req = Object.assign(Readable.from([]), { method, url: `/api/finance/balance-reconciliation?${new URLSearchParams({ organization_id: h.ORG, ...params })}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'balance-reconciliation', h.deps);
  return res.payload;
}
const urls = (table) => h.state.sent.filter((e) => e.url.includes(`/${table}?`)).map((e) => decodeURIComponent(e.url));

test('na lista volta só o período que pede conferência; com uma operação, todos; nada é gravado', async () => {
  const list = await call();
  const [row] = list.operations;
  assert.deepEqual([list.counts.compared, row.state, row.open, row.movements.length], [1, 'open', 1, 1]);
  assert.deepEqual([row.movements[0].residual, row.movements[0].reading, row.task], ['50000.00', 'fell_less', null]);
  assert.deepEqual((await call({ facility_id: h.FAC_CDI })).operations[0].movements.map((m) => m.state), ['open', 'closed']);
  assert.equal(h.state.writes, 0);
});

test('a organização e a entidade vão em toda leitura, e só entram as ativas e as encerradas', async () => {
  await call({ legal_entity_id: h.ENT });
  const [facilities] = urls('fin_facilities').filter((url) => url.includes('kind,currency,status,contract_id'));
  assert.ok(facilities.includes('status=in.(active,matured)') && facilities.includes(`legal_entity_id=eq.${h.ENT}`));
  for (const table of ['fin_facilities', 'fin_facility_balances', 'fin_facility_payments', 'fin_facility_repayments', 'fin_tasks']) assert.ok(urls(table).every((url) => url.includes(`organization_id=eq.${h.ORG}`)), table);
  await assert.rejects(call({ facility_id: 'x' }));
  await assert.rejects(call({ as_of: '2026-01-01' }));
  await assert.rejects(call({}, 'POST'));
});

test('operação encerrada: a quitação sem lançamento é dita, e de quitação antiga nem o histórico é lido', async () => {
  h.state.facilities[0].status = 'matured';
  h.state.balances.push(balance('2026-12-20', '0.00'));
  const [row] = (await call({ facility_id: h.FAC_CDI })).operations;
  assert.deepEqual([row.movements.length, row.movements[0].settles, row.movements[0].residual], [1, true, '-2550000.00']);
  assert.equal(movementLines(row.movements[0], 'BRL')[1], 'Diferença de R$ 2.550.000,00. A operação foi encerrada, e o pagamento da quitação não está lançado.');
  const asked = urls('fin_facility_balances')[0];
  assert.ok(asked.includes('outstanding_amount=eq.0') && asked.includes(`as_of=gte.2025-12-27`), asked);
  // Sem saldo zero recente, a operação encerrada não entra e nada mais é pedido sobre ela.
  h.state.sent = []; h.state.balances = [];
  const old = await call({ facility_id: h.FAC_CDI });
  assert.deepEqual([old.operations, old.outside.some((o) => o.facility_id === h.FAC_CDI)], [[], false]);
});

test('sem pagamentos nada é conferido; sem cronograma a conta segue e a resposta diz; sem saldos a leitura falha', async () => {
  h.state.failTable = 'fin_facility_payments';
  const unread = await call();
  assert.deepEqual([unread.payments_read, unread.operations, unread.outside.find((o) => o.facility_id === h.FAC_CDI).reason], [false, [], 'unread']);
  h.state.failTable = 'fin_facility_repayments';
  const partial = await call();
  assert.deepEqual([partial.schedule_read, partial.counts.open], [false, 1]);
  h.state.failTable = 'fin_facility_balances';
  await assert.rejects(call());
});

test('tarefa aberta é reconhecida pelo título do período; a origem de cada saldo é dita', async () => {
  const [row] = (await call()).operations;
  assert.equal(reconciliationTaskTitle(row), 'Conferir saldo de 31/10/2026: Capital de giro');
  h.state.tasks = [{ id: 't1', title: reconciliationTaskTitle(row), related_id: h.CONTRACT, due_on: null, assignee_id: h.ACTOR }];
  const [again] = (await call()).operations;
  assert.equal(again.task.id, 't1');
  assert.equal(originText(again.movements[0]), '30/09/2026: Planilha carteira 30/09/2026.xlsx, linha 3; 31/10/2026: Planilha carteira 31/10/2026.xlsx, linha 3');
  assert.deepEqual(movementLines(again.movements[0], 'BRL'), ['De 30/09/2026 a 31/10/2026, o saldo caiu R$ 50.000,00. Os pagamentos lançados somam R$ 100.000,00 de principal.',
    'Diferença de R$ 50.000,00. O saldo caiu menos do que o principal lançado.', '1 pagamento ainda não foi conferido.']);
  // Tarefa não lida não é tarefa que não existe.
  h.state.failTable = 'fin_tasks';
  const unread = await call();
  assert.deepEqual([unread.tasks_read, unread.operations[0].task], [false, null]);
});
