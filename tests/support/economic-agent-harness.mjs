// Harness do Economic Agent: Supabase simulado (PostgREST) com dados SINTÉTICOS e um modelo de teste
// roteirizado. O modelo roteirizado é um ADAPTER DE TESTE: exercita o runtime, as ferramentas e as
// garantias de segurança; NÃO mede a qualidade de um LLM real. Avaliações com LLM real ficam em
// scripts/eval-economic-agent-live.mjs e só rodam com provedor configurado.

import { mock } from 'node:test';
import { MockLanguageModelV3 } from 'ai/test';

// "Hoje" é fixo: os dados sintéticos têm vencimentos e competências com data, e o resultado não pode mudar com o dia em que a suíte roda.
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T15:00:00Z') });

export const ORG = '00000000-0000-4000-8000-0000000000b1';
export const OTHER_ORG = '00000000-0000-4000-8000-0000000000b2';
export const ENT = '00000000-0000-4000-8000-00000000e0a1';
export const OTHER_ENT = '00000000-0000-4000-8000-00000000e0a2';
export const ACTOR = '00000000-0000-4000-8000-0000000000a1';
export const FAC_CDI = '00000000-0000-4000-8000-0000000000f1';
export const FAC_CDI2 = '00000000-0000-4000-8000-0000000000f4';
export const FAC_PRE = '00000000-0000-4000-8000-0000000000f2';
export const CONTRACT = '00000000-0000-4000-8000-0000000000c1';
export const CONTRACT2 = '00000000-0000-4000-8000-0000000000c3';
export const PROVIDER_A = '00000000-0000-4000-8000-0000000000e1';
export const PROVIDER_B = '00000000-0000-4000-8000-0000000000e2';
export const MISSION = '00000000-0000-4000-8000-0000000000d9';
export const TODAY = new Date().toISOString().slice(0, 10);
export const TERMS = { indexer: 'cdi', spread_pct_year: 2, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' };
export const PREMISES = { startDate: '2026-12-01', termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' };

export const state = {};
export function reset() {
  Object.assign(state, {
    kind: 'BUYER', bcb: 'ok', focus: 'ok', writes: 0, sent: [], failTable: null,
    facilities: [
      { id: FAC_CDI, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT, provider_id: PROVIDER_A, kind: 'term_loan', currency: 'BRL', indexer: 'cdi', spread_pct_year: '2.0000', approved_limit: '3000000.00', maturity_on: '2027-06-30', status: 'active', name: 'Capital de giro Alfa', created_at: '2026-01-01T00:00:00Z' },
      { id: FAC_CDI2, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT2, provider_id: PROVIDER_B, kind: 'term_loan', currency: 'BRL', indexer: 'cdi', spread_pct_year: '3.0000', approved_limit: '1500000.00', maturity_on: '2027-03-31', status: 'active', name: 'Capital de giro Beta', created_at: '2026-01-01T00:00:00Z' },
      { id: FAC_PRE, organization_id: ORG, legal_entity_id: ENT, contract_id: null, provider_id: PROVIDER_A, kind: 'term_loan', currency: 'BRL', indexer: 'pre', spread_pct_year: null, approved_limit: '800000.00', maturity_on: '2028-01-31', status: 'active', name: 'Financiamento prefixado', created_at: '2026-01-01T00:00:00Z' }
    ],
    versions: [
      { contract_id: CONTRACT, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS },
      { contract_id: CONTRACT2, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: { ...TERMS, spread_pct_year: 3 } }
    ],
    repayments: [], fees: [], payments: [],
    balances: [
      { facility_id: FAC_CDI, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '2500000.00' },
      { facility_id: FAC_CDI2, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '1000000.00' },
      { facility_id: FAC_PRE, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '500000.00' }
    ],
    history: [], stored: [], waivers: [],
    providers: [{ id: PROVIDER_A, name: 'Banco Sintético Alfa' }, { id: PROVIDER_B, name: 'Banco Sintético Beta' }],
    missions: [], events: [], periods: [], obligations: [], covenants: [], guarantees: [], contracts: [], decisions: [], rfqs: [], proposals: [], proposalVersions: [], externalProposals: [], approvals: [], approvalSteps: [], steps: [], investigations: [], measurements: [], reviews: [], documents: [], extractions: [], facts: [], tasks: [],
    entities: [{ id: ENT, legal_name: 'Empresa Sintética S.A.', short_name: 'Empresa Sintética', kind: 'legal_entity' }, { id: OTHER_ENT, legal_name: 'Outra Entidade Sintética', short_name: null, kind: 'legal_entity' }],
    serverMaxRows: null, pagesRefused: false
  });
}
reset();

// IPCA mensal sintético (SGS 433): competência no dia 01, publicada até o mês anterior ao corrente.
function ipcaRows(url) {
  const params = new URL(url).searchParams;
  const toIso = (value) => value.split('/').reverse().join('-');
  const from = new Date(`${toIso(params.get('dataInicial'))}T00:00:00Z`), to = new Date(`${toIso(params.get('dataFinal'))}T00:00:00Z`);
  const last = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1));
  const rows = [];
  for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); d <= to && d <= last; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    if (d < from) continue;
    rows.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: '0.40' });
  }
  return rows;
}

