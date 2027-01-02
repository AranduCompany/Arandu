// Documento × contrato × cadastro (ARA-34): os três lugares em que a mesma condição da dívida fica escrita, lado a lado.
// Função pura; recebe linhas já autorizadas e não grava, não converte e não decide nada:
//   * cadastro  — a operação na carteira (fin_facilities);
//   * contrato  — a versão dos termos em vigor hoje e as datas do contrato;
//   * documento — o que foi lido do contrato assinado, com página e situação da revisão.
// Regras:
//   * o módulo aponta a diferença e onde ela está; qual valor vale é decisão de quem confere no documento;
//   * valor lido e ainda não confirmado nunca vira divergência: vira "conferir a leitura", só quando mudaria alguma coisa;
//   * documento de proposta fica fora: a negociação pode ter mudado a condição, e isso não é erro de registro;
//   * unidade ou moeda diferente não é convertida, é declarada como não comparada;
//   * contrato com mais de uma operação não diz qual parte é de cada uma: só o contrato e o documento são comparados, e a instituição;
//   * dado ausente não é divergência (quem trata é data-quality.mjs).
// A diferença de juros em dinheiro usa a mesma aproximação linear de debt-intelligence.mjs. Não é valor pago a mais nem a recuperar.
import { linearAnnualEffect } from './debt-intelligence.mjs';
import { registeredTerms } from './contract-terms.mjs';

export const RECORD_AGREEMENT_METHODOLOGY = 'record-agreement-v2';
const DOCUMENT_SCHEMA = 'contract_terms';
const RATE_UNITS = ['percent', 'percent_per_year'];
/** Indexadores com cenário calculado parcela a parcela. */
export const SCENARIO_INDEXERS = Object.freeze(['cdi', 'ipca']);

/** Condições comparadas, da que mais muda a leitura econômica da operação para a que menos muda. */
export const AGREEMENT_FIELDS = Object.freeze([
  { key: 'indexer', label: 'Indexador', type: 'code', registry: 'indexer', term: 'indexer', fact: 'indexer', effect: 'O indexador decide quais cenários alcançam a operação.' },
  { key: 'institution', label: 'Instituição', type: 'id', registry: 'provider_id', contract: 'provider_id', effect: 'Muda quanto da dívida aparece em cada instituição.' },
  { key: 'spread', label: 'Spread', type: 'rate', registry: 'spread_pct_year', term: 'spread_pct_year', fact: 'spread_pct_year', effect: 'Muda os juros estimados da operação.' },
  { key: 'rate', label: 'Taxa ao ano', type: 'rate', registry: 'rate_pct_year', term: 'rate_pct_year', effect: 'Muda os juros estimados da operação.' },
  { key: 'currency', label: 'Moeda', type: 'currency', registry: 'currency', term: 'currency', contract: 'currency', fact: 'currency', effect: 'Muda em que moeda a dívida é somada.' },
  { key: 'principal', label: 'Valor contratado', type: 'money', registry: 'principal_amount', term: 'principal_amount', fact: 'amount_limit', effect: 'Muda o valor de partida da operação.' },
  { key: 'limit', label: 'Limite contratado', type: 'money', registry: 'approved_limit', term: 'limit_amount', fact: 'amount_limit', effect: 'Muda o limite que a carteira mostra como disponível.' },
  { key: 'amortization', label: 'Amortização', type: 'code', registry: 'amortization', term: 'amortization', effect: 'Muda o cronograma estimado das parcelas.' },
  { key: 'end', label: 'Vencimento', type: 'date', registry: 'maturity_on', contract: 'ends_on', fact: 'end_date', effect: 'Muda o calendário, a janela de refinanciamento e o aviso de renovação.' },
  { key: 'notice', label: 'Aviso prévio de renovação', type: 'int', contract: 'renewal_notice_days', fact: 'notice_days', effect: 'Muda o último dia para avisar que não vai renovar.' },
  { key: 'start', label: 'Início', type: 'date', contract: 'starts_on', fact: 'start_date', effect: 'Muda o período de vigência do contrato.' }
].map(Object.freeze));
/** Nome de tela das condições, na ordem em que são comparadas. */
export const conditionLabels = (keys) => AGREEMENT_FIELDS.filter((field) => keys.includes(field.key)).map((field) => field.label);

const empty = (value) => value === null || value === undefined || value === '';
/** Forma única para comparar: "3.4000", 3.4 e "3,4 lido como número" são o mesmo valor. Nulo quando não dá para comparar. */
function canonical(type, value) {
  if (empty(value)) return null;
  if (type === 'code' || type === 'id') return String(value).trim().toLowerCase();
  if (type === 'currency') return String(value).trim().toUpperCase();
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}/.test(String(value)) ? String(value).slice(0, 10) : null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (type === 'int') return Number.isInteger(n) ? String(n) : null;
  return (Math.round(n * (type === 'rate' ? 1e4 : 100)) / (type === 'rate' ? 1e4 : 100)).toFixed(type === 'rate' ? 4 : 2);
}
const days = (a, b) => Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

