// Leituras do Economic Agent sobre o estado do Digital Twin: acontecimentos econômicos, qualidade do cadastro e o que mudou.
// Usam exatamente as leituras das telas correspondentes; nenhuma aceita entidade, conta própria ou hipótese, e nenhuma grava.
import { closedSchema } from '../../finance/economic-agent.mjs';
import { readyText, unsureText } from '../../finance/data-quality-copy.mjs';
import { todayUtc, validDay } from '../../finance/economic-twin.mjs';
import { eventHeadline, eventPeriod, EVENT_NAME, EVENT_STATE, HYPOTHESIS, impactReason, operationReason, EVIDENCE } from '../../finance/economic-event-copy.mjs';
import { gapText, monthText, PUSH, roomText, STAGE, STAGE_STATE, stageFinding, transmissionHeadline } from '../../finance/impact-transmission-copy.mjs';
import { amountText, changesHeadline, changeDay, CHANGE_KIND, COMPOSITION_NOTE, compositionGap, compositionRows, compositionStill, covenantLines, coverageChanges, debtGap, debtParts, debtSide, INSTALLMENT_NOTE, installmentLines, installmentNotes, installmentRows, measureText, operationLines, signedAmount, UNREAD } from '../../finance/twin-changes-copy.mjs';
import { readEconomicEvents } from './finance-economic-events.mjs';
import { readEconomicChain } from './finance-impact-chain.mjs';
import { readMarketExpectations } from './finance-market-expectations.mjs';
import { readTwinChanges } from './finance-twin-changes.mjs';
import { readMissionEstimates } from './finance-mission-estimate.mjs';
import { MISSION_COLUMNS } from './finance-economic-missions.mjs';
import { missionHref, missionStateLabel } from '../../finance/mission-state.mjs';
import { ESTIMATE_CHECK_METHODOLOGY } from '../../finance/mission-estimate-check.mjs';
import { assumptionText, debtText, ESTIMATE_BOUNDARY, estimateReason, estimateWhere, observedText, verdictText } from '../../finance/mission-estimate-copy.mjs';
import { aheadRows, CDI_NOTE, EXPECTATION_BOUNDARY, EXPECTATION_HYPOTHESIS, expectationOperationReason, expectationReason, expectedValue, rangeText, resultText, surveyState } from '../../finance/market-expectation-copy.mjs';
import { FOCUS_METHODOLOGY } from '../../finance/bcb-focus.mjs';
import { rest } from './finance-core.mjs';
import { readDataQuality } from './finance-data-quality.mjs';
import { readRecordAgreement } from './finance-record-agreement.mjs';
import { AGREEMENT_BOUNDARY, agreementHeadline, agreementLine, differenceText, notComparedText } from '../../finance/record-agreement-copy.mjs';
import { conditionLabels, RECORD_AGREEMENT_METHODOLOGY } from '../../finance/record-agreement.mjs';
import { readBalanceReconciliation } from './finance-balance-reconciliation.mjs';
import { RECONCILIATION_BOUNDARY, movementLines, outsideText, pendingMovement, periodText, reconciliationHeadline } from '../../finance/balance-reconciliation-copy.mjs';
import { BALANCE_RECONCILIATION_METHODOLOGY } from '../../finance/balance-reconciliation.mjs';
import { readCovenants, readGuaranteePanel } from './finance-economic-structure.mjs';
import { GUARANTEE_BOUNDARY, guaranteeNote, guaranteeSituation } from '../../finance/debt-guarantees.mjs';
import { cashProposals, expiredOffersText, FUNDING_MAX, requestText } from './finance-proposal-cash.mjs';
import { readScopeEndings, readScopeLeftovers } from './finance-operation-endings.mjs';
import { ENDING_DAYS } from '../../finance/operation-endings.mjs';
import { brDay } from '../../finance/format.mjs';
import { ENDING_BOUNDARY, endingAmounts, endingAmountText, endingLine, endingPending, endingUnderway, replacementLabel, replacementText } from '../../finance/operation-endings-copy.mjs';
import { LEFTOVER_UNREAD, leftoverLabel, leftoverLine, leftoverText } from '../../finance/operation-leftovers-copy.mjs';
import { covenantConclusion, covenantOverdue } from '../../finance/covenant-panel-copy.mjs';
import { REACH_TITLE, reachText } from '../../finance/covenant-reach.mjs';
import { moneyText } from '../../finance/display-text.mjs';

const none = closedSchema({}, [], () => true);
const src = (source_id, label, basis, link, extra = {}) => ({ source_id, label, basis, href: link ?? null, ...extra });
const EVENT_KINDS = ['cdi', 'ipca', 'fx', 'selic'];
const PENDING = ['gap', 'check'];
const OPERATIONS_SHOWN = 20;
const PROPOSALS_SHOWN = 15;
const MISSIONS_CHECKED = 5;
/** Um covenant do painel em texto: limite, última medição e próximo período aberto. */
export const covenantReading = (i) => ({
  limit: i.threshold === null ? 'Não registrado' : `${i.operator ?? ''} ${measureText(i.threshold, i)}`.trim(),
  measured: i.last_measurement ? `${measureText(i.last_measurement.value, i)} em ${changeDay(i.last_measurement.period_end)}` : 'Sem medição',
  next: i.next ? `${changeDay(i.next.due_on)}, ${i.next.state.toLowerCase()}` : 'Nenhum período aberto'
});
const COVENANT = Object.freeze({ outside_limit: 'Última medição fora do limite', awaiting_data: 'Medição em atraso', not_measured: 'Nunca medido', due_soon: 'Prazo próximo', ok: 'Última medição dentro do limite' });

export const OWN_ENTITY = 'empresa selecionada';
/** Onde a cláusula está registrada: na empresa, numa unidade dela (pelo nome) ou no nível do grupo. */
export const registeredAt = (id, { entity, names }) => (!id ? 'nível do grupo' : String(id).toLowerCase() === entity ? OWN_ENTITY : names.get(String(id).toLowerCase()) ?? 'unidade da empresa');

