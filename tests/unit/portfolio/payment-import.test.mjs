import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { inspectPaymentFile, parseMonth, readPaymentRows } from '../../../lib/finance/payment-import.mjs';
import { PAYMENT_IMPORT_FIELDS, PAYMENT_IMPORT_ROWS, PAYMENT_REVIEW, PAYMENT_ROW_PROBLEMS } from '../../../lib/finance/payment-import-fields.mjs';
import { makeXlsx } from '../../fixtures/document-intelligence/builders.mjs';

// Importação de pagamentos (ARA-34): nada é inferido do total, repetição não duplica e a gravação usa a função do lançamento manual.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), BANK = id(3), ACTOR = id(4), A = id(10), B = id(11), U = id(12);
const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });
const payment = (over) => ({ id: id(500), facility_id: A, entry_kind: 'payment', reverses_payment_id: null, competence: '2026-10-01', paid_on: '2026-10-15', currency: 'BRL', principal_amount: '100000.00', interest_amount: '9000.00',
  monetary_correction_amount: null, fees_amount: null, charges_amount: null, source_type: 'manual', source_reference: 'Extrato de outubro', verification_status: 'unverified', verified_at: null, recorded_at: '2026-10-16T10:00:00Z', ...over });
let db, rpcs, fail, reads;
beforeEach(() => {
  const facility = (key, name, reference, currency = 'BRL') => ({ id: key, provider_id: BANK, name, legal_entity_id: id(2), currency, status: 'active', indexer: 'cdi', schedule_version: 1, source_reference: reference });
  db = { fin_providers: [{ id: BANK, name: 'Banco Sintético' }], fin_facilities: [facility(A, 'Capital de giro', 'Contrato CCB 10'), facility(B, 'Financiamento', 'Contrato FN-1'), facility(U, 'Importação', 'Contrato USD-1', 'USD')],
    fin_facility_payments: [], fin_facility_current_repayment: [{ facility_id: A, schedule_version: 1, due_on: '2026-10-15', principal_amount: '100000.00' }, { facility_id: A, schedule_version: 1, due_on: '2026-11-15', principal_amount: '100000.00' }] };
  rpcs = []; reads = []; fail = () => null;
  globalThis.fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url), name = pathname.split('/').at(-1);
    if (name === 'fin_organizations') return Response.json([{ id: ORG, kind: 'BUYER' }]);
    if (options.method === 'POST') {
      const body = JSON.parse(options.body), error = fail(body);
      if (error) return Response.json({ code: 'P0001', message: error }, { status: 400 });
      rpcs.push([name, body]);
      const row = payment({ id: id(600 + rpcs.length), facility_id: body.p_facility, principal_amount: null, interest_amount: null, ...body.p_input });
      db.fin_facility_payments.push(row);
      return Response.json(row.id);
    }
    reads.push(name);
    const ids = /^in\.\((.*)\)$/.exec(searchParams.get('facility_id') ?? '')?.[1].split(',');
    const rows = (db[name] ?? []).filter((row) => !ids || ids.includes(row.facility_id));
    return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } });
  };
});
async function call(sub, body) {
  const req = Object.assign(Readable.from([JSON.stringify({ organization_id: ORG, ...body })]), { method: 'POST', url: `/api/finance/payment-imports/${sub}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, `payment-imports/${sub}`, { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'jwt' }), enforceRateLimit: async () => {} });
  return res.payload;
}
const HEADER = 'Contrato;Data do pagamento;Competência;Principal;Juros;Total';
const request = (header, ...lines) => { const text = [header, ...lines].join('\n'); return { file: { name: 'pagamentos.csv', format: 'csv', content_base64: Buffer.from(text).toString('base64') }, mapping: inspectPaymentFile({ bytes: Buffer.from(text), format: 'csv', delimiter: ';' }).mapping }; };
const preview = async (body) => (await call('preview', body)).preview;
const confirm = (body, shown, lines) => call('confirm', { ...body, confirmation: true, preview_fingerprint: shown.fingerprint, selected_lines: lines });
const OCT = 'CCB 10;15/10/2026;10/2026;100.000,00;9.000,00;109.000,00';
const read = (header, line, options = {}) => { const text = `${header}\n${line}`, bytes = Buffer.from(text); return readPaymentRows({ bytes, format: 'csv', delimiter: ';', mapping: inspectPaymentFile({ bytes, format: 'csv', delimiter: ';' }).mapping, today: '2026-12-24', ...options }).rows[0]; };
const codes = (row) => row.errors.map((error) => error.code);

test('modelo reconhece todos os rótulos e todo problema tem texto', () => {
  const header = PAYMENT_IMPORT_FIELDS.map(([, label]) => label).join(';');
  const { mapping } = inspectPaymentFile({ bytes: Buffer.from(`${header}\n${PAYMENT_IMPORT_FIELDS.map(() => 'x').join(';')}`), format: 'csv', delimiter: ';' });
  assert.deepEqual(Object.keys(mapping).sort(), PAYMENT_IMPORT_FIELDS.map(([key]) => key).sort());
  assert.deepEqual([parseMonth('11/2026').value, parseMonth('2026-11').value, parseMonth('17/11/2026').value, parseMonth('13/2026').error, parseMonth('nov').error], ['2026-11-01', '2026-11-01', '2026-11-01', 'invalid_month', 'invalid_month']);
});

test('componente ausente fica ausente; só o total não vira principal nem juros', () => {
  const partial = read('Data;Juros', '15/10/2026;9.000,00');
  assert.deepEqual([partial.values, partial.errors], [{ paid_on: '2026-10-15', interest_amount: 9000, competence: '2026-10-01' }, []]);
  assert.deepEqual(codes(read('Data;Principal;Total', '15/10/2026;;109.000,00')), ['only_total']);
  assert.deepEqual(codes(read('Data;Principal', '15/10/2026;')), ['components_required']);
  assert.deepEqual(codes(read('Data;Principal;Juros;Total', '15/10/2026;100,00;9,00;110,00')), ['total_mismatch']);
  assert.deepEqual(codes(read('Data;Principal;Juros;Total', '15/10/2026;0,10;0,20;0,30')), [], 'a soma é em centavos');
  assert.deepEqual(codes(read('Data;Principal', '15/10/2026;-100,00')), ['negative_number'], 'estorno não entra como pagamento negativo');
  for (const code of ['only_total', 'components_required', 'total_mismatch', 'negative_number', 'future_payment', 'future_competence', 'competence_required', 'contract_required', 'currency_differs']) assert.ok(PAYMENT_ROW_PROBLEMS[code], code);
});

test('data futura e competência fora da janela são recusadas; a regra de competência é declarada', () => {
  assert.deepEqual(codes(read('Data;Principal', '25/12/2026;10,00')), ['future_payment']);
  assert.deepEqual(codes(read('Data;Competência;Principal', '10/11/2026;12/2026;10,00')), [], 'até 31 dias à frente, como no lançamento manual');
  assert.deepEqual(codes(read('Data;Competência;Principal', '10/10/2026;12/2026;10,00')), ['future_competence']);
  assert.equal(read('Data;Vencimento;Principal', '03/11/2026;30/10/2026;10,00', { competence_rule: 'due_on' }).values.competence, '2026-10-01');
  assert.deepEqual(codes(read('Data;Principal', '03/11/2026;10,00', { competence_rule: 'due_on' })), ['competence_required']);
  const none = read('Data;Principal', '03/11/2026;10,00', { competence_rule: 'none' });
  assert.deepEqual([codes(none), none.competence_stated], [['competence_required'], false]);
});

test('limite de linhas e XLSX com data em número de série', () => {
  const rows = (n) => Array.from({ length: n }, () => ['45292', '10.5']);
  const mapping = { paid_on: 'Data', principal_amount: 'Principal' };
  const xlsx = readPaymentRows({ bytes: makeXlsx([['Data', 'Principal'], ...rows(3)]), format: 'xlsx', mapping });
  assert.deepEqual([xlsx.rows.length, xlsx.rows[0].values.paid_on, xlsx.rows[0].values.principal_amount], [3, '2024-01-01', 10.5]);
  const csv = (n) => Buffer.from(['Data;Principal', ...Array(n).fill('01/01/2024;10,00')].join('\n'));
  assert.equal(readPaymentRows({ bytes: csv(PAYMENT_IMPORT_ROWS), format: 'csv', mapping }).rows.length, PAYMENT_IMPORT_ROWS);
  assert.throws(() => readPaymentRows({ bytes: csv(PAYMENT_IMPORT_ROWS + 1), format: 'csv', mapping }), { code: 'too_many_rows' });
});

test('prévia: reconhece a operação, compara o principal com o cronograma e não grava', async () => {
  const shown = await preview(request(HEADER, OCT, 'CCB 10;18/11/2026;11/2026;80.000,00;;', 'fn-1;15/10/2026;;5.000,00;;'));
  assert.deepEqual(shown.rows.map((row) => [row.state, row.name, row.competence_stated]), [['new', 'Capital de giro', true], ['new', 'Capital de giro', true], ['new', 'Financiamento', false]]);
  const at = (facility, month) => shown.schedule.find((row) => row.facility_id === facility && row.month === month);
  assert.deepEqual([at(A, '2026-10').status, at(A, '2026-11').status, at(A, '2026-11').scheduled_principal, at(A, '2026-11').difference, at(B, '2026-10').status], ['matched', 'below_schedule', '100000.00', '-20000.00', 'no_schedule']);
  assert.deepEqual(shown.totals[0].components.interest_amount, { total: 9000, informed: 1 }, 'juros não informados não somam zero');
  assert.deepEqual(shown.totals[0].components.fees_amount, { total: null, informed: 0 });
  assert.equal(rpcs.length, 0);
});

test('confirmar lança com fonte e comprovante; repetir a planilha não duplica', async () => {
  const body = { ...request(`${HEADER};Comprovante`, `${OCT};AUT-991`), source_type: 'bank_statement' };
  const shown = await preview(body);
  const out = await confirm(body, shown, [2]);
  assert.deepEqual([out.recorded, out.failed, out.rows[0].state], [1, 0, 'recorded']);
  assert.deepEqual(rpcs, [['fin_record_facility_payment', { p_facility: A, p_input: { competence: '2026-10-01', paid_on: '2026-10-15', currency: 'BRL', source_type: 'bank_statement', source_reference: 'Planilha pagamentos.csv, linha 2', evidence_reference: 'AUT-991', principal_amount: 100000, interest_amount: 9000 } }]], 'componente ausente não vai como zero');
  await assert.rejects(confirm(body, shown, [2]), (e) => e.status === 409);
  const again = await preview(body);
  assert.equal(again.rows[0].state, 'duplicate');
  await assert.rejects(confirm(body, again, [2]), (e) => e.status === 400);
  assert.equal(rpcs.length, 1);
});

test('lançado à mão é reconhecido, seja qual for a fonte; o parecido espera a pessoa', async () => {
  db.fin_facility_payments = [payment()];
  const state = async (line) => { const [row] = (await preview(request(HEADER, line))).rows; return [row.state, row.reason]; };
  assert.deepEqual(await state(OCT), ['duplicate', null]);
  assert.deepEqual(await state('CCB 10;15/10/2026;10/2026;50.000,00;;'), ['review', 'same_day']);
  assert.deepEqual(await state('CCB 10;16/10/2026;10/2026;100.000,00;9.000,00;'), ['review', 'same_values']);
  db.fin_facility_payments = [payment({ verification_status: 'rejected' })];
  assert.deepEqual(await state(OCT), ['review', 'rejected']);
  db.fin_facility_payments = [payment(), payment({ id: id(501), entry_kind: 'reversal', reverses_payment_id: id(500) })];
  assert.deepEqual(await state(OCT), ['review', 'reversed']);
  for (const reason of ['same_day', 'same_values', 'rejected', 'reversed', 'repeated_in_file']) assert.ok(PAYMENT_REVIEW[reason], reason);
});

test('lançamento estornado pode voltar pela mesma planilha, com referência própria', async () => {
  const body = request(HEADER, OCT);
  await confirm(body, await preview(body), [2]);
  const [first] = db.fin_facility_payments;
  db.fin_facility_payments.push({ ...first, id: id(777), entry_kind: 'reversal', reverses_payment_id: first.id });
  const shown = await preview(body);
  assert.deepEqual([shown.rows[0].state, shown.rows[0].reason, shown.rows[0].source_reference], ['review', 'reversed', 'Planilha pagamentos.csv, linha 2 (2)'], 'a mesma referência seria recusada como repetição');
  assert.equal((await confirm(body, shown, [2])).recorded, 1);
  assert.equal((await preview(body)).rows[0].state, 'duplicate');
});

test('linhas iguais na planilha: a primeira entra, a segunda pede conferência e, marcada, também entra', async () => {
  const body = request(HEADER, OCT, OCT);
  const shown = await preview(body);
  assert.deepEqual(shown.rows.map((row) => [row.state, row.reason, row.repeats]), [['new', null, null], ['review', 'repeated_in_file', 2]]);
  assert.equal((await confirm(body, shown, [2, 3])).recorded, 2);
  assert.notEqual(rpcs[0][1].p_input.source_reference, rpcs[1][1].p_input.source_reference);
});

test('contrato desconhecido é resolvido pela pessoa; sem coluna de contrato, só com a operação escolhida', async () => {
  const body = request(HEADER, OCT.replace('CCB 10', 'CCB-0010'));
  const shown = await preview(body);
  assert.deepEqual([shown.rows[0].state, shown.unresolved.length, shown.facilities.length], ['unresolved', 1, 3]);
  assert.ok(!reads.includes('fin_facility_payments'), 'sem operação não há lançamento a comparar');
  assert.equal((await preview({ ...body, facility_map: { [shown.unresolved[0].key]: A } })).rows[0].state, 'new');
  const loose = request('Data;Principal', '15/10/2026;10,00');
  assert.deepEqual((await preview(loose)).rows[0].errors.map((error) => error.code), ['contract_required']);
  assert.equal((await preview({ ...loose, facility_id: B })).rows[0].facility_id, B);
  await assert.rejects(preview({ ...loose, facility_id: id(99) }), (e) => e.status === 404);
});

test('moeda da linha diferente da operação não entra; a da operação é usada quando a linha não diz', async () => {
  const shown = await preview(request('Contrato;Data;Principal;Moeda', 'USD-1;15/10/2026;10,00;BRL', 'USD-1;15/10/2026;11,00;'));
  assert.deepEqual([shown.rows[0].state, shown.rows[0].errors[0].code, shown.rows[1].state, shown.rows[1].currency], ['invalid', 'currency_differs', 'new', 'USD']);
});

test('falha parcial por linha; acesso negado na primeira sai como erro; contrato da rota é fechado', async () => {
  const body = request(HEADER, OCT, 'FN-1;15/10/2026;10/2026;5.000,00;;');
  const shown = await preview(body);
  fail = () => 'forbidden';
  await assert.rejects(confirm(body, shown, [2, 3]), (e) => e.status === 403);
  fail = (args) => (args.p_facility === B ? 'payment conflict' : null);
  const out = await confirm(body, shown, [2, 3]);
  assert.deepEqual([out.recorded, out.failed, out.rows.map((row) => row.state)], [1, 1, ['recorded', 'failed']]);
  assert.match(out.rows[1].reason, /estorno/);
  for (const extra of [{ value: 1 }, { source_type: 'manual' }, { source_type: 'confirmed_document_extraction' }, { competence_rule: 'x' }, { facility_map: [] }]) await assert.rejects(call('preview', { ...body, ...extra }), (e) => e.status === 400);
  await assert.rejects(call('apply', body), (e) => e.status === 405);
  await assert.rejects(call('inspect', { file: { name: 'a.csv', format: 'csv', content_base64: Buffer.from('a').toString('base64') } }), (e) => e.status === 400);
});