/** De cada documento vale a leitura mais recente da versão mais nova; o que foi recusado ou substituído não volta. */
function currentFacts(documents, extractions, facts) {
  const latest = new Map();
  const newer = (a, b) => (Number(a.document_version) - Number(b.document_version)) || String(a.created_at).localeCompare(String(b.created_at));
  for (const row of extractions) {
    if (row.schema_key !== DOCUMENT_SCHEMA) continue;
    const held = latest.get(row.document_id);
    if (!held || newer(row, held) > 0) latest.set(row.document_id, row);
  }
  const document = new Map(documents.map((row) => [row.id, row]));
  const byContract = new Map();
  for (const fact of facts) {
    const reading = latest.get(fact.document_id), from = document.get(fact.document_id);
    if (!from || reading?.id !== fact.extraction_id || !['confirmed', 'extracted', 'needs_review'].includes(fact.status) || fact.value_state !== 'present') continue;
    byContract.set(from.entity_id, [...(byContract.get(from.entity_id) ?? []), { ...fact, document_title: from.title }]);
  }
  return { byContract, read: new Set([...latest.keys()].map((id) => document.get(id)?.entity_id).filter(Boolean)) };
}

function factSource(field, fact) {
  if (field.type === 'rate' && !RATE_UNITS.includes(fact.unit)) return { reason: 'unit' };
  if (field.type === 'int' && !empty(fact.unit) && fact.unit !== 'days') return { reason: 'unit' };
  const value = canonical(field.type, fact.normalized_value);
  if (value === null) return { reason: 'format' };
  return { source: { source: 'document', value, confirmed: fact.status === 'confirmed', page: fact.page ?? null, extraction_id: fact.extraction_id, document: fact.document_title ?? null, currency: fact.currency ?? null } };
}

/** O que separa o maior do menor valor, na unidade do campo. Juros também em dinheiro por ano, só com saldo registrado. */
function measure(field, sources, operation) {
  const values = [...new Set(sources.map((s) => s.value))].sort((a, b) => (field.type === 'date' ? a.localeCompare(b) : Number(a) - Number(b)));
  if (values.length < 2) return null;
  const [low, high] = [values[0], values.at(-1)];
  if (field.type === 'date') return { days: days(low, high) };
  if (field.type === 'int') return { days: Number(high) - Number(low) };
  if (field.type === 'money') return { amount: canonical('money', Number(high) - Number(low)) };
  if (field.type !== 'rate') return null;
  const points = Math.round((Number(high) - Number(low)) * 1e4) / 1e4;
  const outstanding = empty(operation?.outstanding) ? null : Number(operation.outstanding);
  return { points: points.toFixed(4), annual_effect: outstanding ? linearAnnualEffect(outstanding, points).toFixed(2) : null, outstanding: outstanding === null ? null : operation.outstanding, currency: operation?.currency ?? null };
}

/**
 * @param {{today:string, operations:object[], facilities:object[], contracts:object[], versions:object[],
 *   documents?:object[]|null, extractions?:object[]|null, facts?:object[]|null}} input
 *   `operations` são as de structure.operations (saldo já conferido); `documents` nulo é leitura que falhou, nunca "sem documento".
 *   `providerNames`: nome por id de instituição. `links` diz, por operação ligada a contrato em vigor, em que condições os dois concordam;
 *   `without_contract` traz as que só existem no cadastro.
 */
