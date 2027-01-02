import { fingerprint, IMPORT_LIMITS } from './structured-ingestion.mjs';
import { FORMULA, readSheet, refuseScaled, suggestColumns } from './sheet-reading.mjs';
import { readZip } from './extraction-providers.mjs';
import { canLeaveBlank, FACILITY_IMPORT_FIELDS, FACILITY_IMPORT_ROWS, REQUIRED_FACILITY_FIELDS, fold } from './facility-import-fields.mjs';
import { FACILITY_KINDS } from './portfolio.mjs';
import { balanceChange, latestOf } from './balance-batch.mjs';
import { scheduleOfRow } from './import-schedule.mjs';
import { FILL_MAX } from './schedule-fill.mjs';

// Importação de operações de dívida por planilha (ARA-58, onboarding): arquivo → linhas validadas. Função pura, sem banco.
//  - Nada é adivinhado: número ambíguo, data inválida, indexador ou tipo desconhecido vira problema da linha, com a coluna.
//  - Célula vazia fica ausente (nunca zero) e aparece como lacuna.
//  - O que a planilha não traz só entra por padrão DECLARADO pela pessoa (tipo, moeda, entidade).
export const FACILITY_IMPORT_VERSION = 'facility-import-v1';
const fail = (code) => { const error = new Error(code); error.code = code; throw error; };

const synonyms = (map) => new Map(Object.entries(map).flatMap(([key, words]) => words.map((word) => [fold(word), key])));
const KIND_WORDS = synonyms({
  term_loan: ['term_loan', FACILITY_KINDS.term_loan, 'empréstimo', 'capital de giro', 'financiamento', 'ccb', 'cédula de crédito bancário', 'nota de crédito'],
  revolving_credit: ['revolving_credit', FACILITY_KINDS.revolving_credit, 'crédito rotativo', 'rotativo', 'conta garantida'],
  overdraft: ['overdraft', FACILITY_KINDS.overdraft], guarantee_line: ['guarantee_line', FACILITY_KINDS.guarantee_line, 'linha de garantias', 'linha de fianças'],
  trade_finance: ['trade_finance', FACILITY_KINDS.trade_finance, 'acc', 'ace', 'finimp'], leasing: ['leasing', 'arrendamento mercantil'],
  debenture: ['debenture', FACILITY_KINDS.debenture, 'debêntures'], receivables_line: ['receivables_line', FACILITY_KINDS.receivables_line, 'desconto de duplicatas', 'antecipação de recebíveis'],
  other: ['other', FACILITY_KINDS.other, 'outro']
});
const INDEXER_WORDS = synonyms({
  pre: ['pre', 'pré', 'prefixado', 'pré-fixado', 'taxa fixa', 'fixo'], cdi: ['cdi', 'di'], ipca: ['ipca'], selic: ['selic'], tr: ['tr'], tjlp: ['tjlp'], sofr: ['sofr'],
  usd: ['usd', 'dólar', 'variação cambial'], other: ['other', 'outro']
});
const AMORTIZATION_WORDS = synonyms({
  price: ['price', 'tabela price'], sac: ['sac'], bullet: ['bullet', 'no vencimento', 'no final', 'parcela única', 'pagamento único', 'principal no vencimento'], customizada: ['customizada', 'personalizada', 'customizado']
});
const PERIOD_WORDS = new Map([[1, ['mensal', 'mensalmente', 'mês', 'ao mês']], [3, ['trimestral', 'trimestre']], [6, ['semestral', 'semestre']], [12, ['anual', 'anualmente', 'ano']]].flatMap(([months, words]) => words.map((text) => [fold(text), months])));
const CURRENCY_WORDS = synonyms({ BRL: ['brl', 'real', 'reais', 'r$'], USD: ['usd', 'dólar', 'us$'], EUR: ['eur', 'euro', '€'] });

