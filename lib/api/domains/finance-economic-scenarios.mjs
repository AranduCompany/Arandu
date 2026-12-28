import { HttpError, json, readBody } from '../../api-core.mjs';
import { clauseHomes, entityFilter, entityOrGroup, memberOrganization, query, requireUuid, rest, rpc, upstream } from './finance-core.mjs';
import { completeRows, loadSnapshot, scopeAccess, scopeFrom } from './finance-economic-twin.mjs';
import { readRelatives } from './finance-economic-structure.mjs';
import { INVESTIGATION_LIST_COLUMNS, STEP_COLUMNS, entityLabel, runInvestigationTool } from './finance-economic-investigations.mjs';
import { liquidityPlan } from '../../finance/liquidity-plan.mjs';
import { SCENARIO_KINDS, isScenarioKind } from '../../finance/economic-scenario-kinds.mjs';
import { combinedCalls, combinedShapeValid, combinedSummary } from '../../finance/economic-combined-scenario.mjs';
import { compareSaved, describeSaved, latestScenarioSteps } from '../../finance/saved-scenarios.mjs';
import { SAVED_COMPARE_MAX, SAVED_COMPARE_MIN, SCENARIO_TOOLS } from '../../finance/saved-scenarios-copy.mjs';
import { alternativesReasonText } from '../../finance/debt-alternatives-copy.mjs';
import { rateValue } from '../../finance/debt-alternatives.mjs';
import { fixedOperation } from '../../finance/debt-alternatives-fixed.mjs';
import { staleBalance } from '../../finance/maturity-only.mjs';
import { readDeclaredProfile } from './finance-declared-schedule.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { projectIpcaExposures } from '../../finance/economic-twin-ipca.mjs';
import { cashProposals } from './finance-proposal-cash.mjs';
import { startsLater } from '../../finance/operation-start.mjs';
import { covenantClauses } from './finance-agent-proposal-debt.mjs';
import { limitText, structureClause } from '../../finance/structure-covenant.mjs';
import { groupCovenant, otherCompanies } from './finance-group-covenant.mjs';
import { clauseForm, clauseLabel, clauseReading } from '../../finance/covenant-scenario-factors.mjs';
import { debtOfClause } from '../../finance/registered-debt.mjs';
import { changesFrom, endOf } from './finance-twin-changes.mjs';
import { savedChange, savedMoment } from '../../finance/saved-scenario-changes.mjs';

// Cenários determinísticos da página Cenários (ARA-51), sem modelo de IA. Cada comparação executa a MESMA ferramenta das
// investigações, com a mesma validação e o acesso do usuário (RLS): dois caminhos, um cálculo. Nada é gravado aqui; guardar
// é uma ação separada, pela investigação, que refaz a conta no servidor.
//
// GET  /api/finance/economic-scenarios?organization_id&legal_entity_id&as_of            o que está registrado para cada fator
// POST /api/finance/economic-scenarios/compare?organization_id&legal_entity_id&as_of    { kind, args, declared }
// POST /api/finance/economic-scenarios/combined?organization_id&legal_entity_id&as_of   { scenario, declared }
// GET  /api/finance/economic-scenarios/operations?organization_id&legal_entity_id&as_of   operações em CDI e a estrutura de hoje
// POST /api/finance/economic-scenarios/alternatives?organization_id&legal_entity_id&as_of { args, declared }
// GET  /api/finance/economic-scenarios/proposals?organization_id&legal_entity_id&as_of    propostas recebidas e operações que elas podem quitar, para o plano de caixa
// GET  /api/finance/economic-scenarios/saved?organization_id&legal_entity_id            cenários guardados da entidade (hipóteses)
// GET  /api/finance/economic-scenarios/saved-changes?organization_id&legal_entity_id    o que mudou nos registros desde cada cenário guardado
// GET  /api/finance/economic-scenarios/cash-plans?organization_id&rfq_id               planos de caixa guardados que estudaram propostas da solicitação
// GET  /api/finance/economic-scenarios/saved?organization_id&legal_entity_id&ids=a,b    os escolhidos lado a lado, como foram gravados

