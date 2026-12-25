/* global __ARANDU_DEMO__ */
// Estúdio de decisão: cenários de análise sobre o mesmo motor de comparação.
//
// Um cenário é um conjunto de pesos escolhido pela empresa e calculado pelo
// motor canônico (POST comparison com pesos; applyUserWeights no sandbox).
// Não há segunda fórmula aqui: este módulo só organiza resultados que o motor
// já devolve — posição, pontuação, cobertura, critérios ausentes — e compara
// cenários entre si. Nenhum cenário é decisão, nenhum é recomendação do Arandu.
//
// Persistência (Arandu 10.1): cenários salvos vivem no servidor
// (decision-scenarios, ver scenario-library.js) com versão, autoria, histórico
// e arquivamento. A memória do módulo guarda apenas o RASCUNHO em edição desta
// aba (pesos ainda não salvos e prévia de cálculo). No sandbox legado não há
// servidor: lá o rascunho continua sendo a única forma, e a tela diz isso.

import { el, icon, formatDate, formatDateTime, productLabel, RFQ_STATUS, APPROVAL_STATUS, textSpan, textStrong, plural } from '../../core.js';
import { button, card, drawer, errorState, loading, mutedText, tag, toast, definitionList } from '../../ui.js';
import { PRODUCTS } from '../../../../lib/finance/product-fields.mjs';
import { scenarioProposalsFor } from '../../../../lib/finance/credit-scenario.mjs';
import { USER_WEIGHTS_NOTICE } from '../../../../lib/finance/comparison.mjs';
import { scenarioLibrary, sameWeights } from './scenario-library.js';
import { operationalError } from '../shared/operational.js';

const MAX_SCENARIOS = 3;
const NAMES = ['Cenário A', 'Cenário B', 'Cenário C'];
// Memória da sessão por solicitação: sobrevive à troca de aba e à ida até a
// proposta, não a recarregar a página.
const sessions = new Map();

/** Critérios que o motor aceita para pesos neste produto. */
function criteriaFor(product) {
  return PRODUCTS[product].proposalFields.filter((field) => field.comparable && field.direction);
}

/** Pesos > 0, como o motor espera. */
function cleanWeights(weights) {
  return Object.fromEntries(Object.entries(weights || {}).map(([key, value]) => [key, Number(value)]).filter(([, value]) => Number.isFinite(value) && value > 0 && value <= 100));
}

/**
 * Compara resultados de cenários já calculados pelo motor. Exportada para teste.
 * Para cada proposta: posição em cada cenário (só entre as de cobertura
 * suficiente, como o motor ordena), pontuação e se a posição muda.
 */
export function compareScenarioResults(scenarios) {
  const computed = scenarios.filter((scenario) => scenario.result?.applied);
  const ids = [];
  for (const scenario of computed) for (const row of scenario.result.results) if (!ids.includes(row.id)) ids.push(row.id);
  const rows = ids.map((id) => {
    const cells = computed.map((scenario) => {
      const list = scenario.result.results;
      const index = list.findIndex((row) => row.id === id);
      const row = list[index];
      return row ? { position: row.low_coverage ? null : index + 1, score: row.score, coverage: row.coverage, low: row.low_coverage, missing: row.missing_criteria } : null;
    });
    const name = computed.map((scenario) => scenario.result.results.find((row) => row.id === id)?.provider_name).find(Boolean) || 'Proposta';
    const positions = cells.map((cell) => cell?.position ?? null);
    const comparable = positions.filter((value) => value !== null);
    return { id, name, cells, changes: comparable.length > 1 && new Set(comparable).size > 1 };
  });
  const leaders = computed.map((scenario) => scenario.result.results.find((row) => !row.low_coverage)?.id || null);
  return { scenarios: computed, rows, leaderChanges: new Set(leaders.filter(Boolean)).size > 1 };
}

