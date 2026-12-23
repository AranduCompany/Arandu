import { fingerprint, parseImport, IMPORT_LIMITS } from './structured-ingestion.mjs';
import { readZip } from './extraction-providers.mjs';
import { FACILITY_IMPORT_FIELDS, REQUIRED_FACILITY_FIELDS, fold } from './facility-import-fields.mjs';
import { FACILITY_KINDS } from './portfolio.mjs';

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
  price: ['price', 'tabela price'], sac: ['sac'], bullet: ['bullet', 'no vencimento', 'parcela única'], customizada: ['customizada', 'personalizada', 'customizado']
});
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

/** Taxa em % ao ano. `rateFormat` 'fraction': 0,025 na planilha significa 2,5%. */
export function parseRate(raw, { format, xlsx, rateFormat = 'percent' }) {
  const text = String(raw).trim();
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

const word = (map, code) => (raw) => (map.has(fold(raw)) ? { value: map.get(fold(raw)) } : { error: code });
const plain = (max) => (raw) => (raw.length > max || /[<>\u0000-\u001f]/.test(raw) ? { error: 'invalid_text' } : { value: raw });
const PARSERS = {
  contract_number: (raw) => (/^[\p{L}\p{N}][\p{L}\p{N} ._:/-]{0,79}$/u.test(raw) ? { value: raw.replace(/\s+/g, ' ') } : { error: 'invalid_contract_number' }),
  name: (raw) => (raw.length < 2 ? { error: 'invalid_text' } : plain(200)(raw)), provider: plain(200), entity: plain(200),
  kind: word(KIND_WORDS, 'unknown_kind'), indexer: word(INDEXER_WORDS, 'unknown_indexer'), amortization: word(AMORTIZATION_WORDS, 'unknown_amortization'),
  currency: (raw) => (CURRENCY_WORDS.has(fold(raw)) ? { value: CURRENCY_WORDS.get(fold(raw)) } : /^[A-Za-z]{3}$/.test(raw) ? { value: raw.toUpperCase() } : { error: 'invalid_currency' }),
  spread_pct_year: parseRate, rate_pct_year: parseRate, approved_limit: parseAmount, principal_amount: parseAmount, outstanding_amount: parseAmount, used_limit_amount: parseAmount,
  starts_on: parseDay, maturity_on: parseDay, balance_as_of: parseDay
};

/** Colunas e sugestão de mapeamento; nunca devolve valores de célula. */
export function inspectFacilityFile(input) {
  const { raw, columns } = parseImport(input);
  const mapping = {};
  for (const [key, , , hints] of FACILITY_IMPORT_FIELDS) {
    const words = hints.map(fold);
    const hit = columns.find((column) => words.includes(fold(column)) && !Object.values(mapping).includes(column));
    if (hit) mapping[key] = hit;
  }
  return { api_version: FACILITY_IMPORT_VERSION, columns, mapping, row_count: raw.length - 1, limits: IMPORT_LIMITS };
}

export const usesDate1904 = (bytes) => /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(readZip(bytes).get('xl/workbook.xml')?.().toString('utf8') ?? '');

/**
 * Linhas da planilha com valores tipados e problemas por coluna. Sem consulta a cadastro: instituição e entidade seguem
 * como texto e são resolvidas por quem tem acesso ao banco.
 */
export function readFacilityRows({ bytes, format, delimiter = ';', mapping, defaults = {}, number_format = 'br', rate_format = 'percent', today = new Date().toISOString().slice(0, 10) }) {
  const { raw, locators, columns } = parseImport({ bytes, format, delimiter });
  const fields = FACILITY_IMPORT_FIELDS.map(([key]) => key);
  const used = mapping && typeof mapping === 'object' && !Array.isArray(mapping) ? Object.values(mapping) : null;
  if (!used || Object.keys(mapping).some((key) => !fields.includes(key)) || used.some((column) => !columns.includes(column)) || new Set(used).size !== used.length) fail('invalid_column_mapping');
  if (REQUIRED_FACILITY_FIELDS.some((key) => !mapping[key])) fail('incomplete_column_mapping');
  const options = { format: number_format, rateFormat: rate_format, xlsx: format === 'xlsx', date1904: format === 'xlsx' && usesDate1904(bytes) };
  const rows = raw.slice(1).map((cells, index) => {
    const values = {}; const errors = [];
    const problem = (key, code) => errors.push({ field: key, column: mapping[key] ?? null, code });
    // Sobra de célula no CSV é separador dentro de um valor sem aspas: os valores da linha estão deslocados.
    if (format === 'csv' && cells.slice(columns.length).some((cell) => cell.trim() !== '')) errors.push({ field: null, column: null, code: 'unexpected_columns' });
    for (const [key, column] of Object.entries(mapping)) {
      const cell = String(cells[columns.indexOf(column)] ?? '').trim();
      if (!cell) { if (REQUIRED_FACILITY_FIELDS.includes(key)) problem(key, 'required'); continue; }
      const parsed = PARSERS[key](cell, options);
      if (parsed.error) problem(key, parsed.error); else values[key] = parsed.value;
    }
    const failed = new Set(errors.map((error) => error.field));
    for (const key of ['kind', 'currency']) if (values[key] === undefined && !failed.has(key)) { if (defaults[key]) values[key] = defaults[key]; else problem(key, 'required'); }
    if (values.approved_limit === undefined && values.principal_amount === undefined && !failed.has('approved_limit') && !failed.has('principal_amount')) problem('principal_amount', 'limit_or_principal');
    const hasBalance = values.outstanding_amount !== undefined || values.used_limit_amount !== undefined;
    if (hasBalance && !values.balance_as_of && !failed.has('balance_as_of')) problem('balance_as_of', 'balance_date_required');
    if (values.balance_as_of > today) problem('balance_as_of', 'future_balance');
    if (values.starts_on && values.maturity_on && values.maturity_on < values.starts_on) problem('maturity_on', 'maturity_before_start');
    if (values.approved_limit !== undefined && values.used_limit_amount > values.approved_limit) problem('used_limit_amount', 'used_above_limit');
    const line = locators ? Number(/[A-Z]+(\d+)$/.exec(locators[index + 1])?.[1]) : index + 2;
    return { line, values, errors };
  });
  if (new Set(rows.map((row) => row.line)).size !== rows.length) fail('ambiguous_row_numbers');
  return { rows, columns, file_fingerprint: fingerprint(bytes) };
}

/** Referência gravada na operação: o número do contrato na instituição. Com a instituição, é a chave contra duplicidade. */
export const facilityReference = (contractNumber) => `Contrato ${contractNumber}`;

const COMPARED = ['name', 'kind', 'legal_entity_id', 'currency', 'approved_limit', 'principal_amount', 'indexer', 'spread_pct_year', 'rate_pct_year', 'amortization', 'starts_on', 'maturity_on'];
const NUMERIC = new Set(['approved_limit', 'principal_amount', 'spread_pct_year', 'rate_pct_year']);
const same = (key, a, b) => ((a ?? null) === null || (b ?? null) === null ? (a ?? null) === (b ?? null) : NUMERIC.has(key) ? Number(a) === Number(b) : String(a) === String(b));

/**
 * Situação de cada linha diante do cadastro visível para a pessoa:
 *  new        operação nova;                       balance    já registrada e idêntica, com saldo novo a guardar;
 *  duplicate  já registrada, nada a fazer;         conflicting mesmo contrato com dados diferentes (não sobrescreve);
 *  review     parecida com outra já registrada (só entra se a pessoa marcar);   invalid / unresolved  não entram.
 */
export function classifyFacilityRows(rows, { providers, entities, facilities, balances, provider_map = {}, default_entity = null }) {
  const providerByName = new Map(); const ambiguousProviders = new Set();
  for (const provider of providers) { const key = fold(provider.name); if (providerByName.has(key)) ambiguousProviders.add(key); providerByName.set(key, provider); }
  const providerById = new Map(providers.map((provider) => [provider.id, provider]));
  const entityByName = new Map(); const ambiguousEntities = new Set();
  for (const entity of entities) for (const label of new Set([entity.legal_name, entity.short_name, entity.tax_identifier].filter(Boolean).map(fold))) {
    if (entityByName.has(label) && entityByName.get(label) !== entity.id) ambiguousEntities.add(label); entityByName.set(label, entity.id);
  }
  const seen = new Map();
  const unresolved = new Map();
  const out = rows.map((row) => {
    const { provider: providerName, entity: entityName, ...values } = row.values;
    const errors = [...row.errors];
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
    const result = { line: row.line, state: 'new', values, provider_name: provider?.name ?? providerName ?? null, errors, differences: [], similar: null };
    if (errors.length) return { ...result, state: 'invalid' };
    if (!provider) return { ...result, state: 'unresolved' };
    const identity = `${provider.id}|${fold(values.contract_number)}`;
    if (seen.has(identity)) return { ...result, state: 'invalid', errors: [{ field: 'contract_number', column: null, code: 'repeated_contract', line: seen.get(identity) }] };
    seen.set(identity, row.line);
    const reference = fold(facilityReference(values.contract_number));
    const own = facilities.filter((facility) => facility.provider_id === provider.id);
    const existing = own.find((facility) => fold(facility.source_reference ?? '') === reference);
    if (existing) {
      const differences = COMPARED.filter((key) => !same(key, existing[key], values[key]));
      if (differences.length) return { ...result, state: 'conflicting', facility_id: existing.id, differences };
      const known = balances.some((balance) => balance.facility_id === existing.id && balance.as_of === values.balance_as_of
        && same('approved_limit', balance.outstanding_amount, values.outstanding_amount) && same('approved_limit', balance.used_limit_amount, values.used_limit_amount));
      const pending = values.balance_as_of && (values.outstanding_amount !== undefined || values.used_limit_amount !== undefined) && !known;
      return { ...result, state: pending ? 'balance' : 'duplicate', facility_id: existing.id };
    }
    const similar = own.find((facility) => facility.currency === values.currency && (fold(facility.name) === fold(values.name)
      || (values.maturity_on && facility.maturity_on === values.maturity_on && ['principal_amount', 'approved_limit'].some((key) => values[key] !== undefined && same(key, facility[key], values[key])))));
    return similar ? { ...result, state: 'review', similar: similar.name } : result;
  });
  return { rows: out, unresolved_providers: [...unresolved.values()] };
}

/** Totais para conferência, por moeda (nunca somadas) e só de linhas que podem entrar; saldo ausente é contado à parte. */
export function facilityImportTotals(rows) {
  const totals = new Map();
  for (const { state, values } of rows) {
    if (!['new', 'balance', 'duplicate', 'review'].includes(state)) continue;
    const total = totals.get(values.currency) ?? { currency: values.currency, rows: 0, outstanding_cents: 0, without_outstanding: 0 };
    total.rows += 1;
    if (values.outstanding_amount === undefined) total.without_outstanding += 1; else total.outstanding_cents += Math.round(values.outstanding_amount * 100);
    totals.set(values.currency, total);
  }
  return [...totals.values()].map(({ outstanding_cents, ...total }) => ({ ...total, outstanding: total.without_outstanding === total.rows ? null : outstanding_cents / 100 }));
}
