// Cenários guardados (ARA-51). Um cenário guardado é uma investigação com etapas de cenário já gravadas pelo servidor.
// Puro, sem conta nova: descreve as hipóteses, copia os valores registrados para um quadro, põe quadros lado a lado e
// devolve as hipóteses ao formulário que as calcula de novo.
//
// Regra da comparação: variações só são lidas juntas quando partem da MESMA base registrada (data de corte e valor de
// partida iguais). Quando a base muda, os valores continuam na tela, a linha avisa e nenhuma diferença é calculada.
import { fixedBasis } from './fixed-rate-interest.mjs';
import { COMBINED_ROW_COPY, combinedSummary, combinedTitle, covenantAcross } from './economic-combined-scenario.mjs';
import { SCENARIO_KINDS } from './economic-scenario-kinds.mjs';
import { moneyTyped } from './money-input.mjs';
import { brl } from './economic-impact-copy.mjs';
import { institutionKey } from './line-loss.mjs';
import { SCENARIO_TOOLS } from './saved-scenarios-copy.mjs';
import { displayPeriod } from './display-period.mjs';
import { stressText } from './liquidity-stress.mjs';
import { formFromAlternatives, hypothesisTexts } from './debt-alternatives-copy.mjs';
import { covenantAssumptions, covenantCells, covenantLimit } from './structure-covenant.mjs';

const TOOL_LABEL = Object.freeze({ compare_multifactor_scenarios: 'Juros e inflação', compare_cdi_scenarios: 'Juros (CDI)', compare_ipca_scenarios: 'Inflação (IPCA)', compare_fx_scenarios: 'Câmbio',
  compare_covenant_ebitda: 'EBITDA e covenant', project_liquidity_position: 'Liquidez', compare_refinancing_alternative: 'Condições de crédito', compare_debt_alternatives: 'Estrutura da operação' });
const SINGLE_KIND = Object.freeze({ compare_ipca_scenarios: 'ipca', compare_fx_scenarios: 'fx', compare_covenant_ebitda: 'covenant', project_liquidity_position: 'liquidity', compare_refinancing_alternative: 'refinancing', compare_debt_alternatives: 'alternatives' });
const kindLabel = (kind) => (kind === 'alternatives' ? 'Alternativas de estrutura' : SCENARIO_KINDS[kind]?.label ?? 'Cenário');
const COMBINABLE = new Set(['compare_multifactor_scenarios', 'compare_cdi_scenarios', 'compare_fx_scenarios', 'compare_covenant_ebitda']);

const given = (value) => value !== undefined && value !== null && String(value).trim() !== '';
const comma = (value) => String(value).trim().replace('.', ',');
const asNumber = (value) => Number(String(value).trim().replace(',', '.'));
const signed = (value) => { const n = asNumber(value); const digits = comma(value).replace(/^[-+]/, ''); return n < 0 ? `−${digits}` : `+${digits}`; };
const reais = (value) => brl(typeof value === 'number' ? value.toFixed(2) : value);

/** Hipóteses de uma linha de cenário, em texto de tela. Ausência de mudança também é dita. */
function rowAssumptions(row = {}) {
  const out = [];
  if (given(row.shock_pp)) out.push(asNumber(row.shock_pp) === 0 ? 'CDI sem choque' : `CDI ${signed(row.shock_pp)} p.p.`);
  if (given(row.cdi_pct)) out.push(`CDI a ${comma(row.cdi_pct)}% a.a.`);
  if (given(row.ipca_annual_pct)) out.push(`IPCA de ${comma(row.ipca_annual_pct)}% a.a.`);
  if (given(row.ipca_monthly_pct)) out.push(`IPCA de ${comma(row.ipca_monthly_pct)}% a.m.`);
  if (row.baseline === 'trailing_12m') out.push('IPCA dos últimos 12 meses publicados');
  if (given(row.rate)) out.push(`Dólar a R$ ${comma(row.rate)}`);
  if (given(row.shock_pct)) out.push(asNumber(row.shock_pct) === 0 ? 'Dólar na taxa oficial' : `Dólar ${signed(row.shock_pct)}%`);
  return out;
}
const ebitdaLabel = (shock) => (asNumber(shock) === 0 ? 'EBITDA declarado' : `EBITDA ${signed(shock)}%`);
const SYSTEM = { price: 'Price', sac: 'SAC' };