export function decisionStudio(ctx, rfq, { calculate, getModel = () => null, approvals = [], decision = null, contract = null, initialWeights = null }) {
  const specs = criteriaFor(rfq.product);
  // A sessão vale para estes dados: revisão da solicitação e versões das
  // propostas. Se algo mudou (nova versão, nova revisão), os cenários antigos
  // não descrevem mais o processo e a análise recomeça.
  const dataKey = `${rfq.id}|r${rfq.revision || 1}|${(rfq.proposals || []).map((p) => `${p.id}:${p.version ?? '?'}:${p.status || ''}`).sort().join(',')}`;
  const previous = sessions.get(rfq.id);
  const reset = previous && previous.key !== dataKey;
  if (!previous || reset) sessions.set(rfq.id, { key: dataKey, list: [{ name: NAMES[0], weights: cleanWeights(initialWeights), result: null, sensitivity: null, seq: 0 }] });
  const scenarios = sessions.get(rfq.id).list;
  const sandbox = __ARANDU_DEMO__ && ctx.mode === 'demo';
  const canSave = !sandbox && ctx.can('edit_scenario');
  // Resultado da comparação de cenários salvos, calculado pelo servidor.
  let serverComparison = null;
  const dirty = (scenario) => !scenario.persisted || scenario.persisted.name !== scenario.name.trim() || !sameWeights(scenario.persisted.weights, cleanWeights(scenario.weights));
  const fingerprint = (weights) => JSON.stringify(Object.entries(cleanWeights(weights)).sort(([a], [b]) => a.localeCompare(b)));

  const list = el('div', { class: 'studio-scenarios' });
  const comparison = el('div', { class: 'studio-comparison', role: 'region', 'aria-label': 'Comparação entre cenários', 'aria-live': 'polite' });
  const add = button('Novo cenário a partir do último', { size: 'sm', iconName: 'plus', onClick: () => {
    if (scenarios.length >= MAX_SCENARIOS) return;
    const last = scenarios.at(-1);
    scenarios.push({ name: NAMES[scenarios.length], weights: { ...last.weights }, result: null, sensitivity: null, seq: 0 });
    draw();
    list.querySelectorAll('.studio-scenario').item(scenarios.length - 1)?.querySelector('input[type=range]')?.focus();
  } });
  const dossierButton = button('Abrir dossiê da análise', { size: 'sm', variant: 'secondary', iconName: 'file', onClick: () => openDossier(ctx, rfq, { model: getModel(), scenarios, savedComparison: serverComparison, approvals, decision, contract }) });

  // Cada cálculo leva o número da execução e a impressão dos pesos usados.
  // Resposta que chega depois de os pesos mudarem, de outro cálculo ou de o
  // cenário ser removido é descartada: nunca vira resultado de outros pesos.
  const current = (scenario, seq, fp) => scenarios.includes(scenario) && scenario.seq === seq && fingerprint(scenario.weights) === fp;
  async function compute(scenario, node) {
    const status = node.querySelector('.studio-status');
    const seq = ++scenario.seq, fp = fingerprint(scenario.weights);
    status.textContent = 'Calculando com o motor de comparação…';
    let result = null, error = null;
    try { result = await calculate(cleanWeights(scenario.weights)); }
    catch (failure) { error = failure?.message || 'Não foi possível calcular este cenário.'; }
    if (!current(scenario, seq, fp)) return;
    // Falha não vira resultado: o cenário fica sem cálculo e diz o motivo.
    scenario.result = result; scenario.error = error; scenario.sensitivity = null; scenario.computedFp = fp;
    draw();
  }

  // Sensibilidade por remoção: recalcula o cenário sem cada critério, pelo
  // mesmo motor, e diz se a ordem muda. Não atribui probabilidade nem risco.
  async function sensitivity(scenario) {
    const weights = cleanWeights(scenario.weights);
    const keys = Object.keys(weights);
    const seq = ++scenario.seq, fp = fingerprint(scenario.weights);
    scenario.sensitivity = { running: true, rows: [] };
    draw();
    const base = (scenario.result?.results || []).filter((row) => !row.low_coverage).map((row) => row.id);
    const rows = [];
    for (const key of keys) {
      const label = specs.find((spec) => spec.key === key)?.label || key;
      const rest = { ...weights };
      delete rest[key];
      if (!Object.keys(rest).length) { rows.push({ key, label, state: 'only' }); continue; }
      try {
        const result = await calculate(rest);
        if (!current(scenario, seq, fp)) return;
        const order = result.applied ? result.results.filter((row) => !row.low_coverage).map((row) => row.id) : [];
        const same = order.length === base.length && order.every((id, index) => id === base[index]);
        const names = new Map(result.results?.map((row) => [row.id, row.provider_name]) || []);
        rows.push({ key, label, state: !result.applied ? 'not_applied' : same ? 'same' : 'changes', order: order.map((id) => names.get(id) || 'Proposta') });
      } catch (error) {
        if (!current(scenario, seq, fp)) return;
        rows.push({ key, label, state: 'error', message: error?.message || 'Falha ao recalcular.' });
        // Limite de requisições: para aqui, sem novas chamadas automáticas.
        if (error?.status === 429) { for (const rest of keys.slice(keys.indexOf(key) + 1)) rows.push({ key: rest, label: specs.find((spec) => spec.key === rest)?.label || rest, state: 'not_run' }); break; }
      }
    }
    if (!current(scenario, seq, fp)) return;
    scenario.sensitivity = { running: false, rows };
    draw();
  }

  function scenarioNode(scenario, index) {
    const node = el('section', { class: 'studio-scenario card', 'aria-label': scenario.name });
    const name = el('input', { class: 'input', value: scenario.name, maxlength: '120', 'aria-label': `Nome do ${NAMES[index] || 'cenário'}` });
    name.addEventListener('change', () => { scenario.name = name.value.trim() || NAMES[index] || 'Cenário'; if (scenario.saveState === 'saved') scenario.saveState = null; draw(); });
    const sliders = el('div', { class: 'weights-form' }, specs.map((spec) => {
      const value = String(scenario.weights[spec.key] || 0);
      const range = el('input', { type: 'range', min: '0', max: '100', step: '5', value, 'aria-label': `${scenario.name}: peso de ${spec.label}` });
      const output = el('output', { class: 'weight-value', text: value });
      range.addEventListener('input', () => {
        output.textContent = range.value;
        if (Number(range.value) > 0) scenario.weights[spec.key] = Number(range.value); else delete scenario.weights[spec.key];
        scenario.seq += 1;
        // Estado de salvamento acompanha os pesos sem redesenhar o cartão (o foco fica no controle).
        if (scenario.saveState === 'saved' || scenario.saveState === 'error') scenario.saveState = null;
        if (canSave) refreshSave(scenario, node);
        // Pesos mudaram: o resultado antigo não descreve mais este cenário.
        if (scenario.result || scenario.sensitivity || node.querySelector('.studio-status').textContent) { scenario.result = null; scenario.sensitivity = null; node.querySelector('.studio-status').textContent = 'Pesos alterados: calcule de novo.'; drawComparison(); }
      });
      return el('div', { class: 'weight-row' }, [el('span', { class: 'weight-label', text: spec.label }), range, output]);
    }));
    const calc = button(`Calcular ${scenario.name}`, { size: 'sm', variant: 'primary', iconName: 'scale', onClick: () => compute(scenario, node) });
    const sens = scenario.result?.applied && Object.keys(cleanWeights(scenario.weights)).length > 1
      ? button('Analisar sensibilidade', { size: 'sm', onClick: () => sensitivity(scenario) }) : null;
    // Duplicar este cenário (não só o último): mesmos pesos, sem resultado; calcular de novo é explícito.
    const duplicate = scenarios.length < MAX_SCENARIOS ? button('Duplicar', { size: 'sm', variant: 'ghost', iconName: 'plus', attrs: { 'aria-label': `Duplicar ${scenario.name}` }, onClick: () => {
      if (scenarios.length >= MAX_SCENARIOS) return;
      const used = new Set(scenarios.map((item) => item.name));
      const base = `${scenario.name} (cópia)`.slice(0, 40);
      scenarios.splice(index + 1, 0, { name: used.has(base) ? NAMES.find((n) => !used.has(n)) || base : base, weights: { ...scenario.weights }, result: null, sensitivity: null, seq: 0 });
      draw();
      list.querySelectorAll('.studio-scenario').item(index + 1)?.querySelector('input')?.focus();
    } }) : null;
    const remove = index > 0 || scenario.persisted ? button(scenario.persisted ? 'Fechar rascunho' : 'Remover', { size: 'sm', variant: 'ghost', onClick: () => {
      scenarios.splice(index, 1);
      if (!scenarios.length) scenarios.push({ name: NAMES[0], weights: {}, result: null, sensitivity: null, seq: 0 });
      draw();
    } }) : null;
    const saveLine = canSave ? saveStateNode(scenario) : null;
    const save = canSave ? button(scenario.persisted ? 'Salvar alterações' : 'Salvar na empresa', { size: 'sm', iconName: 'check', attrs: { 'aria-label': `Salvar ${scenario.name}` }, onClick: () => saveDraft(scenario) }) : null;
    if (save) save.disabled = scenario.saveState === 'saving' || scenario.saveState === 'conflict' || (scenario.persisted && !dirty(scenario)) || !Object.keys(cleanWeights(scenario.weights)).length;
    const status = el('p', { class: 'studio-status muted small', role: 'status' });
    if (scenario.error) status.textContent = scenario.error;
    else if (scenario.result && !scenario.result.applied) status.textContent = scenario.result.notice;
    else if (scenario.result) status.textContent = `Calculado. Pesos: ${scenario.result.criteria.map((item) => `${item.label} ${(item.share * 100).toFixed(0)}%`).join(' · ')}`;
    const excluded = (scenario.result?.excluded_criteria || []).map((item) => el('p', { class: 'callout callout-warning compact', text: `${item.label}: fora do cálculo. ${item.reasons.join(' ')}` }));
    node.append(el('div', { class: 'cc-head' }, [name, el('div', { class: 'row-actions' }, [duplicate, remove].filter(Boolean))]), sliders, el('div', { class: 'form-actions' }, [calc, sens, save].filter(Boolean)), status, saveLine, ...excluded);
    if (save) save.dataset.save = '1';
    if (scenario.sensitivity) node.append(sensitivityNode(scenario));
    return node;
  }

  function sensitivityNode(scenario) {
    const { running, rows } = scenario.sensitivity;
    if (running) return el('p', { class: 'muted small', role: 'status', text: 'Recalculando sem cada critério…' });
    const text = { same: 'a ordem se mantém', only: 'é o único critério do cenário', not_applied: 'sem critério válido restante', not_run: 'não recalculado: limite de consultas atingido; tente mais tarde' };
    return el('div', { class: 'studio-sensitivity' }, [
      el('h4', { text: 'Sensibilidade: o que acontece sem cada critério' }),
      el('ul', {}, rows.map((row) => el('li', { dataset: { criterion: row.key } }, [textStrong(`Sem ${row.label}: `),
        textSpan(row.state === 'changes' ? `a ordem muda para ${row.order.join(' → ')}` : row.state === 'error' ? `não recalculado (${row.message})` : text[row.state])]))),
      mutedText('Recalculado pelo mesmo motor, removendo um critério por vez. Mostra quanto a ordem depende de cada peso; não estima risco nem probabilidade.')
    ]);
  }

  function drawComparison() {
    const data = compareScenarioResults(serverComparison
      ? serverComparison.scenarios.map((item) => ({ name: item.scenario.name, result: item.weighted }))
      : scenarios);
    // Cenários salvos que o motor não pôde pontuar: o motivo do servidor aparece, nunca um texto genérico.
    const refused = serverComparison ? serverComparison.scenarios.filter((item) => !item.weighted?.applied).map((item) => el('p', { class: 'callout callout-warning compact', role: 'note' }, [icon('alert', { size: 14 }),
      textSpan(`${item.scenario.name}: ${item.weighted?.notice || 'o motor não pontuou este cenário.'}${(item.weighted?.excluded_criteria || []).map((c) => ` ${c.label}: ${c.reasons.join(' ')}`).join('')}`)])) : [];
    if (!data.scenarios.length) {
      comparison.replaceChildren(...refused, refused.length ? comparisonSource() : mutedText('Calcule ao menos um cenário ou selecione cenários salvos para comparar.'));
      return;
    }
    // Um só cenário: mostra o resultado dele (antes só aparecia a origem, sem
    // nenhuma ordem) e diz o que falta para comparar lado a lado.
    const single = data.scenarios.length === 1;
    const table = el('table', { class: 'data-table studio-table' }, [
      el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Proposta' }), ...data.scenarios.map((scenario) => el('th', { scope: 'col', text: scenario.name })), single ? null : el('th', { scope: 'col', text: 'Muda entre cenários' })])),
      el('tbody', {}, data.rows.map((row) => el('tr', { dataset: { proposal: row.id } }, [
        el('th', { scope: 'row' }, el('a', { href: `#proposal-${row.id}`, text: row.name })),
        ...row.cells.map((cell) => el('td', {}, !cell ? 'sem cálculo' : cell.low
          ? [textSpan('fora da ordem'), el('span', { class: 'row-sub', text: `cobertura ${(cell.coverage * 100).toFixed(0)}%${cell.missing.length ? ` · falta ${cell.missing.join(', ')}` : ''}` })]
          : [textSpan(`${cell.position}º · ${cell.score === null ? 'sem dados' : cell.score.toFixed(2)}`), cell.missing.length ? el('span', { class: 'row-sub', text: `falta ${cell.missing.join(', ')}` }) : null])),
        single ? null : el('td', {}, row.changes ? tag('Posição muda', 'warning') : el('span', { class: 'muted', text: 'não' }))
      ])))
    ]);
    comparison.replaceChildren(
      single ? el('p', { class: 'callout callout-info compact', role: 'note', dataset: { state: 'single-scenario' } }, [icon('info', { size: 14 }),
        textSpan(`Resultado do cenário “${data.scenarios[0].name}”. Para comparar lado a lado, ${serverComparison ? 'selecione mais um cenário salvo' : 'calcule um segundo cenário'}.`)])
      : el('p', { class: data.leaderChanges ? 'callout callout-warning compact' : 'callout callout-info compact', role: 'note' }, [icon(data.leaderChanges ? 'alert' : 'info', { size: 14 }),
        textSpan(data.leaderChanges ? 'A primeira posição muda conforme os pesos: a ordem depende dos critérios escolhidos, não só das condições.' : 'A primeira posição é a mesma em todos os cenários calculados.')]),
      el('div', { class: 'matrix-scroll', tabindex: '0', role: 'region', 'aria-label': 'Tabela de cenários' }, table),
      ...refused, mutedText(`${USER_WEIGHTS_NOTICE} "Fora da ordem": cobertura abaixo do mínimo do motor; não é a pior proposta.`), comparisonSource());
  }
  // De onde veio a comparação exibida: cenários salvos (servidor) ou rascunhos desta aba.
  function comparisonSource() {
    if (!serverComparison) return mutedText('Comparação dos rascunhos desta aba.');
    const clear = button('Voltar aos rascunhos', { size: 'sm', variant: 'ghost', onClick: () => { serverComparison = null; drawComparison(); } });
    return el('p', { class: 'muted small studio-source' }, [textSpan(`Comparação de cenários salvos, recalculada agora pelo motor do servidor com o contexto atual (revisão ${serverComparison.context?.rfq_revision ?? '—'}). `), clear]);
  }

  function refreshSave(scenario, node) {
    const line = node.querySelector('.scenario-save-state');
    if (line && scenario.saveState !== 'conflict') line.replaceWith(saveStateNode(scenario));
    const btn = node.querySelector('[data-save]');
    if (btn) btn.disabled = scenario.saveState === 'saving' || scenario.saveState === 'conflict' || (scenario.persisted && !dirty(scenario)) || !Object.keys(cleanWeights(scenario.weights)).length;
  }

  function saveStateNode(scenario) {
    const text = scenario.saveState === 'saving' ? 'Salvando…'
      : scenario.saveState === 'saved' ? `Salvo na empresa · versão ${scenario.persisted?.version}`
      : scenario.saveState === 'unknown' ? 'Não confirmamos o salvamento. Salvar de novo confere o mesmo envio, sem duplicar.'
      : scenario.saveState === 'error' ? `Não foi salvo. ${operationalError(scenario.saveError)}`
      : scenario.saveState === 'conflict' ? null
      : scenario.persisted ? (dirty(scenario) ? `Alterações não salvas (base: versão ${scenario.persisted.version})` : `Salvo · versão ${scenario.persisted.version}`)
      : 'Rascunho não salvo';
    if (scenario.saveState === 'conflict') {
      const reread = button('Carregar versão atual', { size: 'sm', iconName: 'refresh', onClick: () => rereadConflict(scenario) });
      const asNew = button('Salvar como novo cenário', { size: 'sm', variant: 'ghost', onClick: () => { scenario.persisted = null; scenario.requestKey = null; scenario.saveState = null; scenario.name = `${scenario.name} (minha versão)`.slice(0, 120); saveDraft(scenario); } });
      return el('div', { class: 'callout callout-warning compact scenario-save-state', role: 'alert' }, [icon('alert', { size: 14 }),
        textSpan(`${operationalError(scenario.saveError)} Suas alterações não foram gravadas e nada foi sobrescrito.`), el('div', { class: 'row-actions' }, [reread, asNew])]);
    }
    const tone = scenario.saveState === 'error' || scenario.saveState === 'unknown' ? ' is-error' : '';
    return el('p', { class: `small scenario-save-state${tone}`, role: 'status', dataset: { state: scenario.saveState || (scenario.persisted ? (dirty(scenario) ? 'dirty' : 'saved') : 'draft') }, text });
  }

  async function saveDraft(scenario) {
    if (scenario.saveState === 'saving') return;
    scenario.saveState = 'saving';
    draw();
    const result = await library.save(scenario);
    if (result.ok) {
      scenario.persisted = { id: result.scenario.id, version: result.scenario.version, name: result.scenario.name, weights: { ...result.scenario.weights } };
      scenario.name = result.scenario.name;
      scenario.saveState = 'saved'; scenario.saveError = null;
    } else { scenario.saveState = result.kind; scenario.saveError = result.error; }
    if (scenarios.includes(scenario)) draw();
  }

  // Conflito: relê a versão atual do servidor e a carrega no rascunho (com confirmação implícita do clique).
  async function rereadConflict(scenario) {
    try {
      const data = await library.detail(scenario.persisted.id);
      loadPersisted(data.scenario, scenario);
      library.reload();
    } catch (error) { scenario.saveError = error; scenario.saveState = 'error'; draw(); }
  }

  function loadPersisted(saved, into = null) {
    const draft = into || scenarios.find((item) => item.persisted?.id === saved.id) || null;
    const value = { name: saved.name, weights: { ...saved.weights }, result: null, sensitivity: null, seq: 0, saveState: null, saveError: null,
      persisted: { id: saved.id, version: saved.version, name: saved.name, weights: { ...saved.weights } } };
    if (draft) Object.assign(draft, value, { seq: (draft.seq || 0) + 1 });
    else if (scenarios.length >= MAX_SCENARIOS) scenarios.splice(scenarios.length - 1, 1, value);
    else if (scenarios.length === 1 && !scenarios[0].persisted && !Object.keys(cleanWeights(scenarios[0].weights)).length) scenarios.splice(0, 1, value);
    else scenarios.push(value);
    draw();
    list.querySelector(`.studio-scenario:nth-child(${scenarios.indexOf(draft || value) + 1}) input`)?.focus();
  }

  // Recalcular explicitamente todos os cenários sem resultado válido para os pesos atuais.
  const recalc = button('Recalcular cenários desatualizados', { size: 'sm', iconName: 'refresh', onClick: async () => {
    recalc.disabled = true;
    const nodes = [...list.querySelectorAll('.studio-scenario')];
    for (const [i, scenario] of [...scenarios].entries()) if (!scenario.result || scenario.computedFp !== fingerprint(scenario.weights)) await compute(scenario, nodes[i] || list.querySelectorAll('.studio-scenario').item(i));
    recalc.disabled = false;
  } });
  function draw() {
    list.replaceChildren(...scenarios.map(scenarioNode));
    add.hidden = scenarios.length >= MAX_SCENARIOS;
    const stale = scenarios.filter((scenario) => !scenario.result || scenario.computedFp !== fingerprint(scenario.weights)).length;
    recalc.hidden = !stale || stale === scenarios.length && scenarios.length === 1;
    recalc.querySelector('.btn-label') && (recalc.querySelector('.btn-label').textContent = `Recalcular ${plural(stale, 'cenário', 'cenários')} sem resultado atual`);
    drawComparison();
  }
  const library = sandbox ? null : scenarioLibrary(ctx, rfq, { specs, onEdit: (saved) => loadPersisted(saved),
    onCompared: (data) => { serverComparison = { ...data, computedAt: new Date().toISOString() }; drawComparison(); comparison.scrollIntoView?.({ block: 'nearest' }); } });
  draw();

  return card({ title: 'Estúdio de decisão', id: 'estudio-decisao', headingLevel: 3,
    subtitle: 'Compare cenários de pesos sobre o mesmo motor de comparação e veja o quanto a ordem depende de cada critério.',
    actions: [dossierButton],
    body: [
      reset ? el('p', { class: 'callout callout-warning compact', role: 'note', id: 'studio-reset' }, [icon('alert', { size: 14 }), textSpan('A solicitação ou as propostas mudaram desde a análise anterior: os cenários foram reiniciados para não descrever dados antigos.')]) : null,
      el('p', { class: 'callout callout-info compact', role: 'note' }, [icon('info', { size: 14 }), textSpan(sandbox
        ? 'Cenários são análises desta aba: não são salvos na empresa, não registram decisão nem aprovação e se perdem ao recarregar. Para guardar, baixe o dossiê.'
        : 'Cenários são análises humanas: salvos na empresa guardam nome, pesos e o contexto auditado; nunca guardam pontuação, escolha de instituição ou decisão. O resultado é recalculado pelo motor a cada comparação.')]),
      library?.node || null,
      el('h4', { class: 'studio-drafts-title', text: sandbox ? 'Cenários desta aba' : 'Rascunhos em edição' }),
      list, el('div', { class: 'form-actions' }, [add, recalc]), comparison
    ].filter(Boolean) });
}