/** Texto → número, sem adivinhar separador. `format`: 'br' (1.234,56) ou 'intl' (1,234.56); planilha XLSX traz ponto decimal. */
export function parseAmount(raw, { format = 'br', xlsx = false, scale = 2 } = {}) {
  const text = String(raw).replace(/[\s\u00a0]/g, '').replace(/^(R\$|US\$|€)/i, '');
  if (/^-/.test(text)) return { error: 'negative_number' };
  let normalized = null;
  if (xlsx && /^\d+(\.\d+)?(E[+-]?\d+)?$/i.test(text)) {
    // "1.234" numa célula de valor pode ser texto com milhar ou número decimal: a leitura não prova qual.
    if (scale === 2 && /^\d{1,3}\.\d{3}$/.test(text)) return { error: 'ambiguous_number' };
    normalized = text;
  } else {
    const [group, decimal] = format === 'intl' ? [',', '\\.'] : ['\\.', ','];
    if (new RegExp(`^(\\d{1,3}(${group}\\d{3})+|\\d+)(${decimal}\\d+)?$`).test(text)) {
      normalized = format === 'intl' ? text.replaceAll(',', '') : text.replaceAll('.', '').replace(',', '.');
    }
  }
  const value = normalized === null ? NaN : Number(normalized);
  if (!Number.isFinite(value)) return { error: 'invalid_number' };
  const rounded = Number(value.toFixed(scale));
  // Só remove ruído binário da planilha; casa decimal de verdade além do que o registro guarda é recusada.
  if (Math.abs(rounded - value) > Math.max(1e-7, value * 1e-12)) return { error: 'too_many_decimals' };
  return { value: rounded };
}

const MONTHLY = /[\d%] *(a\.? ?m\.?|ao mes)$/;
/** Taxa em % ao ano. Taxa ao mês não é convertida: a conta depende da capitalização do contrato. `rateFormat` 'fraction': 0,025 na planilha significa 2,5%. */
export function parseRate(raw, { format, xlsx, rateFormat = 'percent' }) {
  const written = String(raw).trim();
  if (MONTHLY.test(fold(written))) return { error: 'monthly_rate' };
  const text = written.replace(/ *(a\.? ?a\.?|ao ano)$/i, '');
  const percent = text.endsWith('%');
  const asFraction = rateFormat === 'fraction' && !percent;
  const parsed = parseAmount(percent ? text.slice(0, -1) : text, { format, xlsx, scale: asFraction ? 6 : 4 });
  if (parsed.error) return parsed;
  const value = asFraction ? Number((parsed.value * 100).toFixed(4)) : parsed.value;
  return value > 100 ? { error: 'rate_out_of_range' } : { value };
}

/** Data: AAAA-MM-DD, DD/MM/AAAA ou número de série de XLSX (sistema 1900). */
export function parseDay(raw, { xlsx = false, date1904 = false } = {}) {
  const text = String(raw).trim();
  let parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)?.slice(1).map(Number);
  if (!parts) parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)?.slice(1).map(Number).reverse();
  if (!parts && xlsx && /^\d{5}$/.test(text)) {
    if (date1904) return { error: 'date_system_1904' };
    return { value: new Date(Date.UTC(1899, 11, 30) + Number(text) * 86400000).toISOString().slice(0, 10) };
  }
  if (!parts) return { error: 'invalid_date' };
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1950 || year > 2150 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return { error: 'invalid_date' };
  return { value: date.toISOString().slice(0, 10) };
}

/** O que uma célula traz que nenhum campo aceita; nulo quando ela pode ser lida. */
export const unreadableCell = (cell) => (cell === FORMULA ? 'formula_cell' : DASH.test(cell) ? 'dash_value' : null);
/** Traço de planilha: no formato contábil é zero, em outras é "não se aplica". Nenhum dos dois é presumido. */
const DASH = /^[-\u2013\u2014]+$/;
const YEARLY = '(?:a\\.? ?a\\.?|ao ano)?';
/** Indexador, sozinho ou com a taxa anual na mesma célula: "CDI + 2,5% a.a.", "Pré 14,5%". Taxa mensal ou percentual do índice não é convertida. */
export function parseIndexer(raw, options) {
  const text = fold(raw);
  if (INDEXER_WORDS.has(text)) return { value: INDEXER_WORDS.get(text) };
  const share = /^[\d.,]+ ?% ?(?:do |da |de )?([a-z]+)/.exec(text);
  if (share && INDEXER_WORDS.has(share[1])) return { error: 'indexer_percentage', value: INDEXER_WORDS.get(share[1]) };
  if (MONTHLY.test(text)) return { error: 'monthly_rate', value: INDEXER_WORDS.get(/^\D+?(?= ?\+? ?\d)/.exec(text)?.[0].trim()) };
  const [, index, plus, amount] = new RegExp(`^(\\D+?) ?(\\+)? ?([\\d.,]+) ?% ?${YEARLY}$`).exec(text) ?? [];
  const value = INDEXER_WORDS.get(index?.trim());
  if (!value || value === 'other' || (value === 'pre') === Boolean(plus)) return { error: 'unknown_indexer' };
  const rate = parseRate(`${amount}%`, options);
  return rate.error ? rate : { value, rate: { key: value === 'pre' ? 'rate_pct_year' : 'spread_pct_year', value: rate.value } };
}