function refinancingAssumptions(args = {}) {
  const a = args.alternative ?? {};
  return [given(a.monthly_rate_pct) ? `${comma(a.monthly_rate_pct)}% a.m.` : null, given(a.term_months) ? `${a.term_months} ${Number(a.term_months) === 1 ? 'mês' : 'meses'}` : null, SYSTEM[a.system] ?? null,
    given(a.upfront_costs_brl) ? `custos à vista de ${reais(a.upfront_costs_brl)}` : null, given(args.settlement_fee_brl) ? `liquidação antecipada de ${reais(args.settlement_fee_brl)}` : null].filter(Boolean);
}
function liquidityAssumptions(args = {}) {
  const months = args.horizon_months ?? 12;
  // As propostas vêm logo depois do período: o nome sugerido tem limite e não pode cortar o que está em estudo.
  return [`${months} meses`, args.funding ? `${args.funding.proposal_ids.length} ${args.funding.proposal_ids.length === 1 ? 'proposta' : 'propostas'} em estudo` : null,
    args.restructure ? `${args.restructure.alternatives.length === 1 ? 'estrutura' : 'estruturas'} ${args.restructure.alternatives.map((row) => `“${row.label}”`).join(' ou ')}` : null,
    args.line_loss ? `perda de ${args.line_loss.institutions.join(' ou ')} em ${displayPeriod(args.line_loss.month)}` : null,
    given(args.cash_brl) ? `caixa de ${reais(args.cash_brl)}` : 'caixa não declarado', given(args.inflow_monthly_brl) ? `entrada de ${reais(args.inflow_monthly_brl)} por mês` : 'entradas não declaradas',
    given(args.minimum_cash_brl) ? `caixa mínimo de ${reais(args.minimum_cash_brl)}` : null, fixedBasis(args.fixed_rate_basis) ? `juros prefixados em ${fixedBasis(args.fixed_rate_basis).text}` : null,
    args.events?.length ? `${args.events.length} ${args.events.length === 1 ? 'recebimento ou gasto pontual' : 'recebimentos e gastos pontuais'}` : null].filter(Boolean);
}

/** Colunas das propostas de um plano guardado: cada uma sozinha ou, com uma instituição em estudo de perda, no lugar dela. */
function offerViews(data) {
  const [lost] = data?.line_loss?.institutions ?? [];
  return (data?.funding?.proposals ?? []).filter((row) => row.status === 'calculated').flatMap((row) => (lost
    ? row.with_loss?.status === 'calculated' ? [[`l:swap:${institutionKey(lost.institution)}:${row.proposal_id}`, `Sem ${lost.institution}, com ${row.label}`, row.with_loss.position]] : []
    : [[`l:offer:${row.proposal_id}`, `Com ${row.label}`, row.position]]));
}

/**
 * Colunas (uma por alternativa) a partir das chamadas aos motores. Juros, inflação e câmbio com o mesmo nome de cenário
 * formam uma coluna; a variação do EBITDA não leva nome no registro e por isso tem coluna própria.
 * @param {{tool:string,args:object}[]} calls
 */
