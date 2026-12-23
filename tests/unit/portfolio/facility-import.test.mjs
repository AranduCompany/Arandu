import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { inspectFacilityFile, parseAmount, parseDay, parseRate, readFacilityRows } from '../../../lib/finance/facility-import.mjs';
import { FACILITY_IMPORT_FIELDS, REQUIRED_FACILITY_FIELDS, ROW_PROBLEMS } from '../../../lib/finance/facility-import-fields.mjs';
import { makeXlsx } from '../../fixtures/document-intelligence/builders.mjs';

// Importação de operações de dívida por planilha (ARA-58): leitura sem adivinhação e gravação pelas funções existentes.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1); const ENT = id(2); const BANK = id(3); const ACTOR = id(4);
const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });
let db; let rpcs; let fail;
beforeEach(() => {
  db = { fin_providers: [{ id: BANK, name: 'Banco Sintético' }], fin_legal_entities: [{ id: ENT, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', tax_identifier: '11222333000181' }], fin_facilities: [], fin_facility_balances: [] };
  rpcs = []; fail = () => null;
  globalThis.fetch = async (url, options = {}) => {
    const name = new URL(url).pathname.split('/').at(-1);
    if (name === 'fin_organizations') return Response.json([{ id: ORG, kind: 'BUYER' }]);
    if (name.startsWith('fin_') && options.method === 'POST') {
      const body = JSON.parse(options.body);
      const error = fail(name, body);
      if (error) return Response.json({ code: 'P0001', message: error }, { status: 400 });
      rpcs.push([name, body]);
      if (name === 'fin_save_facility') {
        const row = { id: id(100 + db.fin_facilities.length), provider_id: body.p_provider, name: body.p_name, kind: body.p_kind, legal_entity_id: body.p_entity, currency: body.p_currency, approved_limit: body.p_approved_limit, principal_amount: body.p_principal, indexer: body.p_indexer, spread_pct_year: body.p_spread, rate_pct_year: body.p_rate, amortization: body.p_amortization, starts_on: body.p_starts, maturity_on: body.p_maturity, source_reference: body.p_source_reference };
        db.fin_facilities.push(row);
        return Response.json(row.id);
      }
      db.fin_facility_balances.push({ facility_id: body.p_facility, as_of: body.p_as_of, outstanding_amount: body.p_outstanding, used_limit_amount: body.p_used_limit });
      return Response.json(id(900));
    }
    const rows = db[name] ?? [];
    return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } });
  };
});
async function call(sub, body) {
  const text = JSON.stringify({ organization_id: ORG, ...body });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: `/api/finance/facility-imports/${sub}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, `facility-imports/${sub}`, { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'jwt' }), enforceRateLimit: async () => {} });
  return res.payload;
}
const HEADER = 'Contrato;Operação;Banco;Empresa;Tipo;Principal;Indexador;Spread;Vencimento;Saldo devedor;Data do saldo';
const LINE = 'CCB 10/2026;Capital de giro;banco sintetico;Vitta;CCB;R$ 9.600.000,00;CDI;2,35%;15/06/2028;8.000.000,50;30/11/2026';
const fileOf = (text, name = 'dividas.csv') => ({ name, format: 'csv', content_base64: Buffer.from(text).toString('base64') });
const mappingOf = (text) => inspectFacilityFile({ bytes: Buffer.from(text), format: 'csv', delimiter: ';' }).mapping;
const request = (...lines) => { const text = [HEADER, ...lines].join('\n'); return { file: fileOf(text), mapping: mappingOf(text) }; };
const preview = async (body) => (await call('preview', body)).preview;
const confirm = (body, shown, lines) => call('confirm', { ...body, confirmation: true, preview_fingerprint: shown.fingerprint, selected_lines: lines });

test('números, taxas e datas: lê o formato declarado e recusa o ambíguo', () => {
  assert.deepEqual(parseAmount('R$ 1.234.567,89'), { value: 1234567.89 });
  assert.deepEqual(parseAmount('1,234.50', { format: 'intl' }), { value: 1234.5 });
  assert.deepEqual(parseAmount('1234.56'), { error: 'invalid_number' }, 'ponto decimal numa planilha brasileira não é lido como milhar');
  assert.deepEqual(parseAmount('12.345', { xlsx: true }), { error: 'ambiguous_number' });
  assert.deepEqual(parseAmount('9.6E6', { xlsx: true }), { value: 9600000 });
  assert.deepEqual(parseAmount('-10'), { error: 'negative_number' });
  assert.deepEqual(parseAmount('10,005'), { error: 'too_many_decimals' });
  assert.deepEqual(parseRate('2,35%', { format: 'br' }), { value: 2.35 });
  assert.deepEqual(parseRate('0.0235', { xlsx: true, rateFormat: 'fraction' }), { value: 2.35 });
  assert.deepEqual(parseRate('2,35%', { format: 'br', rateFormat: 'fraction' }), { value: 2.35 }, 'o sinal de % vale mais que a opção');
  assert.deepEqual(parseRate('250', { format: 'br' }), { error: 'rate_out_of_range' });
  assert.deepEqual(parseDay('15/06/2028'), { value: '2028-06-15' });
  assert.deepEqual(parseDay('31/02/2028'), { error: 'invalid_date' });
  assert.deepEqual(parseDay('45292', { xlsx: true }), { value: '2024-01-01' });
  assert.deepEqual(parseDay('45292', { xlsx: true, date1904: true }), { error: 'date_system_1904' });
  assert.deepEqual(parseDay('45292'), { error: 'invalid_date' });
});

test('modelo: todo rótulo é reconhecido e só os três campos de identificação são obrigatórios', () => {
  const header = FACILITY_IMPORT_FIELDS.map(([, label]) => label).join(';');
  const { mapping } = inspectFacilityFile({ bytes: Buffer.from(`\uFEFF${header}\n${FACILITY_IMPORT_FIELDS.map(() => 'x').join(';')}`), format: 'csv', delimiter: ';' });
  assert.deepEqual(Object.keys(mapping).sort(), FACILITY_IMPORT_FIELDS.map(([key]) => key).sort());
  assert.deepEqual(REQUIRED_FACILITY_FIELDS, ['contract_number', 'name', 'provider']);
});

test('célula vazia fica ausente e cada problema tem coluna e texto', () => {
  const text = `${HEADER}\nA1;Linha;Banco Sintético;;;;CDI + 2%;;;1.000,00;`;
  const { rows: [row] } = readFacilityRows({ bytes: Buffer.from(text), format: 'csv', delimiter: ';', mapping: mappingOf(text) });
  assert.ok(!('principal_amount' in row.values) && !('spread_pct_year' in row.values), 'vazio nunca vira zero');
  assert.deepEqual(row.errors.map((e) => e.code).sort(), ['balance_date_required', 'limit_or_principal', 'required', 'required', 'unknown_indexer']);
  for (const error of row.errors) assert.ok(ROW_PROBLEMS[error.code]);
});

test('linha de CSV com colunas sobrando é recusada: os valores estariam deslocados', () => {
  const mapping = { contract_number: 'n', name: 'nome', provider: 'banco', approved_limit: 'limite' };
  const read = (line) => readFacilityRows({ bytes: Buffer.from(`n,nome,banco,limite\n${line}`), format: 'csv', delimiter: ',', mapping, defaults: { kind: 'term_loan', currency: 'BRL' } }).rows[0].errors.map((error) => error.code);
  assert.deepEqual(read('1,Giro,Banco,1500,50'), ['unexpected_columns']);
  assert.deepEqual(read('1,Giro,Banco,"1500,50"'), []);
  assert.deepEqual(read('1,Giro,Banco,1500,,'), [], 'separadores vazios no fim não mudam a leitura');
});

test('XLSX: data em número de série e valor decimal', async () => {
  const bytes = makeXlsx([['Contrato', 'Operação', 'Banco', 'Tipo', 'Moeda', 'Principal', 'Vencimento'], ['X1', 'Giro', 'Banco Sintético', 'Capital de giro', 'BRL', '9600000.5', '45292']]);
  const { mapping } = inspectFacilityFile({ bytes, format: 'xlsx' });
  const { rows: [row] } = readFacilityRows({ bytes, format: 'xlsx', mapping });
  assert.deepEqual([row.errors, row.values.principal_amount, row.values.maturity_on], [[], 9600000.5, '2024-01-01']);
});

test('inspecionar e prévia não gravam nem devolvem células antes da hora', async () => {
  const body = request(LINE);
  const { inspection } = await call('inspect', { file: body.file });
  assert.equal(inspection.row_count, 1);
  assert.doesNotMatch(JSON.stringify(inspection), /Capital de giro/);
  const shown = await preview({ ...body, defaults: { currency: 'BRL' } });
  assert.deepEqual([shown.rows[0].state, shown.rows[0].values.provider_id, shown.rows[0].values.legal_entity_id, shown.rows[0].values.spread_pct_year], ['new', BANK, ENT, 2.35]);
  assert.deepEqual(shown.totals, [{ currency: 'BRL', rows: 1, outstanding: 8000000.5, without_outstanding: 0 }]);
  assert.equal(rpcs.length, 0);
});

test('confirmar grava operação e saldo; repetir não duplica; mês seguinte só acrescenta o saldo', async () => {
  const body = { ...request(LINE), defaults: { currency: 'BRL' } };
  const shown = await preview(body);
  const out = await confirm(body, shown, [2]);
  assert.deepEqual([out.imported, out.failed, out.rows[0].state], [1, 0, 'imported']);
  assert.deepEqual(rpcs.map(([name]) => name), ['fin_save_facility', 'fin_record_facility_balance']);
  assert.deepEqual([rpcs[0][1].p_source, rpcs[0][1].p_source_reference, rpcs[1][1].p_as_of, rpcs[1][1].p_used_limit], ['import', 'Contrato CCB 10/2026', '2026-11-30', null]);
  await assert.rejects(confirm(body, shown, [2]), (e) => e.status === 409, 'a prévia antiga não vale depois da gravação');
  const again = await preview(body);
  assert.equal(again.rows[0].state, 'duplicate');
  await assert.rejects(confirm(body, again, [2]), (e) => e.status === 400);
  const next = { ...request(LINE.replace('8.000.000,50;30/11/2026', '7.500.000,00;15/12/2026')), defaults: { currency: 'BRL' } };
  const monthly = await preview(next);
  assert.equal(monthly.rows[0].state, 'balance');
  assert.equal((await confirm(next, monthly, [2])).balances, 1);
  assert.equal(db.fin_facilities.length, 1);
  assert.equal(db.fin_facility_balances.length, 2);
});

test('diferença não sobrescreve, parecida pede conferência e repetida na planilha é recusada', async () => {
  const defaults = { currency: 'BRL' };
  const first = { ...request(LINE), defaults };
  await confirm(first, await preview(first), [2]);
  const shown = await preview({ ...request(LINE.replace('2,35%', '3%'), LINE.replace('CCB 10/2026', 'CCB 11'), LINE.replace('CCB 10/2026', 'ccb 11')), defaults });
  assert.deepEqual(shown.rows.map((r) => r.state), ['conflicting', 'review', 'invalid']);
  assert.deepEqual(shown.rows[0].differences, ['spread_pct_year']);
  assert.equal(shown.rows[1].similar, 'Capital de giro');
  assert.equal(shown.rows[2].errors[0].code, 'repeated_contract');
});

test('instituição sem cadastro é resolvida pela pessoa; empresa desconhecida não cai em outra', async () => {
  const body = { ...request(LINE.replace('banco sintetico', 'Banco Novo'), LINE.replace('CCB 10/2026', 'B2').replace(';Vitta;', ';11.222.333/0001-81;'), LINE.replace('CCB 10/2026', 'B3').replace(';Vitta;', ';Outra Ltda;')), defaults: { currency: 'BRL', legal_entity_id: ENT } };
  const shown = await preview(body);
  assert.deepEqual(shown.rows.map((r) => r.state), ['unresolved', 'new', 'invalid']);
  assert.deepEqual(shown.unresolved_providers, [{ key: 'banco novo', name: 'Banco Novo', lines: [2] }]);
  assert.equal(shown.rows[2].errors[0].code, 'unknown_entity');
  assert.equal((await preview({ ...body, provider_map: { 'banco novo': BANK } })).rows[0].state, 'new');
  assert.equal((await preview({ ...body, provider_map: { 'banco novo': id(77) } })).rows[0].state, 'unresolved', 'instituição fora do alcance não resolve');
});

test('falha parcial é relatada por linha; acesso negado na primeira sai como erro', async () => {
  const body = { ...request(LINE, LINE.replace('CCB 10/2026;Capital de giro', 'B2;Segunda').replace('2028', '2029')), defaults: { currency: 'BRL' } };
  const shown = await preview(body);
  assert.deepEqual(shown.rows.map((r) => r.state), ['new', 'new']);
  fail = (name) => (name === 'fin_save_facility' ? 'forbidden' : null);
  await assert.rejects(confirm(body, shown, [2, 3]), (e) => e.status === 403);
  fail = (name, args) => (name === 'fin_record_facility_balance' || args.p_name === 'Segunda' ? 'invalid facility' : null);
  const out = await confirm(body, shown, [2, 3]);
  assert.deepEqual(out.rows.map((r) => r.state), ['imported_without_balance', 'failed']);
  assert.deepEqual([out.imported, out.without_balance, out.failed], [1, 1, 1]);
  fail = () => null;
  assert.deepEqual((await preview(body)).rows.map((r) => r.state), ['balance', 'new'], 'a nova prévia retoma só o que faltou');
});

test('contrato da rota: campos extras, seleção inválida e arquivo ilegível são recusados sem gravar', async () => {
  const body = { ...request(LINE), defaults: { currency: 'BRL' } };
  const shown = await preview(body);
  await assert.rejects(call('preview', { ...body, value: 1 }), (e) => e.status === 400);
  await assert.rejects(call('preview', { ...body, defaults: { kind: 'loan' } }), (e) => e.status === 400);
  await assert.rejects(call('preview', { ...body, defaults: { legal_entity_id: id(66) } }), (e) => e.status === 404);
  await assert.rejects(confirm(body, shown, [2, 2]), (e) => e.status === 400);
  await assert.rejects(confirm(body, shown, [9]), (e) => e.status === 400);
  await assert.rejects(call('confirm', { ...body, preview_fingerprint: shown.fingerprint, selected_lines: [2] }), (e) => e.status === 400);
  await assert.rejects(call('inspect', { file: fileOf('a;a\n1;2') }), (e) => e.status === 400 && e.code === 'ambiguous_columns' && /cabeçalho/.test(e.message));
  await assert.rejects(call('inspect', { file: { ...fileOf('x'), format: 'xlsx' } }), (e) => e.status === 400 && !/zip|undefined/i.test(e.message));
  await assert.rejects(call('apply', body), (e) => e.status === 405);
  assert.equal(rpcs.length, 0);
});