// O que cada cláusula diz da própria fórmula, qual fator muda o denominador dela e, se é limite de dívida, de qual dívida e de quem.
// Texto que não diz, ou o mesmo título com duas leituras, sai sem fórmula: a pessoa escolhe.
async function clauseReadings(token, org, clauses) {
  const terms = await rest(token, `fin_covenants?select=obligation_id,metric,operator,threshold::text,unit&organization_id=eq.${org}&obligation_id=in.(${clauses.map((row) => row.id).join(',')})&limit=30`);
  const byTitle = new Map();
  for (const { id, title, legal_entity_id: home, entity_id: away } of clauses.filter((row) => row.title)) {
    const facts = (terms ?? []).find((row) => row.obligation_id === id) ?? null, form = clauseForm(facts, title), known = byTitle.get(title), ids = [...(known?.ids ?? []), id];
    const debt = debtOfClause(facts, title, home ?? away), agreed = !known || JSON.stringify(known.debt) === JSON.stringify(debt) ? debt : null;
    byTitle.set(title, !known || known.form === form ? { title, ids, form, factor: clauseReading(facts, title)?.factor ?? null, debt: agreed } : { title, ids, form: null, factor: null, debt: null });
  }
  return [...byTitle.values()];
}

// Cláusulas que pesam nesta entidade e são de outra: as das unidades (filiais) da empresa ou, numa unidade, as da empresa dela.
// A conta de cada uma usa a dívida de quem a tem, então aqui elas só são apontadas.
async function clausesElsewhere(token, org, entity) {
  const { units, parent } = await readRelatives(token, { org, entity }), homes = clauseHomes({ units, parent });
  if (!homes.length) return { units: [], company: [] };
  const names = new Map(homes.map((home) => [home.id, home.name])), idOf = (row) => String(row.legal_entity_id).toLowerCase();
  const rows = (await completeRows(token, `fin_obligations?select=id,title,legal_entity_id&organization_id=eq.${org}&legal_entity_id=${entityFilter([...names.keys()])}&kind=eq.financial_covenant&status=eq.active&order=id.asc&limit=200`, 200)).filter((row) => row.title);
  const of = (test, key) => rows.filter((row) => (idOf(row) === parent?.id) === test).map((row) => ({ id: row.id, title: row.title, entity_id: row.legal_entity_id, [key]: names.get(idOf(row)) ?? null }));
  return { units: of(false, 'unit'), company: of(true, 'company') };
}

// Falha de leitura vira null ("não consultado"): nunca zero operação.
async function factors(token, org, entity, asOf) {
  const [snapshot, covenants, elsewhere] = await Promise.allSettled([
    loadSnapshot(token, org, entity, asOf),
    rest(token, `fin_obligations?select=id,title,legal_entity_id&organization_id=eq.${org}${entityOrGroup(entity)}&kind=eq.financial_covenant&status=eq.active&order=id.asc&limit=30`),
    clausesElsewhere(token, org, entity)
  ]);
  const rows = snapshot.status === 'fulfilled' ? snapshot.value.exposures.filter((row) => row.status === 'active') : null;
  const count = (test) => (rows ? rows.filter(test).length : null);
  const clauses = covenants.status === 'fulfilled' && Array.isArray(covenants.value) ? covenants.value : null;
  // Covenant do grupo soma as outras empresas, e o da empresa, as unidades dela: o CDI e o dólar delas valem no cenário mesmo que
  // esta empresa não tenha nenhum.
  const far = { group: null, units: null }, away = elsewhere.status === 'fulfilled' ? elsewhere.value : null;
  const [{ group, units }, read, above] = await Promise.all([
    clauses?.length && asOf >= todayUtc() ? otherCompanies(token, org, entity, { group: clauses.some((row) => row.legal_entity_id === null), own: clauses.some((row) => row.legal_entity_id !== null) }).catch(() => far) : far,
    clauses?.length ? clauseReadings(token, org, clauses).catch(() => null) : [],
    away?.company.length ? clauseReadings(token, org, away.company).catch(() => null) : []
  ]);
  return {
    cdi: count((row) => row.indexer === 'cdi'), unconfirmed: count((row) => row.classification === 'unknown_indexer'), ipca: count((row) => row.indexer === 'ipca'), usd: count((row) => row.currency === 'USD'),
    covenants: clauses ? clauses.map((row) => row.title).filter(Boolean) : null, clauses: read, group, units,
    unit_clauses: away?.units ?? null,
    company_clauses: away ? away.company.map((row) => ({ ...row, label: clauseLabel(row.title, row.company), form: above?.find((reading) => reading.ids.includes(row.id))?.form ?? null, debt: above?.find((reading) => reading.ids.includes(row.id))?.debt ?? null })) : null
  };
}

