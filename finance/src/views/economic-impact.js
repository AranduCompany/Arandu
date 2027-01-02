// Impacto econômico da dívida (ARA-44, Onda 1): estimativa do efeito de um choque
// no CDI sobre o serviço da dívida DI. Consome somente a API já existente
// (POST economic-twin/di-impact), que não grava nada. Premissas declaradas pela
// empresa são enviadas como premissas; nada aqui é valor contratual ou ação.

import { recordPage, recordAttrs } from '../../../lib/finance/record-links.mjs';
import { el, icon, formatDate, formatDateTime, cutoffHint, cutoffToday, todayIso, textSpan } from '../core.js';
import { card, button, toast, linkButton, field, fieldsBlocked, emptyState, errorState, loading, onSubmit, mutedText, tabs } from '../ui.js';
import { economicEntitySelect, entitiesGate, loadEntities, entityName } from './entities.js';
import { keepReturnPoint } from './return-point.js';
import { missionPanel } from './economic-missions.js';
import { scenarioJourneyPanel } from './economic-scenario-journey.js';
import { scenarioFactorsPanel } from './economic-scenarios.js';
import { lazyPanel } from './shared/lazy.js';
import { outsideOperations } from './scenario-outside.js';
import { canPropose } from '../../../lib/finance/mission-state.mjs';
import {
  IMPACT_BOUNDARY, CALCULATION_COPY, PREMISE_MAX_MONTHS, PREMISE_START_HINT, PREMISE_SYSTEMS, baselineReasonText, covenantReasonText, noCdiNotice, nothingInCdi,
  premiseFromForm, shockFromForm, shockListFromForm, windowFromForm, holidaysText, brl, ratePercent, coveragePercent, ppText, mergeHolidays,
  replayLayers, replayBanner, replayShockField
} from '../../../lib/finance/economic-impact-copy.mjs';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { dataStep } from '../../../lib/finance/resolution-queue.mjs';
import { missingText } from '../../../lib/finance/economic-twin-copy.mjs';
import { cdiOutside, exposureOutsideText, outsideSteps } from '../../../lib/finance/scenario-outside.mjs';
import { covenantShockStep } from '../../../lib/finance/covenant-shock-step.mjs';
import { baselineGapText, cdiSource } from '../../../lib/finance/economic-scenario-journey.mjs';
import { isScenarioKind } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { nationalBankHolidaysBetween } from '../../../lib/finance/brazil-bank-holidays.mjs';
import { monitorCalendarGap, monitorCalendarText, monitorHolidays } from '../../../lib/finance/di-monitor-calendar.mjs';
import { moneyInput } from '../../../lib/finance/money-input.mjs';
import { operationalError } from './shared/operational.js';

const DEFAULT_SHOCK = '1';
const DEFAULT_WINDOW = 21;

function input(attrs) { return el('input', { class: 'input', ...attrs }); }

function definitions(rows) {
  return el('dl', { class: 'impact-defs' }, rows.flatMap(([label, value]) => [
    el('dt', { text: label }),
    el('dd', { text: value })
  ]));
}

function table(headers, rows, label) {
  // Coluna de valores em reais alinha à direita, cabeçalho junto, para comparar grandezas de relance.
  const money = headers.map((_, column) => rows.some((cells) => /^[-+−]?\s?R\$/.test(String(cells[column]?.[0] ?? ''))));
  return el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': label }, [
    el('thead', {}, el('tr', {}, headers.map((text, column) => el('th', { scope: 'col', class: money[column] ? 'num' : '' }, text)))),
    el('tbody', {}, rows.map((cells) => el('tr', {}, cells.map(([text, attrs], column) => el('td', { ...(attrs || {}), class: money[column] ? 'num' : '' }, text)))))
  ]));
}

function callout(tone, text) {
  return el('p', { class: `callout callout-${tone} compact` }, [icon('info', { size: 14 }), textSpan(text)]);
}

