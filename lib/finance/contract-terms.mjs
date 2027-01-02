// Contract & Renewal Center v2 — catálogo dos termos estruturados de contrato.
//
// O contrato deixa de ser "PDF + datas": termos materiais viram campos com
// tipo, unidade e versão. Regras:
//   * só entra o que está no catálogo (allowlist); o resto é recusado e listado;
//   * nenhum valor é inferido nem calculado aqui — é o que a empresa registrou
//     a partir do contrato assinado (origem `contract_document`/`declared`);
//   * mudança material nunca sobrescreve: vira versão nova (correção
//     justificada ou aditivo), com diff determinístico entre versões;
//   * o banco repete as checagens de forma (fin_valid_contract_terms).

import { validateProductTerms } from './product-terms.mjs';

export const CONTRACT_CATEGORIES = /* @__PURE__ */ Object.freeze({
  credit: 'Crédito empresarial',
  acquiring: 'Adquirência e meios de pagamento',
  cash_management: 'Cash management / serviços bancários',
  guarantee: 'Garantia / fiança / seguro-garantia',
  fx: 'Câmbio',
  insurance: 'Seguro',
  other: 'Outro produto financeiro'
});
export const SOURCING_CATEGORIES = /* @__PURE__ */ Object.freeze(['credit', 'acquiring']);

export const INDEXERS = /* @__PURE__ */ Object.freeze(['pre', 'cdi', 'ipca', 'selic', 'tr', 'tjlp', 'sofr', 'usd', 'other']);
export const AMORTIZATION = /* @__PURE__ */ Object.freeze(['price', 'sac', 'bullet', 'customizada']);
// Convenções de DI que a projeção do Economic Digital Twin sabe reproduzir.
// Termos sem convenção declarada ficam indisponíveis, nunca presumidos.
export const IPCA_CONVENTIONS = /* @__PURE__ */ Object.freeze(['ipca_monthly_lag_real_12m_v1']);
export const IPCA_NEGATIVE_POLICIES = /* @__PURE__ */ Object.freeze(['allowed', 'floor_zero']);
/** O único cronograma que os cálculos leem do texto do contrato. */
export const MONTHLY_SCHEDULE = 'Mensal; sem carência; pagamento: fim do período';
/** Só reconhece declarações fechadas. Texto livre, carência e liquidação ambígua exigem revisão. */
export function explicitMonthlySchedule(summary) {
  if (typeof summary !== 'string') return false;
  const clauses = summary.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(';').map(part => part.trim().replace(/\s+/g, ' '));
  return clauses.length === 3 && clauses.includes('mensal') &&
    clauses.some(part => /^(?:sem carencia|carencia\s*:\s*0(?: meses)?)$/.test(part)) &&
    clauses.some(part => /^pagamento\s*:\s*(?:no )?fim do periodo$/.test(part));
}
export const DI_CONVENTIONS = /* @__PURE__ */ Object.freeze(['di_252_effective_multiplicative']);

/**
 * Calendário DI declarado: lista de datas AAAA-MM-DD separadas por vírgula, ou
 * a palavra "nenhum" (sem feriados declarados no período). Sem presunção de
 * feriados nacionais: quem declara o calendário é o contrato.
 */