export function twinReadTools({ token, organizationId, entityId, entityLabel, asOf, now, fetchSgs = fetch, scopeOf }) {
  const page = (name, hash = '') => `/finance/${name}.html?entidade=${entityId}${hash}`;
  return {
    list_economic_events: {
      description: 'Acontecimentos econômicos lidos do Banco Central até a data de corte (CDI, IPCA, dólar e Meta Selic): o que mudou, de quando para quando, quais operações da entidade dependem de cada um, com que evidência, e o efeito calculado quando há motor. Use para "o que aconteceu", "o que merece investigação" e "isso nos afeta?". Sem operação ligada, diz que não há exposição. Não é previsão, notícia nem expectativa de mercado.',
      schema: closedSchema({ indicator: { type: 'string', enum: EVENT_KINDS } }, [], (v) => !Object.hasOwn(v, 'indicator') || EVENT_KINDS.includes(v.indicator)),
      async execute({ indicator }) {
        const { events, investigations_read } = await readEconomicEvents(token, { org: organizationId, entity: entityId, asOf, kinds: indicator ? [indicator] : EVENT_KINDS, now });
        const rows = events.map((e) => {
          const linked = e.exposure.direct.length, { stock, flow } = e.impact;
          return { indicator: EVENT_NAME[e.kind], what: eventHeadline(e), period: eventPeriod(e), situation: EVENT_STATE[e.state] ?? 'Mudou no período', read_at: e.read_at,
            operations_linked: e.exposure.direct.map((o) => ({ operation: o.name, evidence: EVIDENCE[o.evidence?.basis]?.[0] ?? null })), indirect_only: e.exposure.related.map((o) => o.name),
            effect: e.impact.status === 'calculated' ? { status: 'calculated', stock_brl: stock?.delta ?? null, flow_brl: flow?.delta ?? null, never_add_stock_and_flow: true, assumption: HYPOTHESIS[e.impact.hypothesis] ?? null,
              not_calculated: e.impact.operations.filter((o) => o.reason).map((o) => ({ operation: e.exposure.direct.find((d) => d.facility_id === o.facility_id)?.name ?? 'Operação', reason: operationReason(o.reason) })) } : { status: 'not_calculated', reason: impactReason(e.impact.reason) },
            worth_investigating: e.state === 'changed' && linked > 0, investigation: e.investigation === undefined ? 'não consultada' : e.investigation ? (e.investigation.active ? 'em andamento' : 'encerrada') : 'nenhuma' };
        });
        const effectText = (r) => (r.effect.status === 'calculated' ? [r.effect.flow_brl === null ? null : `Parcelas: ${signedAmount(r.effect.flow_brl, 'BRL')}`, r.effect.stock_brl === null ? null : `Saldo: ${signedAmount(r.effect.stock_brl, 'BRL')}`].filter(Boolean).join('. ') || 'Sem diferença' : r.effect.reason);
        return { data: { as_of: asOf, events: rows, note: 'worth_investigating só diz que o indicador mudou e há operação ligada; não mede gravidade.' },
          blocks: [{ type: 'table', title: 'Acontecimentos econômicos e a dívida da entidade', basis: 'computed', tool: 'list_economic_events', columns: [{ key: 'what', label: 'O que aconteceu' }, { key: 'period', label: 'Período' }, { key: 'linked', label: 'Operações ligadas', align: 'end' }, { key: 'effect', label: 'Efeito calculado' }],
            rows: rows.map((r) => ({ what: r.what, period: r.period ?? r.situation, linked: String(r.operations_linked.length), effect: effectText(r) })) }],
          coverage: events.every((e) => ['unavailable', 'unreadable'].includes(e.state)) ? 'unavailable' : 'official_series',
          coverage_gaps: [...events.filter((e) => ['unavailable', 'unreadable', 'stale'].includes(e.state)).map((e) => `${EVENT_NAME[e.kind]}: ${EVENT_STATE[e.state].toLowerCase()}`), ...(investigations_read ? [] : ['investigações já abertas para estes acontecimentos não consultadas'])],
          sources: [...events.filter((e) => e.after).map((e) => src(`event-series:sgs-${e.source.series}`, `${EVENT_NAME[e.kind]}, série ${e.source.series} do Banco Central`, 'observed', e.source.page, { status: e.state })), src(`economic-events:${entityId}:${asOf}`, 'Acontecimentos econômicos da entidade', 'computed', page('economic-center'))] };
      }
    },
    trace_economic_impact: {
      description: 'Rastreia UM acontecimento econômico elo por elo: fato publicado, operações que dependem dele, contrato que prova o vínculo, saldo, variação das parcelas mês a mês, covenants dos mesmos contratos e covenants que medem a dívida da empresa ou do grupo inteiro, com o que falta em cada elo. Use para "como a alta do dólar chega na nossa dívida", "em que mês isso pesa" ou "que contratos respondem por isso". Vínculo indireto é hipótese e não tem valor; o índice do covenant não é recalculado.',
      schema: closedSchema({ indicator: { type: 'string', enum: EVENT_KINDS } }, ['indicator'], (v) => EVENT_KINDS.includes(v.indicator)),
      async execute({ indicator }) {
        const { transmission: t } = await readEconomicChain(token, await scopeOf(), indicator, now);
        const { event, flow } = t, covenants = t.risk.covenants, tool = 'trace_economic_impact', of = (link) => covenants?.filter((c) => c.link === link);
        const chain = t.stages.slice(0, 5).map((stage) => ({ step: STAGE[stage.key][0], nature: STAGE[stage.key][1], situation: STAGE_STATE[stage.state], finding: stageFinding(t, stage) }));
        const gaps = t.gaps.map((gap) => gapText(gap).text);
        const operations = t.operations.map((o) => ({ operation: o.name, link: o.link === 'direct' ? 'direto' : 'indireto, hipótese sem valor', institution: o.institution, evidence: o.contract_basis ? EVIDENCE[o.contract_basis]?.[0] ?? 'Sem contrato vinculado' : null, contract_version: o.contract_version,
          outstanding: o.outstanding === null ? null : amountText(o.outstanding, o.currency), next_due_on: o.next_due_on, maturity_on: o.maturity_on, installments_delta_brl: o.flow, balance_delta_brl: o.stock, months: o.months, not_calculated: o.reason ? operationReason(o.reason) : null }));
        const covenantRow = (c) => ({ covenant: c.title, limit: c.threshold === null ? 'Não registrado' : `${c.operator ?? ''} ${measureText(c.threshold, c)}`.trim(), measured: c.measured ? `${measureText(c.measured.value, c)} em ${changeDay(c.measured.period_end)}` : 'Sem medição', room: roomText(c.room_pct), direction: c.push ? PUSH[c.push] : null });
        // Os do contrato e os que medem a dívida toda são vínculos diferentes: listas à parte, e a segunda só existe quando há o que dizer.
        const exposed = of('contract')?.map(covenantRow), wide = (of('scope') ?? []).map((c) => ({ ...covenantRow(c), basis: reachText(c), late: covenantOverdue(c, changeDay) }));
        const blocks = [
          { type: 'table', title: `Da economia à dívida: ${eventHeadline(event)}`, basis: 'computed', tool, columns: [{ key: 'step', label: 'Elo' }, { key: 'finding', label: 'O que foi encontrado' }, { key: 'situation', label: 'Situação' }], rows: chain.map(({ step, finding, situation }) => ({ step, finding, situation })) },
          ...(flow.months?.length ? [{ type: 'table', title: 'Variação das parcelas por mês', basis: 'computed', tool, columns: [{ key: 'month', label: 'Mês' }, { key: 'value', label: 'Diferença', align: 'end' }], rows: flow.months.slice(0, 24).map((m) => ({ month: monthText(m.month), value: signedAmount(m.delta, 'BRL') })) }] : []),
          ...(exposed?.length ? [{ type: 'table', title: 'Covenants dos mesmos contratos', basis: 'declared', tool, columns: [{ key: 'covenant', label: 'Covenant' }, { key: 'measured', label: 'Última medição' }, { key: 'limit', label: 'Limite' }, { key: 'room', label: 'Folga' }], rows: exposed.map(({ covenant, measured, limit, room }) => ({ covenant, measured, limit, room: room ?? 'Não calculada' })) }] : []),
          ...(wide.length ? [{ type: 'table', title: REACH_TITLE.scope, basis: 'declared', tool, columns: [{ key: 'covenant', label: 'Covenant' }, { key: 'basis', label: 'O que mede' }, { key: 'measured', label: 'Última medição' }, { key: 'limit', label: 'Limite' }, { key: 'room', label: 'Folga' }], rows: wide.map(({ covenant, basis, measured, late, limit, room }) => ({ covenant, basis, measured: [measured, late].filter(Boolean).join('; '), limit, room: room ?? 'Não calculada' })) }] : []),
          { type: 'callout', tone: 'info', text: transmissionHeadline(t), tool }
        ];
        return { data: { as_of: asOf, indicator: EVENT_NAME[event.kind], event_id: event.id, headline: transmissionHeadline(t), chain, stops_at: t.stops_at ? STAGE[t.stops_at][0] : null, operations,
          effect: flow.status === 'calculated' ? { status: 'calculated', installments_brl: flow.total, balance_brl: flow.stock, never_add_stock_and_flow: true, horizon_months: flow.horizon_months, months: flow.months, assumption: HYPOTHESIS[flow.hypothesis] ?? null } : { status: 'not_calculated', reason: impactReason(flow.reason) },
          covenants: exposed ?? null, ...(wide.length ? { covenants_including_this_debt: wide } : {}), missing: gaps, note: 'Estimativa sob a hipótese declarada, não valor realizado. Vínculo indireto não tem valor. O índice do covenant não foi recalculado.' },
          blocks, methodology: t.methodology, coverage: !event.after ? 'unavailable' : flow.status === 'calculated' ? (flow.not_counted ? 'partial' : 'calculated') : t.operations.length ? 'partial' : 'none_registered',
          coverage_gaps: [...gaps, ...(flow.status === 'calculated' ? [] : [impactReason(flow.reason)]), ...(covenants === undefined ? ['Covenants não lidos nesta data de corte.'] : [])].slice(0, 20),
          sources: [...(event.after ? [src(`event-series:sgs-${event.source.series}`, `${EVENT_NAME[event.kind]}, série ${event.source.series} do Banco Central`, 'observed', event.source.page, { status: event.state })] : []),
            src(`economic-transmission:${entityId}:${event.id ?? indicator}`, `Transmissão de impacto: ${EVENT_NAME[event.kind]}`, 'computed', `/finance/twin.html?entidade=${entityId}&acontecimento=${event.kind}#dependencias`, { methodology: t.methodology })] };
      }
    },
    // Fonte lida na hora: fica fora das investigações, em que cada etapa é refeita e comparada com o que foi gravado.
    get_market_expectations: {
      description: 'Expectativas de mercado do Focus (Banco Central) para dólar, IPCA ou Meta Selic, na última pesquisa divulgada até a data de corte: mediana, mínimo, máximo e quantas instituições responderam; se o último IPCA ou a última decisão da Selic vieram acima, abaixo ou iguais ao esperado; e quanto as parcelas da entidade mudariam se a mediana se confirmasse. Use para "o que o mercado espera", "veio acima do esperado?" e "e se o mercado estiver certo?". É opinião de instituições, não fato nem previsão do Arandu. O Focus não pesquisa o CDI.',
      schema: closedSchema({ indicator: { type: 'string', enum: EVENT_KINDS } }, ['indicator'], (v) => EVENT_KINDS.includes(v.indicator)),
      async execute({ indicator }) {
        const read = await readMarketExpectations(token, { org: organizationId, entity: entityId, asOf, kind: indicator, fetchSgs, now }), tool = 'get_market_expectations';
        const kind = read.surveyed_kind, rows = aheadRows(read), effect = read.if_confirmed, result = resultText(read.kind, read.result), name = EVENT_NAME[kind];
        const what = (row) => `${name}: ${row.label.toLowerCase()}`;
        const state = surveyState(read.survey_state), reason = effect.status === 'calculated' ? null : expectationReason(effect.reason);
        const left = effect.operations.filter((o) => o.flow === null).map((o) => `${o.name ?? 'Operação sem nome'}: ${expectationOperationReason(o.reason) ?? operationReason(o.reason) ?? 'faltam dados'}`);
        const blocks = [
          ...(rows.length ? [{ type: 'table', title: `O que o mercado espera, pesquisa de ${changeDay(read.survey.surveyed_on)}`, basis: 'declared', tool, columns: [{ key: 'what', label: 'Indicador' }, { key: 'median', label: 'Mediana', align: 'end' }, { key: 'range', label: 'Intervalo' }, { key: 'respondents', label: 'Instituições', align: 'end' }],
            rows: rows.map((row) => ({ what: what(row), median: expectedValue(kind, row.median), range: rangeText(kind, row), respondents: String(row.respondents) })) }] : []),
          ...(effect.status === 'calculated' ? [{ type: 'metrics', title: 'Se a mediana se confirmar', basis: 'simulated', tool, items: [{ label: 'Diferença nas parcelas', value: signedAmount(effect.flow.delta, 'BRL'), hint: EXPECTATION_HYPOTHESIS[effect.hypothesis] }] }] : []),
          ...(result ? [{ type: 'callout', tone: 'info', text: result, tool }] : []), { type: 'callout', tone: state ? 'warning' : 'info', text: state ?? (read.kind === 'cdi' ? CDI_NOTE : EXPECTATION_BOUNDARY), tool }
        ];
        return { data: { as_of: asOf, indicator: name, asked: EVENT_NAME[read.kind], surveyed_on: read.survey?.surveyed_on ?? null, survey_state: state ?? 'Pesquisa atual', expected: rows.map((row) => ({ what: what(row), median: expectedValue(kind, row.median), range: rangeText(kind, row), respondents: row.respondents })),
          last_result: result, if_median_is_confirmed: effect.status === 'calculated' ? { status: 'calculated', installments_brl: effect.flow.delta, horizon_months: effect.flow.horizon_months, assumption: EXPECTATION_HYPOTHESIS[effect.hypothesis],
            operations: effect.operations.filter((o) => o.flow !== null).map((o) => ({ operation: o.name, installments_brl: o.flow })) } : { status: 'not_calculated', reason }, note: EXPECTATION_BOUNDARY },
          blocks, methodology: FOCUS_METHODOLOGY, coverage: state ? 'unavailable' : effect.status !== 'calculated' || left.length ? 'partial' : 'calculated', coverage_gaps: [...new Set([state, reason, ...left].filter(Boolean))],
          sources: [...(read.survey ? [src(`market-expectations:${kind}:${read.survey.surveyed_on}`, `${name}: expectativas de mercado, Focus de ${changeDay(read.survey.surveyed_on)}`, 'declared', read.source.page)] : []),
            ...(effect.status === 'calculated' ? [src(`expectation-impact:${entityId}:${kind}`, `Parcelas se a mediana do Focus se confirmar: ${name}`, 'simulated', `/finance/twin.html?entidade=${entityId}&acontecimento=${read.kind}#dependencias`, { methodology: effect.methodology })] : [])] };
      }
    },
    check_mission_estimate: {
      description: 'Verifica as hipóteses das últimas missões da entidade: a taxa em que a decisão se apoiou contra a leitura publicada até a data de corte, a mesma conta refeita com essa leitura e a dívida que mudou depois. Use para "a hipótese se confirmou?", "o que decidimos com base em premissa errada" e estimado × observado. Não mede economia nem resultado da missão.',
      schema: none,
      async execute() {
        const cutoff = `${asOf}T23:59:59.999Z`, tool = 'check_mission_estimate';
        const missions = (await rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&kind=eq.debt_service_review&proposed_at=lte.${encodeURIComponent(cutoff)}&order=proposed_at.desc,id.desc&limit=${MISSIONS_CHECKED}`)) ?? [];
        if (!missions.length) return { data: { as_of: asOf, missions: [], note: 'Nenhuma missão com hipótese de taxa nesta entidade.' }, blocks: [], methodology: ESTIMATE_CHECK_METHODOLOGY, coverage: 'none_registered', sources: [] };
        const checks = await readMissionEstimates(token, { org: organizationId, entity: entityId, missions, asOf, now });
        const rows = checks.map((check, i) => { const { estimate, debt } = check; return {
          mission: missions[i].objective, state: missionStateLabel(missions[i].state), as_of: check.as_of, assumed: check.assumption ? assumptionText(check.assumption) : 'Plano sem taxa registrada', published: check.observed ? observedText(check) : 'Não lido',
          verdict: verdictText(check)?.[0] ?? 'Não verificada', measured_in: estimate ? estimateWhere(estimate) : null, plan_brl: estimate?.approved ?? null, with_published_rate_brl: estimate?.published ?? null, difference_brl: estimate?.difference ?? null,
          not_redone: estimate && estimate.published === null ? estimateReason(estimate.reason) : null, debt_since: debtText(debt), dues_checked: check.dues?.items.length ?? 0 }; });
        const value = (text) => (text === null ? 'Não refeita' : signedAmount(text, 'BRL'));
        return { data: { as_of: asOf, missions: rows, never_a_saving: true, note: ESTIMATE_BOUNDARY },
          blocks: [{ type: 'table', title: 'Hipóteses das missões: estimado e observado', basis: 'computed', tool, columns: [{ key: 'assumed', label: 'Hipótese do plano' }, { key: 'published', label: 'Publicado' }, { key: 'verdict', label: 'Situação' }, { key: 'plan', label: 'Conta do plano', align: 'end' }, { key: 'again', label: 'Com a leitura publicada', align: 'end' }],
            rows: rows.map((r, i) => ({ assumed: r.assumed, published: r.published, verdict: r.verdict, plan: r.plan_brl === null ? 'Sem valor' : signedAmount(r.plan_brl, 'BRL'), again: value(r.with_published_rate_brl), href: missionHref(missions[i]) })) },
          { type: 'callout', tone: 'info', text: ESTIMATE_BOUNDARY, tool }],
          methodology: ESTIMATE_CHECK_METHODOLOGY, coverage: rows.every((r) => r.with_published_rate_brl !== null) ? 'calculated' : 'partial', coverage_gaps: [...new Set(rows.map((r) => r.not_redone).filter(Boolean))],
          sources: missions.map((m) => src(`mission:${m.id}`, m.objective || 'Missão econômica', 'computed', missionHref(m), { methodology: ESTIMATE_CHECK_METHODOLOGY })) };
      }
    },
    get_covenant_status: {
      description: 'Situação de cada covenant financeiro ativo: última medição registrada, limite, folga, próximo prazo e medições em atraso, na ordem do que pede atenção. Use para "quais covenants preciso acompanhar". Medição fora do limite é fato para revisão humana; não conclui descumprimento nem conformidade.',
      schema: none,
      async execute() {
        const scope = await scopeOf(), panel = await readCovenants(token, scope);
        if (panel.status !== 'available') return { data: { status: panel.reason }, blocks: [{ type: 'callout', tone: 'warning', text: 'A situação dos covenants é lida na data de hoje. Para um corte passado não é possível provar o que estava em atraso.', tool: 'get_covenant_status' }], coverage: 'unavailable', coverage_gaps: ['situação dos covenants em corte histórico não comprovável'], sources: [] };
        const rows = panel.items.map((i) => { const m = i.last_measurement; return {
          covenant: i.title, registered_at: registeredAt(i.legal_entity_id, scope), situation: covenantConclusion(i) ?? `${COVENANT[i.attention]}${m?.waived_until ? ', com exceção registrada' : ''}`, late: covenantOverdue(i, changeDay),
          ...covenantReading(i), room: m?.headroom ? measureText(m.headroom, i) : 'Não calculada', overdue: i.overdue_periods }; });
        return { data: { as_of: asOf, covenants: rows, counts: panel.counts, note: rows.length ? 'Conformidade é decisão de revisão humana.' : 'Nenhum covenant financeiro ativo registrado. Isso não prova que os contratos não tenham covenants.' },
          blocks: rows.length ? [{ type: 'table', title: 'Situação dos covenants', basis: 'declared', tool: 'get_covenant_status', columns: [{ key: 'covenant', label: 'Covenant' }, { key: 'situation', label: 'Situação' }, { key: 'measured', label: 'Última medição' }, { key: 'limit', label: 'Limite' }, { key: 'room', label: 'Folga' }, { key: 'next', label: 'Próximo prazo' }], rows: rows.slice(0, 40).map((r) => ({ ...r, covenant: r.registered_at === OWN_ENTITY ? r.covenant : `${r.covenant} (${r.registered_at})`, situation: r.late ? `${r.situation}: ${r.late}` : r.situation })) }] : [{ type: 'callout', tone: 'info', text: 'Nenhum covenant financeiro ativo registrado nesta entidade.', tool: 'get_covenant_status' }],
          coverage: rows.length ? 'registered' : 'none_registered', coverage_gaps: [...rows.filter((r) => r.overdue).map((r) => `${r.covenant}: ${r.overdue === 1 ? 'uma medição em atraso' : `${r.overdue} medições em atraso`}`), ...rows.filter((r) => r.measured === 'Sem medição').map((r) => `${r.covenant}: sem medição registrada`)].slice(0, 20),
          sources: [src(`covenant-status:${entityId}:${asOf}`, 'Situação dos covenants', 'declared', page('twin', '#covenants'))] };
      }
    },
    list_credit_proposals: {
      description: `Propostas de crédito recebidas para esta entidade, com o identificador, a instituição, as condições declaradas e o que falta para calcular cada uma. Use antes de project_liquidity_position quando a pessoa pergunta o efeito de uma proposta no caixa: funding.proposal_ids aceita até ${FUNDING_MAX} destes identificadores. A ordem é a do registro; nada é pontuado nem recomendado.`,
      schema: none,
      async execute() {
        const { proposals, truncated } = await cashProposals(token, { org: organizationId, entity: entityId, from: asOf });
        const rows = proposals.slice(0, PROPOSALS_SHOWN).map((p) => ({ proposal_id: p.id, institution: p.provider, request: requestText(p), terms: p.terms_text, recorded_by: p.recorded_by_company ? 'Registrada pela empresa' : 'Enviada pela instituição', can_enter_cash_plan: !p.problem, missing: p.problem })), expired = expiredOffersText(proposals.slice(0, PROPOSALS_SHOWN), asOf);
        return { data: { proposals: rows, ...(expired ? { expired } : {}), omitted: proposals.length - rows.length, note: rows.length ? 'Condições declaradas pela instituição ou pela empresa. O efeito no caixa depende de caixa, entradas e data de crédito informados pela pessoa.' : 'Nenhuma proposta de crédito em solicitação aberta desta entidade, nem contratada à espera do crédito.' },
          blocks: rows.length ? [{ type: 'table', title: 'Propostas de crédito recebidas', basis: 'declared', tool: 'list_credit_proposals', columns: [{ key: 'institution', label: 'Instituição' }, { key: 'request', label: 'Solicitação' }, { key: 'terms', label: 'Condições declaradas' }, { key: 'state', label: 'No plano de caixa' }], rows: rows.map((r) => ({ institution: r.institution, request: r.request, terms: r.terms, state: r.missing ?? 'Pode entrar' })) }, ...(expired ? [{ type: 'callout', tone: 'warning', text: expired, tool: 'list_credit_proposals' }] : [])] : [{ type: 'callout', tone: 'info', text: 'Nenhuma proposta de crédito em solicitação aberta desta entidade, nem contratada à espera do crédito.', tool: 'list_credit_proposals' }],
          coverage: rows.length ? 'authorized_rows_only' : 'none_registered', coverage_gaps: [...rows.filter((r) => r.missing).map((r) => `${r.institution}: ${r.missing}`), ...(truncated ? ['há mais solicitações do que as lidas'] : [])],
          sources: [src(`credit-proposals:${entityId}`, 'Propostas de crédito recebidas', 'declared', '/finance/rfqs.html')] };
      }
    },
    get_data_quality: {
      description: 'Qualidade do cadastro da dívida hoje: por operação, o que falta ou precisa de conferência (saldo, taxa, vencimento, cronograma, contrato, pagamentos, confirmação) e o que deixa de ser calculado por isso; e as pendências de covenants, contratos, garantias e documentos. Use para "exposição mal documentada", "o que falta para analisar" e "posso confiar nesses números?". Conta registros; não dá nota.',
      schema: none,
      async execute() {
        if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'A qualidade do cadastro é lida na data de hoje. Para um corte passado não é possível provar o que faltava.', tool: 'get_data_quality' }], coverage: 'unavailable', coverage_gaps: ['qualidade do cadastro em corte histórico não comprovável'], sources: [] };
        const q = await readDataQuality(token, await scopeOf());
        const label = new Map(q.dimensions.map((d) => [d.key, d]));
        const operations = q.operations.map((o) => ({ operation: o.operation, currency: o.currency, outstanding: o.outstanding, ready: o.ready,
          pending: Object.entries(o.cells).filter(([, cell]) => PENDING.includes(cell.state)).map(([key, cell]) => ({ item: label.get(key).label, situation: cell.text, consequence: cell.effect ?? label.get(key).effect })),
          unread: Object.entries(o.cells).filter(([, cell]) => cell.state === 'unread').map(([key]) => label.get(key).label) }));
        const open = operations.filter((o) => o.pending.length), unread = q.outside.filter((g) => !g.read);
        const outside = q.outside.filter((g) => g.read && g.items.length).map((g) => ({ group: g.label, pending: g.items.length, of: g.total, consequence: g.effect, examples: g.items.slice(0, 5).map((i) => ({ title: i.title, situation: i.text })) }));
        const blocks = [
          { type: 'metrics', title: 'Operações com tudo registrado', basis: 'computed', tool: 'get_data_quality', items: [{ label: 'Operações completas', value: readyText(q), ...(q.operations_unsure ? { hint: unsureText(q.operations_unsure) } : {}) }] },
          ...(open.length ? [{ type: 'table', title: 'O que falta por operação', basis: 'declared', tool: 'get_data_quality', columns: [{ key: 'operation', label: 'Operação' }, { key: 'item', label: 'Dado' }, { key: 'situation', label: 'Situação' }, { key: 'consequence', label: 'O que isso impede' }],
            rows: open.flatMap((o) => o.pending.map((p) => ({ operation: o.operation, ...p }))).slice(0, 40) }] : []),
          ...(outside.length ? [{ type: 'table', title: 'Outros registros com pendência', basis: 'declared', tool: 'get_data_quality', columns: [{ key: 'group', label: 'Registro' }, { key: 'pending', label: 'Pendentes', align: 'end' }, { key: 'consequence', label: 'O que isso impede' }], rows: outside.map((g) => ({ group: g.group, pending: `${g.pending} de ${g.of}`, consequence: g.consequence })) }] : [])
        ];
        return { data: { as_of: asOf, operations_total: q.operations_total, operations_ready: q.operations_ready, ...(q.operations_unsure ? { operations_not_verified: q.operations_unsure } : {}), operations: operations.slice(0, OPERATIONS_SHOWN), operations_omitted: Math.max(0, operations.length - OPERATIONS_SHOWN), other_records: outside, note: q.operations_total ? null : 'Nenhuma operação ativa registrada. Isso não é cadastro completo nem dívida zero.' }, blocks,
          coverage: !q.operations_total ? 'none' : unread.length || operations.some((o) => o.unread.length) ? 'partial' : 'calculated',
          coverage_gaps: [...unread.map((g) => `${g.label}: não lidos agora`), ...open.map((o) => `${o.operation}: ${o.pending.map((p) => p.item.toLowerCase()).join(', ')}`)].slice(0, 20),
          sources: [src(`data-quality:${entityId}:${asOf}`, 'Qualidade dos dados', 'computed', page('data-quality'))] };
      }
    },
    get_debt_guarantees: {
      description: 'Garantias ativas no cadastro e a dívida que cada uma cobre: tipo, valor registrado, até quando vale, se termina antes do vencimento da dívida ou já venceu e continua ativa, operações sem garantia registrada e garantias sem operação ligada. Use para perguntas sobre garantia, aval, fiança, caução ou garantia que vence. NÃO diz se a garantia é suficiente, não compara o valor dela com o saldo e não conclui que uma operação está descoberta.',
      schema: none,
      async execute() {
        const panel = await readGuaranteePanel(token, { org: organizationId, entity: entityId, asOf, names: new Map([[entityId, entityLabel]]) });
        if (panel.status !== 'available') return { data: { status: panel.reason }, blocks: [{ type: 'callout', tone: 'warning', text: 'As garantias são lidas na data de hoje. Para um corte passado não é possível provar o que estava registrado.', tool: 'get_debt_guarantees' }], coverage: 'unavailable', coverage_gaps: ['garantias em corte histórico não comprovável'], sources: [] };
        const byId = new Map(panel.operations.map((o) => [o.facility_id, o])), nameOf = (id) => byId.get(id)?.operation ?? 'Operação sem nome';
        const rows = panel.items.map((g) => ({ guarantee: g.title, kind: g.kind_label, covers: g.facility_ids.map(nameOf), linked_by: g.basis === 'operation' ? 'operação indicada no cadastro' : 'contrato vinculado', registered_amount: g.amount, currency: g.currency,
          situation: guaranteeSituation(g, changeDay)[0], meaning: guaranteeNote(g, { date: changeDay, maturities: g.ends_before.map((id) => [nameOf(id), byId.get(id).maturity_on]) }), attention: ['expired', 'ends_before_debt'].includes(g.attention) }));
        const covered = new Set(panel.items.flatMap((g) => g.facility_ids)), without = panel.operations.filter((o) => !covered.has(o.facility_id)).map((o) => o.operation), flagged = rows.filter((r) => r.attention);
        const loose = panel.unlinked ? `${panel.unlinked === 1 ? 'Uma garantia está' : `${panel.unlinked} garantias estão`} sem operação nem contrato: não dá para saber que dívida ${panel.unlinked === 1 ? 'ela cobre' : 'elas cobrem'}.` : null;
        // Dívida sem garantia é comum: sai como informação, não como lacuna.
        const bare = rows.length && without.length ? `Sem garantia registrada: ${without.slice(0, 10).join(', ')}${without.length > 10 ? ` e mais ${without.length - 10}` : ''}.` : null;
        return { data: { as_of: asOf, guarantees: rows.slice(0, 40), guarantees_omitted: Math.max(0, rows.length - 40), operations_without_registered_guarantee: without.slice(0, OPERATIONS_SHOWN), operations_without_total: without.length, guarantees_without_debt_link: panel.unlinked, sufficiency: 'não apurada: depende de avaliação e do contrato', note: 'Operação sem garantia registrada não prova que o contrato não tenha garantia.' },
          blocks: [...(rows.length ? [{ type: 'table', title: 'Garantias e a dívida que cobrem', basis: 'declared', tool: 'get_debt_guarantees', columns: [{ key: 'guarantee', label: 'Garantia' }, { key: 'kind', label: 'Tipo' }, { key: 'covers', label: 'Cobre' }, { key: 'situation', label: 'Vigência' }], rows: rows.slice(0, 40).map((r) => ({ guarantee: r.guarantee, kind: r.kind, covers: r.covers.join(', '), situation: r.situation })) }] : []),
            { type: 'callout', tone: flagged.length ? 'warning' : 'info', text: [rows.length ? null : 'Nenhuma garantia ligada às operações desta entidade.', ...flagged.slice(0, 5).map((r) => `${r.guarantee}: ${r.meaning}`), loose, bare, GUARANTEE_BOUNDARY].filter(Boolean).join(' '), tool: 'get_debt_guarantees' }],
          coverage: rows.length ? 'registered' : 'none_registered',
          coverage_gaps: [...(loose ? [loose] : []), ...rows.filter((r) => r.situation === 'Sem data de término').map((r) => `${r.guarantee}: sem data de término registrada`)].slice(0, 20),
          sources: [src(`debt-guarantees:${entityId}:${asOf}`, 'Garantias registradas', 'declared', page('twin', '#dependencias'))] };
      }
    },
    get_operation_endings: {
      description: `Operações ativas que terminam nos próximos ${ENDING_DAYS} dias: data final, saldo, quanto vence no último dia e em que pé está a substituição registrada (solicitação ou renovação a partir do contrato). Traz também as que já venceram ou cuja substituta já começou e continuam ativas, somando na dívida até alguém confirmar. Use para "o que vence logo", "que dívida termina", "já começamos a renovar?" e "tem dívida já paga na carteira?". NÃO conclui que uma dívida foi quitada nem que está em atraso. NÃO recomenda renovar nem trocar de instituição e não sabe se a empresa vai quitar com o próprio caixa. Para parcelas que não são o fim da operação, use get_debt_service_profile.`,
      schema: none,
      async execute() {
        if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'O fim das operações é lido na data de hoje. Para um corte passado não é possível provar que solicitação ou renovação já existia.', tool: 'get_operation_endings' }], coverage: 'unavailable', coverage_gaps: ['fim das operações em corte histórico não comprovável'], sources: [] };
        const scope = await scopeOf();
        const [endings, leftovers, undated] = await Promise.all([readScopeEndings(token, scope), readScopeLeftovers(token, scope).catch(() => null),
          rest(token, `fin_facilities?select=id,name,status,maturity_on&organization_id=eq.${organizationId}&legal_entity_id=eq.${entityId}&status=eq.active&maturity_on=is.null&order=name.asc&limit=200`).then((list) => list.filter((row) => row.status === 'active' && !row.maturity_on))]);
        const where = (row) => (row.place ? ` (${row.place})` : ''), told = new Set((leftovers ?? []).map((row) => row.facility_id)), pending = endings.filter((row) => endingPending(row) && !told.has(row.facility_id));
        const stale = (leftovers ?? []).map((row) => ({ operation: `${row.operation}${where(row)}`, situation: leftoverLabel(row), since: brDay(row.since), currency: row.currency, outstanding: row.outstanding, balance_as_of: row.balance_as_of && brDay(row.balance_as_of), replaced_by: row.successor?.operation ?? null, meaning: leftoverText(row) }));
        const rows = endings.map((row) => ({ operation: `${row.operation}${where(row)}`, ends_on: brDay(row.maturity_on), days_left: row.days, currency: row.currency, outstanding: row.outstanding, due_on_last_day: row.last_principal, amount: endingAmountText(row),
          replacement: replacementLabel(row), replacement_detail: replacementText(row), needs_attention: endingPending(row) && !endingUnderway(row) && !told.has(row.facility_id) }));
        // Sem data final não dá para dizer que não termina logo.
        const blind = undated.length ? `Sem vencimento final registrado: ${undated.slice(0, 10).map((row) => row.name ?? 'Operação sem nome').join(', ')}${undated.length > 10 ? ` e mais ${undated.length - 10}` : ''}. Não dá para dizer se terminam no período.` : null;
        const none = rows.length ? null : `Nenhuma operação com vencimento registrado termina nos próximos ${ENDING_DAYS} dias.`;
        return { data: { as_of: asOf, days: ENDING_DAYS, operations: rows.slice(0, OPERATIONS_SHOWN), operations_omitted: Math.max(0, rows.length - OPERATIONS_SHOWN), still_active_after_end_or_replacement: stale.slice(0, OPERATIONS_SHOWN), still_active_total: leftovers ? stale.length : null, operations_without_final_date: undated.length, note: [none, leftovers ? null : LEFTOVER_UNREAD, blind, ENDING_BOUNDARY].filter(Boolean).join(' ') },
          blocks: [...(rows.length ? [{ type: 'table', title: `Operações que terminam em ${ENDING_DAYS} dias`, basis: 'declared', tool: 'get_operation_endings', columns: [{ key: 'operation', label: 'Operação' }, { key: 'ends_on', label: 'Termina em' }, { key: 'owed', label: 'Saldo', align: 'end' }, { key: 'last', label: 'No último dia', align: 'end' }, { key: 'replacement', label: 'Substituição' }], rows: endings.slice(0, 40).map((row, index) => ({ operation: rows[index].operation, ends_on: rows[index].ends_on, ...endingAmounts(row), replacement: rows[index].replacement })) }] : []),
            ...(stale.length ? [{ type: 'table', title: 'Vencidas ou substituídas que continuam ativas', basis: 'declared', tool: 'get_operation_endings', columns: [{ key: 'operation', label: 'Operação' }, { key: 'situation', label: 'Situação' }, { key: 'since', label: 'Desde' }, { key: 'owed', label: 'Saldo', align: 'end' }], rows: leftovers.slice(0, 40).map((row, index) => ({ operation: stale[index].operation, situation: stale[index].situation, since: stale[index].since, owed: moneyText(row.outstanding, row.currency) ?? 'Sem saldo' })) }] : []),
            { type: 'callout', tone: stale.length || rows.some((row) => row.needs_attention) ? 'warning' : 'info', text: [none, ...(leftovers ?? []).slice(0, 5).map((row) => leftoverLine(row, { where: where(row) })), leftovers ? null : LEFTOVER_UNREAD, ...pending.slice(0, 5).map((row) => endingLine(row, { where: where(row) })), blind, ENDING_BOUNDARY].filter(Boolean).join(' '), tool: 'get_operation_endings' }],
          coverage: blind || !leftovers || endings.some((row) => row.balance_state === 'unread' || row.state === 'unread') ? 'partial' : 'registered',
          coverage_gaps: [...(blind ? [blind] : []), ...(leftovers ? [] : [LEFTOVER_UNREAD]), ...endings.filter((row) => row.balance_state !== 'known' && row.used === null).map((row) => `${row.operation}: ${row.balance_state === 'unread' ? 'saldo não lido agora' : 'sem saldo registrado'}`),
            ...endings.filter((row) => row.state === 'unread' || row.state === 'no_contract').map((row) => `${row.operation}: ${row.state === 'unread' ? 'solicitações não lidas agora' : 'sem contrato vinculado, a substituição não é acompanhada'}`)].slice(0, 20),
          sources: [src(`operation-endings:${entityId}:${asOf}`, 'Operações que terminam em 90 dias', 'declared', page('twin', '#vencimentos'))] };
      }
    },
    compare_debt_records: {
      description: 'Compara a MESMA condição (indexador, instituição, spread, taxa, moeda, valor, amortização, vencimento, aviso prévio) escrita em três lugares: cadastro da operação, termos vigentes do contrato e documento lido. Diz onde não concordam, quanto a diferença de juros representa sobre o saldo e se ela tira a operação dos cenários. Use para perguntas sobre o contrato bater com o cadastro ou com o documento. Não diz qual valor está certo e não conclui erro do banco nem cobrança indevida. Sem argumentos.',
      schema: none,
      async execute() {
        if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'Os registros são comparados na data de hoje. Para um corte passado não é possível provar o que cada um dizia.', tool: 'compare_debt_records' }], coverage: 'unavailable', coverage_gaps: ['comparação entre registros em data passada'], sources: [] };
        const a = await readRecordAgreement(token, { org: organizationId, entity: entityId, asOf, names: new Map([[entityId, entityLabel]]) });
        const row = (i) => ({ contract: i.contract, operation: i.operation, item: i.label, values: agreementLine(i), difference: differenceText(i), annual_interest_difference: i.difference?.annual_effect ?? null, currency: i.currency, stops_rate_scenarios: i.blocks_scenarios });
        // O que o contrato registrado confirma, operação por operação. Concordância com cadastro, não parecer sobre o contrato.
        const confirmed = a.links.filter((l) => l.agreed.length).map((l) => ({ operation: l.operation, conditions: conditionLabels(l.agreed) })), registryOnly = a.without_contract.map((o) => o.operation);
        const conflicts = a.items.filter((i) => i.state === 'conflict').map(row), readings = a.items.filter((i) => i.state === 'to_confirm').map(row);
        const table = (title, rows) => ({ type: 'table', title, basis: 'declared', tool: 'compare_debt_records', columns: [{ key: 'contract', label: 'Contrato' }, { key: 'item', label: 'Condição' }, { key: 'values', label: 'O que cada registro diz' }, { key: 'difference', label: 'Diferença' }], rows: rows.slice(0, 40).map((r) => ({ contract: r.contract, item: r.item, values: r.values, difference: r.difference ?? 'Sem medida' })) });
        const outside = [...a.not_compared.map(notComparedText), ...(a.without_document.length ? [`Sem documento lido: ${a.without_document.map((c) => c.contract).join(', ')}.`] : []), ...(a.without_terms.length ? [`Sem termos registrados no contrato: ${a.without_terms.map((c) => c.contract).join(', ')}.`] : [])];
        return { data: { as_of: asOf, compared: a.compared, equal: a.agreeing, conflicts: conflicts.slice(0, OPERATIONS_SHOWN), readings_to_confirm: readings.slice(0, OPERATIONS_SHOWN), items_omitted: Math.max(0, conflicts.length - OPERATIONS_SHOWN) + Math.max(0, readings.length - OPERATIONS_SHOWN), confirmed_by_contract: confirmed.slice(0, OPERATIONS_SHOWN), only_in_registry: registryOnly.slice(0, OPERATIONS_SHOWN), not_compared: outside.slice(0, OPERATIONS_SHOWN), left_out: 'contratos de nível de grupo sem operação desta entidade', which_is_right: 'não apurado: só quem confere no documento assinado decide', note: 'readings_to_confirm são leituras de documento que ninguém confirmou; não são divergência.' },
          blocks: [...(conflicts.length ? [table('Registros que não concordam', conflicts)] : []), ...(readings.length ? [table('Leituras de documento a conferir', readings)] : []), ...(confirmed.length ? [{ type: 'table', title: 'O que cadastro e contrato confirmam', basis: 'declared', tool: 'compare_debt_records', columns: [{ key: 'operation', label: 'Operação' }, { key: 'conditions', label: 'Condições iguais nos dois' }], rows: confirmed.slice(0, 40).map((c) => ({ operation: c.operation, conditions: c.conditions.join(', ') })) }] : []), { type: 'callout', tone: conflicts.length ? 'warning' : 'info', text: `${agreementHeadline(a)} ${AGREEMENT_BOUNDARY}`, tool: 'compare_debt_records' }],
          coverage: !a.compared ? 'none' : a.documents_read && !outside.length ? 'calculated' : 'partial',
          coverage_gaps: [...(a.documents_read ? [] : ['documentos: não lidos agora']), ...outside].slice(0, 20),
          sources: [src(`record-agreement:${entityId}:${asOf}`, 'Documento, contrato e cadastro', 'computed', page('data-quality', '#divergencias'), { version: RECORD_AGREEMENT_METHODOLOGY })] };
      }
    },
    reconcile_debt_balances: {
      description: 'Confere, operação por operação, se o saldo novo fecha com o saldo anterior menos o principal pago no período, e se acompanha o cronograma. Diz o período, a diferença e em que mês o lançamento não é a parcela. Use para perguntas sobre o saldo bater com os pagamentos, saldo que não caiu, saldo que subiu ou pagamento que falta lançar. NÃO diz a causa, não é erro do banco nem valor a recuperar; linha rotativa fica fora.',
      schema: none,
      async execute() {
        if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [{ type: 'callout', tone: 'warning', text: 'Os saldos são conferidos na data de hoje. Para um corte passado não é possível provar o que estava lançado.', tool: 'reconcile_debt_balances' }], coverage: 'unavailable', coverage_gaps: ['conferência de saldos em data passada'], sources: [] };
        const r = await readBalanceReconciliation(token, { org: organizationId, entity: entityId, today: asOf });
        const row = (o) => { const m = pendingMovement(o); return { operation: o.operation, period: periodText(m), currency: o.currency, balance_before: m.from.outstanding, balance_after: m.to.outstanding, principal_paid: m.paid?.principal ?? null, principal_scheduled: m.scheduled?.principal ?? null, difference: m.residual ?? null, reading: movementLines(m, o.currency).join(' '), other_open_periods: Math.max(0, o.open - 1) }; };
        const open = r.operations.filter((o) => pendingMovement(o)).map(row), outside = r.outside.map(outsideText);
        return { data: { as_of: asOf, compared: r.counts.compared, closed: r.counts.closed, open: open.slice(0, OPERATIONS_SHOWN), items_omitted: Math.max(0, open.length - OPERATIONS_SHOWN), not_compared: outside.slice(0, OPERATIONS_SHOWN), left_out: 'operações de nível de grupo, sem entidade', cause: 'não apurada: liberação, juros e correção incorporados ao saldo não são registrados; só o extrato confirma' },
          blocks: [...(open.length ? [{ type: 'table', title: 'Saldos que não fecham com os pagamentos', basis: 'computed', tool: 'reconcile_debt_balances', columns: [{ key: 'operation', label: 'Operação' }, { key: 'reading', label: 'O que a conta mostra' }], rows: open.slice(0, 40).map((o) => ({ operation: o.operation, reading: o.reading })) }] : []),
            { type: 'callout', tone: open.length ? 'warning' : 'info', text: `${reconciliationHeadline(r)} ${RECONCILIATION_BOUNDARY}`, tool: 'reconcile_debt_balances' }],
          coverage: !r.counts.compared ? 'none' : r.schedule_read && !outside.length ? 'calculated' : 'partial',
          coverage_gaps: [...(r.schedule_read ? [] : ['cronograma: não lido agora']), ...outside].slice(0, 20),
          sources: [src(`balance-reconciliation:${entityId}:${asOf}`, 'Saldos, pagamentos e cronograma', 'computed', page('data-quality', '#saldos'), { version: BALANCE_RECONCILIATION_METHODOLOGY })] };
      }
    },
    get_twin_changes: {
      description: 'O que mudou na dívida registrada entre dois momentos: total por moeda antes e agora com as parcelas da diferença, participação por indexador, instituição e prazo final nos dois momentos, parcelas de principal a vencer por prazo antes e agora com a operação que explica a diferença, cobertura dos dados que melhorou ou piorou, operações que entraram, saíram ou mudaram (saldo, taxa, vencimento, termos, cronograma, pagamentos) e covenants medidos ou revisados. Sem since, compara com a última análise guardada; sem análise, com 30 dias antes. Diz o que foi registrado e quando, nunca a causa.',
      schema: closedSchema({ since: { type: 'string', description: 'Dia anterior, AAAA-MM-DD, somente se a pessoa pediu uma data.' } }, [], (v) => !Object.hasOwn(v, 'since') || (typeof v.since === 'string' && validDay(v.since))),
      async execute({ since }) {
        if (since && since >= asOf) return { error: 'invalid_since', data: { reason: 'a data anterior precisa vir antes da data de corte' }, sources: [] };
        const { reference: r, comparison: c } = await readTwinChanges(token, await scopeOf(), since ? { kind: 'day', day: since } : undefined, now);
        const from = r.kind === 'last_analysis' ? `Última análise guardada${r.investigation ? `: ${r.investigation.title}` : ''}` : `Fim do dia ${changeDay(r.day)}`;
        const operations = c.operations.map((o) => ({ operation: o.operation, movement: CHANGE_KIND[o.kind][0] ?? 'Alterada', changes: operationLines(o) }));
        const covenants = c.covenants.map((row) => ({ covenant: row.title, changes: covenantLines(row) }));
        const parts = c.debt.flatMap((row) => debtParts(row).map((part) => ({ currency: row.currency, part: part.label, value: signedAmount(part.value, row.currency), operations: String(part.count), meaning: part.note })));
        const composition = (c.composition?.currencies ?? []).flatMap((row) => row.dimensions.filter((d) => d.changed).map((d) => ({ currency: row.currency, dimension: d.label, rows: compositionRows(d, row.currency).slice(0, 12).map(({ key, ...line }) => line) })));
        const still = (c.composition?.currencies ?? []).map((row) => ({ currency: row.currency, text: compositionStill(row.dimensions) })).filter((row) => row.text);
        const outside = (c.composition?.currencies ?? []).map(compositionGap).filter(Boolean);
        const dataCoverage = coverageChanges(c.composition?.coverage ?? []).map(({ label, counts, lines }) => ({ data: label, counts, changes: lines }));
        const installments = (c.installments?.currencies ?? []).map((row) => ({ currency: row.currency, changed: row.changed, rows: row.changed ? installmentRows(row).map(({ key: _key, ...line }) => line) : [],
          operations: row.changed ? installmentLines(row).lines.map(({ operation, text }) => ({ operation, text })) : [], notes: installmentNotes(row) }));
        const blocks = [
          ...c.debt.map((row) => ({ type: 'metrics', title: `Dívida registrada em ${row.currency}`, basis: 'computed', tool: 'get_twin_changes', items: [{ label: 'Antes', value: debtSide(row, 'before') }, { label: 'Agora', value: debtSide(row, 'after') }, ...(row.known_before && row.known_after ? [{ label: 'Diferença', value: signedAmount(row.delta, row.currency) }] : [])] })),
          ...(parts.length ? [{ type: 'table', title: 'De onde vem a diferença', basis: 'computed', tool: 'get_twin_changes', columns: [{ key: 'part', label: 'Parcela' }, { key: 'operations', label: 'Operações', align: 'end' }, { key: 'value', label: 'Valor', align: 'end' }], rows: parts }] : []),
          ...composition.map((part) => ({ type: 'table', title: `${part.dimension} em ${part.currency}, antes e agora`, basis: 'computed', tool: 'get_twin_changes', columns: [{ key: 'group', label: part.dimension }, { key: 'before', label: 'Antes', align: 'end' }, { key: 'after', label: 'Agora', align: 'end' }, { key: 'change', label: 'Diferença', align: 'end' }], rows: part.rows })),
          ...installments.filter((row) => row.changed).map((row) => ({ type: 'table', title: `Parcelas a vencer em ${row.currency}, antes e agora`, basis: 'computed', tool: 'get_twin_changes', columns: [{ key: 'period', label: 'Prazo' }, { key: 'before', label: 'Antes', align: 'end' }, { key: 'after', label: 'Agora', align: 'end' }, { key: 'change', label: 'Diferença', align: 'end' }], rows: row.rows })),
          ...(dataCoverage.length ? [{ type: 'table', title: 'Cobertura dos dados', basis: 'computed', tool: 'get_twin_changes', columns: [{ key: 'data', label: 'Dado' }, { key: 'counts', label: 'Operações com o dado' }, { key: 'text', label: 'O que mudou' }], rows: dataCoverage.map((row) => ({ data: row.data, counts: row.counts, text: row.changes.join(' ') })) }] : []),
          ...(operations.length ? [{ type: 'table', title: 'Operações que mudaram', basis: 'declared', tool: 'get_twin_changes', columns: [{ key: 'operation', label: 'Operação' }, { key: 'movement', label: 'Movimento' }, { key: 'text', label: 'O que mudou' }], rows: operations.slice(0, 40).map((o) => ({ operation: o.operation, movement: o.movement, text: o.changes.join(' ') })) }] : []),
          ...(covenants.length ? [{ type: 'table', title: 'Covenants medidos ou revisados', basis: 'declared', tool: 'get_twin_changes', columns: [{ key: 'covenant', label: 'Covenant' }, { key: 'text', label: 'O que mudou' }], rows: covenants.map((row) => ({ covenant: row.covenant, text: row.changes.join(' ') })) }] : []),
          { type: 'callout', tone: 'info', text: `${changesHeadline(c)} Ponto de partida: ${from}.`, tool: 'get_twin_changes' }
        ];
        return { data: { as_of: asOf, compared_with: from, headline: changesHeadline(c), debt: c.debt.map((row) => ({ currency: row.currency, before: debtSide(row, 'before'), after: debtSide(row, 'after'), difference: row.known_before && row.known_after ? amountText(row.delta, row.currency) : null, outside: debtGap(row) })), parts, ...(composition.length || still.length ? { composition: { changed: composition, same: still, note: COMPOSITION_NOTE } } : {}), ...(installments.length ? { installments: { currencies: installments, note: INSTALLMENT_NOTE } } : {}), ...(dataCoverage.length ? { data_coverage: dataCoverage } : {}), operations: operations.slice(0, 40), covenants, unchanged_operations: c.unchanged, cause: 'não apurada' }, blocks,
          coverage: c.unread.length ? 'partial' : 'calculated', coverage_gaps: [...c.unread.map((key) => `não foi possível ler ${UNREAD[key]} do período`), ...c.debt.map((row) => debtGap(row)).filter(Boolean), ...outside, ...(r.analysis === 'unread' ? ['última análise guardada não lida: a comparação usou 30 dias antes'] : [])],
          sources: [src(`twin-changes:${entityId}:${r.at}`, 'O que mudou no Digital Twin', 'computed', page('twin', '#mudancas'), { methodology: c.methodology })] };
      }
    }
  };
}
