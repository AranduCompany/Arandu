import { HttpError, json, readBody } from '../../api-core.mjs';
import { memberOrganization, requireUuid, query, rest, UUID } from './finance-core.mjs';
import { loadSnapshot, readEconomicImpact, scopeAccess, scopeFrom, premisesFrom, covenantPremisesFrom, readMarketObservation } from './finance-economic-twin.mjs';
import { MISSION_COLUMNS, loadMission, missionEvents, sortDecisionQueue } from './finance-economic-missions.mjs';
import { financialCopilotTools } from './finance-copilot.mjs';
import { planEconomicMission } from '../../finance/economic-mission-plan.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { SGS_SERIES, SGS_SERIES_IDS } from '../../finance/bcb-sgs-series.mjs';
import { analyzeDebtConcentration } from '../../finance/debt-concentration.mjs';
import { IMPACT_BOUNDARY, CALCULATION_COPY, exposureReasonText, covenantReasonText, brl, ratePercent, coveragePercent } from '../../finance/economic-impact-copy.mjs';
import { closedSchema, agentAvailability, agentProvider, runEconomicAgent, AgentFailure, AGENT_LIMITS } from '../../finance/economic-agent.mjs';

// Economic Agent (ARA-31/43/44). O escopo (organização, entidade, data de corte) e as premissas declaradas
// vêm da REQUISIÇÃO autenticada e da pessoa, nunca do modelo. As ferramentas validam argumentos em esquema
// fechado, leem sob o JWT da pessoa (RLS) e não gravam nada. A única "ação" é preparar uma proposta de
// missão, que a pessoa confirma na interface pelo endpoint existente (economic-missions/propose).
//
// GET  /api/finance/economic-agent/status    disponibilidade real do modelo (sem expor configuração)
// GET  /api/finance/economic-agent/briefing  resumo proativo determinístico (sem modelo)
// POST /api/finance/economic-agent/ask       pergunta em linguagem natural → análise com ferramentas

const SHOCK = /^-?\d{1,2}(?:[.,]\d{1,4})?$/;
const normalizeShock = (value) => String(value).trim().replace(',', '.').replace(/^-0(?:\.0+)?$/, '0');
const validShock = (value) => (typeof value === 'string' || typeof value === 'number') && SHOCK.test(String(value).trim()) && Math.abs(Number(normalizeShock(value))) <= 50;
const shockProperty = { type: ['string', 'number'], description: 'Choque paralelo no CDI, em pontos percentuais (ex.: 1, -2, 0,5). Entre -50 e 50, até 4 casas.' };
const shockSchema = closedSchema({ shock_pp: shockProperty }, ['shock_pp'], (v) => validShock(v.shock_pp));
const emptySchema = closedSchema({}, [], () => true);
const href = {
  contract: (id) => `/finance/contracts.html?abrir=contrato#contract-${id}`,
  portfolio: '/finance/portfolio.html', impact: '/finance/economic-impact.html', covenants: '/finance/covenants.html',
  mission: (id) => `/finance/economic-center.html#mission-${id}`
};
const src = (source_id, label, basis, link, extra = {}) => ({ source_id, label, basis, href: link ?? null, ...extra });
const pct = (bps) => (bps === null || bps === undefined ? null : coveragePercent(bps));
const money = (text) => (text === null || text === undefined ? 'Não informado' : brl(text));

/** Premissas declaradas pela pessoa para esta sessão; validadas pelos mesmos parsers das rotas existentes. */
export function declaredContext(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'declared: objeto.', 'invalid_declared');
  const allowed = ['premises', 'covenant_premises', 'window_business_days', 'holidays', 'threshold_amount', 'threshold_source'];
  if (Object.keys(input).some((key) => !allowed.includes(key))) throw new HttpError(400, 'declared: campo desconhecido.', 'invalid_declared');
  const window = input.window_business_days ?? 21;
  if (!Number.isInteger(window) || window < 5 || window > 252) throw new HttpError(400, 'window_business_days: de 5 a 252.', 'invalid_window');
  const holidays = input.holidays ?? 'nenhum';
  if (typeof holidays !== 'string' || holidays.length > 2000) throw new HttpError(400, 'holidays: texto.', 'invalid_calendar');
  const threshold = input.threshold_amount ?? null;
  if (threshold !== null && (typeof threshold !== 'string' || !/^\d{1,14}(?:\.\d{1,2})?$/.test(threshold))) throw new HttpError(400, 'threshold_amount: decimal em reais.', 'invalid_materiality');
  const thresholdSource = input.threshold_source ?? null;
  if (thresholdSource !== null && (typeof thresholdSource !== 'string' || thresholdSource.trim().length < 3 || thresholdSource.length > 300)) throw new HttpError(400, 'threshold_source: de 3 a 300 caracteres.', 'invalid_materiality');
  return {
    premises: premisesFrom(input.premises),
    covenant_premises: input.covenant_premises === undefined ? null : covenantPremisesFrom(input.covenant_premises),
    window_business_days: window, holidays, threshold_amount: threshold, threshold_source: thresholdSource
  };
}

function impactBody(declared, shock) {
  return {
    shock_pp: normalizeShock(shock), window_business_days: declared.window_business_days, holidays: declared.holidays, premises: declared.premises,
    ...(declared.covenant_premises ? { covenant_premises: declared.covenant_premises } : {})
  };
}