export function parseDiCalendar(value) {
  const text = String(value ?? '').trim();
  if (text === 'nenhum') return { ok: true, holidays: [] };
  const items = text.split(',').map((item) => item.trim()).filter(Boolean);
  if (!items.length || items.length > 1000) return { ok: false, holidays: [] };
  const seen = new Set();
  for (const item of items) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item) || Number.isNaN(Date.parse(`${item}T00:00:00Z`))) return { ok: false, holidays: [] };
    if (new Date(`${item}T00:00:00Z`).toISOString().slice(0, 10) !== item || seen.has(item)) return { ok: false, holidays: [] };
    seen.add(item);
  }
  return { ok: true, holidays: [...seen].sort() };
}
export const FEE_UNITS = /* @__PURE__ */ Object.freeze(['per_month', 'per_transaction', 'per_item', 'percent_of_volume', 'percent_of_amount', 'one_off', 'per_year']);
export const MILESTONE_KINDS = /* @__PURE__ */ Object.freeze({
  notice: 'Prazo de aviso prévio', repricing: 'Janela de repricing', renewal_decision: 'Decisão de renovação',
  termination_window: 'Janela de rescisão', obligation: 'Obrigação recorrente', custom: 'Marco próprio'
});
export const RECURRENCES = /* @__PURE__ */ Object.freeze({ none: 'Única', monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual' });

const money = (key, label) => ({ key, label, type: 'money', min: 0, max: 1e13 });
const percent = (key, label, max = 1000) => ({ key, label, type: 'percent', min: 0, max });
const text = (key, label, max = 2000) => ({ key, label, type: 'text', max });

/** Termos comuns a qualquer contrato financeiro. */
const COMMON = [
  text('contract_number', 'Número do contrato', 80),
  { key: 'currency', label: 'Moeda do contrato', type: 'currency' },
  text('parties', 'Partes adicionais (garantidores, intervenientes)', 1000),
  money('principal_amount', 'Valor principal contratado'),
  money('limit_amount', 'Limite contratado'),
  { key: 'indexer', label: 'Indexador', type: 'enum', options: INDEXERS },
  percent('spread_pct_year', 'Spread (% a.a.)', 100),
  percent('di_percentage', 'Percentual do DI (% do CDI)', 1000),
  { key: 'di_convention', label: 'Convenção de cálculo do DI', type: 'enum', options: DI_CONVENTIONS, labels: { di_252_effective_multiplicative: 'Dias úteis (base 252), juros compostos' } },
  text('di_calendar', 'Feriados do calendário DI', 2000),
  { key: 'ipca_convention', label: 'Convenção de atualização pelo IPCA', type: 'enum', options: IPCA_CONVENTIONS, labels: { ipca_monthly_lag_real_12m_v1: 'IPCA mensal, com juro real composto ao ano' } },
  { key: 'ipca_lag_months', label: 'Defasagem do IPCA (meses)', type: 'int', min: 0, max: 2 },
  { key: 'ipca_negative_policy', label: 'Quando a inflação é negativa', type: 'enum', options: IPCA_NEGATIVE_POLICIES, labels: { allowed: 'Reduz o saldo', floor_zero: 'Conta como zero' } },
  percent('rate_pct_month', 'Taxa (% a.m.)', 100),
  percent('rate_pct_year', 'Taxa (% a.a.)', 1000),
  { key: 'amortization', label: 'Amortização', type: 'enum', options: AMORTIZATION },
  text('payment_schedule', 'Cronograma de pagamento (resumo)', 1000),
  text('guarantees', 'Garantias', 2000),
  text('covenants', 'Covenants (texto contratual)', 4000),
  text('sla', 'Níveis de serviço (SLA)', 2000),
  text('termination_rights', 'Direitos de rescisão', 2000),
  text('repricing_terms', 'Condições de repricing', 2000),
  text('renewal_terms', 'Condições de renovação', 2000),
  { key: 'fees', label: 'Tarifas contratadas', type: 'fees' }
];

const ACQUIRING = [
  percent('mdr_debit_pct', 'MDR débito (%)', 100),
  percent('mdr_credit_pct', 'MDR crédito à vista (%)', 100),
  percent('mdr_installment_pct', 'MDR parcelado (%)', 100),
  percent('pix_pct', 'Tarifa PIX (%)', 100),
  percent('anticipation_pct_month', 'Antecipação (% a.m.)', 100),
  { key: 'settlement_days', label: 'Prazo de liquidação (dias)', type: 'int', min: 0, max: 365 }
];

export function contractTermFields(category, { includeSpecialized = false } = {}) {
  return category === 'acquiring' ? [...COMMON, ...ACQUIRING] : includeSpecialized && ['guarantee', 'fx'].includes(category) ? [...COMMON, { key: 'product_terms', label: 'Termos específicos da modalidade', type: 'product_terms' }] : COMMON;
}
// O que a conta de cada índice lê nos termos (economic-twin.mjs e economic-twin-ipca.mjs). Datas, saldo e cadastro da operação não estão aqui.
const INDEX_TERMS = /* @__PURE__ */ Object.freeze({
  cdi: ['spread_pct_year', 'di_percentage', 'di_convention', 'di_calendar', 'amortization', 'payment_schedule'],
  ipca: ['spread_pct_year', 'ipca_convention', 'ipca_lag_months', 'ipca_negative_policy', 'amortization', 'payment_schedule']
});
/**
 * O que ainda falta nos termos para a dívida em CDI ou IPCA entrar nos cenários, na ordem do formulário. Null quando o índice não tem conta.
 * `unread`: há valor, mas a conta não o cobre (amortização própria do contrato, pagamento que não é mensal sem carência).
 * @returns {{ index:string, missing:{key:string,label:string}[], unread:{key:string,label:string}[] }|null}
 */
export function indexTermGaps(terms) {
  const keys = Object.hasOwn(INDEX_TERMS, terms?.indexer ?? '') ? INDEX_TERMS[terms.indexer] : null;
  if (!keys) return null;
  const covered = { amortization: (value) => ['price', 'sac', 'bullet'].includes(value), payment_schedule: explicitMonthlySchedule };
  const out = { index: terms.indexer.toUpperCase(), missing: [], unread: [] };
  for (const { key, label } of COMMON.filter((spec) => keys.includes(spec.key))) {
    const value = terms[key];
    if (value === undefined || value === null || String(value).trim() === '') out.missing.push({ key, label });
    else if (covered[key] && !covered[key](value)) out.unread.push({ key, label });
  }
  return out;
}

export function termField(category, key) {
  return contractTermFields(category).find((field) => field.key === key) || null;
}

function normalizeFees(value, errors) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!Array.isArray(value)) { errors.push('Tarifas contratadas: informe uma lista.'); return undefined; }
  if (value.length > 50) { errors.push('Tarifas contratadas: no máximo 50 itens.'); return undefined; }
  const out = [];
  for (const [index, raw] of value.entries()) {
    const service = String(raw?.service ?? '').trim();
    const unit = String(raw?.unit ?? '').trim();
    // Tarifa sem valor é falta, não zero: Number(null) e Number('') seriam 0.
    const amount = [null, undefined, ''].includes(raw?.amount) ? NaN : Number(raw.amount);
    if (service.length < 2 || service.length > 120 || /[<>]/.test(service)) { errors.push(`Tarifa ${index + 1}: serviço entre 2 e 120 caracteres.`); continue; }
    if (!FEE_UNITS.includes(unit)) { errors.push(`Tarifa ${index + 1}: unidade de cobrança inválida.`); continue; }
    if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) { errors.push(`Tarifa ${index + 1}: informe o valor.`); continue; }
    out.push({ service, unit, amount: Math.round(amount * 1e6) / 1e6 });
  }
  return out;
}