// Cenário combinado: cada fator roda no motor dele, com os mesmos argumentos que a investigação grava. Um fator sem dado
// não impede os outros; ele volta com o motivo e fica fora do quadro.
async function combined({ token, scope, input, spend, fetchSgs }) {
  if (!combinedShapeValid(input)) throw new HttpError(400, 'Confira os campos do cenário combinado.', 'invalid_scenario_request');
  const plan = combinedCalls(input);
  if (plan.errors) throw new HttpError(400, plan.errors.join(' '), 'invalid_combined_scenario');
  await spend(plan.calls.length);
  const label = await entityLabel(token, scope);
  const outcomes = await Promise.all(plan.calls.map(async (call) => {
    try {
      const result = await runInvestigationTool({ token, investigation: scope, label, tool: call.tool, args: call.args, fetchSgs });
      // O motor de câmbio devolve um quadro vazio quando não há dólar registrado: aqui isso é ausência, não resultado.
      return call.step === 'fx' && result.coverage === 'none_registered' ? { error: 'no_fx_exposure', coverage: result.coverage, coverage_gaps: result.coverage_gaps } : result;
    } catch (error) {
      // Pedido inválido ou acesso negado continua sendo erro do pedido; fonte fora do ar é falta de dado deste fator.
      if (error instanceof HttpError && error.status < 500) throw error;
      return { error: 'source_unavailable' };
    }
  }));
  const steps = plan.calls.map(({ step, tool, args }, index) => {
    const result = outcomes[index];
    return { step, tool, args, status: result.error ? 'not_calculated' : 'calculated', reason: result.error ?? null, coverage: result.coverage ?? null,
      coverage_gaps: result.coverage_gaps ?? [], blocks: result.error ? [] : result.blocks ?? [], outside: result.outside ?? [], sources: result.sources ?? [] };
  });
  const dataOf = (step) => { const index = plan.calls.findIndex((call) => call.step === step); return index >= 0 && !outcomes[index].error ? outcomes[index].data : null; };
  const group = await groupCovenant({ token, scope, plan, dataOf, spend, fetchSgs });
  return {
    ok: true, kind: 'combined', entity: label, as_of: scope.as_of, persistence: 'not_persisted', model_used: false,
    status: steps.some((step) => step.status === 'calculated') ? 'calculated' : 'not_calculated',
    summary: combinedSummary(plan, { rates: dataOf('rates'), fx: dataOf('fx'), ebitda: dataOf('ebitda') }, { group }), steps
  };
}

const OPERATION_LIMIT = 100;

/** Só o saldo separa o registro do cálculo: ele é anterior à última parcela que já venceu. */
const onlyStale = (codes = []) => codes.length === 1 && codes[0] === 'balance_older_than_last_due_date';

/**
 * Operações em CDI da entidade, com a estrutura registrada de cada uma. Só leitura: diz quais aceitam alternativas e, nas
 * outras, o que falta. Operações em outro indexador entram na contagem, para a tela explicar por que não aparecem.
 */