// ---------------------------------------------------------------- dossiê
// Leitura factual montada com o que a tela já tem: solicitação, propostas e
// versões, comparação do motor, cenários desta sessão, aprovações, decisão e
// contrato. Sem recomendação e sem motivo de escolha que não esteja registrado.
export function buildDossier(rfq, { model, scenarios, savedComparison = null, approvals, decision, contract, generatedAt = new Date() }) {
  const columns = model?.columns || [];
  const rows = model?.rows || [];
  const differs = rows.filter((row) => row.differs).map((row) => row.label);
  const pending = rows.filter((row) => row.missing_count || row.invalid_count).map((row) => row.label);
  return {
    generatedAt,
    rfq: { title: rfq.title, product: productLabel(rfq.product), status: RFQ_STATUS[rfq.status]?.label || rfq.status, revision: rfq.revision || 1, deadline: rfq.response_deadline || null },
    demand: rfq.demand || {},
    proposals: columns.length ? columns.map((column) => ({ id: column.id, name: column.provider_name, version: column.version ?? null, currency: column.currency ?? null,
      external: column.provenance?.source === 'buyer_recorded_external', submittedAt: column.provenance?.submitted_at || column.provenance?.recorded_at || null,
      revisionMismatch: Boolean(column.revision_mismatch), respondedRevision: column.rfq_revision ?? null, expired: Boolean(column.expired), validityUnknown: Boolean(column.validity_unknown), changed: column.changed_keys?.length || 0 }))
      : (rfq.proposals || []).map((proposal) => ({ id: proposal.id, name: proposal.provider_name, version: proposal.version ?? null, currency: proposal.currency ?? null, external: false, submittedAt: proposal.submitted_at || null, revisionMismatch: false, respondedRevision: proposal.rfq_revision ?? null, expired: false, validityUnknown: false, changed: 0 })),
    differs, pending, notices: model?.context_notices || [],
    // Análise efetivamente feita: cenários salvos recalculados pelo servidor
    // (com versão, revisão do contexto e instante) e rascunhos desta aba.
    scenarios: [
      ...(savedComparison?.scenarios || []).map((item) => ({ name: item.scenario?.name || 'Cenário salvo', applied: Boolean(item.weighted?.applied),
        origin: `cenário salvo${item.scenario?.version ? ` v${item.scenario.version}` : ''}, recalculado pelo servidor${savedComparison.computedAt ? ` em ${formatDateTime(savedComparison.computedAt)}` : ''} com a revisão ${savedComparison.context?.rfq_revision ?? 'não informada'} da solicitação`,
        notice: item.weighted?.applied ? null : (item.weighted?.notice || 'o motor não pontuou este cenário.'),
        criteria: item.weighted?.criteria || [], results: dossierResults(item.weighted), sensitivity: null })),
      ...(scenarios || []).filter((scenario) => scenario.result?.applied).map((scenario) => ({ name: scenario.name, applied: true, origin: 'rascunho desta aba (não salvo)', notice: null,
        criteria: scenario.result.criteria, results: dossierResults(scenario.result),
        sensitivity: scenario.sensitivity?.running === false ? scenario.sensitivity.rows : null }))
    ],
    approvals: (approvals || []).map((request) => ({ status: request.stale && request.status === 'pending' ? 'Desatualizada' : APPROVAL_STATUS[request.status]?.label || request.status, stale: Boolean(request.stale), requestedAt: request.requested_at || null, proposalVersion: request.proposal_version ?? null, rationale: request.rationale || null })),
    decision: decision ? { decidedAt: decision.decided_at || null, proposalVersion: decision.selected_proposal?.version ?? null, provider: (rfq.proposals || []).find((p) => p.id === decision.proposal_id)?.provider_name || null, rationale: decision.rationale || null } : null,
    contract: contract ? { id: contract.id, startsOn: contract.starts_on || null, endsOn: contract.ends_on || null } : null
  };
}

