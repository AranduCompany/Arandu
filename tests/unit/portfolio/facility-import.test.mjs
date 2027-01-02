import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { inspectFacilityFile, parseAmount, parseDay, parseRate, readFacilityRows } from '../../../lib/finance/facility-import.mjs';
import { canLeaveBlank, FACILITY_IMPORT_FIELDS, FACILITY_IMPORT_ROWS, REQUIRED_FACILITY_FIELDS, ROW_PROBLEMS } from '../../../lib/finance/facility-import-fields.mjs';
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
      if (name === 'fin_save_facility' && body.p_facility) {
        const row = db.fin_facilities.find((item) => item.id === body.p_facility);
        Object.assign(row, { name: body.p_name, kind: body.p_kind, approved_limit: body.p_approved_limit, principal_amount: body.p_principal, indexer: body.p_indexer, spread_pct_year: body.p_spread, rate_pct_year: body.p_rate, maturity_on: body.p_maturity, source_reference: body.p_source_reference, notes: body.p_notes });
        return Response.json(row.id);
      }
      if (name === 'fin_save_facility') {
        const row = { id: id(100 + db.fin_facilities.length), provider_id: body.p_provider, name: body.p_name, kind: body.p_kind, legal_entity_id: body.p_entity, currency: body.p_currency, approved_limit: body.p_approved_limit, principal_amount: body.p_principal, indexer: body.p_indexer, spread_pct_year: body.p_spread, rate_pct_year: body.p_rate, amortization: body.p_amortization, starts_on: body.p_starts, maturity_on: body.p_maturity, source_reference: body.p_source_reference };
        db.fin_facilities.push(row);
        return Response.json(row.id);
      }
      if (name === 'fin_record_facility_schedule') {
        const row = db.fin_facilities.find((item) => item.id === body.p_facility);
        if (body.p_expected !== (row.schedule_version ?? 0)) return Response.json({ code: 'P0001', message: 'schedule version conflict' }, { status: 400 });
        row.schedule_version = body.p_expected + 1;
        return Response.json(row.schedule_version);
      }
      db.fin_facility_balances.push({ facility_id: body.p_facility, as_of: body.p_as_of, outstanding_amount: body.p_outstanding, used_limit_amount: body.p_used_limit });
      return Response.json(id(900));
    }
    // A prévia lê o último saldo de cada operação e os das datas da planilha, nunca o histórico inteiro.
    const days = /^in\.\((.*)\)$/.exec(new URL(url).searchParams.get('as_of') ?? '')?.[1].split(',');
    const among = /^in\.\((.*)\)$/.exec(new URL(url).searchParams.get('facility_id') ?? '')?.[1].split(',');
    if (url.length > 8000) throw new Error('endereço longo demais para a fonte');
    if (name === 'fin_facility_balances' && !days) throw new Error('leu o histórico inteiro de saldos');
    const only = /^eq\.(.*)$/.exec(new URL(url).searchParams.get('id') ?? '')?.[1];
    const latest = () => [...new Map([...db.fin_facility_balances].sort((a, b) => a.as_of.localeCompare(b.as_of)).map((row) => [row.facility_id, row])).values()];
    const rows = (name === 'fin_facility_latest_balance' ? latest() : db[name] ?? []).filter((row) => (!only || row.id === only) && (!days || days.includes(row.as_of)) && (!among || among.includes(row.facility_id)));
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
const confirm = (body, shown, lines, updates) => call('confirm', { ...body, confirmation: true, preview_fingerprint: shown.fingerprint, selected_lines: lines, ...(updates ? { updates } : {}) });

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
  const text = `${HEADER}\nA1;Linha;Banco Sintético;;;;CDI + 2% a.m.;;;1.000,00;`;
  const { rows: [row] } = readFacilityRows({ bytes: Buffer.from(text), format: 'csv', delimiter: ';', mapping: mappingOf(text) });
  assert.ok(!('principal_amount' in row.values) && !('spread_pct_year' in row.values), 'vazio nunca vira zero');
  assert.deepEqual(row.errors.map((e) => e.code).sort(), ['balance_date_required', 'limit_or_principal', 'monthly_rate', 'required', 'required']);
  for (const error of row.errors) assert.ok(ROW_PROBLEMS[error.code]);
});