function sgsRows(url) {
  const params = new URL(url).searchParams;
  const toIso = (value) => value.split('/').reverse().join('-');
  const rows = [];
  for (let d = new Date(`${toIso(params.get('dataInicial'))}T00:00:00Z`); d <= new Date(`${toIso(params.get('dataFinal'))}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) {
    if ([0, 6].includes(d.getUTCDay())) continue;
    rows.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: /sgs\.1\/dados/.test(url) ? '5.000000' : '0.050000' });
  }
  return rows;
}

// Focus sintético (API Olinda): uma pesquisa por dia pedido, com as mesmas colunas e filtros da fonte.
const FOCUS = { mensal: { 'Câmbio': [5.6, 5.1, 6.2], IPCA: [0.3, 0.1, 0.5] }, doze: [5.5, 3.5, 6.5], selic: [13.5, 13, 14] };
function focusRows(url) {
  const { searchParams, pathname } = new URL(url), filter = searchParams.get('$filter'), top = Number(searchParams.get('$top'));
  const value = (name) => new RegExp(`${name} (?:eq|le) '([^']+)'`).exec(filter)?.[1];
  const Indicador = value('Indicador'), Data = value('Data'), year = Number(Data.slice(0, 4)), month = Number(Data.slice(5, 7));
  const row = ([Mediana, Minimo, Maximo], extra) => ({ Indicador, Data, ...extra, Media: Mediana, Mediana, DesvioPadrao: 0.1, Minimo, Maximo, numeroRespondentes: 120, baseCalculo: 0 });
  if (pathname.endsWith('ExpectativasMercadoInflacao12Meses')) return [row(FOCUS.doze, { Suavizada: 'S' })];
  if (pathname.endsWith('ExpectativasMercadoSelic')) return Array.from({ length: 16 }, (_, i) => row(FOCUS.selic, { Reuniao: `R${(i % 8) + 1}/${year + 1 + Math.floor(i / 8)}` })).slice(0, top);
  if (value('DataReferencia')) return [row(FOCUS.mensal[Indicador], { DataReferencia: value('DataReferencia') })];
  return Array.from({ length: 24 }, (_, i) => { const at = month - 1 + i; return row(FOCUS.mensal[Indicador], { DataReferencia: `${String((at % 12) + 1).padStart(2, '0')}/${year + Math.floor(at / 12)}` }); }).slice(0, top);
}