export async function economicImpact(ctx) {
  const entities = await loadEntities(ctx);
  ctx.header({
    title: 'Impacto econômico da dívida',
    subtitle: 'Quanto juros, inflação, câmbio e outras hipóteses mudariam a dívida. Estimativa sob premissas declaradas, com a data de coleta de cada dado.',
    actions: [linkButton('Aprofundar com IA', `/finance/economic-center.html?pergunta=${encodeURIComponent('Compare cenários de CDI para os próximos 12 meses e identifique os contratos mais sensíveis.')}`, { iconName: 'sparkles' })]
  });
  const root = el('div', { class: 'stack economic-impact' });
  const results = el('div', { class: 'stack', 'aria-live': 'polite' });
  // Premissas valem para um recorte (entidade e data). Ao trocar o recorte, elas são descartadas.
  let premises = {};
  let premisesKey = null;
  // Recorte da última leitura calculada: a missão propõe exatamente este recorte (o servidor recalcula).
  let lastScope = null;
  const journey = scenarioJourneyPanel(ctx, { entityLabel: (id) => entityName(entities, id), canWrite: () => canPropose(ctx.viewer?.role) });
  const missions = missionPanel(ctx, { scope: () => lastScope, entityLabel: (id) => entityName(entities, id), canAdmin: () => Boolean(entities?.canAdmin), withQueue: false });

  if (!entities.available || !entities.rows.length) {
    root.append(entitiesGate(ctx, entities, { text: 'Os cenários são calculados sobre a dívida de uma empresa.' }));
    return root;
  }

  const entitySelect = economicEntitySelect(entities);
  const asOf = input({ type: 'date', name: 'as_of', max: cutoffToday(), value: cutoffToday(), required: true });
  const shock = input({ type: 'text', name: 'shock_pp', inputmode: 'decimal', value: DEFAULT_SHOCK, placeholder: 'Ex.: 1 ou 0,5' });
  const windowDays = input({ type: 'number', name: 'window_business_days', min: '5', max: '252', step: '1', value: String(DEFAULT_WINDOW) });
  const holidays = input({ type: 'text', name: 'holidays', value: 'nenhum', placeholder: 'nenhum, ou DD/MM/AAAA separadas por vírgula' });
  const message = el('p', { id: 'impact-message', class: 'field-error', role: 'alert', hidden: true });
  // Declaração explícita: preenche o campo com os feriados bancários nacionais do último ano até o corte (janela de
  // até 252 dias úteis). Nada é presumido: o texto fica visível e editável antes de calcular.
  const nationalHolidaysButton = button('Usar feriados bancários nacionais', { variant: 'ghost', size: 'sm', type: 'button', iconName: 'calendar' });
  nationalHolidaysButton.addEventListener('click', () => {
    const cut = asOf.value || cutoffToday();
    const from = new Date(Date.parse(`${cut}T00:00:00Z`) - 400 * 86400000).toISOString().slice(0, 10);
    holidays.value = mergeHolidays(holidays.value, nationalBankHolidaysBetween(from, cut));
    holidays.focus();
  });
  const submit = button('Calcular impacto', { variant: 'primary', type: 'submit', iconName: 'arrowRight' });

  // O recorte vale para todas as análises da página: entidade, corte, janela e feriados são declarados uma vez só.
  const scopeBar = el('section', { class: 'card scenario-scope', 'aria-label': 'Recorte da análise' }, [
    field({ label: 'Entidade', control: entitySelect, required: true }),
    field({ label: 'Data de corte', control: asOf, required: true, hint: cutoffHint('Até hoje. Usa só o que se sabia nesta data.') }),
    field({ label: 'Janela de referência (dias úteis)', control: windowDays, hint: 'De 5 a 252 dias úteis.' }),
    el('div', { class: 'scenario-holidays' }, [field({ label: 'Feriados da janela', control: holidays, hint: 'Feriado não declarado não é presumido.' }), nationalHolidaysButton])
  ]);
  const form = el('form', { class: 'scenario-form', novalidate: 'novalidate' }, [
    field({ label: 'Choque no CDI (p.p.)', control: shock, hint: 'Somado ao CDI observado. Até 4 casas decimais.' }),
    el('div', { class: 'form-actions' }, [submit]), message
  ]);

  // Replay histórico (historical-cdi-replay-v1): um evento que aconteceu, aplicado à dívida de hoje só por ação da
  // pessoa. A API consulta a série oficial e não grava nada; aplicar preenche o choque declarado e usa o mesmo cálculo.
  let replayed = null;
  const episodeSelect = el('select', { class: 'input', name: 'replay_episode', 'aria-label': 'Episódio histórico do CDI' }, [el('option', { value: '', text: 'Carregando episódios…' })]);
  const replayOut = el('div', { class: 'stack', 'aria-live': 'polite' });
  const replayButton = button('Ver o evento histórico', { type: 'button', iconName: 'search' });
  const replayBody = [el('div', { class: 'impact-form-grid' }, [field({ label: 'Episódio', control: episodeSelect, hint: 'Datas escolhidas; as taxas vêm da série oficial a cada consulta.' })]),
    el('div', { class: 'form-actions' }, [replayButton]), replayOut];
  const loadEpisodes = () => ctx.api(`economic-twin/di-replay?${new URLSearchParams({ organization_id: ctx.organization.id })}`).then((catalog) => {
    episodeSelect.replaceChildren(...(catalog.episodes || []).map((episode) => el('option', { value: episode.key, text: episode.title })));
  }).catch(() => { episodeSelect.replaceChildren(el('option', { value: '', text: 'Episódios indisponíveis' })); replayButton.disabled = true; });
  replayButton.addEventListener('click', async () => {
    if (!episodeSelect.value) return;
    replayButton.disabled = true;
    replayOut.replaceChildren(loading('Consultando a série oficial do CDI nas duas datas…'));
    try {
      const { event } = await ctx.api(`economic-twin/di-replay?${new URLSearchParams({ organization_id: ctx.organization.id, episode: episodeSelect.value })}`);
      const apply = button(`Aplicar ${ppText(event.shock_pp)} p.p. à dívida de hoje e calcular`, { variant: 'primary', type: 'button', iconName: 'arrowRight' });
      apply.addEventListener('click', () => {
        shock.value = replayShockField(event);
        journey.onShock(shock.value);
        replayed = event;
        workbench.select('juros');
        calculate();
      });
      replayOut.replaceChildren(definitions(replayLayers(event)), el('div', { class: 'form-actions' }, [apply]));
    } catch (error) {
      replayOut.replaceChildren(errorState({ title: 'Evento histórico indisponível', error, onRetry: () => replayButton.click() }));
    } finally { replayButton.disabled = false; }
  });

  function readBase() {
    const shockValue = shockFromForm(shock.value);
    const windowValue = windowFromForm(windowDays.value);
    const holidayValue = holidaysText(holidays.value);
    const errors = [!asOf.value ? 'Data de corte: informe a data.' : null, shockValue.ok ? null : shockValue.error,
      windowValue.ok ? null : windowValue.error, holidayValue.ok ? null : holidayValue.error].filter(Boolean);
    if (errors.length) return { ok: false, errors };
    return { ok: true, entity: entitySelect.value, asOf: asOf.value, shock: shockValue.value, window: windowValue.value, holidays: holidayValue.value };
  }

  let calculation = 0;
  async function calculate() {
    const sequence = ++calculation;
    const base = readBase();
    if (!base.ok) {
      message.textContent = base.errors.join(' ');
      message.hidden = false;
      return;
    }
    message.hidden = true;
    const key = `${base.entity}|${base.asOf}`;
    if (key !== premisesKey) { premises = {}; premisesKey = key; }
    results.replaceChildren(loading('Calculando o impacto com a data de corte escolhida…'));
    const query = new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: base.entity, as_of: base.asOf });
    const body = {
      shock_pp: base.shock,
      window_business_days: base.window,
      holidays: base.holidays,
      ...(Object.keys(premises).length ? { premises } : {})
    };
    try {
      const result = await ctx.send(`economic-twin/di-impact?${query}`, body);
      if (sequence !== calculation) return;
      lastScope = { entity: base.entity, asOf: base.asOf, body };
      // O aviso do replay só vale para o choque que ele declarou; outro choque digitado desfaz o vínculo.
      const fromReplay = replayed && shockFromForm(replayShockField(replayed)).value === base.shock ? replayed : null;
      results.replaceChildren(...(fromReplay ? [el('p', { class: 'callout callout-attention compact', 'data-replay': fromReplay.episode.key }, [icon('info', { size: 14 }), textSpan(replayBanner(fromReplay))])] : []), ...render(result));
      missions.onReading(result);
      journey.onReading(result, { entity: base.entity, asOf: base.asOf, body, replay: fromReplay?.episode ?? null });
      missions.onEntity(base.entity);
    } catch (error) {
      if (sequence !== calculation) return;
      results.replaceChildren(error.status === 404
        ? emptyState({ title: 'Entidade indisponível', iconName: 'layers', text: 'Esta entidade não está disponível para a sua conta.' })
        : errorState({ title: 'Não foi possível calcular o impacto', error, onRetry: calculate }));
    }
  }

  onSubmit(form, (event) => { event.preventDefault(); return calculate(); });

  // ───────── Comparar choques (ARA-58) ─────────
  // Até três choques com o mesmo recorte, janela, feriados e premissas. Cada linha é uma leitura completa do servidor,
  // em sequência; nada é interpolado, somado entre linhas ou guardado. Sem cálculo, a linha diz por quê, sem número.
  const compareShocks = input({ type: 'text', name: 'compare_shocks', value: '-1; 1; 2', placeholder: 'Ex.: -2; 1; 2' });
  const compareMessage = el('p', { class: 'field-error', role: 'alert', hidden: true });
  const compareOut = el('div', { class: 'stack', 'aria-live': 'polite' });
  const compareForm = el('form', { class: 'impact-form', novalidate: 'novalidate' }, [
    el('div', { class: 'impact-form-grid' }, [field({ label: 'Choques a comparar (p.p.)', control: compareShocks, hint: 'Até três, separados por ponto e vírgula. A vírgula é a casa decimal.', className: 'impact-wide' })]),
    compareMessage,
    el('div', { class: 'form-actions' }, [button('Comparar choques', { type: 'submit', iconName: 'arrowRight' })])
  ]);
  let comparison = 0;
  async function compare() {
    const sequence = ++comparison;
    const base = readBase();
    const list = shockListFromForm(compareShocks.value);
    const errors = [...(base.ok ? [] : base.errors.filter((text) => !text.startsWith('Choque'))), ...(list.ok ? [] : [list.error])];
    if (errors.length) { compareMessage.textContent = errors.join(' '); compareMessage.hidden = false; return; }
    compareMessage.hidden = true;
    const key = `${base.entity}|${base.asOf}`;
    const declared = key === premisesKey && Object.keys(premises).length ? { premises } : {};
    const query = new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: base.entity, as_of: base.asOf });
    const rows = [];
    for (const value of list.values) {
      compareOut.replaceChildren(loading(`Calculando o choque de ${value.replace('.', ',')} p.p. (${rows.length + 1} de ${list.values.length})…`));
      try {
        rows.push({ value, result: await ctx.send(`economic-twin/di-impact?${query}`, { shock_pp: value, window_business_days: base.window, holidays: base.holidays, ...declared }) });
      } catch (error) { rows.push({ value, error }); }
      if (sequence !== comparison) return;
    }
    compareOut.replaceChildren(comparisonTable(rows, base, Boolean(declared.premises)));
    // Guardar usa o motor de cenários de CDI, com os choques que calcularam (de dois a quatro).
    const done = rows.filter((row) => row.result?.calculation?.status === 'calculated').map(({ value }) => ({ label: `CDI ${value.startsWith('-') ? '' : '+'}${value.replace('.', ',')} p.p.`, shock_pp: value }));
    if (done.length >= 2 && canPropose(ctx.viewer?.role)) compareOut.append(factorsPanel.saveRow('combined', [{ tool: 'compare_cdi_scenarios', args: { scenarios: done } }],
      { entity: base.entity, asOf: base.asOf, declared: { window_business_days: base.window, holidays: base.holidays, ...declared } }));
    const covenant = covenantStepCard(done.map((row) => row.shock_pp));
    if (covenant) compareOut.append(covenant);
  }
  onSubmit(compareForm, (event) => { event.preventDefault(); return compare(); });

  // Outros fatores e alternativas: mesmo recorte, janela, feriados e premissas da leitura de CDI.
  function sharedScope() {
    const base = readBase();
    const errors = base.ok ? [] : base.errors.filter((text) => !text.startsWith('Choque'));
    if (errors.length) return { ok: false, errors, entity: entitySelect.value, asOf: asOf.value };
    const window = windowFromForm(windowDays.value).value, declaredHolidays = holidaysText(holidays.value).value;
    const same = `${entitySelect.value}|${asOf.value}` === premisesKey && Object.keys(premises).length;
    return { ok: true, entity: entitySelect.value, asOf: asOf.value, declared: { window_business_days: window, holidays: declaredHolidays, ...(same ? { premises } : {}) } };
  }
  // Entidade sem CDI: as duas abas de choque dizem isso antes do cálculo e levam ao cenário do índice que ela tem.
  const noCdi = [0, 1].map(() => el('div', { class: 'stack', 'data-testid': 'impact-no-cdi', hidden: true }));
  let registered = null;
  const onFactors = (factors, reread = null) => {
    registered = factors;
    const notice = reread ? { text: 'Não foi possível conferir agora se há operação em CDI nesta empresa. O cálculo dirá se falta algo.', options: [{ label: 'Ler de novo', run: reread }] } : noCdiNotice(factors);
    for (const slot of noCdi) {
      slot.hidden = !notice;
      slot.replaceChildren(...(notice ? [el('p', { class: `callout callout-${reread ? 'warning' : 'info'} compact` }, [icon(reread ? 'alert' : 'info', { size: 14 }), textSpan(notice.text)]),
        el('div', { class: 'form-actions' }, notice.options.map(({ kind, label, run }) => button(label, { type: 'button', size: 'sm', onClick: () => { if (run) return run(); if (kind) factorsPanel.open(kind); workbench.select('fatores', { focus: true }); } })))] : []));
    }
  };
  const factorsPanel = scenarioFactorsPanel(ctx, {
    onFactors,
    entityLabel: (id) => entityName(entities, id), canWrite: () => canPropose(ctx.viewer?.role),
    onSaved: () => { if (savedOpen) saved.refresh(true); }, openSaved: () => workbench.select('guardados', { focus: true }), scope: sharedScope,
    // O choque entra antes de a aba abrir: ela não calcula o plano sem ele primeiro.
    go: (tab, { shock_pp: shock = null, indexer = null }) => { if (tab === 'liquidez' && shock) liquidity.stress(shock); if (tab === 'alternativas' && indexer) alternatives.prefer(indexer); workbench.select(tab, { focus: true }); }
  });
  // Estas três abas baixam o próprio código quando abertas; o resto da tela não espera por elas.
  const alternatives = lazyPanel(() => import('./debt-alternatives.js').then((m) => m.debtAlternativesPanel(ctx, {
    entityLabel: (id) => entityName(entities, id), canWrite: () => canPropose(ctx.viewer?.role), scope: sharedScope, saveRow: factorsPanel.saveRow,
    declareSchedule: () => { workbench.select('juros', { focus: true }); if (!lastScope || lastScope.entity !== entitySelect.value) calculate(); },
    // O estudo entra antes de a aba abrir: ela não calcula o plano sem ele primeiro.
    toCash: (study) => { liquidity.structure(study); workbench.select('liquidez', { focus: true }); }
  })), ['refresh', 'open', 'prefer', 'reopen', 'edit']);
  const liquidity = lazyPanel(() => import('./liquidity-plan.js').then((m) => m.liquidityPlanPanel(ctx, {
    entityLabel: (id) => entityName(entities, id), canWrite: () => canPropose(ctx.viewer?.role), scope: sharedScope, saveRow: factorsPanel.saveRow,
    openAlternatives: ({ study = null, operation = null } = {}) => { workbench.select('alternativas', { focus: true }); if (study) alternatives.edit(study); else if (operation) alternatives.open(operation); }
  })), ['refresh', 'reopen', 'study', 'without', 'stress', 'structure']);
  let alternativesOpen = false, liquidityOpen = false;
  // Cada tipo de cenário volta para a aba que sabe editá-lo.
  const OWN_TAB = { alternatives: ['alternativas', alternatives], liquidity: ['liquidez', liquidity] };
  const reopenSaved = (item) => {
    const [tab, panel] = OWN_TAB[item.form.kind] ?? ['fatores', factorsPanel];
    factorsPanel.redo({ ...item, entity: entitySelect.value });
    // As premissas guardadas entram antes de a aba abrir: ela não calcula o plano vazio antes do guardado.
    if (tab === 'liquidez') panel.reopen(item);
    workbench.select(tab);
    if (tab !== 'liquidez') panel.reopen(item);
  };
  // Cenários guardados da entidade: comparar lado a lado e levar as hipóteses de volta ao formulário.
  const saved = lazyPanel(() => import('./economic-saved-scenarios.js').then((m) => m.savedScenariosPanel(ctx, {
    entity: () => entitySelect.value, start: () => workbench.select('fatores', { focus: true }),
    reopen: reopenSaved
  })), ['refresh']);
  let savedOpen = false;
  entitySelect.addEventListener('change', () => { factorsPanel.refresh(); if (savedOpen) saved.refresh(); if (alternativesOpen) alternatives.refresh(); if (liquidityOpen) liquidity.refresh(); });
  asOf.addEventListener('change', () => { factorsPanel.refresh(); if (alternativesOpen) alternatives.refresh(); if (liquidityOpen) liquidity.refresh(); });

  function comparisonTable(rows, base, withPremises) {
    const cell = (text, label) => [text, { 'data-label': label }];
    const body = rows.map(({ value, result, error }) => {
      const shockText = `${Number(value) > 0 ? '+' : ''}${value.replace('.', ',')} p.p.`;
      if (error) return [cell(shockText, 'Choque'), cell('Não calculado', 'CDI com o choque'), cell('Não calculado', 'Diferença nas parcelas'), cell('Não calculado', 'Diferença nos juros'), cell('Leitura indisponível', 'Situação')];
      const status = result.calculation?.status;
      const copy = CALCULATION_COPY[status] || { title: 'Leitura indisponível' };
      const t = status === 'calculated' ? result.totals : null;
      return [
        cell(shockText, 'Choque'),
        cell(result.alternative ? ratePercent(result.alternative.annual_di_pct) : 'Não calculado', 'CDI com o choque'),
        cell(t ? brl(t.delta_installments) : 'Não calculado', 'Diferença nas parcelas'),
        cell(t ? brl(t.delta_interest) : 'Não calculado', 'Diferença nos juros'),
        cell(copy.title, 'Situação')
      ];
    });
    const read = rows.find((row) => row.result?.exposures)?.result, first = rows.find((row) => row.result?.baseline)?.result.baseline;
    const outside = outsideOperations(ctx, cdiOutside(read?.exposures, (row) => read.operation_names?.[row.facility_id] || 'Operação sem nome', formatDate), { asOf: base.asOf, entity: base.entity, id: 'compare-outside' });
    return el('div', { class: 'stack', 'data-testid': 'impact-comparison' }, [
      table(['Choque', 'CDI com o choque', 'Diferença nas parcelas', 'Diferença nos juros', 'Situação'], body, 'Comparação de choques'),
      outside,
      mutedText(`${entityName(entities, base.entity)} · corte em ${formatDate(base.asOf)} · janela de ${base.window} dias úteis${first ? ` · CDI de referência ${ratePercent(first.annual_di_pct)}` : ''}${withPremises ? ' · com as premissas declaradas neste recorte' : ''}`),
      mutedText('Cada linha é uma leitura completa, com o mesmo recorte; diferenças contra o cenário base, em reais, no horizonte das exposições elegíveis. Nada é interpolado nem somado entre linhas. Comparar não grava dados.')
    ].filter(Boolean));
  }

  function render(result) {
    // Sem operação, ou sem operação em CDI, não há o que calcular: a tela diz isso e leva a quem resolve.
    const none = nothingInCdi(result);
    if (none) return [emptyState({ title: none.title, text: none.text, iconName: 'layers',
      action: none.kind === 'no_cdi' ? button('Ver outros fatores', { type: 'button', onClick: () => workbench.select('fatores', { focus: true }) })
        : none.kind === 'not_started' ? linkButton('Abrir a carteira', ctx.href(portfolioHref(entitySelect.value)), { iconName: 'layers' })
        : canPropose(ctx.viewer?.role) ? linkButton('Registrar na carteira', ctx.href(portfolioHref(entitySelect.value)), { iconName: 'layers' }) : null })];
    const out = [];
    // Primeiro a resposta (efeito e quando pesa), depois o que ela cobre e em que se apoia.
    out.push(statusCard(result));
    if (result.totals) out.push(totalsCard(result));
    if (result.maturities?.length) out.push(maturitiesCard(result));
    const covenant = result.covenant_stress ? covenantCard(result) : result.calculation?.status === 'calculated' ? covenantStepCard([result.alternative?.shock_pp ?? 0]) : null;
    if (covenant) out.push(covenant);
    out.push(exposuresCard(result));
    out.push(el('div', { class: 'scenario-pair' }, [baseCard(result), coverageCard(result)]));
    out.push(card({ title: 'Limites desta leitura', body: [mutedText(IMPACT_BOUNDARY)] }));
    return out;
  }

  function statusCard(result) {
    const status = result.calculation?.status;
    const copy = CALCULATION_COPY[status] || { tone: 'attention', title: 'Leitura indisponível', text: 'O resultado não pôde ser interpretado. Tente novamente.' };
    const lines = [callout(copy.tone === 'info' ? 'info' : 'attention', `${copy.title}. ${copy.text}`)];
    if (status === 'baseline_unavailable') {
      const source = cdiSource(result), gapText = baselineGapText(result.baseline_gap, source);
      lines.push(mutedText(gapText || baselineReasonText(result.calculation.reason)));
      const days = result.baseline_gap?.missing_days ?? [];
      // Poucos dias faltando costumam ser feriado não declarado; a pessoa decide e o servidor recalcula.
      if (['read', 'stored'].includes(source) && days.length && result.baseline_gap.missing_count <= 3) {
        const declare = button(`Declarar ${days.map((day) => formatDate(day)).join(', ')} como feriado e recalcular`, { variant: 'secondary', type: 'button', iconName: 'calendar' });
        declare.addEventListener('click', () => { holidays.value = mergeHolidays(holidays.value, days); return calculate(); });
        lines.push(el('div', { class: 'form-actions' }, [declare]));
      }
    }
    if (status !== 'baseline_unavailable' && cdiSource(result) === 'failed') lines.push(callout('attention', 'O Banco Central não pôde ser consultado agora. A leitura usa as coletas guardadas.'));
    return card({ title: 'Estado do cálculo', body: lines });
  }

  function baseCard(result) {
    const base = result.baseline;
    const alt = result.alternative;
    const rows = [
      ['CDI de referência (anualizado)', base ? ratePercent(base.annual_di_pct) : 'Não informado'],
      ['Janela de referência', base ? `${base.window_business_days} dias úteis, de ${formatDate(base.window_from)} a ${formatDate(base.window_to)}` : 'Não informado'],
      ...(base?.reference_lag_business_days > 0 ? [['Defasagem da referência', `${base.reference_lag_business_days} ${base.reference_lag_business_days === 1 ? 'dia útil' : 'dias úteis'} antes da data da leitura: o CDI mais recente ainda não estava publicado no corte`]] : []),
      ['Coleta do CDI usada', base?.collected_at ? formatDateTime(base.collected_at) : 'Não informado'],
      ['Fonte', base ? base.source : 'Banco Central do Brasil, série do CDI (SGS 12)'],
      ['CDI com o choque', alt ? `${ratePercent(alt.annual_di_pct)} (choque de ${ppText(alt.shock_pp)} p.p.)` : 'Não calculado']
    ];
    return card({
      title: 'Cenários de CDI',
      subtitle: 'Premissa: taxa constante no horizonte. Selic não é convertida em CDI.',
      body: [definitions(rows), mutedText('Cenário base usa o CDI observado; o cenário com choque soma o choque declarado.')]
    });
  }

  function totalsCard(result) {
    const t = result.totals;
    // Principal não tem cenário próprio na leitura: só a diferença é informada.
    const rows = [
      [['Serviço da dívida (parcelas)', { 'data-label': 'Medida' }], [brl(t.baseline_installments), { 'data-label': 'Cenário base' }], [brl(t.alternative_installments), { 'data-label': 'Com choque' }], [brl(t.delta_installments), { 'data-label': 'Diferença' }]],
      [['Juros', { 'data-label': 'Medida' }], [brl(t.baseline_interest), { 'data-label': 'Cenário base' }], [brl(t.alternative_interest), { 'data-label': 'Com choque' }], [brl(t.delta_interest), { 'data-label': 'Diferença' }]],
      [['Principal', { 'data-label': 'Medida' }], ['Não se aplica', { 'data-label': 'Cenário base' }], ['Não se aplica', { 'data-label': 'Com choque' }], [brl(t.delta_principal), { 'data-label': 'Diferença' }]]
    ];
    return card({
      title: 'Totais no horizonte',
      subtitle: `Saldo comprovado ${brl(t.outstanding)} · horizonte de ${t.horizon_months} meses · último vencimento ${formatDate(t.last_period_end)}`,
      body: [table(['Medida', 'Cenário base', 'Com choque', 'Diferença'], rows, 'Totais no horizonte'), mutedText('Valores em reais, estimados com as premissas declaradas. Não são realizados. Tarifas do contrato ficam fora das parcelas: não mudam com o CDI.')]
    });
  }

  function maturitiesCard(result) {
    const rows = result.maturities.map((row) => [
      [formatDate(row.period_end), { 'data-label': 'Vencimento' }],
      [brl(row.baseline_installment), { 'data-label': 'Parcela base' }],
      [brl(row.alternative_installment), { 'data-label': 'Parcela com choque' }],
      [brl(row.delta_installment), { 'data-label': 'Diferença' }]
    ]);
    return card({ title: 'Vencimentos afetados', body: [table(['Vencimento', 'Parcela base', 'Parcela com choque', 'Diferença'], rows, 'Vencimentos afetados')] });
  }

  // Completar o registro só faz sentido na leitura de hoje: numa data passada, o que faltava pode já existir.
  const editsToday = (day) => day === cutoffToday() && Boolean(ctx.can?.('edit_profile'));
  function completeSteps(row, name, day) {
    if (!editsToday(day)) return null;
    const steps = outsideSteps(row).map((gap) => dataStep(gap, row));
    return steps.length ? el('div', { class: 'form-actions' }, steps.map((step) => linkButton(step.verb, ctx.href(step.href), { size: 'sm', attrs: { 'aria-label': `${step.verb}: ${name}` } }))) : null;
  }

  function exposuresCard(result) {
    const e = result.exposures || { eligible: [], incomplete: [], excluded: [], counts: { eligible: 0, incomplete: 0, excluded: 0 } };
    // O nome vem do servidor pela identidade da operação. Sem nome cadastrado, a posição na lista.
    const label = (row, index) => result.operation_names?.[row.facility_id] || `Exposição ${index + 1}`;
    // Only follow identities returned by the engine. Never associate exposures by position or title.
    function trace(row, index, calculated = false) {
      const operation = recordPage('operacao', row.facility_id);
      const contract = recordPage('contrato', row.contract_id);
      const effect = calculated && result.calculation?.status === 'calculated' ? row.impact : null;
      return el('details', { class: 'eco-details' }, [
        el('summary', { text: label(row, index) + ' · conferir origem' }),
        effect ? mutedText('Variação estimada no horizonte do cenário, em relação à base. Juros: ' +
          brl(effect.delta_interest) + ' · Principal: ' + brl(effect.delta_principal)) :
          mutedText('Sem impacto quantificado nesta leitura.'),
        mutedText(row.contract_version ? 'Versão do contrato no corte: ' + row.contract_version + '. Os painéis mostram o cadastro atual.' :
          'Versão do contrato indisponível no corte. Os painéis mostram o cadastro atual.'),
        el('div', { class: 'context-links' }, [
          operation ? el('a', { href: ctx.href(operation), ...recordAttrs('operacao', row.facility_id), text: 'Abrir operação' }) : mutedText('Operação indisponível'),
          contract ? el('a', { href: ctx.href(contract), ...recordAttrs('contrato', row.contract_id), text: 'Abrir contrato' }) : mutedText('Contrato indisponível')
        ])
      ]);
    }
    const body = [], waiting = result.awaiting_baseline?.facility_ids ?? [];
    body.push(el('p', { class: 'muted small', text: `Elegíveis: ${e.counts.eligible}${waiting.length ? ` · prontas, esperando o CDI: ${waiting.length}` : ''} · incompletas: ${e.counts.incomplete} · excluídas: ${e.counts.excluded}. Ausência de dado não vira zero.` }));

    if (e.eligible.length) {
      body.push(table(['Operação', 'Saldo registrado', 'Diferença nas parcelas', 'Prazo', 'Origem das premissas'], e.eligible.map((row, index) => [
        [trace(row, index, true), { 'data-label': 'Operação' }],
        [brl(row.outstanding), { 'data-label': 'Saldo' }],
        [brl(row.impact?.delta_installments), { 'data-label': 'Diferença' }],
        [row.impact ? `${row.impact.horizon_months} meses` : 'Não informado', { 'data-label': 'Prazo' }],
        [row.premises_origin === 'contract'
          ? (row.impact?.remaining_schedule ? 'Contrato e saldo no período atual' : 'Contrato')
          : 'Declaração', { 'data-label': 'Origem das premissas' }]
      ]), 'Exposições elegíveis'));
      if (e.eligible.some(row => row.impact?.remaining_schedule)) {
        body.push(mutedText('O saldo conhecido é projetado a partir do corte até os vencimentos restantes. A estimativa não inclui juros acumulados antes do corte.'));
      }
    }

    if (e.incomplete.length) {
      body.push(el('h3', { class: 'impact-subhead', text: 'Incompletas' }));
      body.push(el('ul', { class: 'impact-list', role: 'list' }, e.incomplete.map((row, index) => el('li', {}, [
        trace(row, e.eligible.length + index),
        textSpan(` · ${exposureOutsideText(row, formatDate)}`),
        completeSteps(row, label(row, e.eligible.length + index), result.as_of)
      ].filter(Boolean)))));
      const named = e.incomplete.map((row, index) => ({ row, name: label(row, e.eligible.length + index) }));
      const pending = named.filter((item) => item.row.reason === 'schedule_premises_missing'), stale = named.filter((item) => item.row.reason === 'balance_behind_schedule');
      if (stale.length > 1 && editsToday(result.as_of)) body.push(el('div', { class: 'form-actions' }, [linkButton('Atualizar saldos', ctx.href(portfolioHref(entitySelect.value, 'atualizar-saldos')), { size: 'sm' })]));
      if (pending.length) body.push(premiseForm(pending));
      // Com o saldo antigo o passo é atualizar; declarar o cronograma continua possível, à parte.
      if (stale.length) body.push(el('details', { class: 'eco-details' }, [el('summary', { text: 'Calcular com o saldo antigo e um cronograma declarado' }), premiseForm(stale)]));
    }

    if (e.excluded.length) {
      body.push(el('h3', { class: 'impact-subhead', text: 'Excluídas' }));
      body.push(el('ul', { class: 'impact-list', role: 'list' }, e.excluded.map((row, index) => el('li', {}, [
        trace(row, e.eligible.length + e.incomplete.length + index),
        textSpan(` · ${exposureOutsideText(row, formatDate)}`),
        completeSteps(row, label(row, e.eligible.length + e.incomplete.length + index), result.as_of)
      ].filter(Boolean)))));
    }

    if (waiting.length) {
      body.push(el('h3', { class: 'impact-subhead', text: 'Prontas, esperando o CDI' }));
      body.push(el('ul', { class: 'impact-list', role: 'list' }, waiting.map((id) => {
        const name = result.operation_names?.[id] || 'Operação sem nome', target = recordPage('operacao', id);
        return el('li', {}, target ? el('a', { href: ctx.href(target), ...recordAttrs('operacao', id), text: name }) : textSpan(name));
      })));
      body.push(mutedText('Os termos, o saldo e as premissas destas operações estão completos. Falta só a referência do CDI.'));
    }

    return card({ title: 'Exposições ao CDI', body });
  }

  function premiseForm(pending) {
    const blocks = pending.map(({ row, name }) => {
      const start = input({ type: 'date', name: 'startDate', max: todayIso(), 'aria-label': `${name}: início do cronograma` });
      const term = input({ type: 'number', name: 'termMonths', min: '1', max: String(PREMISE_MAX_MONTHS), step: '1', 'aria-label': `${name}: prazo em meses` });
      const system = el('select', { class: 'input', name: 'system', 'aria-label': `${name}: sistema de amortização` }, [
        el('option', { value: '', text: 'Escolha o sistema' }),
        ...PREMISE_SYSTEMS.map((item) => el('option', { value: item.value, text: item.label }))
      ]);
      const holidaysField = input({ type: 'text', name: 'holidays', value: 'nenhum', 'aria-label': `${name}: feriados` });
      const source = input({ type: 'text', name: 'source', placeholder: 'Ex.: contrato, cláusula 4.1', 'aria-label': `${name}: fonte` });
      return el('fieldset', { class: 'impact-premise', 'data-facility': row.facility_id }, [
        el('legend', { text: `${name}: cronograma declarado` }),
        el('div', { class: 'impact-form-grid' }, [
          field({ label: 'Início do cronograma', control: start, hint: PREMISE_START_HINT }),
          field({ label: 'Prazo (meses)', control: term }),
          field({ label: 'Sistema', control: system }),
          field({ label: 'Feriados', control: holidaysField, hint: 'nenhum, ou datas DD/MM/AAAA separadas por vírgula' }),
          field({ label: 'Fonte da premissa', control: source, className: 'impact-wide' })
        ])
      ]);
    });
    // Premissas do formulário: declaração da empresa, não valor contratual.
    const premiseMessage = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const premiseSubmit = button('Usar premissas e recalcular', { variant: 'secondary', type: 'submit' });
    const premiseFormNode = el('form', { class: 'impact-premises', novalidate: 'novalidate' }, [
      el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan('Estas são premissas declaradas por você para o cálculo. Não são o cronograma contratual e não substituem o contrato.')]),
      ...blocks,
      premiseMessage,
      el('div', { class: 'form-actions' }, [premiseSubmit])
    ]);
    onSubmit(premiseFormNode, (event) => {
      event.preventDefault();
      const checks = [];
      const next = {};
      premiseMessage.hidden = true;
      for (const fieldset of premiseFormNode.querySelectorAll('fieldset.impact-premise')) {
        const controls = [...fieldset.querySelectorAll('input,select')];
        const values = Object.fromEntries(controls.map((node) => [node.name, node.value]));
        const blank = !values.startDate && !values.termMonths && !values.system && !values.source;
        const parsed = blank ? null : premiseFromForm(values);
        checks.push(...controls.map((node) => [node, Boolean(parsed?.fields?.[node.name]), parsed?.fields?.[node.name]]));
        if (parsed?.ok) next[fieldset.dataset.facility] = parsed.premise;
      }
      if (fieldsBlocked(checks)) return;
      if (!Object.keys(next).length) {
        premiseMessage.textContent = 'Preencha o cronograma de pelo menos uma exposição.';
        premiseMessage.hidden = false;
        return;
      }
      premises = { ...premises, ...next };
      return calculate();
    });
    return premiseFormNode;
  }

  function coverageCard(result) {
    const c = result.coverage;
    if (!c) return card({ title: 'Cobertura', body: [mutedText('Sem leitura de cobertura nesta resposta.')] });
    const rows = [
      ['Saldo registrado em CDI', brl(c.di_registered_outstanding_brl)],
      ['Saldo elegível para o cálculo', brl(c.eligible_outstanding_brl)],
      ['Cobertura do saldo elegível', coveragePercent(c.ratio_bps)],
      ['Exposições incompletas', String(c.incomplete_count)],
      ['Exposições excluídas', String(c.excluded_count)],
      ['Saldos não informados', String(c.unknown_balance_count)]
    ];
    return card({ title: 'Cobertura', subtitle: 'Quanto do saldo em CDI entrou no cálculo.', body: [definitions(rows)] });
  }

  // O índice sai do cenário combinado, que conta o EBITDA e a despesa declarados: daqui o choque já vai preenchido.
  function covenantStepCard(shocks) {
    const step = covenantShockStep(registered, shocks);
    if (!step) return null;
    const action = step.kind === 'bring' ? button(step.label, { type: 'button', iconName: 'arrowRight', onClick: () => { workbench.select('fatores', { focus: true }); factorsPanel.bring(step); } })
      : step.kind === 'register' && ctx.can('create_rfq') ? linkButton('Registrar covenant', ctx.href(`/finance/covenants.html?entidade=${encodeURIComponent(entitySelect.value)}&acao=registrar-clausula`)) : null;
    const node = card({ title: 'Efeito no covenant', body: [el('p', { text: step.text }), ...(action ? [el('div', { class: 'form-actions' }, [action])] : [])] });
    node.dataset.testid = 'impact-covenant-step';
    return node;
  }

  function covenantCard(result) {
    const stress = result.covenant_stress;
    const body = [];
    if (stress.labels?.compliance_determination === false) body.push(callout('info', 'Margem estimada sob premissas declaradas. Não determina conformidade: a revisão do período continua humana.'));
    for (const item of stress.covenants || []) {
      const name = item.registered?.title || 'Covenant';
      if (item.status !== 'evaluated') {
        body.push(el('p', {}, [textSpan(`${name}: ${covenantReasonText(item.reason)}`)]));
        continue;
      }
      body.push(el('div', { class: 'impact-covenant' }, [
        el('strong', { text: name }),
        definitions([
          ['Índice no cenário base', `${item.baseline.ratio} (${item.baseline.status === 'within_threshold' ? 'dentro do limite' : 'fora do limite'})`],
          ['Índice com o choque', `${item.alternative.ratio} (${item.alternative.status === 'within_threshold' ? 'dentro do limite' : 'fora do limite'})`],
          ['Limite registrado', `${item.registered.operator === 'le' ? 'até' : item.registered.operator} ${item.registered.threshold}`],
          ['Folga no cenário com choque', item.alternative.headroom],
          ['Fórmula', item.formula.expression]
        ]),
        item.crosses_threshold_under_alternative ? callout('attention', 'Sob o choque, o índice cruza o limite. Isto é uma estimativa para revisão humana.') : null
      ]));
    }
    return card({ title: 'Folga de covenant', subtitle: 'Estimativa com premissas declaradas do numerador e de outros componentes.', body });
  }

  const monitor = el('div', { 'aria-live': 'polite' });
  let generation = 0, monitorOpen = false;
  async function loadMonitor() {
    if (!monitorOpen) return;
    const request = ++generation;
    const route = 'economic-twin/di-monitor?' + new URLSearchParams({
      organization_id: ctx.organization.id, legal_entity_id: entitySelect.value
    });
    monitor.replaceChildren(loading('Consultando eventos do CDI…'));
    try {
      const { policy, latest, material = [] } = await ctx.api(route);
      if (request !== generation) return;
      const settings = policy?.metadata;
      const body = [mutedText(settings?.enabled
        ? `Limite autorizado por exposição: ${brl(settings.cents / 100)}. Janela de 21 dias úteis.`
        : `Monitoramento pausado. Autorizado, ele compara cada CDI publicado com o anterior e registra um evento quando a diferença nas parcelas de uma operação passa do limite da empresa. ${entities.canAdmin ? 'Nada é aprovado nem executado por ele.' : 'Apenas administradores podem autorizar um limite por entidade.'}`)];
      const missing = settings?.enabled && settings.calendar ? monitorCalendarText(monitorCalendarGap({ calendar: settings.calendar, today: todayIso() })) : null;
      if (missing) body.push(callout('attention', missing));
      const assessment = latest?.metadata;
      if (assessment && assessment.policy === policy?.id) {
        const statuses = {
          material: 'Limite atingido', below_threshold: 'Abaixo do limite nas operações calculadas',
          first_capture: 'Aguardando segunda coleta', unchanged: 'Taxa anualizada sem mudança',
          incomplete_window: 'Janela incompleta', invalid_capture: 'Captura inválida',
          stale: 'Dados defasados', conflict: 'Capturas conflitantes',
          over_limit: 'Volume acima do limite', no_eligible: 'Sem operação elegível para cálculo',
          assessment_retry: 'Falha de avaliação; nova tentativa programada',
          assessment_failed: 'Falha de avaliação; limite de tentativas atingido, impacto não calculado'
        };
        body.push(mutedText(`Última avaliação em ${formatDateTime(latest.happened_at)} · ${statuses[assessment.status] ?? 'Indisponível'}`));
        if (assessment.coverage) body.push(mutedText(`Cobertura do saldo em CDI: ${coveragePercent(assessment.coverage.ratio_bps)}.`));
      } else if (settings?.enabled) body.push(mutedText('Aguardando coleta após a autorização.'));
      if (entities.canAdmin) {
        const amount = input({ name: 'di_limit', inputmode: 'decimal', value: settings?.enabled ? (settings.cents / 100).toFixed(2).replace('.', ',') : '' });
        const calendar = input({ name: 'di_calendar', value: settings?.calendar ? mergeHolidays(settings.calendar) : '', placeholder: 'DD/MM/AAAA, … ou nenhum' });
        const notice = el('p', { role: 'alert', class: 'field-error' });
        const save = button('Autorizar monitoramento', { type: 'submit', variant: 'primary' });
        const pause = button('Pausar monitoramento', { type: 'button' });
        const controls = el('form', { class: 'stack' }, [
          field({ label: 'Variação mínima por operação (R$)', control: amount, hint: 'Diferença nas parcelas a partir da qual a empresa quer ser avisada. Ex.: 10.000,00.' }),
          field({ label: 'Feriados da referência do CDI', control: calendar, hint: 'Um feriado bancário que falte aqui deixa o monitor sem avaliar por cerca de um mês.' }),
          el('div', { class: 'form-actions' }, button('Usar feriados bancários nacionais', { variant: 'ghost', size: 'sm', type: 'button', iconName: 'calendar', onClick: () => {
            // Declaração explícita: o texto fica à vista e pode ser editado antes de autorizar.
            calendar.value = mergeHolidays(calendar.value, monitorHolidays(todayIso()));
            calendar.focus();
          } })),
          el('div', { class: 'form-actions' }, settings?.enabled ? [save, pause] : [save]), notice
        ]);
        async function persist(enabled) {
          if (request !== generation || save.disabled) return;
          const cents = Math.round(moneyInput(amount.value) * 100);
          if (enabled && (!(cents > 0) || !Number.isSafeInteger(cents) || !calendar.value.trim())) {
            notice.textContent = 'Informe um limite positivo em reais, como 10.000,00, e os feriados ou “nenhum”.';
            return;
          }
          const declared = holidaysText(calendar.value);
          if (enabled && !declared.ok) { notice.textContent = declared.error; return; }
          save.disabled = pause.disabled = true;
          try {
            await ctx.send(route, { enabled, version: policy?.id ?? null,
              ...(enabled ? { threshold_cents: cents, calendar: declared.value } : {}) });
            if (request === generation) await loadMonitor();
          } catch (error) {
            notice.textContent = `O monitoramento não foi atualizado. ${operationalError(error)}`;
            save.disabled = pause.disabled = false;
          }
        }
        onSubmit(controls, event => { event.preventDefault(); return persist(true); });
        pause.addEventListener('click', () => persist(false));
        // Pausado, autorizar é o próximo passo: o formulário fica aberto. Ativo, ele é ajuste e fica recolhido.
        body.push(settings?.enabled && !missing ? el('details', {}, [el('summary', { text: 'Configurar monitoramento' }), controls]) : controls);
      }
      if (!material.length) body.push(mutedText('Nenhum evento material registrado para esta entidade.'));
      for (const event of material) {
        const data = event.metadata;
        const changes = data.exposures.filter(item => item.material);
        body.push(el('details', {}, [
          el('summary', { text: `${formatDate(data.after.date)} · ${ratePercent(data.before.annual_pct)} → ${ratePercent(data.after.annual_pct)} · ${changes.length} acima ou no limite` }),
          mutedText(`BCB, SGS 12 · coletas de ${formatDateTime(data.before.collected_at)} e ${formatDateTime(data.after.collected_at)}. ${data.revisions.length} revisões detectadas.`),
          mutedText(`Limite por operação: ${brl(data.threshold_cents / 100)}. Cobertura: ${coveragePercent(data.coverage.ratio_bps)}. Estimativa, sem valor realizado.`),
          ...changes.map((item, i) => definitions([
            ['Operação', item.name || `Exposição ${i + 1}`],
            ['Versão contratual', String(item.contract_version)],
            ['Saldo em ' + formatDate(item.balance_as_of), brl(item.outstanding)],
            ['Prazo', `${item.horizon_months} meses`],
            ['Parcelas anteriores', brl(item.before_brl)], ['Parcelas recalculadas', brl(item.after_brl)],
            ['Variação projetada', brl(Number(item.delta_cents) / 100)]
          ]))
        ]));
      }
      monitor.replaceChildren(card({ title: 'Eventos materiais do CDI', subtitle: 'Até 20 eventos recentes da entidade selecionada. O corte manual vale apenas para a simulação.', body }));
    } catch {
      if (request === generation) monitor.replaceChildren(callout('attention', 'Eventos do CDI indisponíveis. A simulação continua acessível.'));
    }
  }
  entitySelect.addEventListener('change', () => {
    calculation++;
    premises = {};
    results.replaceChildren(mutedText('Calcule o impacto para a entidade selecionada.'));
    comparison += 1;
    compareOut.replaceChildren();
    journey.onEntity(entitySelect.value);
    loadMonitor();
  });
  // Uma análise por vez, com o mesmo recorte: trocar de aba não perde o que já foi calculado nem digitado.
  const pane = (about, ...nodes) => el('div', { class: 'stack scenario-pane' }, [mutedText(about), ...nodes]);
  const workbench = tabs([
    { id: 'juros', label: 'Juros (CDI)', render: () => pane('Efeito de um choque no CDI sobre o serviço da dívida. Calcular não grava dados; propor uma missão grava.', noCdi[0], form, journey.node, results, missions.nodes.propose) },
    { id: 'fatores', label: 'Vários fatores', render: () => factorsPanel.node },
    { id: 'liquidez', label: 'Liquidez', render: () => { liquidityOpen = true; liquidity.refresh(); return liquidity.node; } },
    { id: 'alternativas', label: 'Alternativas', render: () => { alternativesOpen = true; alternatives.refresh(); return alternatives.node; } },
    { id: 'choques', label: 'Comparar choques', render: () => pane('Vários choques lado a lado. Sem modelo de IA: os valores vêm do mesmo motor da leitura.', noCdi[1], compareForm, compareOut) },
    { id: 'guardados', label: 'Guardados', render: () => { savedOpen = true; saved.refresh(); return saved.node; } },
    { id: 'historico', label: 'Ciclo histórico', render: () => { loadEpisodes(); return pane('Um evento que aconteceu, aplicado à dívida registrada hoje. Observado, declarado, simulado e realizado aparecem separados.', ...replayBody); } },
    { id: 'monitoramento', label: 'Monitoramento', render: () => { monitorOpen = true; loadMonitor(); return el('div', { class: 'stack' }, [monitor, missions.nodes.authorization]); } }
  ], { label: 'Tipo de análise', initial: new URLSearchParams(location.search).has('reabrir') ? 'guardados' : new URLSearchParams(location.search).has('operacao') ? 'alternativas' : new URLSearchParams(location.search).get('cenario') === 'liquidity' || new URLSearchParams(location.search).has('propostas') ? 'liquidez' : isScenarioKind(new URLSearchParams(location.search).get('cenario')) ? 'fatores' : 'juros' });
  root.append(scopeBar, workbench.node, missions.nodes.list);
  keepReturnPoint(ctx, root, () => ({ at: 'de Cenários', back: 'Voltar ao cenário', entity: entityName(entities, entitySelect.value) }));
  journey.onEntity(entitySelect.value);
  shock.addEventListener('input', () => journey.onShock(shock.value));
  journey.onShock(shock.value);
  entitySelect.addEventListener('change', () => missions.onEntity(entitySelect.value));
  // Link de outra tela (Central, investigação): entidade e missão pedidas. A entidade só vale se estiver entre as
  // autorizadas; a missão só abre se estiver na lista dessa entidade lida sob o acesso do usuário.
  const entry = new URLSearchParams(location.search);
  const wantedEntity = entry.get('entidade');
  const wantedMission = entry.get('missao');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (wantedEntity && [...entitySelect.options].some((o) => o.value === wantedEntity)) entitySelect.value = wantedEntity;
  if (wantedMission && uuid.test(wantedMission) && entitySelect.value === wantedEntity) missions.openRequested(entitySelect.value, wantedMission.toLowerCase());
  else missions.onEntity(entitySelect.value);
  factorsPanel.refresh();
  factorsPanel.open(entry.get('cenario'), { survey: entry.get('expectativa') === '1', clause: uuid.test(entry.get('clausula') ?? '') ? entry.get('clausula').toLowerCase() : null });
  // Uma operação vista em outra tela, pronta para comparar estruturas.
  const wantedOperation = entry.get('operacao');
  if (wantedOperation && uuid.test(wantedOperation) && entitySelect.value === wantedEntity) alternatives.open(wantedOperation.toLowerCase());
  // Propostas da comparação, para ver o caixa com cada uma.
  const wantedProposals = (entry.get('propostas') ?? '').split(',').filter((id) => uuid.test(id)).slice(0, 3).map((id) => id.toLowerCase());
  // `quita`: a operação que o refinanciamento substitui, já escolhida no estudo.
  const settled = entry.get('quita');
  if (wantedProposals.length && entitySelect.value) liquidity.study(wantedProposals, settled && uuid.test(settled) && entitySelect.value === wantedEntity ? settled.toLowerCase() : '');
  // A instituição vista na dívida por instituição, para ver o caixa sem ela.
  const lostInstitution = entry.get('perda');
  if (lostInstitution && uuid.test(lostInstitution) && !wantedProposals.length && entitySelect.value === wantedEntity) liquidity.without(lostInstitution.toLowerCase());
  // Volta de uma investigação: as hipóteses dela já no formulário.
  const wantedSaved = entry.get('reabrir');
  if (wantedSaved && uuid.test(wantedSaved) && entitySelect.value === wantedEntity) {
    saved.refresh().then((list) => {
      const item = (list ?? []).find((row) => row.id === wantedSaved.toLowerCase());
      if (item?.form) reopenSaved(item);
      else toast(item ? 'Este cenário reúne cálculos que não cabem em um formulário só. Abra a investigação para refazer cada um.' : 'O cenário do link não está entre os guardados desta entidade.', 'info');
    });
  }
  return root;
}