function dossierResults(result) {
  return result?.applied ? (result.results || []).map((row, index) => ({ name: row.provider_name, position: row.low_coverage ? null : index + 1, score: row.score, coverage: row.coverage, missing: row.missing_criteria || [] })) : [];
}

function dossierBody(rfq, dossier, ctx) {
  const section = (title, ...children) => el('section', { class: 'cc-section dossier-section' }, [el('h3', { text: title }), ...children]);
  const list = (items, empty) => items.length ? el('ul', {}, items.map((text) => el('li', { text }))) : mutedText(empty);
  const fields = PRODUCTS[rfq.product]?.demandFields || [];
  return [
    el('p', { class: 'callout callout-info compact', role: 'note' }, [icon('info', { size: 14 }), textSpan(`Dossiê factual gerado em ${formatDateTime(dossier.generatedAt)} a partir dos registros que você pode ler e da análise desta sessão. Não é recomendação do Arandu, auditoria independente nem decisão registrada.`)]),
    section('Solicitação', el('p', { text: `${dossier.rfq.title} · ${dossier.rfq.product} · ${dossier.rfq.status} · revisão ${dossier.rfq.revision}${dossier.rfq.deadline ? ` · prazo ${formatDate(dossier.rfq.deadline)}` : ''}` }),
      fields.length ? definitionList(fields, dossier.demand, { showMissing: true }) : null),
    section('Propostas e versões consideradas', list(dossier.proposals.map((p) => [
      `${p.name}: versão ${p.version ?? 'não informada'}`, p.currency ? `moeda ${p.currency}` : 'moeda não identificada',
      p.external ? 'fonte externa transcrita pela empresa (não é envio da instituição)' : p.submittedAt ? `enviada ${formatDateTime(p.submittedAt)}` : 'data de envio não disponível',
      p.revisionMismatch ? `respondeu à revisão ${p.respondedRevision}` : null, p.expired ? 'proposta vencida' : p.validityUnknown ? 'validade não informada' : null,
      p.changed ? `${plural(p.changed, 'condição alterada', 'condições alteradas')} em relação à versão anterior` : null].filter(Boolean).join(' · ')), 'Nenhuma proposta recebida.')),
    section('Comparação do motor', el('p', { text: `Condições com valores diferentes: ${dossier.differs.length ? dossier.differs.join(', ') : 'nenhuma'}.` }),
      el('p', { text: `Condições com informação pendente: ${dossier.pending.length ? dossier.pending.join(', ') : 'nenhuma'}.` }),
      dossier.notices.length ? el('div', {}, [textStrong('Ressalvas de comparabilidade:'), list(dossier.notices.map(String), '')]) : mutedText('Sem ressalvas de comparabilidade registradas pelo motor.')),
    section('Cenários analisados nesta sessão', ...(dossier.scenarios.length ? dossier.scenarios.map((scenario) => el('div', { class: 'dossier-scenario' }, [
      textStrong(`${scenario.name}${scenario.criteria.length ? ` — pesos: ${scenario.criteria.map((item) => `${item.label} ${(item.share * 100).toFixed(0)}%`).join(' · ')}` : ''}`),
      el('p', { class: 'small muted', text: `Origem: ${scenario.origin}.` }),
      scenario.notice ? el('p', { class: 'small', text: `Não pontuado: ${scenario.notice}` }) : null,
      list(scenario.results.map((row) => `${row.position ? `${row.position}º` : 'fora da ordem'} · ${row.name} · ${row.score === null ? 'sem dados' : row.score.toFixed(2)} · cobertura ${(row.coverage * 100).toFixed(0)}%${row.missing.length ? ` · falta ${row.missing.join(', ')}` : ''}`), ''),
      scenario.sensitivity ? list(scenario.sensitivity.map((row) => `Sem ${row.label}: ${row.state === 'changes' ? `ordem muda para ${row.order.join(' → ')}` : row.state === 'same' ? 'ordem se mantém' : row.state === 'error' ? 'não recalculado' : 'não aplicável'}`), '') : null
    ].filter(Boolean))) : [mutedText('Nenhum cenário calculado nesta sessão.')]), mutedText(USER_WEIGHTS_NOTICE)),
    section('Aprovações', list(dossier.approvals.map((a) => `${a.status}${a.requestedAt ? ` · pedida ${formatDateTime(a.requestedAt)}` : ''}${a.proposalVersion ? ` · proposta v${a.proposalVersion}` : ''}${a.rationale ? ` · justificativa: ${a.rationale}` : ''}`), 'Nenhuma aprovação registrada para esta solicitação.')),
    section('Decisão e contrato', dossier.decision ? el('p', { text: `Decisão registrada${dossier.decision.decidedAt ? ` em ${formatDateTime(dossier.decision.decidedAt)}` : ''}${dossier.decision.provider ? ` · ${dossier.decision.provider}` : ''}${dossier.decision.proposalVersion ? ` · versão ${dossier.decision.proposalVersion}` : ''}${dossier.decision.rationale ? ` · justificativa registrada: ${dossier.decision.rationale}` : ''}.` }) : mutedText('Nenhuma decisão registrada.'),
      dossier.contract ? el('p', {}, [textSpan(`Contrato vinculado${dossier.contract.startsOn ? `, vigência ${formatDate(dossier.contract.startsOn)} → ${formatDate(dossier.contract.endsOn)}` : ''}. `), el('a', { href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${dossier.contract.id}`), text: 'Abrir contrato' })]) : mutedText('Nenhum contrato vinculado.'))
  ];
}

// Nota, solicitação, propostas e comparação vêm antes.
const DOSSIER_EFFECTS_AT = 3;
function openDossier(ctx, rfq, input) {
  const dossier = buildDossier(rfq, input);
  const body = el('div', { class: 'stack dossier', id: 'dossie' }, dossierBody(rfq, dossier, ctx));
  const download = button('Baixar dossiê (HTML)', { size: 'sm', iconName: 'download', onClick: () => {
    const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Dossiê · ${escapeHtml(rfq.title)}</title><body style="font-family:system-ui,sans-serif;max-width:860px;margin:24px auto;line-height:1.5"><h1>Dossiê da análise · ${escapeHtml(rfq.title)}</h1>${body.innerHTML}</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const link = el('a', { href: url, download: `arandu-${(__ARANDU_DEMO__ && ctx.mode === 'demo') ? 'demo-' : ''}dossie-${String(rfq.id).slice(0, 8)}.html` });
    document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    toast('Dossiê gerado neste navegador. Nada foi enviado ao servidor.');
  } });
  // Crédito: caixa, dívida e covenant entram depois da comparação. O arquivo só pode ser baixado com as três seções prontas.
  const proposals = scenarioProposalsFor(rfq);
  if (rfq.product === 'credit' && proposals.length && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) {
    const slot = el('div', { class: 'stack' }, loading('Lendo caixa, dívida e covenant…'));
    body.children[DOSSIER_EFFECTS_AT].after(slot);
    download.disabled = true;
    import('./dossier-effects.js').then((m) => m.dossierEffects(ctx, rfq, proposals)).then((sections) => slot.replaceWith(...sections))
      .catch((error) => slot.replaceChildren(errorState({ title: 'Não foi possível montar os efeitos no caixa e na dívida', error })))
      .finally(() => { download.disabled = false; });
  }
  drawer({ title: 'Dossiê da análise', subtitle: rfq.title, body, footer: el('div', { class: 'form-actions' }, [download]), className: 'drawer-wide' });
}

function escapeHtml(text) { return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