function respond(rows, init, params = new URLSearchParams()) {
  const prefer = String(init?.headers?.Prefer ?? init?.headers?.prefer ?? '');
  // Página pedida (`limit` e `offset`) e corte do servidor (`db-max-rows`). `pagesRefused`: fonte que devolve sempre o começo.
  const paged = params.has('offset') && !state.pagesRefused, from = paged ? Number(params.get('offset')) : 0;
  const size = Math.min(state.serverMaxRows ?? Infinity, paged ? Number(params.get('limit')) : Infinity);
  const served = rows.slice(from, from + size);
  const total = prefer.includes('count=exact') ? String(rows.length) : '*';
  const range = served.length ? `${from}-${from + served.length - 1}/${total}` : `*/${total}`;
  return new Response(JSON.stringify(served), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': range } });
}

/** Instala o fetch global simulado. Registra toda chamada; qualquer não-GET conta como escrita. */
/** `or=(empresa ou unidades, ou nível do grupo)`: o banco simulado recorta como o PostgREST, para um recorte errado aparecer no teste. */
function ofEntityOrGroup(rows, url) {
  const units = /[&?]legal_entity_id=in\.\(([^)]*)\)/.exec(decodeURIComponent(url));
  if (units) return rows.filter((row) => units[1].split(',').includes(row.legal_entity_id));
  const match = /or=\(legal_entity_id\.(?:eq\.([^,()]+)|in\.\(([^)]*)\)),legal_entity_id\.is\.null\)/.exec(decodeURIComponent(url));
  if (!match) return rows;
  const ids = (match[1] ?? match[2]).split(',');
  return rows.filter((row) => !row.legal_entity_id || ids.includes(row.legal_entity_id));
}
export function installFetch() {
  globalThis.fetch = async (url, init) => {
    const entry = { url: String(url), method: init?.method || 'GET' };
    state.sent.push(entry);
    if (entry.method !== 'GET') state.writes += 1;
    if (entry.url.startsWith('https://api.bcb.gov.br/')) {
      if (state.bcb === 'unavailable') return new Response('erro', { status: 500 });
      if (state.bcb === 'ipca_unavailable' && entry.url.includes('sgs.433')) return new Response('erro', { status: 500 });
      return new Response(JSON.stringify(entry.url.includes('sgs.433') ? ipcaRows(entry.url) : sgsRows(entry.url)), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (entry.url.startsWith('https://olinda.bcb.gov.br/')) {
      if (state.focus === 'unavailable') return new Response('erro', { status: 500 });
      const value = typeof state.focus === 'function' ? state.focus(entry.url) : focusRows(entry.url);
      return new Response(JSON.stringify({ value }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (state.failTable && entry.url.includes(state.failTable)) return new Response('erro interno', { status: 500 });
    const params = new URL(entry.url).searchParams;
    // Filtro de empresa: uma (eq.), sem empresa (is.null) ou uma lista de unidades (in.).
    const ofEntity = (asked, id) => (asked === 'is.null' ? id === null : asked.startsWith('in.(') ? asked.slice(4, -1).split(',').includes(id) : id === asked.slice(3));
    const equal = (key) => params.get(key)?.startsWith('eq.') ? params.get(key).slice(3) : undefined;
    // Corte por data como o PostgREST faz: sem ele, um registro posterior ao corte entraria na leitura simulada e não na real.
    const until = (rows, ...keys) => rows.filter((row) => keys.every((key) => !params.get(key)?.startsWith('lte.') || row[key] === undefined || Date.parse(row[key]) <= Date.parse(params.get(key).slice(4))));
    let body = [];
    if (entry.url.includes('fin_organizations?select=id')) body = entry.url.includes(OTHER_ORG) ? [] : [{ id: ORG, legal_name: 'Grupo Sintético', kind: state.kind }];
    else if (entry.url.includes('fin_legal_entities?') && equal('parent_id')) body = state.entities.filter((e) => e.parent_id === equal('parent_id'));
    else if (entry.url.includes('fin_legal_entities?select=id,legal_name')) body = state.entities.filter((e) => entry.url.includes(`id=eq.${e.id}`) || !entry.url.includes('&id=eq.'));
    // Só a empresa da pessoa e as unidades dela: entidade de outro escopo continua não encontrada.
    else if (entry.url.includes('fin_legal_entities?select=id')) body = [ENT, ...state.entities.filter((e) => e.parent_id === ENT).map((e) => e.id)].filter((id) => entry.url.includes(`id=eq.${id}`)).map((id) => ({ id }));
    else if (entry.url.includes('fin_facilities?select=id,name,kind,provider_id')) body = state.facilities.filter((f) => f.legal_entity_id === (/legal_entity_id=eq\.([0-9a-f-]{36})/.exec(entry.url)?.[1] ?? ENT));
    // Contagem das operações de um fator em todas as empresas do grupo.
    else if (entry.url.includes('fin_facilities?select=id,legal_entity_id&')) body = state.facilities.filter((f) => ['status', 'currency', 'indexer'].every((key) => { const asked = new RegExp(`[&?]${key}=eq\\.([^&]+)`).exec(entry.url)?.[1]; return !asked || f[key] === asked; }));
    else if (entry.url.includes('fin_facilities?select=')) body = state.facilities;
    else if (entry.url.includes('fin_providers?select=')) body = state.providers;
    else if (entry.url.includes('fin_contract_versions?select=terms') || entry.url.includes('fin_contract_versions?select=version')) body = state.versions.filter((v) => entry.url.includes(`contract_id=eq.${v.contract_id}`));
    else if (entry.url.includes('fin_contract_versions?select=')) {
      // A fonte real separa o que já vale do que só passa a valer depois.
      const [, edge, day] = /^(lte|gt)\.(.+)$/.exec(params.get('effective_from') ?? '') ?? [];
      body = !edge ? state.versions : state.versions.filter((v) => (edge === 'gt' ? v.effective_from > day : v.effective_from <= day));
    }
    else if (entry.url.includes('fin_facility_balances?select=')) body = until(state.balances, 'as_of', 'recorded_at');
    else if (entry.url.includes('fin_fee_observations?select=')) {
      // Tarifa sem o campo no cenário de teste é da empresa consultada; `null` é a lançada no nível do grupo.
      const asked = params.get('legal_entity_id');
      body = !asked ? state.fees : state.fees.filter((f) => (f.legal_entity_id === undefined ? asked.startsWith('eq.') : ofEntity(asked, f.legal_entity_id)));
      if (equal('provider_id')) body = body.filter((f) => f.provider_id === equal('provider_id'));
    }
    else if (entry.url.includes('fin_facility_repayments?select=')) body = state.repayments;
    else if (entry.url.includes('fin_facility_payments?select=')) body = state.payments;
    else if (entry.url.includes('fin_di_captures?')) body = until(state.stored, 'collected_at').filter((row) => row.series_id === undefined || !equal('series_id') || String(row.series_id) === equal('series_id'));
    else if (entry.url.includes('fin_economic_investigation_steps?')) body = state.steps;
    else if (entry.url.includes('fin_economic_investigations?')) body = state.investigations;
    else if (entry.url.includes('fin_covenant_measurements?')) body = state.measurements;
    else if (entry.url.includes('fin_covenant_waivers?select=')) body = state.waivers.filter((row) => !equal('status') || row.status === equal('status'));
    else if (entry.url.includes('fin_obligation_reviews?')) body = state.reviews;
    else if (entry.url.includes('fin_facility_history?select=')) body = state.history;
    else if (entry.url.includes('fin_economic_missions?')) {
      const id = equal('id'), linked = equal('origin->investigation->>id');
      body = state.missions.filter((m) => (!id || m.id === id) && (!linked || m.origin?.investigation?.id === linked) && (!entry.url.includes('state=eq.proposed') || m.state === 'proposed') && (!entry.url.includes('state=eq.completed') || m.state === 'completed') && (!/[?&]state=in\.\(/.test(entry.url) || /[?&]state=in\.\(([^)]*)\)/.exec(entry.url)[1].split(',').includes(m.state)) && (!entry.url.includes('legal_entity_id=eq.') || entry.url.includes(`legal_entity_id=eq.${m.legal_entity_id}`)));
    } else if (entry.url.includes('fin_events?')) {
      body = state.events.filter((e) => entry.url.includes(`event_type=eq.${e.event_type}`) || (entry.url.includes('entity_type=eq.economic_mission') && e.entity_type === 'economic_mission'));
    } else if (entry.url.includes('fin_obligation_monitor?select=')) body = ofEntityOrGroup(state.periods.filter((row) => !equal('legal_entity_id') || row.legal_entity_id === equal('legal_entity_id')), entry.url);
    else if (entry.url.includes('fin_obligations?select=')) body = ofEntityOrGroup(state.obligations, entry.url);
    else if (entry.url.includes('fin_covenants?select=')) body = state.covenants;
    else if (entry.url.includes('fin_guarantees?select=')) body = state.guarantees.filter((row) => !equal('status') || row.status === equal('status'))
      .map((row) => (entry.url.includes('facility:') ? { ...row, facility: state.facilities.find((f) => f.id === row.facility_id) ?? null, contract: state.contracts.find((c) => c.id === row.contract_id) ?? null } : row));
    else if (entry.url.includes('fin_contracts?')) body = state.contracts;
    else if (entry.url.includes('fin_private_documents?')) body = state.documents;
    else if (entry.url.includes('fin_document_extractions?')) body = state.extractions;
    else if (entry.url.includes('fin_extraction_facts?')) body = state.facts;
    else if (entry.url.includes('fin_tasks?')) body = state.tasks;
    else if (entry.url.includes('fin_decisions?select=')) body = state.decisions;
    // Situação pedida, como no banco: a contratada só volta para quem a pede.
    else if (entry.url.includes('fin_rfqs?select=')) body = state.rfqs.filter((row) => row.status === undefined || !params.get('status') || ofEntity(params.get('status'), row.status));
    else if (entry.url.includes('fin_proposals?select=')) body = state.proposals.filter((row) => !params.get('rfq_id')?.startsWith('in.(') || ofEntity(params.get('rfq_id'), row.rfq_id));
    else if (entry.url.includes('fin_approval_requests?select=')) body = state.approvals;
    else if (entry.url.includes('fin_approval_steps?select=')) body = state.approvalSteps;
    else if (entry.url.includes('fin_proposal_versions?select=')) body = state.proposalVersions;
    else if (entry.url.includes('fin_external_proposal_current?select=')) body = state.externalProposals;
    if (entry.url.includes('fin_facilities?select=id,name,provider_id,currency,indexer')) {
      const entityAsked = params.get('legal_entity_id');
      body = body.filter((row) => row.organization_id === equal('organization_id') && (!entityAsked || ofEntity(entityAsked, row.legal_entity_id ?? null))
        && (!equal('provider_id') || row.provider_id === equal('provider_id')) && (!equal('id') || row.id === equal('id')) && (!equal('name') || row.name === equal('name')));
    }
    if (entry.url.includes('fin_facilities?select=id,legal_entity_id&')) {
      body = body.filter((row) => (!params.get('legal_entity_id') || ofEntity(params.get('legal_entity_id'), row.legal_entity_id ?? null)) && (!equal('provider_id') || row.provider_id === equal('provider_id')));
    }
    // Pagamento, parcela, saldo e versão só voltam para as operações e os contratos pedidos.
    for (const key of ['facility_id', 'contract_id']) {
      if (params.get(key)?.startsWith('in.(')) body = body.filter((row) => row[key] === undefined || ofEntity(params.get(key), row[key]));
    }
    if (equal('facility_id') && /fin_facility_(payments|repayments)\?/.test(entry.url)) {
      body = body.filter((row) => row.facility_id === equal('facility_id'));
    }
    return respond(body, init, params);
  };
}

export const deps = { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} };

// ───────── Modelo de teste roteirizado ─────────
const usage = { inputTokens: { total: 120 }, outputTokens: { total: 60 } };
const response = (content, reason = 'stop') => ({ content, usage, finishReason: { unified: reason, raw: reason }, warnings: [] });
export const toolCall = (name, input = {}, id = `call-${name}`) => response([{ type: 'tool-call', toolCallId: id, toolName: name, input: JSON.stringify(input) }], 'tool-calls');
export const final = (payload) => response([{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload) }]);
export const answer = (summary, source_ids = [], extra = {}) => final({ summary, findings: source_ids.length ? [{ text: summary, source_ids }] : [], assumptions: [], coverage_gaps: [], follow_ups: [], ...extra });

/** Modelo que executa `steps` na ordem. Cada passo pode ser função(prompt) → resposta. */
export function scriptedProvider(steps) {
  let index = 0;
  const calls = [];
  const model = new MockLanguageModelV3({
    doGenerate: async (options) => {
      calls.push(options);
      const step = steps[Math.min(index++, steps.length - 1)];
      return typeof step === 'function' ? step(options, calls) : step;
    }
  });
  return { id: 'test_scripted_adapter', modelId: 'scripted-test-adapter', model, calls, synthetic_only: false };
}

/** Texto das mensagens enviadas ao modelo no último passo (para checar o que ele recebeu). */
export function promptText(options) {
  return JSON.stringify(options?.prompt ?? []);
}

/** Último resultado de ferramenta visto pelo modelo, já interpretado. */
export function lastToolResult(options) {
  const messages = options?.prompt ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role !== 'tool') continue;
    const part = messages[i].content.at(-1);
    const out = part?.output;
    const value = out?.type === 'json' ? out.value : out?.type === 'text' ? JSON.parse(out.value) : out?.value;
    return value;
  }
  return null;
}
