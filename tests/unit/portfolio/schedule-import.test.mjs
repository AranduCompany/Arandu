import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { classifySchedules, inspectScheduleFile, readScheduleRows } from '../../../lib/finance/schedule-import.mjs';
import { REQUIRED_SCHEDULE_FIELDS, SCHEDULE_COVERAGE, SCHEDULE_IMPORT_FIELDS, SCHEDULE_ROW_PROBLEMS } from '../../../lib/finance/schedule-import-fields.mjs';
import { makeXlsx } from '../../fixtures/document-intelligence/builders.mjs';

// Importação de cronogramas: uma parcela com problema segura a operação inteira, e a gravação usa a função do registro manual.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), BANK = id(3), OTHER_BANK = id(5), ACTOR = id(4), A = id(10), B = id(11), C = id(12);
const day = (months) => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 15)).toISOString().slice(0, 10); };
const br = (iso) => iso.split('-').reverse().join('/');
const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });
let db, rpcs, fail;
beforeEach(() => {
  const facility = (key, name, reference, provider = BANK) => ({ id: key, provider_id: provider, name, legal_entity_id: id(2), currency: 'BRL', status: 'active', schedule_version: 0, source_reference: reference });
  db = { fin_providers: [{ id: BANK, name: 'Banco Sintético' }, { id: OTHER_BANK, name: 'Banco Dois' }],
    fin_facilities: [facility(A, 'Capital de giro', 'Contrato CCB 10'), facility(B, 'Financiamento', 'Contrato FN-1'), facility(C, 'Financiamento', 'Contrato FN-1', OTHER_BANK)],
    fin_facility_current_repayment: [], fin_facility_latest_balance: [{ id: id(80), facility_id: A, as_of: day(-1), recorded_at: `${day(-1)}T10:00:00Z`, outstanding_amount: '3000.00' }] };
  rpcs = []; fail = () => null;
  globalThis.fetch = async (url, options = {}) => {
    const name = new URL(url).pathname.split('/').at(-1);
    if (name === 'fin_organizations') return Response.json([{ id: ORG, kind: 'BUYER' }]);
    if (options.method === 'POST') {
      const body = JSON.parse(options.body), error = fail(body);
      if (error) return Response.json({ code: 'P0001', message: error }, { status: 400 });
      rpcs.push([name, body]);
      const row = db.fin_facilities.find((item) => item.id === body.p_facility);
      row.schedule_version += 1;
      db.fin_facility_current_repayment = [...db.fin_facility_current_repayment.filter((item) => item.facility_id !== row.id), ...body.p_items.map((item) => ({ facility_id: row.id, schedule_version: row.schedule_version, due_on: item.due_on, principal_amount: item.principal_amount.toFixed(2) }))];
      return Response.json(row.schedule_version);
    }
    const ids = /^in\.\((.*)\)$/.exec(new URL(url).searchParams.get('facility_id') ?? '')?.[1].split(',');
    const rows = (db[name] ?? []).filter((row) => !ids || ids.includes(row.facility_id));
    return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } });
  };
});
async function call(sub, body) {
  const req = Object.assign(Readable.from([JSON.stringify({ organization_id: ORG, ...body })]), { method: 'POST', url: `/api/finance/schedule-imports/${sub}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, `schedule-imports/${sub}`, { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'jwt' }), enforceRateLimit: async () => {} });
  return res.payload;
}
const HEADER = 'Contrato;Banco;Vencimento;Amortização';
const request = (...lines) => { const text = [HEADER, ...lines].join('\n'); return { file: { name: 'cronograma.csv', format: 'csv', content_base64: Buffer.from(text).toString('base64') }, mapping: inspectScheduleFile({ bytes: Buffer.from(text), format: 'csv', delimiter: ';' }).mapping }; };
const preview = async (body) => (await call('preview', body)).preview;
const confirm = (body, shown, ids) => call('confirm', { ...body, confirmation: true, preview_fingerprint: shown.fingerprint, selected_facilities: ids });
const line = (contract, months, amount, bank = '') => `${contract};${bank};${br(day(months))};${amount}`;

test('modelo reconhece todos os rótulos; "valor da parcela" não é tomado como principal', () => {
  const inspect = (header) => inspectScheduleFile({ bytes: Buffer.from(`${header}\n${header.split(';').map(() => 'x').join(';')}`), format: 'csv', delimiter: ';' }).mapping;
  assert.deepEqual(Object.keys(inspect(SCHEDULE_IMPORT_FIELDS.map(([, label]) => label).join(';'))).sort(), SCHEDULE_IMPORT_FIELDS.map(([key]) => key).sort());
  assert.deepEqual(inspect('Vencimento;Valor da parcela;Juros'), { due_on: 'Vencimento' });
  assert.deepEqual(REQUIRED_SCHEDULE_FIELDS, ['due_on', 'principal_amount']);
});

test('até 600 parcelas em CSV e XLSX; acima disso o arquivo é recusado', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => [new Date(Date.UTC(2027, i, 1)).toISOString().slice(0, 10), '10.5']);
  const mapping = { due_on: 'Data', principal_amount: 'Principal' };
  const csv = (n) => Buffer.from([['Data', 'Principal'], ...rows(n).map(([d, v]) => [d, v.replace('.', ',')])].map((r) => r.join(';')).join('\n'));
  assert.equal(readScheduleRows({ bytes: csv(600), format: 'csv', mapping }).rows.length, 600);
  assert.throws(() => readScheduleRows({ bytes: csv(601), format: 'csv', mapping }), { code: 'too_many_rows' });
  const sheet = readScheduleRows({ bytes: makeXlsx([['Data', 'Principal'], ...rows(120)]), format: 'xlsx', mapping });
  assert.deepEqual([sheet.rows.length, sheet.rows[0].values, sheet.rows[0].line], [120, { due_on: '2027-01-01', principal_amount: 10.5 }, 2]);
});

test('prévia: agrupa por operação, confere com o saldo e não grava', async () => {
  const shown = await preview(request(line('CCB 10', 2, '1.000,00'), line('ccb 10', 1, '2.000,00'), line('FN-1', 1, '500,00', 'banco dois')));
  assert.deepEqual(shown.operations.map((o) => [o.facility_id, o.state, o.lines]), [[A, 'new', [2, 3]], [C, 'new', [4]]], 'a instituição desfaz a ambiguidade');
  const [giro, other] = shown.operations;
  assert.deepEqual(giro.items.map((i) => i.due_on), [day(1), day(2)], 'as parcelas saem em ordem de data');
  assert.deepEqual([giro.summary.count, giro.summary.total, giro.coverage.usable, giro.coverage.difference], [2, 3000, true, 0]);
  assert.deepEqual([other.coverage.usable, other.coverage.reasons, other.coverage.difference], [false, ['balance_missing_or_invalid'], null]);
  assert.equal(rpcs.length, 0);
});

test('parcelas acima do saldo são avisadas antes de gravar, com o motivo do próprio calendário', async () => {
  const [row] = (await preview(request(line('CCB 10', 1, '3.000,01')))).operations;
  assert.deepEqual([row.state, row.coverage.usable, row.coverage.reasons, row.coverage.difference], ['new', false, ['principal_exceeds_balance'], -0.01]);
  assert.ok(SCHEDULE_COVERAGE.principal_exceeds_balance);
});

test('uma parcela com problema segura a operação inteira', async () => {
  const shown = await preview(request(line('CCB 10', 1, '1.000,00'), line('CCB 10', 1, '1.000,00'), 'CCB 10;;31/02/2027;10,00', 'CCB 10;;15/01/2030;', line('FN-1', 1, '5,00', 'Banco Sintético')));
  const [bad, good] = shown.operations;
  assert.equal(bad.state, 'invalid');
  assert.deepEqual(bad.errors.map((e) => [e.line, e.code]), [[4, 'invalid_date'], [5, 'required'], [3, 'repeated_due_date']]);
  assert.deepEqual(bad.items, []);
  assert.equal(good.state, 'new');
  for (const { code } of bad.errors) assert.ok(SCHEDULE_ROW_PROBLEMS[code], code);
  await assert.rejects(confirm(request(line('CCB 10', 1, '1,00'), line('CCB 10', 1, '1,00')), await preview(request(line('CCB 10', 1, '1,00'), line('CCB 10', 1, '1,00'))), [A]), (e) => e.code === 'schedule_import_not_writable');
});

test('contrato ambíguo ou desconhecido fica para a pessoa escolher; sem coluna de contrato vale a operação escolhida', async () => {
  const body = request(line('FN-1', 1, '500,00'), line('X9', 1, '10,00'));
  const shown = await preview(body);
  assert.deepEqual([shown.operations, shown.unresolved.map((u) => [u.key, u.lines])], [[], [['|fn-1', [2]], ['|x9', [3]]]]);
  assert.equal(shown.facilities.length, 3);
  assert.deepEqual((await preview({ ...body, facility_map: { '|fn-1': B } })).operations.map((o) => o.facility_id), [B]);
  assert.deepEqual((await preview({ ...body, facility_map: { '|fn-1': id(99) } })).operations, [], 'operação fora do alcance não resolve');
  const loose = request(line('', 1, '3.000,00'));
  assert.deepEqual((await preview(loose)).loose, [{ line: 2, field: 'contract_number', column: null, code: 'contract_required' }]);
  assert.deepEqual((await preview({ ...loose, facility_id: A })).operations.map((o) => [o.facility_id, o.state]), [[A, 'new']]);
  await assert.rejects(preview({ ...loose, facility_id: id(99) }), (e) => e.status === 404);
});

test('gravar usa a versão esperada; repetir não duplica; mudança vira substituição que a pessoa precisa marcar', async () => {
  const body = request(line('CCB 10', 1, '2.000,00'), line('CCB 10', 2, '1.000,00'));
  const shown = await preview(body);
  assert.equal((await confirm(body, shown, [A])).recorded, 1);
  assert.deepEqual(rpcs, [['fin_record_facility_schedule', { p_facility: A, p_items: [{ due_on: day(1), principal_amount: 2000 }, { due_on: day(2), principal_amount: 1000 }], p_expected: 0 }]]);
  await assert.rejects(confirm(body, shown, [A]), (e) => e.status === 409);
  assert.equal((await preview(body)).operations[0].state, 'duplicate');
  const changed = request(line('CCB 10', 1, '3.000,00'));
  const next = await preview(changed);
  assert.deepEqual([next.operations[0].state, next.operations[0].current], ['replace', { version: 1, count: 2, total: 3000 }]);
  await confirm(changed, next, [A]);
  assert.equal(rpcs[1][1].p_expected, 1);
});

test('falha parcial por operação, acesso negado e pedido fora do contrato', async () => {
  const body = request(line('CCB 10', 1, '1,00'), line('FN-1', 1, '1,00', 'Banco Dois'));
  const shown = await preview(body);
  fail = (args) => (args.p_facility === C ? 'schedule version conflict' : null);
  const out = await confirm(body, shown, [A, C]);
  assert.deepEqual([out.recorded, out.failed, /mudou em outra sessão/.test(out.rows[1].reason)], [1, 1, true]);
  await assert.rejects(call('preview', { ...body, value: 1 }), (e) => e.status === 400);
  await assert.rejects(call('confirm', { ...body, confirmation: true, preview_fingerprint: 'x', selected_facilities: [A, A] }), (e) => e.status === 400);
  await assert.rejects(call('apply', body), (e) => e.status === 405);
  await assert.rejects(call('preview', { ...body, mapping: { due_on: 'Vencimento' } }), (e) => /principal da parcela/.test(e.message));
});

test('operação encerrada não recebe cronograma', () => {
  const rows = [{ line: 2, values: { contract_number: 'Giro', due_on: day(1), principal_amount: 1 }, errors: [] }];
  const { operations } = classifySchedules(rows, { facilities: [{ id: A, name: 'Giro', status: 'matured', currency: 'BRL', schedule_version: 0 }], providers: [], repayments: [], balances: [] });
  assert.deepEqual([operations[0].state, operations[0].errors[0].code], ['invalid', 'facility_inactive']);
});