function columnsOf(calls) {
  const columns = new Map();
  const base = [];
  const add = (key, label, assumptions) => {
    const column = columns.get(key) ?? { key, label, assumptions: [] };
    for (const text of assumptions) if (!column.assumptions.includes(text)) column.assumptions.push(text);
    columns.set(key, column);
  };
  for (const { tool, args, result } of calls) {
    const rows = Array.isArray(args?.scenarios) ? args.scenarios : [];
    if (tool === 'compare_multifactor_scenarios' || tool === 'compare_ipca_scenarios') {
      base.push(...rowAssumptions(rows[0]).filter((text) => text !== 'CDI sem choque'));
      for (const row of rows.slice(1)) add(`n:${row.label}`, row.label, rowAssumptions(row));
    } else if (tool === 'compare_cdi_scenarios' || tool === 'compare_fx_scenarios') {
      for (const row of rows) add(`n:${row.label}`, row.label, rowAssumptions(row));
    } else if (tool === 'compare_covenant_ebitda') {
      base.push(`EBITDA de ${reais(args.ebitda_brl)}`, `denominador de ${reais(args.denominator_brl)}`);
      // Registro novo guarda em que cenário vale cada variação; o antigo só tem a lista, e cada uma ganha coluna própria.
      if (args.scenarios) for (const row of args.scenarios) add(`n:${row.label}`, row.label, Number(row.ebitda_pct) === 0 ? [] : [ebitdaLabel(row.ebitda_pct)]);
      else for (const shock of new Set(args.shocks_pct ?? [])) add(`e:${Number(shock)}`, ebitdaLabel(shock), []);
    } else if (tool === 'project_liquidity_position') {
      add('l:base', 'Taxas atuais', liquidityAssumptions(args));
      if (stressText(args)) add('l:shock', stressText(args), liquidityAssumptions(args));
      for (const name of args.line_loss?.institutions ?? []) add(`l:loss:${institutionKey(name)}`, `Sem ${name}`, liquidityAssumptions(args));
      for (const row of args.restructure?.alternatives ?? []) add(`l:structure:${row.label}`, `Com ${row.label}`, [...hypothesisTexts(row), ...liquidityAssumptions(args)]);
      // O nome da proposta só está no resultado; a lista, que não o lê, fica com o período e a quantidade em estudo.
      for (const [key, label] of offerViews(result?.data)) add(key, label, liquidityAssumptions(args));
    } else if (tool === 'compare_refinancing_alternative') {
      const c = args.current ?? {};
      base.push(`saldo de ${reais(c.balance_brl)}, ${comma(c.monthly_rate_pct)}% a.m., ${c.remaining_months} meses, ${SYSTEM[c.system] ?? 'sistema não informado'}`);
      add('r:alt', 'Alternativa informada', refinancingAssumptions(args));
    } else if (tool === 'compare_debt_alternatives') {
      if (given(args.cdi_pct)) base.push(`CDI a ${comma(args.cdi_pct)}% a.a.`);
      if (given(args.ipca_pct)) base.push(`IPCA de ${comma(args.ipca_pct)}% em 12 meses`);
      if (fixedBasis(args.fixed_rate_basis)) base.push(`juros em ${fixedBasis(args.fixed_rate_basis).text}`);
      if (given(args.discount_rate_pct_year)) base.push(`desconto de ${comma(args.discount_rate_pct_year)}% a.a.`);
      if (args.covenant) base.push(`covenant “${args.covenant.covenant_title}”: ${covenantAssumptions(args.covenant).join(', ')}`);
      for (const row of args.alternatives ?? []) add(`d:${row.label}`, row.label, hypothesisTexts(row));
    }
  }
  // Nome igual à própria hipótese não se repete na tela.
  return { columns: [...columns.values()].map((column) => (column.assumptions.length === 1 && column.assumptions[0].replace('−', '-') === column.label.replace('−', '-') ? { ...column, assumptions: [] } : column)), base };
}