export function buildRecordAgreement({ today, operations, facilities, contracts, versions, documents = null, extractions = null, facts = null, providerNames = new Map() }) {
  const documentsRead = documents !== null && extractions !== null && facts !== null;
  const { byContract, read } = documentsRead ? currentFacts(documents, extractions, facts) : { byContract: new Map(), read: new Set() };
  const active = new Map(operations.map((o) => [o.facility_id, o]));
  const items = [], notCompared = [], withoutDocument = [], withoutTerms = [], links = [];
  let compared = 0, agreeing = 0;
  for (const contract of contracts) {
    const linked = facilities.filter((f) => f.contract_id === contract.id && active.has(f.id));
    const shared = linked.length > 1;
    const facility = linked.length === 1 ? linked[0] : null;
    const operation = facility ? active.get(facility.id) : null;
    const version = registeredTerms(versions.filter((v) => v.contract_id === contract.id), today);
    const own = byContract.get(contract.id) ?? [];
    const subject = { contract_id: contract.id, contract: contract.title || operation?.operation || contract.provider || 'Contrato sem título', facility_id: facility?.id ?? null, operation: operation?.operation ?? null,
      // Sem entidade é contrato de nível de grupo.
      legal_entity_id: operation?.legal_entity_id ?? contract.legal_entity_id ?? null };
    if (!linked.length && !own.length) continue;
    if (shared) notCompared.push({ ...subject, field: null, reason: 'shared', operations: linked.length });
    if (!version && linked.length) withoutTerms.push(subject);
    const link = new Map(linked.map((f) => [f.id, { facility_id: f.id, operation: active.get(f.id).operation ?? null, contract_id: contract.id, shared, has_terms: Boolean(version), agreed: [] }]));
    links.push(...link.values());
    if (documentsRead && !read.has(contract.id)) withoutDocument.push(subject);
    // Taxa ao mês no contrato e ao ano no cadastro: comparar exigiria escolher a forma de capitalização.
    if (facility && !empty(facility.rate_pct_year) && empty(version?.terms?.rate_pct_year) && !empty(version?.terms?.rate_pct_month)) notCompared.push({ ...subject, field: 'rate', label: 'Taxa', reason: 'period' });
    const amounts = AGREEMENT_FIELDS.filter((f) => f.type === 'money').flatMap((f) => [canonical('money', facility?.[f.registry]), canonical('money', version?.terms?.[f.term])]).filter(Boolean);
    const hasLimit = !empty(facility?.approved_limit) || !empty(version?.terms?.limit_amount);
    // Quem é a contraparte não depende de como o contrato se divide: com várias operações, ela é comparada em cada uma.
    const rows = AGREEMENT_FIELDS.flatMap((field) => (field.type === 'id' && shared ? linked.map((f) => ({ field, facility: f, subject: { ...subject, facility_id: f.id, operation: active.get(f.id).operation, legal_entity_id: active.get(f.id).legal_entity_id ?? null } })) : [{ field, facility, subject }]));
    for (const { field, facility, subject } of rows) {
      const sources = [];
      const push = (source, raw, more) => { const value = canonical(field.type, raw); if (value !== null) sources.push({ source, value, confirmed: true, ...(field.type === 'id' ? { name: providerNames.get(value) ?? null } : {}), ...more }); };
      if (facility && field.registry) push('registry', facility[field.registry], { facility_id: facility.id, field: field.registry });
      const termed = field.term ? version?.terms?.[field.term] : undefined;
      if (!empty(termed)) push('contract', termed, { version: version.version });
      else if (field.contract) push('contract', contract[field.contract], { version: null });
      for (const fact of own.filter((row) => row.field_key === field.fact)) {
        const out = factSource(field, fact);
        if (!out.source) { notCompared.push({ ...subject, field: field.key, label: field.label, reason: out.reason, document: fact.document_title ?? null, extraction_id: fact.extraction_id }); continue; }
        if (field.type === 'money') {
          // "Valor/limite" do documento não diz qual dos dois é: concorda com o que bater, e só diverge quando não bate com nenhum.
          const target = amounts.includes(out.source.value) ? AGREEMENT_FIELDS.find((f) => f.type === 'money' && [facility?.[f.registry], version?.terms?.[f.term]].some((v) => canonical('money', v) === out.source.value)).key : hasLimit ? 'limit' : 'principal';
          if (target !== field.key) continue;
          const money = version?.terms?.currency ?? contract.currency ?? facility?.currency ?? null;
          if (out.source.currency && money && out.source.currency !== money) { notCompared.push({ ...subject, field: field.key, label: field.label, reason: 'currency', document: fact.document_title ?? null, extraction_id: fact.extraction_id }); continue; }
        }
        sources.push(out.source);
      }
      if (sources.length < 2) continue;
      compared += 1;
      const settled = sources.filter((s) => s.confirmed);
      const distinct = new Set(settled.map((s) => s.value));
      const conflict = distinct.size > 1;
      if (facility && !conflict && settled.some((s) => s.source === 'registry') && settled.length > 1) link.get(facility.id).agreed.push(field.key);
      if (!conflict && sources.every((s) => s.value === sources[0].value)) { agreeing += 1; continue; }
      const [registry, contracted] = ['registry', 'contract'].map((kind) => settled.find((s) => s.source === kind)?.value ?? null);
      const blocks = conflict && ['indexer', 'spread'].includes(field.key) && SCENARIO_INDEXERS.includes(facility?.indexer) && registry !== null && contracted !== null && registry !== contracted;
      items.push({ ...subject, field: field.key, label: field.label, type: field.type, state: conflict ? 'conflict' : 'to_confirm', effect: field.effect, blocks_scenarios: blocks,
        currency: facility?.currency ?? version?.terms?.currency ?? contract.currency ?? null, sources, difference: measure(field, conflict ? settled : sources, operation) });
    }
  }
  const order = new Map(AGREEMENT_FIELDS.map((f, i) => [f.key, i]));
  items.sort((a, b) => Number(b.state === 'conflict') - Number(a.state === 'conflict') || Number(b.blocks_scenarios) - Number(a.blocks_scenarios) || order.get(a.field) - order.get(b.field) || a.contract.localeCompare(b.contract, 'pt-BR'));
  return { methodology: RECORD_AGREEMENT_METHODOLOGY, as_of: today, documents_read: documentsRead, compared, agreeing,
    conflicts: items.filter((i) => i.state === 'conflict').length, to_confirm: items.filter((i) => i.state === 'to_confirm').length, items, not_compared: notCompared, without_document: withoutDocument, without_terms: withoutTerms, links,
    without_contract: operations.filter((o) => !o.contract_id).map((o) => ({ facility_id: o.facility_id, operation: o.operation ?? null })) };
}