function shapeImpact(reading, { shock, sourceStatus }) {
  const calculated = reading.calculation?.status === 'calculated';
  const totals = reading.totals;
  const eligible = (reading.exposures?.eligible ?? []).map((row) => ({
    operation: row.name || 'Operação sem nome', outstanding_brl: money(row.outstanding), delta_installments_brl: money(row.impact?.delta_installments),
    delta_cents: Math.round(Number(row.impact?.delta_installments ?? 0) * 100), horizon_months: row.impact?.horizon_months ?? null,
    premises_origin: row.premises_origin === 'contract' ? 'contrato' : 'declarada pela empresa', contract_id: row.contract_id ?? null
  })).sort((a, b) => Math.abs(b.delta_cents) - Math.abs(a.delta_cents));
  const pending = [...(reading.exposures?.incomplete ?? []), ...(reading.exposures?.excluded ?? [])].map((row) => ({ operation: row.name || 'Operação sem nome', status: reading.exposures.excluded.includes(row) ? 'fora do escopo' : 'incompleta', reason: exposureReasonText(row.reason) }));
  return {
    methodology: reading.methodology, as_of: reading.as_of, cutoff: reading.cutoff, source_status: sourceStatus,
    calculation: { status: reading.calculation?.status ?? null, text: CALCULATION_COPY[reading.calculation?.status] ?? null, reason: reading.calculation?.reason ?? null },
    shock_pp: normalizeShock(shock),
    baseline: reading.baseline ? { annual_di: ratePercent(reading.baseline.annual_di_pct), source: reading.baseline.source, collected_at: reading.baseline.collected_at, window: `${reading.baseline.window_from} a ${reading.baseline.window_to}`, business_days: reading.baseline.window_business_days } : null,
    alternative: reading.alternative ? { annual_di: ratePercent(reading.alternative.annual_di_pct) } : null,
    totals: calculated && totals ? {
      baseline_installments_brl: money(totals.baseline_installments), alternative_installments_brl: money(totals.alternative_installments),
      delta_installments_brl: money(totals.delta_installments), delta_interest_brl: money(totals.delta_interest), horizon_months: totals.horizon_months, last_period_end: totals.last_period_end
    } : null,
    coverage: {
      di_registered_outstanding_brl: money(reading.coverage?.di_registered_outstanding_brl), eligible_outstanding_brl: money(reading.coverage?.eligible_outstanding_brl),
      eligible_share: pct(reading.coverage?.ratio_bps), eligible_exposures: reading.exposures?.counts?.eligible ?? 0,
      incomplete_exposures: reading.exposures?.counts?.incomplete ?? 0, excluded_exposures: reading.exposures?.counts?.excluded ?? 0
    },
    exposures: eligible.slice(0, 12), pending_exposures: pending.slice(0, 12),
    maturities: calculated ? (reading.maturities ?? []).slice(0, 36).map((row) => ({ period_end: row.period_end, baseline_installment_brl: money(row.baseline_installment), alternative_installment_brl: money(row.alternative_installment), delta_installment_brl: money(row.delta_installment) })) : [],
    limitations: reading.limitations ?? [], boundary: IMPACT_BOUNDARY
  };
}

function impactBlocks(shaped, reading) {
  const calculated = shaped.calculation.status === 'calculated';
  const basis = Number(shaped.shock_pp) === 0 ? 'computed' : 'simulated';
  const blocks = [];
  if (!calculated) {
    blocks.push({ type: 'callout', tone: 'attention', text: shaped.calculation.text || 'Cálculo indisponível com os dados atuais.', tool: 'calculate_cdi_impact' });
  } else {
    blocks.push({ type: 'metrics', title: `Choque de ${shaped.shock_pp.replace('.', ',')} p.p. no CDI`, basis, tool: 'calculate_cdi_impact', items: [
      { label: 'CDI observado', value: shaped.baseline.annual_di, hint: `${shaped.baseline.source}, janela ${shaped.baseline.window}` },
      { label: 'CDI com choque', value: shaped.alternative.annual_di },
      { label: 'Variação das parcelas no horizonte', value: shaped.totals.delta_installments_brl, hint: `${shaped.totals.horizon_months} meses` },
      { label: 'Saldo elegível', value: shaped.coverage.eligible_outstanding_brl, hint: `Cobertura ${shaped.coverage.eligible_share ?? 'não calculada'}` }
    ] });
    if (shaped.exposures.length) {
      blocks.push({ type: 'table', title: 'Contratos mais sensíveis', basis, tool: 'calculate_cdi_impact', columns: [
        { key: 'operation', label: 'Operação' }, { key: 'outstanding', label: 'Saldo', align: 'end' }, { key: 'delta', label: 'Diferença nas parcelas', align: 'end' }, { key: 'origin', label: 'Premissas' }
      ], rows: shaped.exposures.map((row) => ({ operation: row.operation, outstanding: row.outstanding_brl, delta: row.delta_installments_brl, origin: row.premises_origin, href: row.contract_id ? href.contract(row.contract_id) : null })) });
    }
    if (shaped.maturities.length) {
      const raw = reading.maturities ?? [];
      blocks.push({ type: 'chart', title: 'Parcelas: base versus choque', kind: 'line', unit: 'BRL', basis, tool: 'calculate_cdi_impact',
        series: [
          { label: 'Base', points: raw.slice(0, 36).map((r) => ({ x: r.period_end, y: Number(r.baseline_installment) })) },
          { label: 'Com choque', points: raw.slice(0, 36).map((r) => ({ x: r.period_end, y: Number(r.alternative_installment) })) }
        ], note: 'Estimativa sob premissas declaradas; CDI constante no horizonte.' });
    }
  }
  if (shaped.pending_exposures.length) {
    blocks.push({ type: 'table', title: 'Exposições fora do cálculo', basis: 'declared', tool: 'calculate_cdi_impact', columns: [
      { key: 'operation', label: 'Operação' }, { key: 'status', label: 'Situação' }, { key: 'reason', label: 'Motivo' }
    ], rows: shaped.pending_exposures });
  }
  blocks.push({ type: 'callout', tone: 'info', text: IMPACT_BOUNDARY, tool: 'calculate_cdi_impact' });
  return blocks;
}

const impactSources = (reading, shaped, entityId) => [
  src(`impact:${entityId}:${shaped.as_of}:${shaped.shock_pp}`, `Impacto do CDI, choque ${shaped.shock_pp.replace('.', ',')} p.p.`, Number(shaped.shock_pp) === 0 ? 'computed' : 'simulated', href.impact, { methodology: reading.methodology }),
  ...(reading.baseline ? [src('series:sgs-12', 'CDI diário, BCB SGS 12', 'observed', 'https://dadosabertos.bcb.gov.br/dataset/12-taxa-de-juros---cdi', { collected_at: reading.baseline.collected_at })] : []),
  ...((reading.exposures?.eligible ?? []).slice(0, 12).map((row) => src(`facility:${row.facility_id}`, row.name || 'Operação', 'declared', href.portfolio)))
];

/**
 * Catálogo de ferramentas econômicas. `scope` vem da requisição autenticada; nenhum argumento do modelo
 * escolhe organização, entidade, data ou premissa.
 */