async function operations(token, org, entity, asOf) {
  const [snapshot, clauses, facilities, elsewhere] = await Promise.all([
    loadSnapshot(token, org, entity, asOf),
    // As cláusulas são as de hoje: em corte passado não há como provar quais valiam. Falha de leitura vira null, nunca "nenhuma".
    asOf < todayUtc() ? [] : covenantClauses(token, { organizationId: org, entityId: entity }).catch(() => null),
    rest(token, `fin_facilities?select=id,name,currency,indexer,rate_pct_year::text,amortization,starts_on,maturity_on,status&organization_id=eq.${org}&legal_entity_id=eq.${entity}&order=id.asc&limit=500`),
    asOf < todayUtc() ? null : clausesElsewhere(token, org, entity).catch(() => null)
  ]);
  if (!Array.isArray(facilities)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const known = new Map(facilities.map((row) => [row.id, row]));
  // Prefixada: a estrutura de hoje é a taxa do cadastro com as parcelas registradas.
  const fixed = facilities.filter((row) => row.status === 'active' && row.indexer === 'pre' && row.currency === 'BRL');
  const scheduled = new Map(fixed.length ? (await readDeclaredProfile(token, { organizationId: org, entityId: entity, asOf }, fixed)).items.map((item) => [item.facility_id, item]) : []);
  const active = snapshot.exposures.filter((row) => row.status === 'active');
  const cdi = active.filter((row) => row.indexer === 'cdi'), ipca = new Map(projectIpcaExposures(snapshot).exposures.map((row) => [row.facility_id, row]));
  const real = active.filter((row) => row.indexer === 'ipca' && ipca.has(row.facility_id));
  const rows = [...cdi.map((row) => {
    const { contract_schedule: schedule, declared_terms: terms } = row;
    const calculable = row.classification === 'calculable_di_252' && row.currency === 'BRL';
    return {
      facility_id: row.facility_id, indexer: 'cdi', name: known.get(row.facility_id)?.name || 'Operação sem nome', maturity_on: known.get(row.facility_id)?.maturity_on ?? null,
      currency: row.currency, outstanding: row.balance?.outstanding ?? null, balance_as_of: row.balance?.as_of ?? null,
      status: !calculable ? 'incomplete' : !schedule ? onlyStale(row.schedule_gaps) ? 'balance_behind' : 'schedule_missing' : schedule.startDate === asOf && !schedule.graceMonths ? 'available' : 'not_started',
      structure: calculable && schedule ? { term_months: schedule.termMonths, system: schedule.system,
        rate: { kind: 'cdi', percentage: rateValue(terms.di_percentage, 1000), spread_pct_year: rateValue(terms.spread_pct_year ?? '0') } } : null
    };
  }), ...real.map((row) => {
    // No IPCA o contrato conferido já traz o cronograma: ou a operação está completa, ou falta termo ou saldo.
    const { contract, starts_on: starts, missing_terms: missing, conflicts } = ipca.get(row.facility_id);
    return {
      facility_id: row.facility_id, indexer: 'ipca', name: known.get(row.facility_id)?.name || 'Operação sem nome', maturity_on: known.get(row.facility_id)?.maturity_on ?? null,
      currency: row.currency, outstanding: row.balance?.outstanding ?? null, balance_as_of: row.balance?.as_of ?? null, status: !contract ? !conflicts.length && onlyStale(missing) ? 'balance_behind' : 'incomplete' : starts > asOf ? 'not_started' : 'available',
      structure: contract ? { term_months: contract.termMonths, system: contract.system, rate: { kind: 'ipca', spread_pct_year: rateValue(contract.spreadPctYear) } } : null
    };
  }), ...fixed.map((row) => {
    const item = scheduled.get(row.id), { status, structure } = fixedOperation({ facility: row, item, asOf });
    return { facility_id: row.id, indexer: 'pre', name: row.name || 'Operação sem nome', maturity_on: row.maturity_on ?? null, currency: row.currency,
      outstanding: item?.outstanding === null || item?.outstanding === undefined ? null : item.outstanding.toFixed(2), balance_as_of: item?.as_of ?? null, status: status === 'schedule_short' && staleBalance(item?.reasons) ? 'balance_behind' : status, structure };
  })];
  const order = ['available', 'balance_behind', 'schedule_missing', 'schedule_short', 'not_started', 'rate_missing', 'incomplete'];
  const value = (row) => Number(row.outstanding ?? 0);
  rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || value(b) - value(a) || a.name.localeCompare(b.name, 'pt-BR'));
  const covenants = clauses && clauses.flatMap((row) => { const clause = structureClause(row.facts, row.title); return clause ? [{ title: row.label, kind: clause.kind, name: clause.name, limit: limitText(row.facts), debt: debtOfClause(row.facts, row.title, row.legal_entity_id), ...(row.company ? { company: row.company } : {}) }] : []; });
  return { covenants, unit_covenants: elsewhere ? elsewhere.units.length : null, operations: rows.slice(0, OPERATION_LIMIT), truncated: rows.length > OPERATION_LIMIT || facilities.length === 500, other_indexers: active.length - rows.length };
}