test('indexador com a taxa anual na mesma célula: cada parte vai para o seu campo, sem converter nem escolher', () => {
  const read = (indexer, spread = '') => { const text = `${HEADER}\nA1;Linha;Banco Sintético;;CCB;1.000,00;${indexer};${spread};;;`; const { rows: [row] } = readFacilityRows({ bytes: Buffer.from(text), format: 'csv', delimiter: ';', mapping: mappingOf(text), defaults: { currency: 'BRL' } }); return row.errors.length ? row.errors.map((e) => e.code) : [row.values.indexer, row.values.spread_pct_year, row.values.rate_pct_year]; };
  for (const cell of ['CDI + 2,35% a.a.', 'cdi+2,35%', 'DI + 2,35 % ao ano']) assert.deepEqual(read(cell), ['cdi', 2.35, undefined], cell);
  assert.deepEqual(read('IPCA + 6,5% a.a.'), ['ipca', 6.5, undefined]);
  assert.deepEqual(read('Pré 14,5% a.a.'), ['pre', undefined, 14.5]);
  assert.deepEqual(read('CDI + 2,35% a.a.', '2,35'), ['cdi', 2.35, undefined], 'mesma taxa nas duas colunas não é problema');
  assert.deepEqual(read('CDI + 2,35% a.a.', '2,40'), ['indexer_rate_differs']);
  assert.deepEqual(read('CDI + 0,2% a.m.'), ['monthly_rate'], 'taxa mensal não é convertida, e o motivo é dito');
  assert.deepEqual(read('CDI + 2,35'), ['unknown_indexer'], 'sem unidade, a leitura não prova que é percentual ao ano');
  assert.deepEqual(read('CDI 2,35%'), ['unknown_indexer']);
  for (const cell of ['110% CDI', '110% do CDI', '110,5 % DI + 1% a.a.']) assert.deepEqual(read(cell), ['indexer_percentage'], cell);
  for (const code of ['indexer_percentage', 'indexer_rate_differs', 'dash_value']) assert.ok(ROW_PROBLEMS[code]);
});

test('taxa na coluna de taxa: a unidade anual é lida, a mensal é dita, e o índice escrito nela não se perde', () => {
  const read = (cell, extra = {}) => { const { rows: [row] } = readFacilityRows({ bytes: Buffer.from(`Banco;Operação;Principal;Taxa\nBanco Sintético;Linha;1.000,00;${cell}`), format: 'csv', delimiter: ';',
    mapping: { provider: 'Banco', name: 'Operação', contract_number: 'Operação', principal_amount: 'Principal', rate_pct_year: 'Taxa' }, defaults: { kind: 'term_loan', currency: 'BRL' }, ...extra });
  return row.errors.length ? row.errors.map((e) => e.code) : [row.values.indexer, row.values.spread_pct_year, row.values.rate_pct_year]; };
  for (const cell of ['14,5% a.a.', '14,5 a.a.', '14,5% ao ano', '14,5%']) assert.deepEqual(read(cell), [undefined, undefined, 14.5], cell);
  for (const cell of ['1,95% a.m.', '1,95% am', '1,95% ao mês']) assert.deepEqual(read(cell), ['monthly_rate'], cell);
  assert.deepEqual(read('CDI + 2,1% a.a.'), ['cdi', 2.1, undefined]);
  assert.deepEqual(read('Pré 14,5% a.a.'), ['pre', undefined, 14.5]);
  assert.deepEqual(read('110% do CDI'), ['indexer_percentage']);
  assert.deepEqual(read('a combinar'), ['invalid_number']);
});

test('traço na taxa que a operação não usa não barra a linha; no spread do CDI, barra', () => {
  const read = (indexer, spread, rate) => readFacilityRows({ bytes: Buffer.from(`Contrato;Operação;Banco;Principal;Indexador;Spread;Taxa\nA1;Linha;Banco Sintético;1.000,00;${indexer};${spread};${rate}`), format: 'csv', delimiter: ';',
    mapping: { contract_number: 'Contrato', name: 'Operação', provider: 'Banco', principal_amount: 'Principal', indexer: 'Indexador', spread_pct_year: 'Spread', rate_pct_year: 'Taxa' }, defaults: { kind: 'term_loan', currency: 'BRL' } }).rows[0].errors.map((e) => `${e.field}:${e.code}`);
  assert.deepEqual(read('CDI', '2,1', '-'), []);
  assert.deepEqual(read('Pré', '–', '14,5'), []);
  assert.deepEqual(read('CDI', '-', '-'), ['spread_pct_year:dash_value']);
  assert.deepEqual(read('', '-', '-'), ['spread_pct_year:dash_value', 'rate_pct_year:dash_value']);
});