export function economicAgentTools({ token, organizationId, entityId, entityLabel, asOf, declared, fetchSgs = fetch, now = () => new Date() }) {
  let snapshotPromise = null, bookPromise = null;
  const snapshot = () => (snapshotPromise ||= loadSnapshot(token, organizationId, entityId, asOf));
  const book = () => (bookPromise ||= (async () => {
    const facilities = await rest(token, `fin_facilities?select=id,name,kind,provider_id,currency,indexer,approved_limit::text,maturity_on,status&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&order=id.asc&limit=500`);
    if (!Array.isArray(facilities)) throw new HttpError(502, 'Fonte indisponível.', 'invalid_operational_response');
    const providerIds = [...new Set(facilities.map((f) => f.provider_id).filter(Boolean))];
    const providers = providerIds.length
      ? await rest(token, `fin_providers?select=id,name&organization_id=eq.${organizationId}&id=in.(${providerIds.join(',')})&limit=200`) : [];
    const names = new Map((providers || []).map((p) => [p.id, p.name]));
    return { facilities, names, truncated: facilities.length >= 500 };
  })());
  const entityLink = href.portfolio;
  const copilot = financialCopilotTools({ token, organizationId });

  const tools = {
    list_authorized_entities: {
      description: 'Lista (por nome) as entidades empresariais autorizadas para a pessoa e indica qual está selecionada. Não permite trocar de entidade.',
      schema: emptySchema,
      async execute() {
        const rows = await rest(token, `fin_legal_entities?select=id,legal_name,short_name,kind&organization_id=eq.${organizationId}&order=legal_name.asc&limit=26`);
        const list = (rows || []).slice(0, 25).map((row) => ({ name: row.short_name || row.legal_name, kind: row.kind === 'business_unit' ? 'unidade' : 'entidade jurídica', selected: String(row.id).toLowerCase() === entityId }));
        return { data: { entities: list, truncated: (rows || []).length > 25, note: 'A entidade em análise é escolhida pela pessoa na interface.' }, sources: [src('entities:authorized', 'Entidades autorizadas', 'declared', '/finance/settings.html')] };
      }
    },
    get_company_context: {
      description: 'Resumo econômico-financeiro da entidade selecionada: quantidade e composição das facilities ativas por indexador e moeda, exposições ao DI por classificação, decisões pendentes e premissas declaradas nesta sessão.',
      schema: emptySchema,
      async execute() {
        const [{ facilities }, snap, queue] = await Promise.all([book(), snapshot(), rest(token, `fin_economic_missions?select=id&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&state=eq.proposed&limit=100`)]);
        const active = facilities.filter((f) => f.status === 'active');
        const by = (key) => Object.entries(active.reduce((acc, f) => ({ ...acc, [f[key] || 'não informado']: (acc[f[key] || 'não informado'] ?? 0) + 1 }), {})).map(([label, count]) => ({ label, count }));
        const summary = snap.summary;
        const data = {
          entity: entityLabel, as_of: asOf,
          facilities: { active: active.length, by_indexer: by('indexer'), by_currency: by('currency') },
          di_exposures: { counts: summary.counts, registered_outstanding_by_currency: summary.registered_outstanding_by_currency, calculable_outstanding_by_currency: summary.calculable_outstanding_by_currency, consolidated: summary.consolidated_di_exposure },
          pending_mission_proposals: (queue || []).length,
          declared_in_session: { schedule_premises_facilities: Object.keys(declared.premises).length, covenant_premises: declared.covenant_premises ? Object.keys(declared.covenant_premises).length : 0, materiality_threshold: declared.threshold_amount !== null }
        };
        const blocks = [{ type: 'metrics', title: `Situação de ${entityLabel}`, basis: 'declared', tool: 'get_company_context', items: [
          { label: 'Facilities ativas', value: String(active.length) },
          { label: 'Exposições ao CDI', value: String(summary.di_rows) },
          { label: 'Saldo em CDI registrado', value: Object.entries(summary.registered_outstanding_by_currency).map(([c, v]) => `${c} ${money(v)}`).join(' · ') || 'Nenhum registro' },
          { label: 'Propostas aguardando decisão', value: String((queue || []).length) }
        ] }];
        return { data, blocks, coverage: facilities.length >= 500 ? 'truncated_at_500' : 'complete_for_entity', sources: [src(`entity:${entityId}`, `Cadastro de ${entityLabel}`, 'declared', entityLink)] };
      }
    },
    get_facilities: {
      description: 'Lista as facilities (dívida) da entidade: instituição, tipo, indexador, moeda, limite aprovado, saldo registrado no corte e vencimento final declarado.',
      schema: emptySchema,
      async execute() {
        const [{ facilities, names, truncated }, snap] = await Promise.all([book(), snapshot()]);
        const balances = new Map(snap.exposures.map((e) => [e.facility_id, e.balance?.outstanding ?? null]));
        const rows = facilities.filter((f) => f.status === 'active').slice(0, 40).map((f) => ({
          operation: f.name, institution: names.get(f.provider_id) || 'Instituição não informada', kind: f.kind, indexer: f.indexer || 'não informado', currency: f.currency,
          approved_limit: f.approved_limit === null ? null : (f.currency === 'BRL' ? money(f.approved_limit) : `${f.currency} ${f.approved_limit}`),
          outstanding: balances.get(f.id) == null ? null : (f.currency === 'BRL' ? money(balances.get(f.id)) : `${f.currency} ${balances.get(f.id)}`), maturity_on: f.maturity_on, facility_id: f.id
        }));
        const blocks = [{ type: 'table', title: 'Facilities ativas', basis: 'declared', tool: 'get_facilities', columns: [
          { key: 'operation', label: 'Operação' }, { key: 'institution', label: 'Instituição' }, { key: 'indexer', label: 'Indexador' }, { key: 'outstanding', label: 'Saldo', align: 'end' }, { key: 'maturity_on', label: 'Vencimento final' }
        ], rows: rows.map((r) => ({ ...r, outstanding: r.outstanding ?? 'Sem saldo conhecido' })) }];
        return { data: { facilities: rows.map(({ facility_id, ...rest_ }) => rest_), truncated, as_of: asOf },
          blocks, coverage: truncated ? 'truncated_at_500' : 'complete_for_entity', sources: rows.map((r) => src(`facility:${r.facility_id}`, r.operation, 'declared', href.portfolio)) };
      }
    },
    get_di_exposures: {
      description: 'Exposições ao CDI/DI da entidade no corte: classificação (calculável, incompleta, fora de DI, indexador desconhecido, conflito), saldo conhecido, termos faltantes e total consolidado quando for completo.',
      schema: emptySchema,
      async execute() {
        const snap = await snapshot();
        const rows = snap.exposures.filter((e) => e.classification !== 'out_of_scope').slice(0, 30).map((e) => ({
          operation: e.name || 'Operação sem nome', classification: e.classification, indexer: e.indexer || 'não informado', outstanding: e.balance?.outstanding == null ? null : (e.currency === 'BRL' ? money(e.balance.outstanding) : `${e.currency} ${e.balance.outstanding}`),
          missing_terms: e.missing_terms, conflicts: e.conflicts, facility_id: e.facility_id
        }));
        const label = { calculable_di_252: 'Calculável', candidate_incomplete: 'Termos incompletos', outside_di: 'Fora de DI', unknown_indexer: 'Indexador não confirmado', evidence_conflict: 'Evidências conflitantes' };
        const blocks = [{ type: 'table', title: 'Exposições ao DI', basis: 'declared', tool: 'get_di_exposures', columns: [
          { key: 'operation', label: 'Operação' }, { key: 'status', label: 'Situação' }, { key: 'outstanding', label: 'Saldo', align: 'end' }, { key: 'gaps', label: 'Pendências' }
        ], rows: rows.map((r) => ({ operation: r.operation, status: label[r.classification] ?? r.classification, outstanding: r.outstanding ?? 'Sem saldo conhecido', gaps: [...r.missing_terms, ...r.conflicts].join(', ') || '—' })) }];
        return { data: { as_of: snap.as_of, methodology: snap.methodology, summary: snap.summary, exposures: rows.map(({ facility_id, ...rest_ }) => rest_), limitations: snap.limitations },
          blocks, coverage: snap.summary.consolidated_di_exposure.status, sources: [src(`twin:${entityId}:${snap.as_of}`, 'Economic Digital Twin: exposições ao DI', 'declared', href.impact, { methodology: snap.methodology }), ...rows.map((r) => src(`facility:${r.facility_id}`, r.operation, 'declared', href.portfolio))] };
      }
    },
    get_debt_concentration: {
      description: 'Concentração da dívida por indexador e por instituição e calendário de vencimentos finais declarados nos próximos 12 meses, com saldo registrado e participação percentual. Não é fluxo de amortização.',
      schema: closedSchema({ horizon_months: { type: 'integer', minimum: 1, maximum: 36 } }, [], (v) => !Object.hasOwn(v, 'horizon_months') || Number.isInteger(v.horizon_months) && v.horizon_months >= 1 && v.horizon_months <= 36),
      async execute(input) {
        const [{ facilities, names }, snap] = await Promise.all([book(), snapshot()]);
        const registry = Object.fromEntries(facilities.map((f) => [f.id, { maturity_on: f.maturity_on, provider: names.get(f.provider_id) }]));
        const result = analyzeDebtConcentration({ exposures: snap.exposures, registry, asOf, horizonMonths: input.horizon_months ?? 12 });
        if (!result.ok) return { error: result.reason, data: {} };
        const fmt = (currency, v) => (currency === 'BRL' ? money(v) : `${currency} ${v}`);
        const data = { ...result, by_currency: result.by_currency.map((c) => ({ ...c,
          outstanding_display: fmt(c.currency, c.outstanding),
          by_indexer: c.by_indexer.map((i) => ({ ...i, outstanding_display: fmt(c.currency, i.outstanding), share: pct(i.share_bps) })),
          by_institution: c.by_institution.map((i) => ({ ...i, outstanding_display: fmt(c.currency, i.outstanding), share: pct(i.share_bps) })),
          maturities: c.maturities.map((m) => ({ ...m, outstanding_display: fmt(c.currency, m.outstanding), share: pct(m.share_bps) })) })) };
        const blocks = result.by_currency.flatMap((c) => [
          { type: 'table', title: `Concentração por instituição (${c.currency})`, basis: 'computed', tool: 'get_debt_concentration', columns: [{ key: 'label', label: 'Instituição' }, { key: 'outstanding', label: 'Saldo', align: 'end' }, { key: 'share', label: 'Participação', align: 'end' }],
            rows: c.by_institution.map((i) => ({ label: i.label, outstanding: fmt(c.currency, i.outstanding), share: pct(i.share_bps) })) },
          ...(c.maturities.length ? [{ type: 'chart', title: `Vencimentos finais declarados (${c.currency})`, kind: 'bar', unit: c.currency, basis: 'computed', tool: 'get_debt_concentration',
            series: [{ label: 'Saldo vencendo', points: c.maturities.map((m) => ({ x: m.month, y: Number(m.outstanding) })) }], note: 'Saldo registrado no vencimento final declarado; não é cronograma de amortização.' }] : [])
        ]);
        return { data, blocks, coverage: 'registered_balances_only', coverage_gaps: result.skipped.unknown_balance ? [`${result.skipped.unknown_balance} facility(ies) sem saldo conhecido no corte ficaram fora`] : [],
          sources: [src(`concentration:${entityId}:${asOf}`, 'Concentração de dívida e vencimentos', 'computed', href.portfolio, { methodology: result.methodology })] };
      }
    },
    get_covenants: {
      description: 'Covenants financeiros ativos da entidade (limite registrado) e, havendo premissas de covenant declaradas pela pessoa, a margem estimada no cenário base e no choque de CDI informado.',
      schema: closedSchema({ shock_pp: shockProperty }, [], (v) => !Object.hasOwn(v, 'shock_pp') || validShock(v.shock_pp)),
      async execute(input) {
        const obligations = await rest(token, `fin_obligations?select=id,title,kind,status,first_due_on,frequency&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&kind=eq.financial_covenant&status=eq.active&order=id.asc&limit=30`);
        const list = obligations || [];
        const terms = list.length ? await rest(token, `fin_covenants?select=obligation_id,metric,operator,threshold::text,unit,currency&organization_id=eq.${organizationId}&obligation_id=in.(${list.map((o) => o.id).join(',')})&limit=30`) : [];
        const byId = new Map((terms || []).map((t) => [t.obligation_id, t]));
        const registered = list.map((o) => ({ title: o.title, metric: byId.get(o.id)?.metric ?? null, operator: byId.get(o.id)?.operator ?? null, threshold: byId.get(o.id)?.threshold ?? null, unit: byId.get(o.id)?.unit ?? null, frequency: o.frequency, next_due_on: o.first_due_on, obligation_id: o.id }));
        const sources = registered.map((c) => src(`covenant:${c.obligation_id}`, c.title, 'declared', href.covenants));
        const data = { covenants: registered.map(({ obligation_id, ...r }) => r), margin: null };
        const gaps = [];
        const blocks = [];
        if (registered.length) blocks.push({ type: 'table', title: 'Covenants financeiros registrados', basis: 'declared', tool: 'get_covenants', columns: [{ key: 'title', label: 'Covenant' }, { key: 'metric', label: 'Métrica' }, { key: 'limit', label: 'Limite' }, { key: 'due', label: 'Próximo prazo' }],
          rows: registered.map((c) => ({ title: c.title, metric: c.metric || '—', limit: c.threshold === null ? '—' : `${c.operator} ${c.threshold}`, due: c.next_due_on })) });
        if (!registered.length) gaps.push('Nenhum covenant financeiro ativo registrado para esta entidade.');
        else if (!declared.covenant_premises) gaps.push('Margem de covenant não calculada: faltam premissas declaradas pela pessoa (fórmula e valores do índice).');
        else {
          const shock = input.shock_pp ?? '0';
          const { reading, covenantStress, sourceStatus } = await readEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, shock), fetchSgs });
          data.margin = { shock_pp: normalizeShock(shock), source_status: sourceStatus, calculation: reading.calculation?.status, items: (covenantStress?.items ?? []).slice(0, 20).map((item) => item.status !== 'evaluated'
            ? { title: item.registered?.title ?? 'Covenant', status: 'não avaliado', reason: covenantReasonText(item.reason) }
            : { title: item.registered.title, status: 'avaliado', base_ratio: item.baseline.ratio, base_status: item.baseline.status, shock_ratio: item.alternative.ratio, shock_status: item.alternative.status, headroom_with_shock: item.alternative.headroom, crosses_threshold_under_shock: Boolean(item.crosses_threshold_under_alternative), formula: item.formula?.expression ?? null }) };
          sources.push(src(`covenant-stress:${entityId}:${asOf}:${normalizeShock(shock)}`, 'Margem de covenant sob premissas declaradas', Number(shock) === 0 ? 'computed' : 'simulated', href.covenants));
        }
        return { data, blocks, coverage_gaps: gaps, coverage: registered.length ? (data.margin ? 'margin_computed_with_declared_premises' : 'registered_only') : 'none_registered', sources };
      }
    },
    get_market_observation: {
      description: 'Última observação oficial do Banco Central conhecida no corte para Selic diária (11), Meta Selic (432) ou dólar venda (1). Selic não é CDI. O CDI diário entra pelo cálculo de impacto.',
      schema: closedSchema({ series_id: { type: 'integer', enum: [...SGS_SERIES_IDS] } }, ['series_id'], (v) => SGS_SERIES_IDS.includes(v.series_id)),
      async execute({ series_id }) {
        const historical = asOf < todayUtc();
        const { reading, sourceStatus, window } = await readMarketObservation(token, { seriesId: series_id, historical, through: asOf, fetchSgs, now });
        const def = SGS_SERIES[series_id];
        if (reading.status === 'unavailable') return { error: 'no_observation_known_at_cutoff', data: { series: def.name, status: reading.status, reason: reading.reason, source_status: sourceStatus, window }, sources: [] };
        return { data: { series: def.name, unit: def.unit, status: reading.status, observation: reading.observation, source_status: sourceStatus, window },
          blocks: [{ type: 'metrics', title: def.name, basis: 'observed', tool: 'get_market_observation', items: [{ label: `Última observação (${reading.observation?.date ?? 'data indisponível'})`, value: `${reading.observation?.value ?? 'n/d'} ${def.unit}`, hint: reading.status === 'stale' ? 'Desatualizada em relação ao corte' : 'Publicada pelo Banco Central' }] }],
          sources: [src(`series:sgs-${series_id}`, def.name, 'observed', def.page, { status: reading.status })] };
      }
    },
    calculate_cdi_impact: {
      description: 'Motor determinístico: impacto de um choque paralelo no CDI (em pontos percentuais) sobre o serviço da dívida DI da entidade, a partir do CDI observado e das premissas declaradas pela pessoa. Devolve variação das parcelas, contratos mais sensíveis, vencimentos, cobertura e exposições fora do cálculo. Choque 0 devolve o cenário base.',
      schema: shockSchema,
      async execute({ shock_pp }) {
        const { reading, sourceStatus } = await readEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, shock_pp), fetchSgs });
        const shaped = shapeImpact(reading, { shock: shock_pp, sourceStatus });
        const calculated = shaped.calculation.status === 'calculated';
        return { data: shaped, blocks: impactBlocks(shaped, reading), sources: impactSources(reading, shaped, entityId),
          ...(calculated ? {} : { error: shaped.calculation.reason || shaped.calculation.status }),
          coverage: calculated ? 'calculated' : shaped.calculation.status,
          coverage_gaps: [...shaped.pending_exposures.slice(0, 5).map((p) => `${p.operation}: ${p.reason}`), ...(shaped.limitations ?? []).slice(0, 4)] };
      }
    },
    compare_cdi_scenarios: {
      description: 'Compara de 2 a 4 cenários de choque no CDI (cada um com rótulo e pontos percentuais) com o cenário base, usando o mesmo motor e as mesmas premissas declaradas.',
      schema: closedSchema({ scenarios: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'object', properties: { label: { type: 'string' }, shock_pp: shockProperty }, required: ['label', 'shock_pp'], additionalProperties: false } } }, ['scenarios'],
        (v) => Array.isArray(v.scenarios) && v.scenarios.length >= 2 && v.scenarios.length <= 4 && v.scenarios.every((s) => s && Object.keys(s).every((k) => ['label', 'shock_pp'].includes(k)) && typeof s.label === 'string' && /^[\p{L}\p{N} .,+%/-]{1,40}$/u.test(s.label) && validShock(s.shock_pp))),
      async execute({ scenarios }) {
        const shocks = [{ label: 'Base', shock_pp: '0' }, ...scenarios.map((s) => ({ label: s.label, shock_pp: normalizeShock(s.shock_pp) }))];
        const results = [];
        for (const scenario of shocks) {
          const { reading, sourceStatus } = await readEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, scenario.shock_pp), fetchSgs });
          results.push({ scenario, reading, shaped: shapeImpact(reading, { shock: scenario.shock_pp, sourceStatus }) });
        }
        const rows = results.map(({ scenario, shaped }) => ({
          scenario: scenario.label, shock_pp: scenario.shock_pp, status: shaped.calculation.status === 'calculated' ? 'calculado' : (shaped.calculation.text || shaped.calculation.status),
          alternative_annual_di: shaped.alternative?.annual_di ?? 'Indisponível', delta_installments_brl: shaped.totals?.delta_installments_brl ?? 'Indisponível', alternative_installments_brl: shaped.totals?.alternative_installments_brl ?? 'Indisponível'
        }));
        const chartPoints = results.filter(({ shaped }) => shaped.totals).map(({ scenario, reading }) => ({ x: scenario.label, y: Number(reading.totals.delta_installments) }));
        const blocks = [
          { type: 'table', title: 'Comparação de cenários', basis: 'simulated', tool: 'compare_cdi_scenarios', columns: [
            { key: 'scenario', label: 'Cenário' }, { key: 'shock', label: 'Choque (p.p.)', align: 'end' }, { key: 'cdi', label: 'CDI', align: 'end' }, { key: 'delta', label: 'Variação das parcelas', align: 'end' }
          ], rows: rows.map((r) => ({ scenario: r.scenario, shock: r.shock_pp.replace('.', ','), cdi: r.alternative_annual_di, delta: r.delta_installments_brl })) },
          ...(chartPoints.length > 1 ? [{ type: 'chart', title: 'Variação das parcelas por cenário', kind: 'bar', unit: 'BRL', basis: 'simulated', tool: 'compare_cdi_scenarios', series: [{ label: 'Variação', points: chartPoints }], note: 'Em relação ao cenário base; estimativa sob premissas declaradas.' }] : []),
          { type: 'callout', tone: 'info', text: IMPACT_BOUNDARY, tool: 'compare_cdi_scenarios' }
        ];
        return { data: { scenarios: rows, boundary: IMPACT_BOUNDARY, coverage: results[0].shaped.coverage }, blocks,
          coverage: results.every((r) => r.shaped.calculation.status === 'calculated') ? 'calculated' : 'partial',
          coverage_gaps: results.filter((r) => r.shaped.calculation.status !== 'calculated').map((r) => `${r.scenario.label}: ${r.shaped.calculation.text || r.shaped.calculation.status}`),
          sources: [src(`compare:${entityId}:${asOf}:${shocks.map((s) => s.shock_pp).join(',')}`, 'Comparação de cenários de CDI', 'simulated', href.impact), ...impactSources(results[0].reading, results[0].shaped, entityId).slice(1)] };
      }
    },
    list_material_events: {
      description: 'Eventos econômicos materiais já detectados pelo monitor do CDI para a entidade (mais recentes primeiro), com data, limiar e impacto estimado registrados no evento.',
      schema: emptySchema,
      async execute() {
        const rows = await rest(token, `fin_events?select=id,happened_at,event_type,metadata&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&event_type=eq.di_material&order=happened_at.desc,id.desc&limit=10`);
        const events = (rows || []).map((row) => ({ happened_at: row.happened_at, summary: row.metadata ?? {}, event_id: row.id }));
        const blocks = events.length ? [{ type: 'table', title: 'Eventos materiais do CDI', basis: 'computed', tool: 'list_material_events', columns: [{ key: 'when', label: 'Quando' }, { key: 'what', label: 'Evento' }], rows: events.map((e) => ({ when: e.happened_at, what: 'Variação material do CDI detectada pelo monitor' })) }] : [];
        return { data: { events: events.map(({ event_id, ...e }) => e), note: events.length ? null : 'Nenhum evento material registrado para esta entidade.' }, blocks,
          coverage: events.length ? 'events_found' : 'none_registered', sources: events.map((e) => src(`event:${e.event_id}`, 'Evento material do CDI', 'computed', '/finance/economic-impact.html')) };
      }
    },
    list_economic_missions: {
      description: 'Missões econômicas da entidade (recentes) ou a fila de decisões pendentes de toda a organização; com mission_id (índice da lista devolvida não é aceito, use o identificador retornado) devolve histórico, aprovação, tarefa criada e evidência de verificação.',
      schema: closedSchema({ view: { type: 'string', enum: ['entity', 'decisions'] }, mission_id: { type: 'string' } }, ['view'], (v) => ['entity', 'decisions'].includes(v.view) && (!Object.hasOwn(v, 'mission_id') || typeof v.mission_id === 'string' && UUID.test(v.mission_id))),
      async execute({ view, mission_id }) {
        const brief = (m) => ({ mission_id: m.id, state: m.state, objective: m.objective, as_of: m.as_of, version: m.version, origin: m.origin_kind === 'policy' ? 'proposta automática por evento material' : 'pedido de uma pessoa',
          materiality: m.materiality ?? null, proposed_at: m.proposed_at, decided_at: m.decided_at, decision_note: m.decision_note, closed_reason: m.closed_reason, task_id: m.task_id });
        if (mission_id) {
          const mission = await loadMission(token, organizationId, mission_id.toLowerCase());
          if (mission.legal_entity_id?.toLowerCase() !== entityId) return { error: 'mission_outside_selected_entity', data: {}, sources: [] };
          const events = await missionEvents(token, organizationId, mission.id);
          const data = { mission: { ...brief(mission), plan: mission.plan, evidence: mission.evidence }, events: (events || []).map((e) => ({ event_type: e.event_type, happened_at: e.happened_at, metadata: e.metadata })) };
          return { data, blocks: [{ type: 'table', title: 'Histórico da missão', basis: 'computed', tool: 'list_economic_missions', columns: [{ key: 'when', label: 'Quando' }, { key: 'event', label: 'Evento' }], rows: data.events.map((e) => ({ when: e.happened_at, event: e.event_type })) }],
            sources: [src(`mission:${mission.id}`, mission.objective || 'Missão econômica', 'simulated', href.mission(mission.id))] };
        }
        const rows = view === 'decisions'
          ? sortDecisionQueue(await rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${organizationId}&state=eq.proposed&order=created_at.asc&limit=100`) || []).slice(0, 15)
          : (await rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&order=created_at.desc&limit=15`)) || [];
        const stateLabel = { proposed: 'Aguardando decisão', approved: 'Aprovada', rejected: 'Rejeitada', executing: 'Em execução', verifying: 'Em verificação', completed: 'Concluída', cancelled: 'Cancelada', expired: 'Expirada', failed: 'Falhou', blocked: 'Bloqueada' };
        return { data: { view, missions: rows.map(brief), note: rows.length ? null : 'Nenhuma missão neste recorte.' },
          blocks: rows.length ? [{ type: 'table', title: view === 'decisions' ? 'Decisões pendentes' : 'Missões da entidade', basis: 'declared', tool: 'list_economic_missions', columns: [{ key: 'objective', label: 'Objetivo' }, { key: 'state', label: 'Situação' }, { key: 'when', label: 'Proposta em' }],
            rows: rows.map((m) => ({ objective: m.objective, state: stateLabel[m.state] ?? m.state, when: m.proposed_at ?? m.created_at, href: href.mission(m.id) })) }] : [],
          coverage: rows.length ? 'missions_found' : 'none_registered', sources: rows.map((m) => src(`mission:${m.id}`, m.objective || 'Missão econômica', 'simulated', href.mission(m.id))) };
      }
    },
    prepare_mission_proposal: {
      description: 'PREPARA, sem gravar, uma proposta de missão supervisionada (revisão da dívida) para o choque de CDI informado. Exige limiar de materialidade declarado pela pessoa. A pessoa revisa e confirma na interface; o servidor recalcula tudo na confirmação. Nunca aprova nem executa.',
      schema: shockSchema,
      async execute({ shock_pp }) {
        if (declared.threshold_amount === null || declared.threshold_source === null) return { error: 'materiality_threshold_required', data: { needs: 'A pessoa precisa informar o limiar de materialidade (valor em reais) e sua fonte.' }, sources: [] };
        const { reading } = await readEconomicImpact(token, { org: organizationId, entity: entityId, asOf, body: impactBody(declared, shock_pp), fetchSgs });
        const planned = planEconomicMission({ reading, organizationId, entityId, thresholdAmount: declared.threshold_amount, thresholdSource: declared.threshold_source });
        if (!planned.ok) return { error: planned.reason, data: { reason: planned.reason, detail: planned.detail ?? null, note: 'Nenhuma missão seria criada com estes dados.' }, sources: [] };
        const body = { ...impactBody(declared, shock_pp), threshold_amount: declared.threshold_amount, threshold_source: declared.threshold_source };
        delete body.covenant_premises;
        return {
          data: { preview: { objective: planned.plan.objective, problem: planned.plan.problem?.statement, confidence: planned.plan.confidence ?? null, approval_required: true, effect_after_approval: 'criação de tarefa interna de revisão; nenhuma ação externa, financeira ou contratual' }, materiality: planned.materiality },
          prepared_action: { type: 'propose_economic_mission', method: 'POST', confirmation_required: true,
            endpoint: `/api/finance/economic-missions/propose?organization_id=${organizationId}&legal_entity_id=${entityId}&as_of=${asOf}`, body,
            summary: planned.plan.objective, notice: 'Prévia calculada agora. Ao confirmar, o servidor recalcula a leitura e só então cria a proposta, que ainda exige aprovação de outra pessoa.' },
          sources: [src(`mission-preview:${entityId}:${asOf}:${normalizeShock(shock_pp)}`, 'Prévia de missão supervisionada', 'simulated', href.impact)]
        };
      }
    },
    // Ferramentas de registro do Copilot, sem escrita: contratos, termos, vencimentos e CRM.
    read_financial: copilot.read_financial, contract_terms: copilot.contract_terms, contracts_expiring: copilot.contracts_expiring
  };
  // As fontes do Copilot são registros cadastrados pela empresa.
  // O modelo não escolhe entidade: legal_entity_id sai do esquema e o servidor fixa a entidade em análise
  // nos tipos de leitura que a aceitam. Registros que não pertencem a uma entidade seguem limitados à organização (RLS).
  for (const name of ['read_financial', 'contracts_expiring']) {
    const original = tools[name];
    const schema = original.schema;
    const { legal_entity_id: _drop, ...properties } = schema.jsonSchema.properties;
    tools[name] = {
      ...original,
      schema: closedSchema(properties, schema.jsonSchema.required ?? [], (v) => schema.validate(v).success),
      async execute(input, options) {
        const scoped = await original.execute({ ...input, legal_entity_id: entityId }, options);
        return scoped?.error === 'unsupported_filter' ? original.execute(input, options) : scoped;
      }
    };
  }
  for (const name of ['read_financial', 'contract_terms', 'contracts_expiring']) {
    const original = tools[name].execute;
    tools[name] = { ...tools[name], async execute(input, options) {
      const result = await original(input, options);
      return { ...result, data: { rows: result.rows, rows_truncated: result.has_more ?? false, error_code: result.error ?? undefined }, ...(result.error ? { error: result.error } : {}),
        sources: (result.sources || []).map((s) => src(s.source_id, s.label || 'Registro financeiro', 'declared', typeof s.href === 'string' && s.href.startsWith('/finance/') ? s.href : null)) };
    } };
  }
  return tools;
}