/**
 * Normaliza termos. Devolve `{ values, errors, rejected }`: `rejected` lista as
 * chaves fora do catálogo (descartadas, nunca guardadas).
 */
export function normalizeContractTerms(category, input = {}) {
  const errors = [];
  const values = {};
  const fields = contractTermFields(category, { includeSpecialized: true });
  const known = new Set(fields.map((field) => field.key));
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const rejected = Object.keys(source).filter((key) => !known.has(key));
  for (const field of fields) {
    const raw = source[field.key];
    if (raw === undefined || raw === null || raw === '') continue;
    if (field.type === 'product_terms') {
      const problems = validateProductTerms(category, raw);
      if (problems.length) errors.push(...problems.map(code => `Termos da modalidade: ${code}`));
      else values.product_terms = structuredClone(raw);
      continue;
    }
    if (field.type === 'fees') { const fees = normalizeFees(raw, errors); if (fees?.length) values.fees = fees; continue; }
    if (field.type === 'text') {
      const value = String(raw).trim();
      if (value.length > field.max || /[<>]/.test(value)) errors.push(`${field.label}: até ${field.max} caracteres, sem HTML.`);
      else if (field.key === 'di_calendar' && value && !parseDiCalendar(value).ok) errors.push(`${field.label}: há data inválida ou repetida. Separe as datas por vírgula ou informe "nenhum".`);
      else if (value) values[field.key] = value;
      continue;
    }
    if (field.type === 'currency') {
      const value = String(raw).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(value)) errors.push(`${field.label}: código ISO de três letras.`); else values[field.key] = value;
      continue;
    }
    if (field.type === 'enum') {
      if (!field.options.includes(raw)) errors.push(`${field.label}: opção inválida.`); else values[field.key] = raw;
      continue;
    }
    const number = Number(typeof raw === 'string' ? raw.replace(',', '.') : raw);
    if (!Number.isFinite(number) || number < field.min || number > field.max || (field.type === 'int' && !Number.isInteger(number))) {
      errors.push(`${field.label}: valor fora do intervalo aceito.`);
      continue;
    }
    values[field.key] = field.type === 'int' ? number : Math.round(number * 1e6) / 1e6;
  }
  return { values, errors, rejected };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Diff factual entre duas versões de termos: o que mudou, de qual valor para
 * qual. Sem julgamento ("melhor", "pior") — só o fato.
 */
export function diffContractTerms(category, before = {}, after = {}) {
  const changes = [];
  for (const field of contractTermFields(category)) {
    const previous = before?.[field.key];
    const next = after?.[field.key];
    if (same(previous, next)) continue;
    changes.push({
      key: field.key, label: field.label,
      change: previous === undefined || previous === null ? 'added' : next === undefined || next === null ? 'removed' : 'changed',
      before: previous ?? null, after: next ?? null
    });
  }
  return changes;
}

/** Termos efetivos: versão mais recente com efeito até a data. */
export function effectiveTerms(versions = [], onDate = new Date().toISOString().slice(0, 10)) {
  const applicable = versions
    .filter((row) => !row.effective_from || String(row.effective_from) <= onDate)
    .sort((a, b) => b.version - a.version);
  return applicable[0] || null;
}

/** Contrato assinado que ainda não começou: nada vale hoje, e o que está registrado é a versão que passa a valer primeiro. */
export function scheduledTerms(versions = [], onDate = new Date().toISOString().slice(0, 10)) {
  if (!versions.length || effectiveTerms(versions, onDate)) return null;
  return effectiveTerms(versions, versions.map((row) => String(row.effective_from)).sort()[0]);
}

/** Os termos a ler e comparar: os que valem na data ou, antes do início, os que vão valer. */
export const registeredTerms = (versions, onDate) => effectiveTerms(versions, onDate) ?? scheduledTerms(versions, onDate);

/** Próxima ocorrência de um marco recorrente. */
export function nextOccurrence(dueOn, recurrence) {
  const months = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }[recurrence];
  if (!months) return null;
  const [year, month, day] = String(dueOn).split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}