/** O que a pessoa pode pôr no plano de caixa: propostas recebidas e as operações em reais. Quitar pede o cronograma registrado, não o índice. */
async function fundingOptions(token, org, entity, asOf) {
  const [{ proposals, truncated }, snapshot, facilities] = await Promise.all([cashProposals(token, { org, entity, from: asOf }), loadSnapshot(token, org, entity, asOf),
    rest(token, `fin_facilities?select=id,kind,starts_on,maturity_on&organization_id=eq.${org}&legal_entity_id=eq.${entity}&order=id.asc&limit=500`)]);
  if (!Array.isArray(facilities)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  // Contratada que ainda não começou não tem o que quitar.
  const later = new Set(facilities.filter((row) => startsLater(row.starts_on, asOf)).map((row) => row.id));
  const maturity = new Map(facilities.map((row) => [row.id, row.maturity_on])), guarantees = new Set(facilities.filter((row) => row.kind === 'guarantee_line').map((row) => row.id));
  return {
    proposals: proposals.map(({ terms, currency, ...row }) => ({ ...row, valid_until: row.contracted ? null : terms.valid_until ?? null, contracting_days: row.contracted ? null : terms.contracting_days ?? null, amount: currency === 'BRL' && Number(terms.offered_amount) > 0 ? Number(terms.offered_amount).toFixed(2) : null })), truncated,
    operations: snapshot.exposures.filter((row) => row.status === 'active' && row.currency === 'BRL' && !guarantees.has(row.facility_id) && !(later.has(row.facility_id) && !row.balance))
      .map((row) => ({ facility_id: row.facility_id, name: row.name || 'Operação sem nome', outstanding: row.balance?.outstanding ?? null, balance_as_of: row.balance?.as_of ?? null, maturity_on: maturity.get(row.facility_id) ?? null })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  };
}

const SAVED_LIMIT = 30;
const SAVED_STEP_LIMIT = 200;

/** Lista: só hipóteses e situação, sem ler o resultado de cada cálculo. Cancelado fica fora. */
export async function savedList(token, org, entity) {
  const scope = `organization_id=eq.${org}&legal_entity_id=eq.${entity}`;
  const steps = await rest(token, `fin_economic_investigation_steps?select=investigation_id,seq,tool,args,status,executed_at&${scope}&tool=in.(${SCENARIO_TOOLS.join(',')})&order=executed_at.desc,seq.desc&limit=${SAVED_STEP_LIMIT}`);
  if (!Array.isArray(steps)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const ids = [...new Set(steps.map((step) => step.investigation_id))];
  const rows = ids.length ? await rest(token, `fin_economic_investigations?select=${INVESTIGATION_LIST_COLUMNS}&${scope}&id=in.(${ids.slice(0, SAVED_LIMIT).join(',')})&state=neq.cancelled&limit=${SAVED_LIMIT}`) : [];
  if (!Array.isArray(rows)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const byId = new Map(rows.map((row) => [row.id, row])), next = new Map(rows.filter((row) => row.supersedes_id).map((row) => [row.supersedes_id, { id: row.id, title: row.title }]));
  return {
    truncated: ids.length > SAVED_LIMIT || steps.length === SAVED_STEP_LIMIT,
    saved: ids.filter((id) => byId.has(id)).map((id) => ({ ...describeSaved(byId.get(id), steps.filter((step) => step.investigation_id === id)), continued_by: next.get(id) ?? null }))
  };
}

/** O que mudou nos registros da entidade desde o que cada cálculo guardado usou. Só leitura: nada é recalculado. */
async function changesSince(token, org, entity, items, until = new Date().toISOString()) {
  const moments = items.map((item) => ({ id: item.id, form: item.form, at: savedMoment(item, endOf) })).filter((row) => row.at && row.at < until);
  const comparisons = moments.length ? await changesFrom(token, { org, entity, asOf: until.slice(0, 10) }, moments.map((row) => row.at), until) : [];
  return { until, changes: moments.map((row, i) => savedChange(row, comparisons[i])) };
}

/** Lado a lado: relê cada investigação escolhida e confere o hash do que foi gravado antes de mostrar. */
async function savedComparison(token, org, entity, raw) {
  const ids = [...new Set(String(raw).split(',').map((id) => requireUuid(id, 'ids').toLowerCase()))];
  if (ids.length < SAVED_COMPARE_MIN || ids.length > SAVED_COMPARE_MAX) throw new HttpError(400, `Escolha de ${SAVED_COMPARE_MIN} a ${SAVED_COMPARE_MAX} cenários guardados.`, 'invalid_saved_scenarios');
  return compareSaved(await readSavedEvidence(token, org, entity, ids));
}

/** Evidência gravada de cada cenário, conferida pelo hash. Sem `entity`, vale o que a pessoa enxerga na organização. */
export async function readSavedEvidence(token, org, entity, ids) {
  const scope = `organization_id=eq.${org}${entity ? `&legal_entity_id=eq.${entity}` : ''}`;
  const rows = await rest(token, `fin_economic_investigations?select=${INVESTIGATION_LIST_COLUMNS}&${scope}&id=in.(${ids.join(',')})&state=neq.cancelled&limit=${ids.length}`);
  const byId = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.id, row]));
  if (ids.some((id) => !byId.has(id))) throw new HttpError(404, 'Um dos cenários não está mais disponível nesta entidade. Atualize a lista.', 'saved_scenario_not_found');
  return Promise.all(ids.map(async (id) => {
    const steps = await rest(token, `fin_economic_investigation_steps?select=${STEP_COLUMNS}&${scope}&investigation_id=eq.${id}&tool=in.(${SCENARIO_TOOLS.join(',')})&order=seq.asc&limit=${SAVED_STEP_LIMIT}`);
    if (!Array.isArray(steps)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
    const latest = latestScenarioSteps(steps);
    for (const step of latest) {
      const hash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: step.result }));
      if (hash !== step.result_hash) throw new HttpError(409, 'A evidência gravada não confere.', 'step_evidence_tampered');
    }
    return { investigation: byId.get(id), steps: latest };
  }));
}