const jsonKeys = ['organization_id', 'legal_entity_id', 'as_of', 'messages', 'declared'];

async function scopeFromRequest(token, source) {
  const params = new URLSearchParams({ organization_id: String(source.organization_id ?? ''), legal_entity_id: String(source.legal_entity_id ?? '') });
  const { org, entity } = await scopeAccess(token, params);
  const asOfParams = new URLSearchParams(source.as_of ? { as_of: String(source.as_of) } : {});
  const asOf = scopeFrom(asOfParams);
  const rows = await rest(token, `fin_legal_entities?select=legal_name,short_name&organization_id=eq.${org}&id=eq.${entity}&limit=1`);
  const label = rows?.[0]?.short_name || rows?.[0]?.legal_name || 'Entidade selecionada';
  return { org, entity, asOf, label };
}

/** Briefing proativo: determinístico, a partir de eventos e missões persistidos. Não usa modelo. */
export async function buildBriefing(token, { org, entity, asOf, label }) {
  const [events, queue, recent, policy] = await Promise.all([
    rest(token, `fin_events?select=id,happened_at,metadata&organization_id=eq.${org}&legal_entity_id=eq.${entity}&event_type=eq.di_material&order=happened_at.desc,id.desc&limit=5`),
    rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${org}&state=eq.proposed&order=created_at.asc&limit=100`),
    rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${org}&legal_entity_id=eq.${entity}&order=created_at.desc&limit=10`),
    rest(token, `fin_events?select=id,happened_at,metadata&organization_id=eq.${org}&legal_entity_id=eq.${entity}&event_type=eq.di_monitor_policy&order=happened_at.desc,id.desc&limit=1`)
  ]);
  if (![events, queue, recent, policy].every(Array.isArray)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const decisions = sortDecisionQueue(queue);
  const inFlight = recent.filter((m) => ['approved', 'executing', 'verifying'].includes(m.state));
  const completed = recent.filter((m) => m.state === 'completed').slice(0, 3);
  const monitorOn = policy[0]?.metadata?.enabled === true;
  return {
    ok: true, api_version: 'economic-briefing-v1', entity: label, as_of: asOf, model_used: false,
    monitor: { enabled: monitorOn, note: monitorOn ? null : 'O monitor do CDI está pausado para esta entidade: nenhum evento novo será detectado.' },
    material_events: events.map((e) => ({ id: e.id, happened_at: e.happened_at, metadata: e.metadata })),
    pending_decisions: decisions.slice(0, 5).map((m) => ({ mission_id: m.id, objective: m.objective, entity_scope: m.legal_entity_id === entity ? 'entity' : 'other_entity', priority: m.priority?.tier ?? null, proposed_at: m.proposed_at ?? m.created_at, origin: m.origin_kind })),
    pending_decisions_total: decisions.length,
    in_flight: inFlight.slice(0, 5).map((m) => ({ mission_id: m.id, state: m.state, objective: m.objective })),
    recent_results: completed.map((m) => ({ mission_id: m.id, objective: m.objective, closed_at: m.closed_at, task_id: m.task_id })),
    suggestions: [
      ...(decisions.length ? ['Revisar as decisões pendentes'] : []),
      ...(!monitorOn ? ['Ativar o monitor do CDI para esta entidade'] : []),
      'Qual é a nossa exposição ao CDI?', 'O que acontece se o CDI subir 1 ponto percentual?'
    ].slice(0, 4),
    boundary: 'Resumo determinístico dos eventos e missões já registrados. Não é recomendação nem previsão.'
  };
}

