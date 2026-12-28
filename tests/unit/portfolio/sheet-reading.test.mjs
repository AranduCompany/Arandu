import test from 'node:test';
import assert from 'node:assert/strict';
import { readSheet, decodeCsv } from '../../../lib/finance/sheet-reading.mjs';
import { inspectFacilityFile, readFacilityRows } from '../../../lib/finance/facility-import.mjs';
import { inspectPaymentFile, readPaymentRows } from '../../../lib/finance/payment-import.mjs';
import { inspectScheduleFile, readScheduleRows } from '../../../lib/finance/schedule-import.mjs';
import { dayInColumn, FACILITY_IMPORT_FIELDS, REQUIRED_FACILITY_FIELDS, readingNotes } from '../../../lib/finance/facility-import-fields.mjs';
import { makeXlsx, makeZip } from '../../fixtures/document-intelligence/builders.mjs';

// Leitura da planilha como ela sai do Excel, do banco ou do ERP (ARA-34). Dados sintéticos.
const HEADER = 'Contrato;Operação;Instituição;Tipo;Moeda;Principal';
const LINE = 'CCB 1;Capital de giro;Banco São João;CCB;BRL;1.000,00';
const latin = (text) => Buffer.from(text, 'latin1');
const sheet = (bytes, options = {}) => readSheet({ bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes), format: 'csv', fields: FACILITY_IMPORT_FIELDS, required: REQUIRED_FACILITY_FIELDS, ...options });

test('CSV comum do Excel em português (Windows-1252) é lido com os acentos, e a tela diz', () => {
  const out = sheet(latin(`${HEADER}\r\n${LINE}\r\n`));
  assert.deepEqual([out.columns[1], out.rows[0].cells[2], out.reading.encoding], ['Operação', 'Banco São João', 'windows-1252']);
  assert.match(readingNotes(out.reading).join(' '), /Confira os acentos/);
  assert.equal(sheet(`${HEADER}\n${LINE}`).reading.encoding, 'utf-8');
  assert.deepEqual(readingNotes(sheet(`${HEADER}\n${LINE}`).reading, ';'), [], 'arquivo sem ajuste não gera aviso');
  // UTF-16 e binário não viram texto trocado: são recusados.
  assert.throws(() => decodeCsv(Buffer.from(`\uFEFF${HEADER}`, 'utf16le')), { code: 'invalid_utf8' });
  assert.throws(() => decodeCsv(Buffer.from([0x41, 0x81, 0x42])), { code: 'invalid_utf8' });
});

test('título e filtros acima do cabeçalho ficam de fora e a linha informada é a do arquivo', () => {
  const out = sheet(`Posição de contratos;;;;;\n;;;;;\nEmitido em;25/12/2026;;;;\n${HEADER}\n${LINE}\n\n${LINE.replace('CCB 1', 'CCB 2')}\n`);
  assert.deepEqual([out.columns.length, out.rows.map((row) => row.line), out.reading.header_line, out.reading.skipped], [6, [5, 7], 4, 2]);
  assert.deepEqual(readingNotes(out.reading), ['O cabeçalho está na linha 4. As 2 linhas com texto acima dele ficaram de fora.']);
  // Quebra de linha dentro de aspas não desloca a contagem.
  assert.deepEqual(sheet(`${HEADER}\r\nCCB 1;"Capital\r\nde giro";Banco;CCB;BRL;1,00\r\n${LINE}`).rows.map((row) => row.line), [2, 4]);
});

test('cabeçalho só é procurado abaixo quando é reconhecido; senão vale a primeira linha, como antes', () => {
  assert.deepEqual(sheet('Nº;Nome;Casa\n1;Giro;Banco').columns, ['Nº', 'Nome', 'Casa']);
  // Linha de dados que repete nomes conhecidos não toma o lugar de um cabeçalho com o mesmo número de colunas.
  assert.deepEqual(sheet('Código A;Texto B;Casa C\ncontrato;operacao;banco\n1;2;3').columns, ['Código A', 'Texto B', 'Casa C']);
  assert.throws(() => sheet('a;a\n1;2'), { code: 'ambiguous_columns' });
  assert.throws(() => sheet(HEADER), { code: 'invalid_row_count' });
});

test('coluna toda vazia sai; coluna com dado e sem nome é recusada', () => {
  const out = sheet(`;${HEADER};;\n;${LINE};;\n`);
  assert.deepEqual([out.columns[0], out.columns.length, out.rows[0].cells[0]], ['Contrato', 6, 'CCB 1']);
  assert.throws(() => sheet(`${HEADER};\n${LINE};observação\n`), { code: 'ambiguous_columns' });
});