/** Nome sugerido ao guardar: as hipóteses, não o tipo do formulário. */
export function suggestedTitle(kind, calls) {
  const { columns } = columnsOf(calls);
  const texts = columns.map((column) => (column.assumptions.length ? column.assumptions.filter((text) => text !== 'CDI sem choque' && text !== 'Dólar na taxa oficial').join(', ') : column.label)).filter(Boolean);
  // Num plano de caixa as hipóteses são do plano inteiro: o estresse, que é só de uma coluna, entra logo depois do período.
  const plan = calls.length === 1 && calls[0].tool === 'project_liquidity_position' ? calls[0].args : null;
  if (plan) { const [period, ...rest] = liquidityAssumptions(plan); texts.splice(0, texts.length, [period, stressText(plan), ...rest].filter(Boolean).join(', ')); }
  const title = [...new Set(texts)].join(' ou ') || kindLabel(kind);
  return title.length <= 120 ? title : `${title.slice(0, 117).trimEnd()}…`;
}

const usable = (step) => step.status === 'ok' && step.result?.data && !step.result.data.omitted;
/** Última etapa de cada motor: uma investigação pode ter sido refeita com outros valores. */
export function latestScenarioSteps(steps) {
  const latest = new Map();
  for (const step of [...steps].sort((a, b) => a.seq - b.seq)) if (SCENARIO_TOOLS.includes(step.tool)) latest.set(step.tool, step);
  return SCENARIO_TOOLS.filter((tool) => latest.has(tool)).map((tool) => latest.get(tool));
}

function kindOf(tools) {
  if (tools.length === 1 && SINGLE_KIND[tools[0]]) return SINGLE_KIND[tools[0]];
  return tools.length && tools.every((tool) => COMBINABLE.has(tool)) && !(tools.includes('compare_multifactor_scenarios') && tools.includes('compare_cdi_scenarios')) ? 'combined' : null;
}