export async function handleFinanceEconomicAgent(req, res, { resource, sub, token, session, headers, env = process.env, enforceRateLimit = null, fetchSgs = fetch, provider: injectedProvider = null }) {
  if (resource !== 'economic-agent') return false;
  if (sub === 'status' && req.method === 'GET') {
    const params = query(req);
    const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
    const availability = agentAvailability(env);
    json(res, 200, { ok: true, organization_id: organization.id, available: availability.available, synthetic_only: availability.synthetic_only,
      reason: availability.available ? null : 'model_not_configured', limits: { question: AGENT_LIMITS.question, tool_calls: AGENT_LIMITS.toolCalls, timeout_ms: AGENT_LIMITS.timeoutMs },
      notice: availability.available ? (availability.synthetic_only ? 'Modelo habilitado apenas para dados sintéticos da Demo.' : 'Modelo habilitado.') : 'Nenhum modelo de IA está habilitado neste ambiente. As análises determinísticas e o briefing continuam disponíveis.' }, headers);
    return true;
  }
  if (sub === 'briefing' && req.method === 'GET') {
    const params = query(req);
    const scope = await scopeFromRequest(token, { organization_id: params.get('organization_id'), legal_entity_id: params.get('legal_entity_id'), as_of: params.get('as_of') });
    json(res, 200, await buildBriefing(token, scope), headers);
    return true;
  }
  if (sub !== 'ask' || req.method !== 'POST') throw new HttpError(405, 'Operação do agente econômico indisponível.', 'method_not_allowed');
  const body = await readBody(req);
  if (Object.keys(body).some((key) => !jsonKeys.includes(key))) throw new HttpError(400, 'Confira os campos da pergunta.', 'invalid_agent_request');
  const scope = await scopeFromRequest(token, body);
  const declared = declaredContext(body.declared);
  try {
    const provider = injectedProvider ?? agentProvider(env);
    if (enforceRateLimit) {
      await enforceRateLimit(req, 'finance-economic-agent-user', 12, 600000, session.user.id);
      await enforceRateLimit(req, 'finance-economic-agent-organization', 30, 600000, scope.org);
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once?.('aborted', abort); res.once?.('close', () => { if (!res.writableEnded) abort(); });
    const result = await runEconomicAgent({
      messages: body.messages, provider, signal: controller.signal,
      context: { entityLabel: scope.label, asOf: scope.asOf, premisesDeclared: Object.keys(declared.premises).length > 0, thresholdDeclared: declared.threshold_amount !== null },
      tools: economicAgentTools({ token, organizationId: scope.org, entityId: scope.entity, entityLabel: scope.label, asOf: scope.asOf, declared, fetchSgs }),
      metrics: (m) => console.info(JSON.stringify({ event: 'economic_agent', ...m }))
    });
    json(res, 200, { ok: true, as_of: scope.asOf, entity: scope.label, ...result }, headers);
    return true;
  } catch (error) {
    if (!(error instanceof AgentFailure)) throw error;
    const status = error.code === 'invalid_agent_question' ? 400 : error.code === 'agent_cancelled' ? 499 : 503;
    throw new HttpError(status, error.code === 'agent_not_configured' ? 'Nenhum modelo de IA está habilitado neste ambiente. Nenhuma análise foi inventada.' : 'Agente indisponível para esta solicitação. Nenhuma ação foi executada.', error.code);
  }
}