test('separador: o outro só vale na inspeção e quando mostra um cabeçalho conhecido', () => {
  const comma = 'Contrato,Operação,Instituição,Principal\n1,Giro,Banco,"1.000,00"';
  const { reading } = sheet(comma, { detect: true });
  assert.equal(reading.delimiter, ',');
  assert.deepEqual(readingNotes(reading, ';'), ['O separador deste arquivo é a vírgula.']);
  assert.equal(sheet('a;b\n1;2', { detect: true }).reading.delimiter, ';');
  const inspected = inspectFacilityFile({ bytes: Buffer.from(comma), format: 'csv', delimiter: ';' });
  const { rows: [row] } = readFacilityRows({ bytes: Buffer.from(comma), format: 'csv', delimiter: inspected.reading.delimiter, mapping: inspected.mapping, defaults: { kind: 'term_loan', currency: 'BRL' } });
  assert.deepEqual([row.errors, row.values.principal_amount], [[], 1000]);
});

test('XLSX: título, linha em branco formatada e coluna vazia não impedem a leitura', () => {
  const bytes = makeXlsx([['Dívida do grupo'], ['', 'Contrato', 'Operação', 'Banco', 'Principal'], ['', '1', 'Giro', 'Banco', '1000'], ['', '', '', '', ''], ['', '2', 'Rotativo', 'Banco', '2000']]);
  const out = sheet(bytes, { format: 'xlsx' });
  assert.deepEqual([out.columns, out.rows.map((row) => row.line), out.reading.header_line, out.reading.sheets], [['Contrato', 'Operação', 'Banco', 'Principal'], [3, 5], 2, 1]);
  assert.match(readingNotes({ ...out.reading, skipped: 0, sheets: 3 }).join(' '), /3 abas e só uma é lida/);
});