const flat = (value, prefix = '') => Object.entries(value ?? {}).flatMap(([key, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? flat(v, `${prefix}${key}.`) : [[`${prefix}${key}`, v]]));
const typed = (value) => (Array.isArray(value) ? value.map(comma).join('; ') : typeof value === 'number' ? comma(value) : String(value));
/** Campo em reais volta com separador de milhar; os outros, como foram escritos. */
const field = (key, value) => (/_brl$/.test(key) ? moneyTyped(value) : typed(value));

/**
 * Hipóteses de volta aos campos do formulário (nome do campo → texto). null quando o formulário não representa o registro.
 * @returns {{kind:string, values:Record<string,string>, note:string|null}|null}
 */
export function formFrom(steps) {
  const kind = kindOf(steps.map((step) => step.tool));
  if (!kind) return null;
  if (kind === 'alternatives') return { kind, values: formFromAlternatives(steps[0].args), note: null };
  if (kind !== 'combined') {
    // Guardado a partir do cenário combinado, o covenant leva os nomes dos cenários e o período, que o formulário dele não tem.
    const { scenarios: _named, denominator_months: _months, ...declared } = steps[0].args ?? {};
    const args = steps[0].tool === 'compare_covenant_ebitda' ? { ...declared, shocks_pct: (declared.shocks_pct ?? []).filter((shock) => asNumber(shock) !== 0) } : steps[0].args;
    if (args?.scenarios?.some((row) => row.baseline)) return null;
    const listed = (rows, name) => rows.flatMap((row, i) => Object.entries(row).map(([key, v]) => [`${name}.${i}.${key}`, v]));
    const { events, line_loss: loss, restructure: shape, ...single } = args ?? {};
    // O nome da instituição volta como foi escrito: vírgula e ponto fazem parte dele.
    const lost = loss ? [['line_loss.month', loss.month], ...loss.institutions.map((name, i) => [`line_loss.institutions.${i}`, name])] : [];
    // As estruturas voltam como argumentos: quem as edita é a aba Alternativas.
    if (shape) return { kind, values: { ...Object.fromEntries([...flat(single), ...listed(events ?? [], 'events')].filter(([, v]) => given(v)).map(([key, v]) => [key, field(key, v)])),
      'restructure.facility_id': shape.facility_id, ...Object.fromEntries(listed(shape.alternatives, 'restructure.alternatives').map(([key, v]) => [key, String(v)])) }, note: null };
    const pairs = args?.scenarios ? listed(args.scenarios, 'rows') : [...flat(single), ...listed(events ?? [], 'events'), ...lost];
    return { kind, values: Object.fromEntries(pairs.filter(([, v]) => given(v)).map(([key, v]) => [key, field(key, v)])), note: null };
  }
  const values = {};
  const alternatives = new Map();
  const put = (row, keys) => {
    const target = alternatives.get(row.label) ?? { label: row.label };
    for (const key of keys) if (given(row[key])) target[key] = typed(row[key]);
    alternatives.set(row.label, target);
  };
  let shocks = [];
  for (const { tool, args } of steps) {
    if (tool === 'compare_multifactor_scenarios') {
      const [base, ...rows] = args.scenarios;
      // O formulário combinado parte sempre das taxas publicadas: uma base com choque próprio não cabe nele.
      if (given(base.cdi_pct) || given(base.shock_pp) && asNumber(base.shock_pp) !== 0 || args.scenarios.some((row) => given(row.ipca_monthly_pct))) return null;
      if (given(base.ipca_annual_pct)) values['base.ipca_annual_pct'] = typed(base.ipca_annual_pct);
      for (const row of rows) put(asNumber(row.shock_pp ?? 'x') === 0 ? { ...row, shock_pp: undefined } : row, ['shock_pp', 'cdi_pct', 'ipca_annual_pct']);
    } else if (tool === 'compare_cdi_scenarios') {
      for (const row of args.scenarios) put(row, ['shock_pp', 'cdi_pct']);
    } else if (tool === 'compare_fx_scenarios') {
      for (const row of args.scenarios) put(asNumber(row.shock_pct ?? 'x') === 0 ? { ...row, shock_pct: undefined } : row, ['rate', 'shock_pct']);
    } else {
      for (const key of ['covenant_title', 'form', 'ebitda_brl', 'denominator_brl', 'denominator_months']) if (given(args[key])) values[`covenant.${key}`] = field(key, args[key]);
      if (args.scenarios) for (const row of args.scenarios) put(asNumber(row.ebitda_pct) === 0 ? { label: row.label } : row, ['ebitda_pct']);
      else shocks = [...new Set(args.shocks_pct ?? [])].filter((shock) => asNumber(shock) !== 0);
    }
  }
  const rows = [...alternatives.values()];
  const mixed = rows.length > 0 && shocks.length > 0;
  shocks.forEach((shock, i) => { (rows[i] ??= { label: ebitdaLabel(shock).replace('−', '-') }).ebitda_pct = typed(shock); });
  if (!rows.length || rows.length > 3) return null;
  rows.forEach((row, i) => { for (const [key, v] of Object.entries(row)) values[`alternatives.${i}.${key}`] = v; });
  return { kind, values, note: mixed ? 'O registro não guarda em qual alternativa estava cada variação do EBITDA. Confira antes de calcular.' : null };
}

/** Resumo para a lista: sem ler o resultado, só as hipóteses e a situação de cada cálculo. */
export function describeSaved(investigation, allSteps) {
  const steps = latestScenarioSteps(allSteps);
  const kind = kindOf(steps.map((step) => step.tool));
  const { columns, base } = columnsOf(steps);
  return {
    id: investigation.id, title: investigation.title, state: investigation.state, version: investigation.version, as_of: investigation.as_of,
    saved_at: steps.map((step) => step.executed_at).filter(Boolean).sort().at(-1) ?? investigation.updated_at ?? null,
    kind, kind_label: kind ? kindLabel(kind) : 'Mais de um tipo de cálculo', tools: steps.filter((step) => step.status === 'ok').map((step) => step.tool),
    columns, base_assumptions: base, not_calculated: steps.filter((step) => step.status !== 'ok').map((step) => TOOL_LABEL[step.tool]),
    // A operação de um estudo de alternativas: é ela, e não a ferramenta, que diz a qual indicador o estudo responde.
    studied: steps.filter((step) => step.status === 'ok' && step.tool === 'compare_debt_alternatives' && step.args?.facility_id).map((step) => String(step.args.facility_id).toLowerCase()),
    comparable: steps.some((step) => step.status === 'ok'), form: formFrom(steps)
  };
}

const STRUCTURE_ROWS = Object.freeze([['structure_next_12', 'next_12_months_brl'], ['structure_interest', 'interest_and_cost_brl'], ['structure_outlay', 'outlay_brl'], ['structure_present', 'present_value_brl']]);
const moneyCell = (value) => ({ kind: 'money', value: value ?? null });

/** Linhas registradas de um cenário guardado: base, valor de cada coluna e a identidade da base. */
function boardRows(steps, asOf) {
  const rows = [];
  const push = (row, identity) => rows.push({ ...row, base_key: JSON.stringify([asOf, ...identity]) });
  const keyed = (keys, cells) => Object.fromEntries(keys.map((key, i) => [key, cells[i]]).filter(([, cell]) => cell !== undefined));
  for (const step of steps) {
    if (!usable(step)) continue;
    const { data } = step.result;
    if (step.tool === 'compare_multifactor_scenarios' || step.tool === 'compare_fx_scenarios' || step.tool === 'compare_covenant_ebitda') {
      const named = step.args.scenarios;
      const shocks = step.tool !== 'compare_covenant_ebitda' ? null : [0, ...(named ?? data.scenarios ?? []).map((row) => Number(named ? row.ebitda_pct : row.shock_pct))];
      const keys = shocks ? shocks.slice(1).map((shock, i) => (named ? `n:${named[i].label}` : `e:${shock}`)) : (step.args.scenarios ?? []).slice(step.tool === 'compare_multifactor_scenarios' ? 1 : 0).map((row) => `n:${row.label}`);
      const source = { compare_multifactor_scenarios: 'rates', compare_fx_scenarios: 'fx', compare_covenant_ebitda: 'ebitda' }[step.tool];
      if (source === 'rates' && !Array.isArray(data.channel_values)) continue;
      for (const { cells: [base, ...cells], ...row } of combinedSummary({ labels: [], ebitda_shocks: shocks }, { [source]: data }).rows) {
        // A soma de juros e inflação não tem valor de partida próprio: a base dela são os dois serviços e a janela de meses.
        const identity = row.id === 'service_sum' ? [data.channel_values[0].cdi_service, data.channel_values[0].ipca_service, row.months]
          : row.id === 'covenant' ? [row.title, row.operator, row.threshold, data.premises?.ebitda, data.premises?.denominator]
            // Sem taxa oficial, a conversão parte só do que está registrado em dólar.
            : base.kind === 'unread' ? ['unread', ...(data.operations ?? []).map((o) => [o.operation, o.outstanding_usd, o.horizon_principal_usd])] : [base.value];
        push({ ...row, base, cells: keyed(keys, cells) }, identity);
      }
    } else if (step.tool === 'compare_cdi_scenarios') {
      const context = data.evidence?.reference?.context;
      if (!context) continue;
      push({ id: 'service_cdi', unit: 'brl', base: { kind: 'base', value: context.baseline_installments },
        cells: Object.fromEntries(data.evidence.alternatives.map((row) => [`n:${row.label}`, { kind: 'delta', value: row.incremental_installments_brl ?? null }])) }, [context.baseline_installments]);
    } else if (step.tool === 'compare_ipca_scenarios') {
      // Este motor registra os valores já em texto: aqui eles são só mostrados.
      const [base, ...others] = data.scenarios ?? [];
      if (base) push({ id: 'service_ipca', unit: 'text', base: { kind: 'text', value: base.service }, cells: Object.fromEntries(others.map((row) => [`n:${row.scenario}`, { kind: 'text', value: row.delta }])) }, ['text', base.service]);
    } else if (step.tool === 'project_liquidity_position') {
      if (!Array.isArray(data.months)) continue;
      const identity = [data.horizon_months, data.known_total];
      const views = [['l:base', data.position], ...(data.scenario ? [['l:shock', data.scenario.position]] : []),
        ...(data.line_loss?.institutions ?? []).filter((row) => row.status === 'calculated').map((row) => [`l:loss:${institutionKey(row.institution)}`, row.position]),
        ...(data.structure?.alternatives ?? []).map((row) => [`l:structure:${row.label}`, row.position]), ...offerViews(data).map(([key, , position]) => [key, position])];
      const cells = (pick) => Object.fromEntries(views.map(([key, position]) => [key, pick(position)]));
      push({ id: 'liquidity_due', unit: 'brl', base: moneyCell(data.known_total), cells: {} }, identity);
      push({ id: 'liquidity_lowest', unit: 'brl', base: null, cells: cells((p) => ({ ...moneyCell(p?.lowest?.balance), month: p?.lowest?.month ?? null })) }, identity);
      push({ id: 'liquidity_closing', unit: 'brl', base: null, cells: cells((p) => moneyCell(p?.closing)) }, identity);
    } else if (step.tool === 'compare_refinancing_alternative') {
      const identity = [step.args.current, data.keeping_payments];
      push({ id: 'refi_payments', unit: 'text', base: { kind: 'text', value: data.keeping_payments }, cells: { 'r:alt': { kind: 'text', value: data.replacement_payments_and_upfront } } }, identity);
      push({ id: 'refi_difference', unit: 'text', base: null, cells: { 'r:alt': { kind: 'text', value: `${data.nominal_difference} ${data.substituting_pays_less ? 'a menos' : 'a mais'}` } } }, identity);
    } else if (step.tool === 'compare_debt_alternatives') {
      if (!data.current || !Array.isArray(data.alternatives)) continue;
      // Mesma operação, mesmo saldo e mesmas taxas: só assim duas alternativas guardadas partem do mesmo lugar.
      const identity = [data.operation.facility_id, data.current.outstanding_brl, data.current.term_months, data.current.system, data.annual_di_pct ?? null, data.annual_ipca_pct ?? null, data.fixed_basis ?? null, data.discount_pct_year ?? null];
      for (const [id, key] of STRUCTURE_ROWS) {
        if (data.current[key] === null || data.current[key] === undefined) continue;
        push({ id, unit: 'brl', title: data.operation.name, base: moneyCell(data.current[key]),
          cells: Object.fromEntries(data.alternatives.map((row) => [`d:${row.label}`, moneyCell(row[key])])) }, identity);
      }
      if (!data.covenant?.ok) continue;
      const [today, ...rest] = covenantCells(data.covenant), { declared, bases } = data.covenant;
      for (const [i, id] of ['structure_covenant', 'structure_covenant_stress'].slice(0, bases.length).entries()) push({ id, unit: 'text', title: covenantLimit(data.covenant), base: { kind: 'text', value: today.cases[i] },
        cells: Object.fromEntries(rest.map((row) => [`d:${row.label}`, { kind: 'text', value: row.cases[i] }])) }, [...identity, declared, bases[i].ebitda]);
    }
  }
  const [ebitda, fx, rates] = ['compare_covenant_ebitda', 'compare_fx_scenarios', 'compare_multifactor_scenarios'].map((tool) => {
    const step = steps.find((item) => item.tool === tool && usable(item));
    return step ? { args: step.args, data: step.result.data } : null;
  });
  const all = covenantAcross({ ebitda, fx, rates });
  if (all?.row) {
    const { cells: [base, ...cells], ...row } = all.row;
    push({ ...row, base, cells: keyed(all.labels.map((label) => `n:${label}`), cells) }, [row.title, row.operator, row.threshold, ebitda.data.premises?.ebitda, ebitda.data.premises?.denominator, row.denominator_kind, row.window?.months ?? null]);
  }
  return rows;
}

const ROWS = Object.freeze({
  ...COMBINED_ROW_COPY,
  liquidity_due: { label: 'Vencimentos conhecidos no período', nature: 'Principal e juros das dívidas registradas' },
  liquidity_lowest: { label: 'Menor saldo do período', nature: 'Com o caixa e as entradas que você declarou' },
  liquidity_closing: { label: 'Saldo no fim do período', nature: 'Com o caixa e as entradas que você declarou' },
  refi_payments: { label: 'Total a pagar', nature: 'Base: manter a operação. Alternativa: substituir, com custos à vista' },
  refi_difference: { label: 'Diferença nominal ao substituir', nature: 'Condições informadas por você; não é oferta nem recomendação' },
  structure_next_12: { label: 'Caixa em 12 meses', nature: 'Pagamentos e o caixa de agora' },
  structure_interest: { label: 'Juros e custo até o fim', nature: 'Soma nominal; no IPCA, com a correção' },
  structure_outlay: { label: 'Total a pagar até o fim', nature: 'Principal, juros e o caixa de agora' },
  structure_present: { label: 'Valor presente', nature: 'Com a taxa de desconto que você informou' },
  structure_covenant: { label: 'Índice do covenant', nature: 'Com o EBITDA e o valor que você informou; não confirma conformidade' },
  structure_covenant_stress: { label: 'Índice do covenant, EBITDA menor', nature: 'Com a queda do EBITDA que você informou; não confirma conformidade' }
});

/**
 * Quadros lado a lado. Cada linha diz se os cenários partem da mesma base; nenhuma diferença entre eles é calculada aqui.
 * @param {{investigation:object, steps:object[]}[]} saved na ordem escolhida pela pessoa
 */
export function compareSaved(saved) {
  const boards = saved.map(({ investigation, steps }) => {
    const latest = latestScenarioSteps(steps);
    return { ...describeSaved(investigation, steps), rows: boardRows(latest, investigation.as_of) };
  });
  const ids = Object.keys(ROWS).filter((id) => boards.some((board) => board.rows.some((row) => row.id === id)));
  // Covenant e operação têm nome próprio: registros diferentes ficam em linhas diferentes.
  const byStructure = (id) => id.startsWith('structure_');
  const titlesOf = (id) => (id.startsWith('covenant') || byStructure(id) ? [...new Set(boards.flatMap((board) => board.rows.filter((row) => row.id === id).map((row) => row.title ?? '')))] : [null]);
  const rows = ids.flatMap((id) => titlesOf(id).map((title) => {
    const found = boards.map((board) => board.rows.find((row) => row.id === id && (title === null || (row.title ?? '') === title)) ?? null);
    const present = found.filter(Boolean);
    const unread = present.filter((row) => row.base?.kind === 'unread');
    const cutoffs = new Set(boards.filter((_, i) => found[i]).map((board) => board.as_of));
    const same = new Set(present.map((row) => row.base_key)).size === 1;
    const [first] = present;
    return {
      id, label: title && !byStructure(id) ? combinedTitle(id, title) : ROWS[id].label, nature: title && byStructure(id) ? `${title}. ${ROWS[id].nature}` : ROWS[id].nature, months: first.months ?? null, threshold: first.threshold ?? null, operator: first.operator ?? null,
      base_status: present.length === 1 ? 'single' : same ? 'same' : cutoffs.size > 1 ? 'different_cutoff' : unread.length && unread.length < present.length ? 'rate_unread' : 'different_records',
      bases: found.map((row) => row?.base ?? null), cells: found.map((row, i) => boards[i].columns.map((column) => row?.cells[column.key] ?? null))
    };
  }));
  return { scenarios: boards.map(({ rows: _rows, form: _form, ...board }) => board), rows };
}
