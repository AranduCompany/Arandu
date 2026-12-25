import { readZip, xlsxRows } from './extraction-providers.mjs';
import { csvRecords, IMPORT_LIMITS } from './structured-ingestion.mjs';
import { fold } from './facility-import-fields.mjs';

// Leitura da planilha da empresa como ela sai do Excel, do banco ou do ERP (ARA-34), para operações, cronogramas e pagamentos.
// Trata só a forma do arquivo: codificação, separador, linhas de título, linhas e colunas vazias. Não lê valor, não completa e
// não corrige célula. Tudo o que foi deixado de fora volta em `reading`, para a tela dizer.
/** Célula com fórmula: o valor não é lido. Cada importação recusa só a linha em que ela aparece num campo usado. */
export const FORMULA = '\u0000formula';
const HEADER_SCAN = 15;
const DELIMITERS = [';', ','];
const fail = (code) => { const error = new Error(code); error.code = code; throw error; };
const clean = (cell) => String(cell ?? '').trim();
const filled = (cells) => cells.filter((cell) => clean(cell)).length;

/** Texto do CSV. UTF-8 primeiro; o "CSV" comum do Excel em português sai em Windows-1252. Byte que não é texto em nenhum dos dois é recusado. */
export function decodeCsv(bytes) {
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' }; } catch { /* segue para a codificação do Excel */ }
  const text = new TextDecoder('windows-1252').decode(bytes);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u0080-\u009f]/.test(text)) fail('invalid_utf8');
  return { text, encoding: 'windows-1252' };
}

/** Coluna sugerida para cada campo, pelo nome exato (sem acento e caixa), na ordem de preferência dos nomes. */
export function suggestColumns(fields, columns) {
  const mapping = {};
  for (const [key, , , hints] of fields) {
    const hit = hints.map((hint) => columns.find((column) => fold(column) === fold(hint) && !Object.values(mapping).includes(column))).find(Boolean);
    if (hit) mapping[key] = hit;
  }
  return mapping;
}

/** Tabela cujo cabeçalho é a linha `at`; nulo quando há coluna com dado e sem nome, ou nome repetido. Coluna toda vazia não conta. */
function tableAt(records, at) {
  const header = records[at].cells.map(clean), body = records.slice(at + 1);
  const keep = header.map((_, i) => i).filter((i) => header[i] || body.some(({ cells }) => clean(cells[i])));
  const columns = keep.map((i) => header[i]);
  if (!columns.length || columns.length > IMPORT_LIMITS.columns || columns.some((name) => !name || name.length > 100) || new Set(columns).size !== columns.length) return null;
  // Célula além do cabeçalho continua no fim: é ela que denuncia separador dentro de um valor sem aspas.
  return { columns, rows: body.map(({ cells, line }) => ({ line, cells: [...keep.map((i) => cells[i] ?? ''), ...cells.slice(header.length)] })) };
}

function tableIn(records, isHeader) {
  // Título, data de emissão e filtros vêm acima e têm menos células que o cabeçalho. Sem cabeçalho reconhecido, vale a primeira linha.
  for (let at = 0; at < Math.min(HEADER_SCAN, records.length - 1); at += 1) {
    const table = tableAt(records, at);
    if (table && isHeader(table.columns) && records.slice(0, at).every(({ cells }) => filled(cells) < filled(records[at].cells))) return { ...table, at, recognized: true };
  }
  const first = tableAt(records, 0);
  return first && { ...first, at: 0, recognized: false };
}

/**
 * @param {{ bytes: Buffer, format: 'csv'|'xlsx', delimiter?: string, maxRows?: number, fields: any[], required: string[], detect?: boolean }} input
 *   detect: se o separador escolhido não mostrar um cabeçalho conhecido e o outro mostrar, vale o outro (devolvido em `reading.delimiter`).
 * @returns {{ columns: string[], rows: {line:number, cells:string[]}[], reading: object }}
 */
export function readSheet({ bytes, format, delimiter = ';', maxRows = IMPORT_LIMITS.rows, fields, required, detect = false }) {
  if (!Buffer.isBuffer(bytes) || bytes.length > IMPORT_LIMITS.bytes || bytes.length === 0) fail('invalid_file_size');
  const isHeader = (columns) => { const found = suggestColumns(fields, columns); return Object.keys(found).length > 1 && required.every((key) => found[key]); };
  let records, table = null, reading = { encoding: null, delimiter: null, sheets: 1 };
  if (format === 'csv') {
    const { text, encoding } = decodeCsv(bytes);
    const read = (mark) => { const rows = csvRecords(text, mark, maxRows + HEADER_SCAN); return rows.length < 2 ? { rows, table: null } : { rows, table: tableIn(rows, isHeader) }; };
    const attempt = (mark) => { try { return read(mark); } catch (error) { return { error }; } };
    let chosen = delimiter, out = attempt(delimiter);
    if (detect && !out.table?.recognized) {
      const other = DELIMITERS.find((mark) => mark !== delimiter), second = attempt(other);
      if (second.table?.recognized) { out = second; chosen = other; }
    }
    // Nenhum dos dois mostrou um cabeçalho conhecido: vale o que o separador escolhido deu, inclusive o erro.
    if (out.error) throw out.error;
    ({ rows: records, table } = out);
    reading = { ...reading, encoding, delimiter: chosen };
  } else if (format === 'xlsx') {
    records = xlsxRows(bytes, { preserveColumns: true, formula: FORMULA }).filter(({ cells }) => filled(cells)).map(({ cells, locator }) => ({ cells, line: Number(/[A-Z]+(\d+)$/.exec(locator)?.[1]) }));
    table = records.length < 2 ? null : tableIn(records, isHeader);
    reading.sheets = [...readZip(bytes).keys()].filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).length;
  } else fail('unsupported_import_format');
  if (records.length < 2) fail('invalid_row_count');
  if (!table) fail('ambiguous_columns');
  if (table.columns.includes(FORMULA)) fail('formula_not_supported');
  if (table.rows.length > maxRows) fail('too_many_rows');
  if (new Set(table.rows.map((row) => row.line)).size !== table.rows.length) fail('ambiguous_row_numbers');
  return { columns: table.columns, rows: table.rows, reading: { ...reading, header_line: records[table.at].line, skipped: table.at } };
}