test('XLSX: fórmula recusa a célula usada, não o arquivo; o valor guardado não é lido e a marca não aparece', () => {
  const row = (n, cells) => `<row r="${n}">${cells.map((cell, i) => `<c r="${String.fromCharCode(65 + i)}${n}"${cell.startsWith('=') ? `><f>${cell.slice(1)}</f><v>999</v>` : ` t="inlineStr"><is><t>${cell}</t></is>`}</c>`).join('')}</row>`;
  const file = (...rows) => makeZip({ 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows.map((cells, i) => row(i + 1, cells)).join('')}</sheetData></worksheet>` });
  const head = ['Contrato', 'Operação', 'Banco', 'Principal', 'Conferência'];
  const bytes = file(head, ['1', 'Giro', 'Banco', '1000', '=D2*2'], ['2', 'Rotativo', 'Banco', '=SUM(D2)', '']);
  const { mapping } = inspectFacilityFile({ bytes, format: 'xlsx' });
  const { rows } = readFacilityRows({ bytes, format: 'xlsx', mapping, defaults: { kind: 'term_loan', currency: 'BRL' } });
  assert.deepEqual([rows[0].errors, rows[0].values.principal_amount], [[], 1000], 'fórmula em coluna não usada não atrapalha');
  assert.ok(rows[1].errors.some((e) => e.field === 'principal_amount' && e.code === 'formula_cell'));
  assert.ok(!('principal_amount' in rows[1].values));
  assert.doesNotMatch(JSON.stringify(rows), /999|u0000formula/);
  assert.throws(() => inspectFacilityFile({ bytes: file([...head.slice(0, 4), '=A1'], ['1', 'Giro', 'Banco', '1000', 'x']), format: 'xlsx' }), { code: 'formula_not_supported' });
});

test('cronograma e pagamentos usam o mesmo leitor; traço não vira zero nem ausência', () => {
  const schedule = latin('Cronograma 2027\r\nContrato;Vencimento;Amortização\r\nCCB 1;15/01/2027;1.000,00\r\nCCB 1;15/02/2027;-\r\n');
  const s = inspectScheduleFile({ bytes: schedule, format: 'csv', delimiter: ';' });
  const rows = readScheduleRows({ bytes: schedule, format: 'csv', delimiter: ';', mapping: s.mapping }).rows;
  assert.deepEqual([s.row_count, s.reading.skipped, rows[0].errors, rows[1].errors.map((e) => e.code), rows[1].line], [2, 1, [], ['dash_value'], 4]);
  assert.ok(!('principal_amount' in rows[1].values));
  const payment = latin('Contrato;Data do pagamento;Principal;Juros;Tarifas\r\nCCB 1;15/12/2026;1.000,00;50,00;–\r\n'.replace('–', '-'));
  const p = inspectPaymentFile({ bytes: payment, format: 'csv', delimiter: ';' });
  assert.deepEqual(readPaymentRows({ bytes: payment, format: 'csv', delimiter: ';', mapping: p.mapping, today: '2026-12-25' }).rows[0].errors.map((e) => [e.field, e.code]), [['fees_amount', 'dash_value']]);
});

test('planilha de tesouraria como ela é: título, nomes parecidos, uma só identificação, total no fim', () => {
  const text = ['Relação de dívidas;;;;;;;', 'Banco;Operação;Modalidade;Indexador;Taxa (% a.a.);Valor contratado (R$);Saldo em 07/04/2027;Vcto.',
    'Banco do Vale;CCB 4471;Capital de giro;CDI + 2,1% a.a.;;5.000.000,00;4.200.000,00;15/09/2028', 'Banco do Vale;Finame 88;Financiamento;IPCA + 6,5%;;1.800.000,00;1.350.000,00;20/01/2030',
    'Subtotal:;;;;;6.800.000,00;5.550.000,00;', 'TOTAL GERAL;;;;;6.800.000,00;5.550.000,00;'].join('\r\n');
  const file = { bytes: Buffer.from(text), format: 'csv', delimiter: ';' };
  const { mapping, reading, row_count } = inspectFacilityFile(file);
  assert.deepEqual(mapping, { provider: 'Banco', name: 'Operação', contract_number: 'Operação', kind: 'Modalidade', principal_amount: 'Valor contratado (R$)', indexer: 'Indexador', rate_pct_year: 'Taxa (% a.a.)', maturity_on: 'Vcto.', outstanding_amount: 'Saldo em 07/04/2027' });
  assert.deepEqual([row_count, reading.header_line, reading.totals, reading.identity], [2, 2, 2, 'name']);
  assert.deepEqual(readingNotes(reading, ';'), ['O cabeçalho está na linha 2. A linha com texto acima dele ficou de fora.', 'As 2 linhas de total ficaram de fora.',
    'A planilha não tem coluna com o número do contrato. O nome da operação faz esse papel: é ele que evita duplicar na próxima importação.']);
  const read = (defaults, today = '2027-04-07') => readFacilityRows({ ...file, mapping, defaults: { currency: 'BRL', ...defaults }, today }).rows;
  // Sem data do saldo em lugar nenhum, a linha não entra: a data não é presumida, nem a de hoje.
  assert.deepEqual(read({}).map((row) => row.errors.map((e) => e.code)), [['balance_date_required'], ['balance_date_required']]);
  const [first, second] = read({ balance_as_of: dayInColumn(mapping.outstanding_amount) });
  assert.deepEqual([first.errors, first.values.contract_number, first.values.indexer, first.values.spread_pct_year, first.values.balance_as_of, second.values.outstanding_amount], [[], 'CCB 4471', 'cdi', 2.1, '2027-04-07', 1350000]);
  assert.deepEqual(read({ balance_as_of: '2027-04-08' })[0].errors.map((e) => e.code), ['future_balance']);
});

test('nome de coluna: dois saldos com data, milhares e outra moeda ficam para a pessoa', () => {
  const of = (names) => inspectFacilityFile({ bytes: Buffer.from(`${names}\n${names.split(';').map((_, i) => `x${i}`).join(';')}`), format: 'csv', delimiter: ';' }).mapping;
  assert.ok(!('outstanding_amount' in of('Banco;Operação;Saldo em 28/02/2027;Saldo em 31/03/2027')), 'duas datas: ninguém escolhe por ela');
  assert.ok(!('outstanding_amount' in of('Banco;Operação;Saldo (US$)')));
  assert.ok(!('outstanding_amount' in of('Banco;Operação;Saldo devedor (R$ mil)')));
  assert.equal(of('Banco;Operação;Saldo devedor R$').outstanding_amount, 'Saldo devedor R$');
  assert.deepEqual([dayInColumn('Saldo em 31/12/2026'), dayInColumn('Saldo devedor')], ['2026-12-31', null]);
  // Valor em milhares gravado como está ficaria mil vezes menor.
  const file = (name) => ({ bytes: Buffer.from(`Banco;Operação;${name}\nBanco do Vale;Giro;4.200`), format: 'csv', delimiter: ';', mapping: { provider: 'Banco', name: 'Operação', contract_number: 'Operação', principal_amount: name }, defaults: { kind: 'term_loan', currency: 'BRL' } });
  for (const name of ['Principal (R$ mil)', 'Principal em milhões', 'Principal R$ MM']) assert.throws(() => readFacilityRows(file(name)), { code: 'scaled_amounts' }, name);
  assert.equal(readFacilityRows(file('Principal de Milton')).rows[0].values.principal_amount, 4200);
  assert.throws(() => readScheduleRows({ bytes: Buffer.from('Vencimento;Principal R$ mil\n15/01/2027;10'), format: 'csv', delimiter: ';', mapping: { due_on: 'Vencimento', principal_amount: 'Principal R$ mil' } }), { code: 'scaled_amounts' });
});

test('título acima de cabeçalho desconhecido continua recusado, com o que fazer; linha de dados não vira cabeçalho', () => {
  assert.throws(() => sheet('Relatório;;\nCasa;Papel;Quanto\nBanco;Giro;10'), { code: 'ambiguous_columns' });
  assert.throws(() => sheet('Banco;;Saldo\nBanco do Vale;Giro;10'), { code: 'ambiguous_columns' }, 'coluna sem nome com dados não é resolvida pela linha de baixo');
  assert.throws(() => sheet(`${HEADER}\nTotal;;;;;10,00`), { code: 'invalid_row_count' }, 'só o total não é uma operação');
  assert.equal(sheet(`${HEADER}\nTotal Energies;Giro;Banco;CCB;BRL;1,00`).rows.length, 1);
});