const CASH_PLANS_LIMIT = 5;
/**
 * Planos de caixa guardados que estudaram propostas desta solicitação, como foram gravados (hash conferido) e sem recalcular.
 * Vale o que a pessoa enxerga: a solicitação pode não ter empresa definida, e o plano é sempre de uma entidade.
 */
export async function savedCashPlans(token, org, rfq) {
  const studied = encodeURIComponent(JSON.stringify([{ rfq_id: rfq }]));
  const found = await rest(token, `fin_economic_investigation_steps?select=investigation_id,legal_entity_id,executed_at&organization_id=eq.${org}&tool=eq.project_liquidity_position&status=eq.ok&result->data->funding->proposals=cs.${studied}&order=executed_at.desc,seq.desc&limit=${SAVED_LIMIT}`);
  if (!Array.isArray(found)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const entityOf = new Map(found.map((step) => [step.investigation_id, step.legal_entity_id]));
  if (!entityOf.size) return { plans: [], truncated: false };
  const open = await rest(token, `fin_economic_investigations?select=id&organization_id=eq.${org}&id=in.(${[...entityOf.keys()].join(',')})&state=neq.cancelled&limit=${SAVED_LIMIT}`) || [];
  const live = new Set(open.map((row) => row.id)), ids = [...entityOf.keys()].filter((id) => live.has(id));
  if (!ids.length) return { plans: [], truncated: false };
  const shown = ids.slice(0, CASH_PLANS_LIMIT);
  const [evidence, entities] = await Promise.all([readSavedEvidence(token, org, null, shown), rest(token, `fin_legal_entities?select=id,legal_name,short_name&organization_id=eq.${org}&id=in.(${[...new Set(shown.map((id) => entityOf.get(id)))].join(',')})&limit=${CASH_PLANS_LIMIT}`)]);
  const names = new Map((entities || []).map((row) => [row.id, row.short_name || row.legal_name]));
  const plans = evidence.flatMap(({ investigation, steps }) => {
    // Refeito depois sem as propostas, o plano deixa de ser evidência delas.
    const step = steps.find((item) => item.tool === 'project_liquidity_position' && item.status === 'ok');
    const plan = step ? liquidityPlan({ ...step.result.data, as_of: step.as_of, events: step.args.events ?? [] }) : null;
    if (!plan?.funding || ![...plan.funding.proposals, ...plan.funding.refused].some((row) => row.rfq_id === rfq)) return [];
    const entity = entityOf.get(investigation.id);
    return [{ id: investigation.id, title: investigation.title, as_of: step.as_of, saved_at: step.executed_at, legal_entity_id: entity, entity_name: names.get(entity) ?? null, horizon_months: plan.horizon_months,
      received_on: plan.funding.received_on, settles: plan.funding.settles, minimum_cash: plan.minimum_cash, base: plan.base,
      ...(plan.stressed ? { stressed: plan.stressed } : {}),
      // Plano que também estudou a perda de uma instituição: a mesma proposta no lugar dela.
      ...(plan.loss?.proposals ? { loss: { institution: plan.loss.institutions[0].institution, on: plan.loss.on, called: plan.loss.institutions[0].called, outcome: plan.loss.institutions[0].outcome, stressed: plan.loss.institutions[0].stressed ?? null,
        proposals: plan.loss.proposals.filter((row) => row.rfq_id === rfq).map(({ proposal_id, label, outcome, stressed, fees }) => ({ proposal_id, label, outcome, stressed: stressed ?? null, fees_known: fees !== null })) } } : {}),
      proposals: plan.funding.proposals.filter((row) => row.rfq_id === rfq).map(({ proposal_id, label, version, outcome, stressed, fees, checks }) => ({ proposal_id, label, version, outcome, stressed: stressed ?? null, fees_known: fees !== null, checks: checks ?? [] })) }];
  });
  // Conferência dos registros por entidade. Se ela falha, o plano continua legível e a tela diz que não conferiu.
  const byPlan = new Map();
  await Promise.all([...new Set(plans.map((plan) => plan.legal_entity_id))].map(async (entity) => {
    const { changes } = await changesSince(token, org, entity, plans.filter((plan) => plan.legal_entity_id === entity)).catch(() => ({ changes: [] }));
    for (const change of changes) byPlan.set(change.id, change);
  }));
  return { plans: plans.map((plan) => ({ ...plan, changes: byPlan.get(plan.id) ?? null })), truncated: ids.length > CASH_PLANS_LIMIT || found.length === SAVED_LIMIT };
}

export async function handleEconomicScenarios(req, res, { resource, sub, token, session, headers, enforceRateLimit = null, fetchSgs = fetch }) {
  if (resource !== 'economic-scenarios') return false;
  if (!(req.method === 'GET' && [undefined, null, '', 'saved', 'saved-changes', 'operations', 'proposals', 'cash-plans'].includes(sub)) && !(req.method === 'POST' && ['compare', 'combined', 'alternatives'].includes(sub))) throw new HttpError(405, 'Operação de cenários indisponível.', 'method_not_allowed');
  const params = query(req);
  if (sub === 'cash-plans') {
    const { id } = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
    json(res, 200, { ok: true, ...await savedCashPlans(token, id, requireUuid(params.get('rfq_id'), 'rfq_id')) }, headers);
    return true;
  }
  const { org, entity } = await scopeAccess(token, params);
  if (sub === 'saved') {
    json(res, 200, { ok: true, ...(params.has('ids') ? { comparison: await savedComparison(token, org, entity, params.get('ids')) } : await savedList(token, org, entity)) }, headers);
    return true;
  }
  if (sub === 'saved-changes') {
    json(res, 200, { ok: true, ...await changesSince(token, org, entity, (await savedList(token, org, entity)).saved) }, headers);
    return true;
  }
  const asOf = scopeFrom(params);
  if (sub === 'operations') {
    json(res, 200, { ok: true, as_of: asOf, ...await operations(token, org, entity, asOf) }, headers);
    return true;
  }
  if (sub === 'proposals') {
    json(res, 200, { ok: true, as_of: asOf, ...await fundingOptions(token, org, entity, asOf) }, headers);
    return true;
  }
  if (req.method === 'GET') {
    json(res, 200, { ok: true, as_of: asOf, factors: await factors(token, org, entity, asOf) }, headers);
    return true;
  }
  const body = await readBody(req);
  const fields = { combined: ['scenario', 'declared'], alternatives: ['args', 'declared'] }[sub] ?? ['kind', 'args', 'declared'];
  if (Object.keys(body).some((key) => !fields.includes(key))) throw new HttpError(400, 'Confira os campos do cenário.', 'invalid_scenario_request');
  const scope = { organization_id: org, legal_entity_id: entity, as_of: asOf, premises: body.declared ?? {} };
  // Mesmo orçamento das etapas de investigação, uma unidade por motor: as rotas executam os mesmos cálculos.
  const spend = async (units) => {
    for (let i = 0; enforceRateLimit && i < units; i += 1) {
      await enforceRateLimit(req, 'finance-economic-investigation-user', 60, 600000, session.user.id);
      await enforceRateLimit(req, 'finance-economic-investigation-organization', 240, 600000, org);
    }
  };
  if (sub === 'combined') {
    json(res, 200, await combined({ token, scope, input: body.scenario, spend, fetchSgs }), headers);
    return true;
  }
  if (sub === 'alternatives') {
    await spend(1);
    const label = await entityLabel(token, scope);
    const result = await runInvestigationTool({ token, investigation: scope, label, tool: 'compare_debt_alternatives', args: body.args, fetchSgs });
    json(res, 200, {
      ok: true, kind: 'alternatives', entity: label, as_of: asOf, persistence: 'not_persisted', model_used: false,
      status: result.error ? 'not_calculated' : 'calculated', reason: result.error ?? null,
      reason_text: result.error ? result.data?.message && result.error !== 'assumption_not_declared' ? result.data.message : alternativesReasonText(result.error) : null,
      data: result.error ? null : result.data, sources: result.sources ?? []
    }, headers);
    return true;
  }
  if (!isScenarioKind(body.kind)) throw new HttpError(400, 'Tipo de cenário desconhecido.', 'invalid_scenario_kind');
  await spend(1);
  const label = await entityLabel(token, scope);
  const result = await runInvestigationTool({ token, investigation: scope, label, tool: SCENARIO_KINDS[body.kind].tool, args: body.args, fetchSgs });
  json(res, 200, {
    ok: true, kind: body.kind, entity: label, as_of: asOf, persistence: 'not_persisted', model_used: false,
    status: result.error ? 'not_calculated' : 'calculated', reason: result.error ?? null,
    coverage: result.coverage ?? null, coverage_gaps: result.coverage_gaps ?? [], outside: result.outside ?? [], blocks: result.error ? [] : result.blocks ?? [], sources: result.sources ?? [],
    // A aba Liquidez desenha o plano mês a mês a partir do resultado do motor, sem conta no navegador.
    ...(body.kind === 'liquidity' ? { plan: result.error ? null : liquidityPlan(result.data) } : {}),
    // A recusa de uma estrutura diz qual alternativa e o que corrigir nela.
    ...(result.error === 'structure_not_applied' ? { reason_text: result.data.message, structure_reason: result.data.reason } : {})
  }, headers);
  return true;
}