test('célula opcional que não deu para ler: a linha só entra sem ela pela escolha da pessoa, e contradição continua barrando', () => {
  const read = (line, leave_blank) => readFacilityRows({ bytes: Buffer.from(`${HEADER}\n${line}`), format: 'csv', delimiter: ';', mapping: mappingOf(`${HEADER}\n${line}`), defaults: { kind: 'term_loan', currency: 'BRL' }, leave_blank }).rows[0];
  const dash = 'A1;Linha;Banco Sintético;;;1.000,00;CDI;-;-;-;-';
  assert.ok(read(dash, false).errors.length && read(dash, false).errors.every(canLeaveBlank));
  const row = read(dash, true);
  assert.deepEqual(row.errors, []);
  assert.deepEqual(row.left.map(({ field }) => field).sort(), ['balance_as_of', 'maturity_on', 'outstanding_amount', 'spread_pct_year']);
  assert.ok(!('spread_pct_year' in row.values) && !('outstanding_amount' in row.values), 'traço não vira zero');
  const share = read('A1;Linha;Banco Sintético;;;1.000,00;110% do CDI;;;;', true);
  assert.deepEqual([share.values.indexer, share.values.spread_pct_year, share.left], ['cdi', undefined, [{ field: 'indexer', code: 'indexer_percentage' }]]);
  // Saldo com data ilegível não recebe a data declarada para a planilha: a célula diz outra coisa.
  assert.deepEqual(readFacilityRows({ bytes: Buffer.from(`${HEADER}\nA1;Linha;Banco Sintético;;;1.000,00;CDI;;;900,00;ontem`), format: 'csv', delimiter: ';', mapping: mappingOf(HEADER + '\nx'), defaults: { kind: 'term_loan', currency: 'BRL', balance_as_of: '2026-01-10' }, leave_blank: true }).rows[0].errors.map((e) => e.code), ['balance_date_required']);
  assert.deepEqual(read('A1;Linha;Banco Sintético;;;1.000,00;CDI + 2% a.a.;3;;;', true).errors.map((e) => e.code), ['indexer_rate_differs']);
  assert.deepEqual(read('A1;;Banco Sintético;;;-;CDI;;;;', true).errors.map((e) => e.code).sort(), ['limit_or_principal', 'required']);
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

test('planilha de tesouraria pela rota: data do saldo declarada, dado ilegível deixado de fora só por escolha, e o banco recebe vazio, não zero', async () => {
  const text = 'Posição da dívida;;;;;\nBanco;Operação;Valor contratado;Taxa;Saldo em 10/12/2026;Vencimento\nBanco Sintético;Conta garantida (matriz);800.000,00;1,95% a.m.;310.000,00;-\nTotal;;800.000,00;;310.000,00;';
  const { inspection } = await call('inspect', { file: fileOf(text) });
  assert.deepEqual([inspection.reading.identity, inspection.reading.totals, inspection.mapping.contract_number], ['name', 1, 'Operação']);
  const body = { file: fileOf(text), mapping: inspection.mapping, defaults: { kind: 'revolving_credit', currency: 'BRL', balance_as_of: '2026-12-10' } };
  const strict = await preview(body);
  assert.deepEqual([strict.rows[0].state, strict.rows[0].errors.map((e) => e.code).sort()], ['invalid', ['dash_value', 'monthly_rate']]);
  await assert.rejects(confirm(body, strict, [3]), (e) => e.status === 400);
  // A escolha faz parte do que foi mostrado: confirmar outra coisa com a mesma prévia é recusado.
  await assert.rejects(confirm({ ...body, leave_blank: true }, strict, [3]), (e) => e.status === 409);
  const shown = await preview({ ...body, leave_blank: true });
  assert.deepEqual([shown.rows[0].state, shown.rows[0].left.map((item) => item.field).sort()], ['new', ['maturity_on', 'rate_pct_year']]);
  assert.equal(rpcs.length, 0);
  assert.equal((await confirm({ ...body, leave_blank: true }, shown, [3])).imported, 1);
  const [[, facility], [, balance]] = rpcs;
  assert.deepEqual([facility.p_name, facility.p_rate, facility.p_maturity, facility.p_source_reference], ['Conta garantida (matriz)', null, null, 'Contrato Conta garantida (matriz)']);
  assert.deepEqual([balance.p_as_of, balance.p_outstanding], ['2026-12-10', 310000]);
});

test('contrato da rota: campos extras, seleção inválida e arquivo ilegível são recusados sem gravar', async () => {
  const body = { ...request(LINE), defaults: { currency: 'BRL' } };
  const shown = await preview(body);
  await assert.rejects(call('preview', { ...body, value: 1 }), (e) => e.status === 400);
  await assert.rejects(call('preview', { ...body, defaults: { kind: 'loan' } }), (e) => e.status === 400);
  await assert.rejects(call('preview', { ...body, defaults: { legal_entity_id: id(66) } }), (e) => e.status === 404);
  for (const day of ['07/04/2027', '2026-02-31', 20260101]) await assert.rejects(call('preview', { ...body, defaults: { balance_as_of: day } }), (e) => e.status === 400, String(day));
  await assert.rejects(call('preview', { ...body, leave_blank: 'sim' }), (e) => e.status === 400);
  await assert.rejects(confirm(body, shown, [2, 2]), (e) => e.status === 400);
  await assert.rejects(confirm(body, shown, [9]), (e) => e.status === 400);
  await assert.rejects(call('confirm', { ...body, preview_fingerprint: shown.fingerprint, selected_lines: [2] }), (e) => e.status === 400);
  await assert.rejects(call('inspect', { file: fileOf('a;a\n1;2') }), (e) => e.status === 400 && e.code === 'ambiguous_columns' && /cabeçalho/.test(e.message));
  await assert.rejects(call('inspect', { file: { ...fileOf('x'), format: 'xlsx' } }), (e) => e.status === 400 && !/zip|undefined/i.test(e.message));
  await assert.rejects(call('apply', body), (e) => e.status === 405);
  assert.equal(rpcs.length, 0);
});

// ---- planilha do mês seguinte: a mesma carteira volta com menos colunas ou com condições diferentes
const registered = async (...lines) => { const body = { ...request(...lines), defaults: { currency: 'BRL' } }; await confirm(body, await preview(body), lines.map((_, index) => index + 2)); rpcs = []; };
const sheet = (header, ...lines) => { const text = [header, ...lines].join('\n'); return { file: fileOf(text, 'dezembro.csv'), mapping: mappingOf(text) }; };
const MONTHLY = 'Contrato;Operação;Banco;Saldo devedor;Data do saldo';

test('planilha do mês só com saldo: colunas ausentes não são diferença nem falta, e a variação vem do último saldo', async () => {
  await registered(LINE);
  const body = sheet(MONTHLY, 'ccb 10/2026;CAPITAL DE GIRO;Banco Sintético;7.500.000,00;15/12/2026');
  const shown = await preview(body);
  const [row] = shown.rows;
  assert.deepEqual([row.state, row.errors, row.values.currency, row.values.kind], ['balance', [], 'BRL', 'term_loan'], 'moeda e tipo vêm do registro');
  assert.deepEqual(row.balance, { kind: 'newer', previous: { as_of: '2026-11-30', outstanding_amount: 8000000.5, used_limit_amount: null }, delta: -500000.5 });
  assert.equal((await confirm(body, shown, [2])).balances, 1);
  assert.deepEqual(rpcs.map(([name]) => name), ['fin_record_facility_balance'], 'o cadastro não é regravado');
  // A mesma planilha enxuta não cria operação nova: faltam os dados do cadastro.
  const other = await preview(sheet(MONTHLY, 'CCB 99;Outra;Banco Sintético;1.000,00;15/12/2026'));
  assert.equal(other.rows[0].state, 'invalid');
  assert.ok(other.rows[0].errors.some((error) => error.code === 'limit_or_principal'));
});

test('saldo mais antigo que o último é dito como histórico; do mesmo dia, como correção', async () => {
  await registered(LINE);
  const kinds = async (date, amount) => (await preview(sheet(MONTHLY, `CCB 10/2026;Capital de giro;Banco Sintético;${amount};${date}`))).rows[0].balance.kind;
  assert.equal(await kinds('31/10/2026', '9.000.000,00'), 'older');
  assert.equal(await kinds('30/11/2026', '8.100.000,00'), 'corrects');
});

test('condição diferente: mostra registro e planilha, e só muda pela escolha da pessoa', async () => {
  await registered(LINE);
  Object.assign(db.fin_facilities[0], { status: 'active', owner_id: ACTOR, review_after_days: 30, notes: 'Acordo com o gerente em outubro' });
  const body = { ...request(LINE.replace('2,35%', '3%').replace('8.000.000,50;30/11/2026', '7.000.000,00;15/12/2026')), defaults: { currency: 'BRL' } };
  const shown = await preview(body);
  const [row] = shown.rows;
  assert.deepEqual([row.state, row.changes, row.options, row.locked, row.completes], ['conflicting', [{ field: 'spread_pct_year', current: 2.35, incoming: 3 }], ['balance', 'update'], null, false]);
  await assert.rejects(confirm(body, shown, [2]), (e) => e.status === 400, 'marcar a linha não basta: a escolha é explícita');
  assert.equal(rpcs.length, 0);
  const only = await confirm(body, shown, [], { 2: 'balance' });
  assert.deepEqual([only.balances, only.updated, rpcs.map(([name]) => name)], [1, 0, ['fin_record_facility_balance']]);
  rpcs = [];
  const later = await preview(body);
  assert.deepEqual([later.rows[0].state, later.rows[0].options], ['conflicting', ['update']], 'o saldo já entrou; resta a condição');
  const out = await confirm(body, later, [], { 2: 'update' });
  assert.deepEqual([out.updated, out.rows[0].state, rpcs.length], [1, 'updated', 1]);
  const [, saved] = rpcs[0];
  assert.deepEqual([saved.p_spread, saved.p_owner, saved.p_review_days, saved.p_notes, saved.p_principal, saved.p_maturity], [3, ACTOR, 30, 'Acordo com o gerente em outubro', 9600000, '2028-06-15'], 'o que a planilha não muda volta como estava');
  assert.equal((await preview(body)).rows[0].state, 'duplicate');
});

test('o que não pode ser atualizado por planilha diz por quê', async () => {
  await registered(LINE);
  const read = async (patch, line, defaults = { currency: 'BRL' }) => { Object.assign(db.fin_facilities[0], { status: 'active', contract_id: null }, patch); return (await preview({ ...request(line), defaults })).rows[0]; };
  const changed = LINE.replace('2,35%', '3%').replace('30/11/2026', '15/12/2026');
  assert.deepEqual([(await read({ contract_id: id(70) }, changed)).locked, (await read({ contract_id: id(70) }, changed)).options], ['contract', ['balance']]);
  assert.equal((await read({ status: 'closed' }, changed)).locked, 'inactive');
  const foreign = await read({}, changed, { currency: 'USD' });
  assert.deepEqual([foreign.locked, foreign.options], ['currency', []], 'outra moeda: nem o saldo entra');
  // Índice novo sem a taxa nova juntaria o índice de um contrato com a taxa do outro.
  assert.equal((await read({}, LINE.replace(';CDI;2,35%;', ';IPCA;;'))).locked, 'indexer');
  const fixed = await preview(sheet('Contrato;Operação;Banco;Indexador;Taxa fixa', 'CCB 10/2026;Capital de giro;Banco Sintético;Prefixado;14%'));
  assert.deepEqual(fixed.rows[0].changes, [{ field: 'indexer', current: 'cdi', incoming: 'pre' }, { field: 'rate_pct_year', current: null, incoming: 14 }, { field: 'spread_pct_year', current: 2.35, incoming: null }]);
});

test('operação registrada à mão é ligada ao contrato pela pessoa, uma vez só', async () => {
  await registered(LINE);
  Object.assign(db.fin_facilities[0], { source_reference: null, status: 'active' });
  const body = { ...request(LINE.replace('2,35%', '3%')), defaults: { currency: 'BRL' } };
  const shown = await preview(body);
  assert.deepEqual([shown.rows[0].state, shown.rows[0].similar_id], ['review', db.fin_facilities[0].id]);
  const mapped = { ...body, facility_map: { [shown.rows[0].key]: shown.rows[0].similar_id } };
  const same = await preview(mapped);
  assert.deepEqual([same.rows[0].state, same.rows[0].differences], ['conflicting', ['spread_pct_year']]);
  await confirm(mapped, same, [], { 2: 'update' });
  assert.equal(db.fin_facilities.length, 1, 'não duplica a operação');
  assert.equal(db.fin_facilities[0].source_reference, 'Contrato CCB 10/2026');
  assert.equal((await preview(body)).rows[0].state, 'duplicate', 'o próximo arquivo reconhece sozinho');
});

test('planilha enxuta e operação registrada à mão: a pessoa pode dizer que é a mesma, mas ela não entra como nova', async () => {
  await registered(LINE);
  Object.assign(db.fin_facilities[0], { source_reference: 'Cédula do gerente', status: 'active' });
  const body = sheet(MONTHLY, 'CCB 10/2026;Capital de giro;Banco Sintético;7.500.000,00;15/12/2026');
  const shown = await preview(body);
  assert.deepEqual([shown.rows[0].state, shown.rows[0].incomplete], ['review', true]);
  await assert.rejects(confirm(body, shown, [2]), (e) => e.status === 400);
  const mapped = { ...body, facility_map: { [shown.rows[0].key]: shown.rows[0].similar_id } };
  const same = await preview(mapped);
  assert.equal(same.rows[0].state, 'balance');
  assert.equal((await confirm(mapped, same, [2])).balances, 1);
  assert.equal(db.fin_facilities.length, 1);
});

test('operação registrada que não veio na planilha é listada, não encerrada', async () => {
  await registered(LINE, LINE.replace('CCB 10/2026;Capital de giro', 'B2;Segunda').replace('2028', '2029'));
  const body = { ...request(LINE.replace('30/11/2026', '15/12/2026')), defaults: { currency: 'BRL' } };
  const shown = await preview(body);
  assert.deepEqual(shown.absent.map((row) => row.name), ['Segunda']);
  await confirm(body, shown, [2]);
  assert.ok(rpcs.every(([name]) => name === 'fin_record_facility_balance'));
});

test('escolha fora das opções da linha é recusada sem gravar', async () => {
  await registered(LINE);
  const body = { ...request(LINE.replace('2,35%', '3%')), defaults: { currency: 'BRL' } };
  const shown = await preview(body);
  assert.deepEqual(shown.rows[0].options, ['update']);
  await assert.rejects(confirm(body, shown, [], { 2: 'balance' }), (e) => e.status === 400);
  await assert.rejects(confirm(body, shown, [], { 2: 'delete' }), (e) => e.status === 400);
  await assert.rejects(confirm(body, shown, [], { 9: 'update' }), (e) => e.status === 400);
  await assert.rejects(confirm(body, shown, []), (e) => e.status === 400);
  assert.equal(rpcs.length, 0);
});

// Parcelas na mesma planilha: a conta é a do formulário de cronogramas, e o que falta ou não combina é dito, não escolhido.
const PLAN = 'Contrato;Operação;Banco;Tipo;Principal;Indexador;Taxa;Amortização;Vencimento;Próxima parcela;Periodicidade;Parcelas restantes;Saldo devedor;Data do saldo';
const planRow = (n, { amortization = 'SAC', maturity = '10/12/2028', next = '10/01/2027', every = 'Mensal', left = '24', balance = '2.400.000,00', index = 'CDI', day = '20/12/2026' } = {}) => `P${n};Operação ${n};Banco Sintético;CCB;3.000.000,00;${index};;${amortization};${maturity};${next};${every};${left};${balance};${day}`;
const DAY = '2026-12-27';
const planned = (...rows) => { const text = [PLAN, ...rows].join('\n'); return { file: fileOf(text), mapping: mappingOf(text), defaults: { currency: 'BRL' } }; };
const on = (day, run) => async (t) => { t.mock.timers.enable({ apis: ['Date'], now: new Date(`${day}T15:00:00Z`) }); await run(t); };

test('planilha com amortização, próxima parcela e periodicidade: o cronograma entra junto, pelo saldo', on(DAY, async () => {
  const body = planned(planRow(1), planRow(2, { amortization: 'Bullet', next: '', every: '', left: '' }), planRow(3, { every: 'Trimestral', left: '' , maturity: '10/10/2028' }));
  assert.deepEqual([body.mapping.next_installment_on, body.mapping.installment_every, body.mapping.installments_left], ['Próxima parcela', 'Periodicidade', 'Parcelas restantes']);
  const shown = await preview(body);
  assert.deepEqual(shown.rows.map((row) => row.schedule), [
    { system: 'sac', every: 1, count: 24, first: '2027-01-10', last: '2028-12-10', total: 2400000 },
    { system: 'bullet', every: null, count: 1, first: '2028-12-10', last: '2028-12-10', total: 2400000 },
    { system: 'sac', every: 3, count: 8, first: '2027-01-10', last: '2028-10-10', total: 2400000 }]);
  const out = await confirm(body, shown, [2, 3, 4]);
  assert.deepEqual([out.imported, out.schedules, out.without_schedule], [3, 3, 0]);
  const saved = rpcs.filter(([name]) => name === 'fin_record_facility_schedule').map(([, sent]) => sent);
  assert.deepEqual(saved.map((sent) => [sent.p_expected, sent.p_items.length]), [[0, 24], [0, 1], [0, 8]]);
  for (const { p_items } of saved) assert.equal(p_items.reduce((sum, item) => sum + Math.round(item.principal_amount * 100), 0), 240000000, 'as parcelas somam o saldo');
  assert.deepEqual((await preview(body)).rows.map((row) => [row.state, row.schedule]), [['duplicate', { kept: true }], ['duplicate', null], ['duplicate', { kept: true }]], 'repetir não troca o cronograma');
}));

test('o que falta ou não combina: a operação entra sem cronograma, e a linha diz por quê', on(DAY, async () => {
  const cases = [
    [{ amortization: '' }, 'falta a amortização'], [{ every: '', next: '' }, 'faltam a próxima parcela e a periodicidade'],
    [{ amortization: 'Price' }, 'na Price com taxa variável, o principal de cada parcela muda com o índice'], [{ amortization: 'Price', index: 'Prefixado' }, 'na Price, a conta precisa da taxa mensal do contrato'],
    [{ amortization: 'Customizada' }, 'a amortização é própria do contrato, e as parcelas precisam vir dele'], [{ balance: '', day: '' }, 'falta o saldo devedor a repartir'],
    [{ left: '18' }, 'as 18 parcelas terminariam em 10/06/2028, e o vencimento é 10/12/2028'], [{ every: 'Semestral', left: '', maturity: '10/12/2028' }, 'falta o número de parcelas restantes: a conta até o vencimento, em 10/12/2028, não fecha'],
    [{ next: '15/12/2026' }, 'a próxima parcela, em 15/12/2026, não é depois do saldo, de 20/12/2026'], [{ next: '22/12/2026' }, 'a próxima parcela, em 22/12/2026, já passou, e o saldo é de 20/12/2026']
  ];
  const body = planned(...cases.map(([options], n) => planRow(n, options)));
  const shown = await preview(body);
  assert.deepEqual(shown.rows.map((row) => [row.state, row.schedule.missing]), cases.map(([, text]) => ['new', text]));
  const out = await confirm(body, shown, shown.rows.map((row) => row.line));
  assert.deepEqual([out.imported, out.schedules, rpcs.some(([name]) => name === 'fin_record_facility_schedule')], [10, 0, false]);
}));

test('periodicidade ou número de parcelas ilegível barra a linha até a pessoa escolher registrar sem ele', on(DAY, async () => {
  const body = planned(planRow(1, { every: 'Bimestral', left: '12/36' }));
  const [row] = (await preview(body)).rows;
  assert.deepEqual([row.state, row.errors.map((error) => error.code)], ['invalid', ['unknown_period', 'invalid_count']]);
  assert.ok(row.errors.every((error) => canLeaveBlank(error) && ROW_PROBLEMS[error.code]));
  const [kept] = (await preview({ ...body, leave_blank: true })).rows;
  assert.deepEqual([kept.state, kept.schedule.missing], ['new', 'falta a periodicidade']);
}));

test('operação já registrada sem cronograma: a mesma planilha, com as parcelas, completa o registro', on(DAY, async () => {
  const bare = planned(planRow(1, { amortization: '', next: '', every: '', left: '' }), planRow(2, { next: '', every: '', left: '' }));
  await confirm(bare, await preview(bare), [2, 3]);
  rpcs = [];
  const body = planned(planRow(1), planRow(2));
  const shown = await preview(body);
  // A primeira também não tinha a amortização: completar o registro é escolha da pessoa. A segunda só ganha as parcelas.
  assert.deepEqual(shown.rows.map((row) => [row.state, row.completes ?? null, row.options ?? null, row.schedule.count]), [['conflicting', true, ['update'], 24], ['schedule', null, null, 24]]);
  const out = await confirm(body, shown, [3], { 2: 'update' });
  assert.deepEqual([out.updated, out.schedules, out.rows.map((row) => row.state).sort()], [1, 2, ['schedule_recorded', 'updated']]);
  assert.deepEqual(rpcs.map(([name]) => name).sort(), ['fin_record_facility_schedule', 'fin_record_facility_schedule', 'fin_save_facility'], 'o saldo igual não é gravado de novo');
}));

test('contrato vinculado: o registro não muda por planilha, mas as parcelas que não o contradizem entram', on(DAY, async () => {
  const bare = planned(planRow(1, { amortization: '', next: '', every: '', left: '' }));
  await confirm(bare, await preview(bare), [2]);
  db.fin_facilities[0].contract_id = id(700);
  const body = planned(planRow(1)), shown = await preview(body);
  assert.deepEqual([shown.rows[0].locked, shown.rows[0].options], ['contract', ['schedule']]);
  rpcs = [];
  const out = await confirm(body, shown, [], { 2: 'schedule' });
  assert.deepEqual([out.rows[0].state, rpcs.map(([name]) => name)], ['schedule_recorded', ['fin_record_facility_schedule']]);
  // Com outro vencimento no registro, as parcelas da planilha contradizem o que vale: não são oferecidas.
  db.fin_facilities[0].schedule_version = 0; db.fin_facilities[0].maturity_on = '2030-01-10';
  assert.deepEqual((await preview(body)).rows[0].options, []);
}));

test('saldo mais antigo que o registrado não muda o que as parcelas repartem; e falha no cronograma não esconde o que entrou', on(DAY, async () => {
  const bare = planned(planRow(1, { next: '', every: '', left: '' }));
  await confirm(bare, await preview(bare), [2]);
  const older = await preview(planned(planRow(1, { day: '30/11/2026', balance: '2.500.000,00' })));
  assert.deepEqual([older.rows[0].state, older.rows[0].balance.kind, older.rows[0].schedule.total], ['balance', 'older', 2400000]);
  fail = (name) => (name === 'fin_record_facility_schedule' ? 'invalid schedule' : null);
  const body = planned(planRow(2)), out = await confirm(body, await preview(body), [2]);
  assert.deepEqual([out.imported, out.schedules, out.without_schedule, out.rows[0].schedule], [1, 0, 1, 'failed']);
}));

test('carteira grande entra de uma planilha só; acima do limite, diz qual é', on(DAY, async () => {
  const rows = Array.from({ length: FACILITY_IMPORT_ROWS }, (_, i) => planRow(i + 1));
  const body = planned(...rows), shown = await preview(body);
  assert.equal(shown.stats.new, 300);
  assert.equal((await confirm(body, shown, shown.rows.map((row) => row.line))).schedules, 300);
  assert.equal((await preview(body)).stats.duplicate, 300);
  await assert.rejects(call('inspect', { file: fileOf([PLAN, ...rows, planRow(301)].join('\n')) }), (e) => e.status === 400 && /passa de 300 operações/.test(e.message));
}));