const word = (map, code) => (raw) => (map.has(fold(raw)) ? { value: map.get(fold(raw)) } : { error: code });
const plain = (max) => (raw) => (raw.length > max || /[<>\u0000-\u001f]/.test(raw) ? { error: 'invalid_text' } : { value: raw });
const PARSERS = {
  contract_number: (raw) => (/^[\p{L}\p{N}][\p{L}\p{N} ._:/()+%,&'#°–-]{0,79}$/u.test(raw) ? { value: raw.replace(/\s+/g, ' ') } : { error: 'invalid_contract_number' }),
  name: (raw) => (raw.length < 2 ? { error: 'invalid_text' } : plain(200)(raw)), provider: plain(200), entity: plain(200),
  kind: word(KIND_WORDS, 'unknown_kind'), amortization: word(AMORTIZATION_WORDS, 'unknown_amortization'),
  currency: (raw) => (CURRENCY_WORDS.has(fold(raw)) ? { value: CURRENCY_WORDS.get(fold(raw)) } : /^[A-Za-z]{3}$/.test(raw) ? { value: raw.toUpperCase() } : { error: 'invalid_currency' }),
  spread_pct_year: parseRate, rate_pct_year: parseRate, approved_limit: parseAmount, principal_amount: parseAmount, outstanding_amount: parseAmount, used_limit_amount: parseAmount,
  starts_on: parseDay, maturity_on: parseDay, balance_as_of: parseDay, next_installment_on: parseDay, installment_every: word(PERIOD_WORDS, 'unknown_period'),
  installments_left: (raw) => { const count = /^(\d{1,3})(?: ?x| parcelas?)?$/i.exec(raw)?.[1]; return Number(count) >= 1 && Number(count) <= FILL_MAX ? { value: Number(count) } : { error: 'invalid_count' }; }
};

/** Colunas e sugestão de mapeamento; nunca devolve valores de célula. */
export function inspectFacilityFile(input) {
  const { rows, columns, reading } = readSheet({ ...input, maxRows: FACILITY_IMPORT_ROWS, fields: FACILITY_IMPORT_FIELDS, required: REQUIRED_FACILITY_FIELDS, detect: true });
  const mapping = suggestColumns(FACILITY_IMPORT_FIELDS, columns);
  // Planilha de tesouraria costuma ter uma só identificação da operação. Ela serve de nome e de número, e a tela diz.
  const identity = mapping.contract_number && !mapping.name ? 'contract_number' : mapping.name && !mapping.contract_number ? 'name' : null;
  if (identity) mapping[identity === 'name' ? 'contract_number' : 'name'] = mapping[identity];
  return { api_version: FACILITY_IMPORT_VERSION, columns, mapping, row_count: rows.length, reading: { ...reading, identity }, limits: { ...IMPORT_LIMITS, rows: FACILITY_IMPORT_ROWS } };
}

export const usesDate1904 = (bytes) => /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(readZip(bytes).get('xl/workbook.xml')?.().toString('utf8') ?? '');

/**
 * Linhas da planilha com valores tipados e problemas por coluna. Sem consulta a cadastro: instituição e entidade seguem
 * como texto e são resolvidas por quem tem acesso ao banco.
 */
export function readFacilityRows({ bytes, format, delimiter = ';', mapping, defaults = {}, number_format = 'br', rate_format = 'percent', leave_blank = false, today = new Date().toISOString().slice(0, 10) }) {
  const { rows: sheet, columns } = readSheet({ bytes, format, delimiter, maxRows: FACILITY_IMPORT_ROWS, fields: FACILITY_IMPORT_FIELDS, required: REQUIRED_FACILITY_FIELDS });
  const fields = FACILITY_IMPORT_FIELDS.map(([key]) => key);
  // Uma coluna alimenta um campo só. A exceção é a identificação: a mesma coluna pode ser o nome e o número do contrato.
  const used = mapping && typeof mapping === 'object' && !Array.isArray(mapping) ? Object.entries(mapping).filter(([key, column]) => key !== 'contract_number' || column !== mapping.name).map(([, column]) => column) : null;
  if (!used || Object.keys(mapping).some((key) => !fields.includes(key)) || used.some((column) => !columns.includes(column)) || new Set(used).size !== used.length) fail('invalid_column_mapping');
  if (REQUIRED_FACILITY_FIELDS.some((key) => !mapping[key])) fail('incomplete_column_mapping');
  refuseScaled(mapping, ['approved_limit', 'principal_amount', 'outstanding_amount', 'used_limit_amount']);
  const options = { format: number_format, rateFormat: rate_format, xlsx: format === 'xlsx', date1904: format === 'xlsx' && usesDate1904(bytes) };
  const rows = sheet.map(({ cells, line }) => {
    const values = {}; const errors = []; const defaulted = []; const left = []; let within = null;
    const problem = (key, code) => errors.push({ field: key, column: mapping[key] ?? null, code });
    // Sobra de célula no CSV é separador dentro de um valor sem aspas: os valores da linha estão deslocados.
    if (format === 'csv' && cells.slice(columns.length).some((cell) => cell.trim() !== '')) errors.push({ field: null, column: null, code: 'unexpected_columns' });
    for (const [key, column] of Object.entries(mapping)) {
      const cell = String(cells[columns.indexOf(column)] ?? '').trim();
      if (!cell) { if (REQUIRED_FACILITY_FIELDS.includes(key)) problem(key, 'required'); continue; }
      const unreadable = unreadableCell(cell);
      let parsed = unreadable ? { error: unreadable } : key === 'indexer' ? parseIndexer(cell, options) : PARSERS[key](cell, options);
      // "CDI + 2,5% a.a." na coluna de taxa diz o índice e a taxa. Sem coluna de indexador, os dois entram nos campos deles.
      if (parsed.error && !unreadable && ['spread_pct_year', 'rate_pct_year'].includes(key) && !mapping.indexer) {
        const whole = parseIndexer(cell, options);
        if (whole.value) { if (!whole.error) { values.indexer = whole.value; if (whole.rate) values[whole.rate.key] = whole.rate.value; continue; } parsed = whole; if (leave_blank) values.indexer = whole.value; }
      }
      if (parsed.error && leave_blank && canLeaveBlank({ field: key, code: parsed.error })) {
        left.push({ field: key, code: parsed.error });
        if (key === 'indexer' && parsed.value) values.indexer = parsed.value;
        continue;
      }
      if (parsed.error) { problem(key, parsed.error); continue; }
      values[key] = parsed.value;
      if (parsed.rate) within = parsed.rate;
    }
    // "CDI + 2,5% a.a." na mesma célula: a taxa entra no campo dela. Se a planilha traz as duas e elas não batem, ninguém escolhe por ela.
    if (within) {
      if (values[within.key] === undefined && !errors.some((error) => error.field === within.key)) values[within.key] = within.value;
      else if (values[within.key] !== within.value) problem('indexer', 'indexer_rate_differs');
    }
    // Traço na taxa que a operação não usa (fixa numa operação em CDI, spread numa prefixada): zero ou "não se aplica" dão no mesmo.
    const unused = values.indexer === 'pre' ? 'spread_pct_year' : values.indexer && values.indexer !== 'other' ? 'rate_pct_year' : null;
    for (const list of [errors, left]) { const at = list.findIndex((item) => item.field === unused && item.code === 'dash_value'); if (unused && at >= 0) list.splice(at, 1); }
    const failed = new Set(errors.map((error) => error.field));
    for (const key of ['kind', 'currency']) if (values[key] === undefined && !failed.has(key)) { if (defaults[key]) { values[key] = defaults[key]; defaulted.push(key); } else problem(key, 'required'); }
    if (values.approved_limit === undefined && values.principal_amount === undefined && !failed.has('approved_limit') && !failed.has('principal_amount')) problem('principal_amount', 'limit_or_principal');
    const hasBalance = values.outstanding_amount !== undefined || values.used_limit_amount !== undefined;
    if (hasBalance && !values.balance_as_of && !failed.has('balance_as_of') && defaults.balance_as_of && !left.some(({ field }) => field === 'balance_as_of')) values.balance_as_of = defaults.balance_as_of;
    if (hasBalance && !values.balance_as_of && !failed.has('balance_as_of')) problem('balance_as_of', 'balance_date_required');
    if (values.balance_as_of > today) problem('balance_as_of', 'future_balance');
    if (values.starts_on && values.maturity_on && values.maturity_on < values.starts_on) problem('maturity_on', 'maturity_before_start');
    if (values.approved_limit !== undefined && values.used_limit_amount > values.approved_limit) problem('used_limit_amount', 'used_above_limit');
    return { line, values, errors, defaulted, left };
  });
  return { rows, columns, file_fingerprint: fingerprint(bytes) };
}

/** Referência gravada na operação: o número do contrato na instituição. Com a instituição, é a chave contra duplicidade. */
export const facilityReference = (contractNumber) => `Contrato ${contractNumber}`;

export const COMPARED_FIELDS = Object.freeze(['name', 'kind', 'legal_entity_id', 'currency', 'approved_limit', 'principal_amount', 'indexer', 'spread_pct_year', 'rate_pct_year', 'amortization', 'starts_on', 'maturity_on']);
const NUMERIC = new Set(['approved_limit', 'principal_amount', 'spread_pct_year', 'rate_pct_year']);
const same = (key, a, b) => ((a ?? null) === null || (b ?? null) === null ? (a ?? null) === (b ?? null) : NUMERIC.has(key) ? Number(a) === Number(b) : key === 'name' ? fold(a) === fold(b) : String(a) === String(b));
// Só uma operação nova precisa destes dados: a que já existe os tem no registro.
const ONLY_NEW = (error) => error.code === 'limit_or_principal' || (error.code === 'required' && ['kind', 'currency'].includes(error.field));

/**
 * Situação de cada linha diante do cadastro visível para a pessoa:
 *  new        operação nova;                       balance    já registrada, com saldo novo a guardar;
 *  schedule   já registrada e sem cronograma, e a planilha traz as parcelas;  duplicate  já registrada, nada a fazer;
 *  conflicting mesmo contrato com dados diferentes: fica como está até a pessoa escolher, entre as `options` da linha,
 *             registrar só o saldo, incluir as parcelas ou atualizar o registro;
 *  review     parecida com outra já registrada: entra se a pessoa marcar que é outra, ou, em `facility_map`, que é a mesma;
 *  invalid / unresolved  não entram.
 * Só o que a planilha informa é comparado: coluna ausente ou célula vazia não muda nem apaga o registro.
 * `schedule`: o cronograma que entra com a linha, ou por que ela entra sem ele (import-schedule.mjs).
 * `absent`: operações ativas das mesmas instituições e empresas, com contrato registrado, que a planilha não traz.
 */
export function classifyFacilityRows(rows, { providers, entities, facilities, balances, provider_map = {}, facility_map = {}, default_entity = null, today = new Date().toISOString().slice(0, 10) }) {
  const providerByName = new Map(); const ambiguousProviders = new Set();
  for (const provider of providers) { const key = fold(provider.name); if (providerByName.has(key)) ambiguousProviders.add(key); providerByName.set(key, provider); }
  const providerById = new Map(providers.map((provider) => [provider.id, provider]));
  const entityByName = new Map(); const ambiguousEntities = new Set();
  for (const entity of entities) for (const label of new Set([entity.legal_name, entity.short_name, entity.tax_identifier].filter(Boolean).map(fold))) {
    if (entityByName.has(label) && entityByName.get(label) !== entity.id) ambiguousEntities.add(label); entityByName.set(label, entity.id);
  }
  const seen = new Map();
  const unresolved = new Map();
  const matched = new Set(); const covered = new Set();
  const out = rows.map((row) => {
    const { provider: providerName, entity: entityName, ...values } = row.values;
    let errors = [...row.errors];
    let provider = null;
    if (providerName) {
      const key = fold(providerName);
      const mapped = provider_map[key];
      provider = mapped ? providerById.get(mapped) ?? null : ambiguousProviders.has(key) ? null : providerByName.get(key) ?? null;
      if (!provider) unresolved.set(key, { key, name: providerName, lines: [...(unresolved.get(key)?.lines ?? []), row.line] });
    }
    values.provider_id = provider?.id ?? null;
    values.legal_entity_id = default_entity;
    if (entityName) {
      const digits = entityName.replace(/[.\/\s-]/g, '');
      const key = /^\d{14}$/.test(digits) ? digits : fold(entityName); // CNPJ com ou sem pontuação
      if (ambiguousEntities.has(key) || !entityByName.has(key)) errors.push({ field: 'entity', column: null, code: ambiguousEntities.has(key) ? 'ambiguous_entity' : 'unknown_entity' });
      else values.legal_entity_id = entityByName.get(key);
    }
    const own = provider ? facilities.filter((facility) => facility.provider_id === provider.id) : [];
    const reference = values.contract_number ? fold(facilityReference(values.contract_number)) : null;
    // Contrato já importado, ou a operação que a pessoa disse ser a mesma (registrada à mão, sem o número do contrato).
    const key = reference && providerName ? `${fold(providerName)}|${fold(values.contract_number)}` : null;
    const existing = reference ? own.find((facility) => fold(facility.source_reference ?? '') === reference) ?? own.find((facility) => facility.id === facility_map[key]) ?? null : null;
    if (existing) {
      if (matched.has(existing.id) && !seen.has(`${provider.id}|${fold(values.contract_number)}`)) errors.push({ field: 'contract_number', column: null, code: 'repeated_contract' });
      matched.add(existing.id);
      errors = errors.filter((error) => !ONLY_NEW(error));
      // Padrão declarado para a planilha toda vale para operação nova; a que já existe fica com o dado do registro.
      if (values.kind === undefined || row.defaulted?.includes('kind')) values.kind = existing.kind;
      if (values.currency === undefined) values.currency = existing.currency;
      if (!entityName) values.legal_entity_id = existing.legal_entity_id ?? null;
    }
    const result = { line: row.line, state: 'new', values, provider_name: provider?.name ?? providerName ?? null, errors, left: row.left ?? [], differences: [], similar: null };
    // Parecida com outra já registrada (mesmo nome, ou mesmo vencimento e valor): pode ser ela sem o número do contrato.
    // Se só falta à linha o que o registro já tem, a pessoa ainda pode dizer que é a mesma; como nova, ela não entra.
    const similar = existing || !provider ? null : own.find((facility) => (values.currency === undefined || facility.currency === values.currency) && (fold(facility.name) === fold(values.name)
      || (values.maturity_on && facility.maturity_on === values.maturity_on && ['principal_amount', 'approved_limit'].some((field) => values[field] !== undefined && same(field, facility[field], values[field])))));
    const incomplete = errors.length > 0;
    if (incomplete && !(similar && errors.every(ONLY_NEW))) return { ...result, state: 'invalid' };
    if (!provider) return { ...result, state: 'unresolved' };
    covered.add(`${provider.id}|${values.legal_entity_id ?? ''}`);
    const identity = `${provider.id}|${fold(values.contract_number)}`;
    if (seen.has(identity)) return { ...result, state: 'invalid', errors: [{ field: 'contract_number', column: null, code: 'repeated_contract', line: seen.get(identity) }] };
    seen.set(identity, row.line);
    if (existing) {
      const mine = balances.filter((balance) => balance.facility_id === existing.id);
      const known = mine.some((balance) => balance.as_of === values.balance_as_of
        && same('approved_limit', balance.outstanding_amount, values.outstanding_amount) && same('approved_limit', balance.used_limit_amount, values.used_limit_amount));
      const pending = Boolean(values.balance_as_of && (values.outstanding_amount !== undefined || values.used_limit_amount !== undefined) && !known);
      const differences = COMPARED_FIELDS.filter((key) => (values[key] ?? null) !== null && !same(key, existing[key], values[key]));
      const change = pending ? balanceChange(mine, values) : null, last = latestOf(mine);
      // As parcelas repartem o saldo que vale depois da gravação: um saldo mais antigo que o registrado só entra no histórico.
      const after = pending && change.kind !== 'older' ? { as_of: values.balance_as_of, outstanding: values.outstanding_amount ?? null } : last && { as_of: last.as_of, outstanding: last.outstanding_amount ?? null };
      const schedule = scheduleOfRow(values, { facility: existing, balance: after, today }), built = Boolean(schedule?.count);
      const registered = { ...result, facility_id: existing.id, current: Object.fromEntries(COMPARED_FIELDS.map((key) => [key, existing[key] ?? null])), balance: change, schedule, scheduled: Boolean(existing.schedule_version) };
      if (!differences.length) return { ...registered, state: pending ? 'balance' : built ? 'schedule' : 'duplicate' };
      // Moeda ou empresa trocada põe em dúvida se é a mesma operação: nada entra. Contrato vinculado e operação encerrada
      // não se corrigem por planilha, mas o saldo entra.
      const rebased = Boolean(existing.indexer) && differences.includes('indexer');
      const locked = differences.includes('currency') ? 'currency' : differences.includes('legal_entity_id') ? 'entity' : (existing.status ?? 'active') !== 'active' ? 'inactive' : existing.contract_id ? 'contract'
        // Trocar o índice sem a taxa nova juntaria o índice de um contrato com a taxa do outro.
        : rebased && values.spread_pct_year === undefined && values.rate_pct_year === undefined ? 'indexer' : null;
      const stale = rebased && !locked ? ['spread_pct_year', 'rate_pct_year'].filter((field) => values[field] === undefined && (existing[field] ?? null) !== null) : [];
      const completes = differences.every((field) => (existing[field] ?? null) === null);
      return { ...registered, state: 'conflicting', differences, changes: differences.map((field) => ({ field, current: existing[field] ?? null, incoming: values[field] })).concat(stale.map((field) => ({ field, current: existing[field], incoming: null }))),
        completes, locked,
        options: ['currency', 'entity'].includes(locked) ? [] : [...(pending ? ['balance'] : []),
          // Parcelas sem mexer no registro: só quando o que elas usam não contradiz o que está nele. Quem só completa já as leva junto.
          ...(built && (locked || !completes) && ['amortization', 'indexer', 'maturity_on'].every((key) => !differences.includes(key) || (existing[key] ?? null) === null) ? ['schedule'] : []), ...(locked ? [] : ['update'])] };
    }
    result.schedule = scheduleOfRow(values, { balance: values.balance_as_of ? { as_of: values.balance_as_of, outstanding: values.outstanding_amount ?? null } : null, today });
    return similar ? { ...result, state: 'review', incomplete, similar: similar.name, similar_id: similar.id, key } : result;
  });
  const absent = facilities.filter((facility) => (facility.status ?? 'active') === 'active' && !matched.has(facility.id) && /^contrato /.test(fold(facility.source_reference ?? ''))
    && covered.has(`${facility.provider_id}|${facility.legal_entity_id ?? ''}`))
    .map((facility) => ({ facility_id: facility.id, name: facility.name, provider_name: providerById.get(facility.provider_id)?.name ?? null, legal_entity_id: facility.legal_entity_id ?? null }));
  return { rows: out, unresolved_providers: [...unresolved.values()], absent };
}

/** Totais para conferência, por moeda (nunca somadas) e só de linhas que podem entrar; saldo ausente é contado à parte. */
export function facilityImportTotals(rows) {
  const totals = new Map();
  for (const { state, values } of rows) {
    if (!['new', 'balance', 'schedule', 'duplicate', 'review'].includes(state)) continue;
    const total = totals.get(values.currency) ?? { currency: values.currency, rows: 0, outstanding_cents: 0, without_outstanding: 0 };
    total.rows += 1;
    if (values.outstanding_amount === undefined) total.without_outstanding += 1; else total.outstanding_cents += Math.round(values.outstanding_amount * 100);
    totals.set(values.currency, total);
  }
  return [...totals.values()].map(({ outstanding_cents, ...total }) => ({ ...total, outstanding: total.without_outstanding === total.rows ? null : outstanding_cents / 100 }));
}
