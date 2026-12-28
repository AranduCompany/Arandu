// Outros fatores na página Cenários (ARA-51): IPCA, câmbio, juros com inflação, EBITDA e condições de crédito, sem modelo de
// IA. A pessoa declara as hipóteses, o servidor calcula com o motor de cada fator e a tela desenha os blocos devolvidos.
// Calcular não grava. Guardar cria uma investigação, em que o servidor refaz a conta.
import { el, icon, formatDate, textSpan } from '../core.js';
import { button, emptyState, errorState, field, linkButton, loading, mutedText, onSubmit, toastError } from '../ui.js';
import { renderBlock, basisTag } from './economic-blocks.js';
import { paramFields } from './economic-param-form.js';
import { combinedForm, renderCombined } from './economic-combined-scenario.js';
import { readExpectations } from './market-expectations.js';
import { clauseDebtField } from './shared/registered-debt.js';
import { memoryCallout, tabMemory } from './tab-memory.js';
import { outsideOperations } from './scenario-outside.js';
import { takeClause } from './clause-carry.js';
import { SCENARIO_KINDS, isScenarioKind, scenarioApplicable, scenarioRefusalText } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { clauseScenarioHref } from '../../../lib/finance/covenant-scenario-link.mjs';
import { gapText } from '../../../lib/finance/economic-investigation-copy.mjs';
import { investigationHref } from '../../../lib/finance/mission-state.mjs';
import { suggestedTitle } from '../../../lib/finance/saved-scenarios.mjs';
import { scenarioNextSteps } from '../../../lib/finance/scenario-next-steps.mjs';
import { COMBINED_MAX_ALTERNATIVES } from '../../../lib/finance/economic-combined-scenario.mjs';
import { covenantFxStep, shockLabel, shockText } from '../../../lib/finance/covenant-shock-step.mjs';
import { FX_NO_BASELINE_GAP } from '../../../lib/finance/fx-translation.mjs';
import { withoutGenericGaps } from '../../../lib/finance/scenario-outside.mjs';
import { expectationReason, expectationScenarios, surveyState } from '../../../lib/finance/market-expectation-copy.mjs';

const SOURCE_SHOWN = 8, UNIT_CLAUSES_SHOWN = 3;
/** A cláusula, o EBITDA e a dívida ou despesa são de uma empresa; juros, inflação e câmbio valem para qualquer uma. */
const COMPANY_FIELD = /(?:^|\.)(?:covenant_title|form|ebitda_brl|denominator_brl|denominator_months)$/;
const controlsIn = (node) => [...node.querySelectorAll('[name]')];
const hypotheses = (controls) => controls.some((control) => control.tagName !== 'SELECT' && !/label$/.test(control.name) && control.value.trim());

/**
 * @param {object} ctx
 * @param {{ scope: () => ({ok:true, entity:string, asOf:string, declared:object}|{ok:false, errors:string[]}), entityLabel: (id:string)=>string, canWrite: ()=>boolean,
 *   onSaved?: ()=>void, openSaved?: ()=>void, onFactors?: (factors:object|null, reread?:()=>void)=>void, go?: (tab:string, values:object)=>void }} options
 */
export function scenarioFactorsPanel(ctx, { scope, entityLabel, canWrite, onSaved = null, openSaved = null, onFactors = null, go = null }) {
  // Liquidez tem aba própria, com o plano mês a mês.
  const kindSelect = el('select', { class: 'input', name: 'scenario_kind' }, Object.entries(SCENARIO_KINDS).filter(([value]) => value !== 'liquidity').map(([value, k]) => el('option', { value, text: k.label })));
  const about = el('p', { class: 'muted' });
  const formSlot = el('div', { class: 'stack' });
  const out = el('div', { class: 'stack', 'aria-live': 'polite', 'data-testid': 'scenario-result' });
  let factors = null, factorsKey = null, unread = false, turn = 0, reading = 0;

  const query = (s) => new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: s.entity, as_of: s.asOf });
  const callout = (tone, text) => el('p', { class: `callout callout-${tone} compact` }, [icon(tone === 'warning' ? 'alert' : 'info', { size: 14 }), textSpan(text)]);

  let painted = null, origin = null, wantsSurvey = false, wantsClause = null;
  // O que a pessoa digitou fica nesta aba do navegador, por empresa e por tipo de cenário: o resultado leva a outras telas.
  let paintedEntity = null, touched = false, remembered = null;
  const memory = tabMemory('arandu-cenarios', () => `${ctx.viewer?.id}:${ctx.organization.id}:${paintedEntity}:${painted}`);
  const keep = () => {
    touched = true;
    const controls = controlsIn(formSlot);
    if (hypotheses(controls)) memory.keep(Object.fromEntries(controls.map((control) => [control.name, control.value]))); else memory.forget();
  };
  function startOver() { memory.forget(); painted = null; paintForm(); formSlot.querySelector('input,select')?.focus(); }
  function rememberedNote(controls) {
    const present = new Set(controls.filter((control) => control.value).map((control) => control.name));
    const out = Object.entries(memory.read() ?? {}).some(([name, value]) => value && !/(?:label|form)$/.test(name) && !present.has(name));
    return memoryCallout({ testid: 'scenario-memory', warning: out, text: `Hipóteses que você deixou aqui, nesta aba do navegador.${out ? ' Parte delas não tem registro correspondente nesta entidade hoje e ficou fora.' : ''}` }, startOver);
  }
  /** Valores com que o formulário começa: os da tela, se o tipo é o mesmo; senão, o que a pessoa deixou aqui. */
  function startValues(kind, entity) {
    const shown = painted === kind ? controlsIn(formSlot).map((control) => [control.name, control.value]) : [];
    const sameEntity = paintedEntity === entity, reuse = shown.length && (sameEntity || touched || origin);
    painted = kind; paintedEntity = entity;
    if (reuse && sameEntity) return new Map(shown);
    const kept = Object.entries(origin ? {} : memory.read() ?? {});
    remembered = !reuse && kept.length > 0;
    touched = Boolean(reuse);
    // Outra empresa: as hipóteses de mercado continuam; EBITDA e cláusula são os que ela tem.
    const only = (entries, company) => entries.filter(([name]) => COMPANY_FIELD.test(name) === company);
    return new Map(reuse ? [...only(shown, false), ...only(kept, true)] : kept);
  }
  // Cenário guardado que está sendo refeito, para o novo poder continuar dele. Vale para o mesmo tipo e a mesma entidade.
  let redoing = null;
  /** Hipóteses de um cenário guardado de volta ao formulário. O que a pessoa já mudou aqui vale mais que o guardado. */
  function restore(controls, typed) {
    const left = new Set(Object.keys(origin.values));
    for (const control of controls) {
      if (!left.delete(control.name) || typed.has(control.name)) continue;
      control.value = origin.values[control.name];
      if (control.tagName === 'SELECT' && control.selectedIndex < 0) { control.value = ''; left.add(control.name); }
    }
    for (const control of controls) if (/^alternatives\.\d+\.label$/.test(control.name) && !typed.has(control.name) && !(control.name in origin.values)) control.value = '';
    return [callout('info', `Hipóteses de “${origin.title}”, calculadas com corte em ${formatDate(origin.asOf)}. Calcule para usar os registros da data de corte acima.`),
      origin.note ? callout('warning', origin.note) : null,
      left.size ? callout('warning', 'Parte das hipóteses guardadas não tem registro correspondente nesta entidade hoje e ficou fora.') : null];
  }

  /** Covenant que pesa aqui e é de outra entidade, de uma unidade (filial) ou da empresa acima da unidade: fica fora desta conta, e a tela diz que existe e leva ao cenário de quem o tem. */
  function unitClausesNote(kind) {
    if (!['combined', 'covenant'].includes(kind) || !factors || factors.unit_clauses === undefined) return null;
    const units = factors.unit_clauses, company = factors.company_clauses ?? [];
    if (units === null) return el('p', { class: 'muted', 'data-testid': 'unit-clauses', text: 'Não foi possível conferir se há covenants nas unidades desta empresa ou na empresa acima dela.' });
    const above = company.length > 0, rows = above ? company : units, where = (row) => row.company ?? row.unit;
    if (!rows.length) return null;
    return el('div', { class: 'focus-note', 'data-testid': 'unit-clauses' }, [
      textSpan(above ? `${rows.length === 1 ? 'Há 1 covenant da empresa desta unidade. O índice dele conta' : `Há ${rows.length} covenants da empresa desta unidade. O índice de cada um conta`} a dívida da empresa inteira, com a desta unidade, e a conta é feita com a empresa selecionada:`
        : rows.length === 1 ? 'Há 1 covenant numa unidade desta empresa. A conta dele usa a dívida da unidade e é feita com ela selecionada:' : `Há ${rows.length} covenants em unidades desta empresa. A conta de cada um usa a dívida da unidade e é feita com ela selecionada:`),
      ...rows.slice(0, UNIT_CLAUSES_SHOWN).map((row) => el('a', { href: ctx.href(clauseScenarioHref({ obligation_id: row.id, legal_entity_id: row.entity_id })), text: where(row) ? `${row.title} (${where(row)})` : row.title })),
      rows.length > UNIT_CLAUSES_SHOWN ? el('a', { href: ctx.href('/finance/covenants.html'), text: `Ver os outros ${rows.length - UNIT_CLAUSES_SHOWN} em Covenants` }) : null].filter(Boolean));
  }

  function paintForm() {
    turn += 1;
    const kind = kindSelect.value;
    if (origin && (origin.kind !== kind || painted && paintedEntity !== scope().entity)) { touched = true; origin = null; }
    const typed = startValues(kind, scope().entity);
    const spec = SCENARIO_KINDS[kind];
    about.textContent = spec.about;
    out.replaceChildren();
    const applicable = scenarioApplicable(kind, factors);
    if (applicable === false) {
      formSlot.replaceChildren(...[emptyState({ title: 'Sem dado para este cenário', iconName: 'layers', compact: true, text: spec.missing }), unitClausesNote(kind)].filter(Boolean));
      return;
    }
    const debtOf = (field) => clauseDebtField(ctx, { ...field, on: scope().asOf });
    const fields = kind === 'combined' ? combinedForm(factors, { debtOf }) : paramFields(spec.tool, kind === 'covenant' && factors?.covenants ? { choices: { covenant_title: factors.covenants }, clauses: factors.clauses, debtOf } : {});
    // Só os nomes vêm preenchidos; toda hipótese numérica é da pessoa.
    if (fields.spec?.rows) for (let i = 0; i < fields.spec.rows.min; i += 1) {
      const name = fields.nodes[i].querySelector(`[name="rows.${i}.label"]`);
      if (name) name.value = fields.spec.rows.min === 1 ? 'Alternativa' : i === 0 ? 'Base' : 'Alternativa';
    }
    const controls = fields.nodes.flatMap(controlsIn);
    const restored = origin ? restore(controls, typed) : [];
    for (const control of controls) {
      if (!typed.has(control.name)) continue;
      control.value = typed.get(control.name);
      if (control.tagName === 'SELECT' && control.selectedIndex < 0) control.value = '';
    }
    fields.refresh();
    const message = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const survey = ['fx', 'ipca'].includes(kind) ? surveyFill(kind, controls) : null;
    const form = el('form', { class: 'impact-form', novalidate: 'novalidate', 'aria-label': `Cenário: ${spec.label}` }, [
      el('div', { class: 'impact-form-grid' }, fields.nodes), message,
      el('div', { class: 'form-actions' }, [button('Calcular cenário', { type: 'submit', iconName: 'arrowRight' })])
    ]);
    onSubmit(form, async (event) => {
      event.preventDefault();
      const built = fields.read();
      const s = scope();
      const errors = [...(s.ok ? [] : s.errors), ...(built.errors ?? [])];
      if (errors.length) { message.textContent = errors.join(' '); message.hidden = false; return; }
      message.hidden = true;
      await calculate(kind, built.args, s);
    });
    formSlot.replaceChildren(...[(unread && applicable === null) || (['covenant', 'combined'].includes(kind) && missed('cdi', 'covenants')) ? unreadNote() : applicable === null && factors ? callout('warning', 'Não foi possível conferir os registros deste fator. O cálculo dirá se falta algo.') : null, ...restored, remembered ? rememberedNote(controls) : null, unitClausesNote(kind), survey ? el('div', { class: 'stack' }, [survey, form]) : form].filter(Boolean));
  }

  /** Preenche as hipóteses com a pesquisa Focus. Só a pedido, e a pessoa ainda calcula: até lá nada foi usado. */
  function surveyFill(kind, controls) {
    const note = el('div', { 'aria-live': 'polite', 'data-testid': 'survey-note' });
    const fill = button('Usar expectativas do mercado', { variant: 'secondary', size: 'sm', iconName: 'layers', onClick: async () => {
      const s = scope();
      if (!s.entity || !s.asOf) { note.replaceChildren(callout('warning', 'Escolha a entidade e a data de corte acima.')); return; }
      fill.disabled = true;
      note.replaceChildren(loading('Lendo a pesquisa Focus…'));
      try {
        const read = await readExpectations(ctx, { organization_id: ctx.organization.id, legal_entity_id: s.entity, as_of: s.asOf }, kind);
        const ready = expectationScenarios(read);
        if (!ready) { note.replaceChildren(callout('warning', surveyState(read.survey_state) ?? expectationReason('trailing_missing'))); return; }
        const values = new Map(ready.rows.flatMap((row, i) => Object.entries(row).map(([key, value]) => [`rows.${i}.${key}`, value])));
        for (const control of controls) control.value = values.get(control.name) ?? '';
        touched = true; remembered = false;
        formSlot.querySelector('[data-testid=scenario-memory]')?.remove();
        note.replaceChildren(callout('info', ready.about));
      } catch (error) { note.replaceChildren(errorState({ title: 'As expectativas de mercado não puderam ser lidas', error, onRetry: () => fill.click() })); } finally { fill.disabled = false; }
    } });
    if (wantsSurvey) { wantsSurvey = false; queueMicrotask(() => fill.click()); }
    return el('div', { class: 'stack' }, [el('div', { class: 'form-actions' }, fill), note]);
  }

  async function calculate(kind, args, s) {
    const mine = ++turn;
    out.replaceChildren(loading('Calculando com os registros e as suas hipóteses…'));
    try {
      const result = kind === 'combined'
        ? await ctx.send(`economic-scenarios/combined?${query(s)}`, { scenario: args, declared: s.declared })
        : await ctx.send(`economic-scenarios/compare?${query(s)}`, { kind, args, declared: s.declared });
      if (mine !== turn) return;
      out.replaceChildren(...render(kind, args, s, result));
    } catch (error) {
      if (mine === turn) out.replaceChildren(errorState({ title: 'Não foi possível calcular o cenário', error, onRetry: () => calculate(kind, args, s) }));
    }
  }

  function render(kind, args, s, result) {
    const head = mutedText(`${entityLabel(s.entity)} · corte em ${formatDate(result.as_of)} · hipóteses suas, sem modelo de IA · nada foi gravado`);
    if (kind === 'combined') {
      const calls = result.steps.filter((step) => step.status === 'calculated').map(({ tool, args: stepArgs }) => ({ tool, args: stepArgs }));
      return [head, ...renderCombined(result, { ctx, entity: s.entity }), nextSteps(result, args, s), calls.length && canWrite() ? saveRow(kind, calls, s) : null].filter(Boolean);
    }
    // Cada operação de fora é dita com o motivo e o passo; o resto das lacunas segue recolhido.
    const left = result.outside ?? [], outside = outsideOperations(ctx, left, { asOf: result.as_of, entity: s.entity });
    const others = (result.coverage_gaps ?? []).filter((gap) => !left.some((row) => row.gap === gap));
    const gaps = others.length ? el('details', { class: 'eco-details' }, [el('summary', { text: `O que ficou fora (${others.length})` }),
      el('ul', { class: 'impact-list', role: 'list' }, others.map((gap) => el('li', { text: gapText(gap) })))]) : null;
    if (result.status !== 'calculated') return [callout('warning', scenarioRefusalText(result.reason)), head, outside, gaps].filter(Boolean);
    const sources = (result.sources ?? []).slice(0, SOURCE_SHOWN);
    return [
      head, ...result.blocks.map((block) => renderBlock(left.length && block.type === 'callout' ? { ...block, text: withoutGenericGaps(block.text) } : block)), outside, gaps, kind === 'fx' ? fxCovenant(args, result, s) : null,
      sources.length ? el('details', { class: 'eco-details' }, [el('summary', { text: `Fontes (${result.sources.length})` }),
        el('ul', { class: 'impact-list', role: 'list' }, sources.map((x) => el('li', {}, [basisTag(x.basis), ' ', x.href?.startsWith('/finance/') ? el('a', { href: x.href, text: x.label }) : textSpan(x.label)])))]) : null,
      canWrite() ? saveRow(kind, [{ tool: SCENARIO_KINDS[kind].tool, args }], s) : null
    ].filter(Boolean);
  }

  /** O que o quadro mostrou e as telas que tratam disso. Sem ordem de preferência. */
  function nextSteps(result, args, s) {
    const clause = result.steps.find((step) => step.step === 'ebitda')?.sources.map((source) => source.href).find((href) => href?.startsWith('/finance/covenants.html?obligation_id=')) ?? null;
    const steps = scenarioNextSteps({ summary: result.summary, alternatives: args.alternatives, entity: s.entity, clauseHref: clause });
    if (!steps.length) return null;
    const control = ({ label, href, tab, ...values }) => (href ? linkButton(label, ctx.href(href), { variant: 'ghost', size: 'sm' }) : go ? button(label, { variant: 'ghost', size: 'sm', onClick: () => go(tab, values) }) : null);
    return el('section', { class: 'eco-block', 'aria-labelledby': 'scenario-next' }, [el('header', { class: 'eco-block-head' }, el('h4', { id: 'scenario-next', text: 'A partir deste cenário' })),
      el('ul', { class: 'impact-list', role: 'list' }, steps.map((step) => el('li', {}, [el('p', { text: step.text }), el('div', { class: 'liq-actions' }, step.actions.map(control).filter(Boolean))]))),
      mutedText('São as telas que tratam cada ponto. O Arandu não indica operação nem instituição, e nada muda sem a sua decisão.')]);
  }

  /** O dólar também muda o índice de uma cláusula que lê a dívida: a conta sai do cenário combinado, com este já preenchido. */
  function fxCovenant(args, result, s) {
    const step = covenantFxStep(factors, args.scenarios ?? [], { baseRead: !result.coverage_gaps?.includes(FX_NO_BASELINE_GAP) });
    if (!step) return null;
    const action = step.kind === 'bring' ? button(step.label, { variant: 'secondary', size: 'sm', iconName: 'arrowRight', onClick: () => bring(step) })
      : step.kind === 'register' && ctx.can('create_rfq') ? linkButton('Registrar covenant', ctx.href(`/finance/covenants.html?entidade=${encodeURIComponent(s.entity)}&acao=registrar-clausula`), { variant: 'ghost', size: 'sm' }) : null;
    return el('section', { class: 'eco-block', 'aria-labelledby': 'fx-covenant', 'data-testid': 'fx-covenant-step' }, [el('header', { class: 'eco-block-head' }, el('h4', { id: 'fx-covenant', text: 'Efeito no covenant' })),
      step.kind === 'elsewhere' ? unitClausesNote('combined') : el('p', { text: step.text }), action ? el('div', { class: 'liq-actions' }, [action]) : null].filter(Boolean));
  }

  // Guardar: a investigação nasce com as mesmas premissas e cada cálculo vira uma etapa, refeita e gravada pelo servidor.
  // O nome vem das hipóteses: é por ele que a pessoa acha o cenário depois.
  function saveRow(kind, calls, s, { prefix = '' } = {}) {
    const name = el('input', { class: 'input', name: 'scenario_title', type: 'text', maxlength: '160', autocomplete: 'off', value: `${prefix ? `${prefix}: ` : ''}${suggestedTitle(kind, calls)}`.slice(0, 160) });
    const slot = el('div', { class: 'saved-new' });
    const requestKey = crypto.randomUUID();
    const previous = redoing && redoing.kind === kind && redoing.entity === s.entity ? redoing : null;
    const follow = previous ? el('input', { type: 'checkbox', name: 'scenario_continues' }) : null;
    const save = button('Guardar cenário', { variant: 'secondary', iconName: 'flag', onClick: async () => {
      const title = name.value.trim().replace(/[<>]/g, '');
      if (title.length < 3) { name.setAttribute('aria-invalid', 'true'); name.focus(); return; }
      name.removeAttribute('aria-invalid');
      save.disabled = true;
      const objective = SCENARIO_KINDS[kind]?.objective ?? 'refinancing';
      try {
        // Continuar encerra o anterior primeiro: o banco só liga um registro novo a um já consolidado.
        const from = follow?.checked ? previous : null;
        if (from && from.state !== 'consolidated') {
          await ctx.send('economic-investigations/transition', { organization_id: ctx.organization.id, investigation_id: from.id, version: from.version, action: 'consolidate' });
          from.state = 'consolidated';
        }
        const { investigation } = await ctx.send('economic-investigations/create', { organization_id: ctx.organization.id, legal_entity_id: s.entity, objective_kind: objective,
          title, as_of: s.asOf, premises: s.declared, request_key: requestKey, ...(from ? { supersedes_id: from.id } : {}) });
        if (from) redoing = null;
        const open = linkButton('Abrir a investigação', investigationHref({ id: investigation.id, legal_entity_id: s.entity }), { variant: 'ghost' });
        const compare = openSaved ? button('Ver cenários guardados', { variant: 'secondary', onClick: openSaved }) : null;
        const done = (tone, text) => { slot.replaceChildren(callout(tone, text), el('div', { class: 'form-actions' }, [compare, open].filter(Boolean))); onSaved?.(); };
        let version = investigation.version, stored = 0;
        try {
          for (const { tool, args } of calls) {
            const step = await ctx.send('economic-investigations/steps', { organization_id: ctx.organization.id, investigation_id: investigation.id, version, tool, args });
            stored += 1;
            version = step.version ?? version;
          }
          done('info', `Cenário guardado como “${title}”. O servidor refez o cálculo e abriu uma investigação com ele.${from ? ` “${from.title}” foi consolidado e continua na lista.` : ''}`);
        } catch (error) {
          // A investigação existe, mas incompleta: dizer isso, em vez de tratar como guardada.
          done('warning', stored ? `A investigação foi criada com ${stored} de ${calls.length} cálculos. Abra e execute os que faltam.`
            : 'A investigação foi criada, mas o cálculo não foi guardado nela. Abra e execute a etapa de novo.');
          toastError(error);
        }
      } catch (error) { toastError(error); save.disabled = false; }
    } });
    slot.append(field({ label: 'Nome do cenário', control: name, hint: 'Guardar cria uma investigação e permite comparar com outros cenários.' }), save);
    if (follow) slot.append(el('label', { class: 'check' }, [follow, textSpan(`Continua “${previous.title}”, que é consolidado e deixa de pedir revisão.`)]));
    return slot;
  }

  /** O que está registrado não foi lido: sem isto, a falta da lista de cláusulas pareceria falta de cláusula. */
  function unreadNote() {
    return el('p', { class: 'callout callout-warning compact', 'data-testid': 'scenario-unread' }, [icon('alert', { size: 14 }),
      el('span', {}, [el('span', { text: 'Não foi possível ler agora o que está registrado para esta empresa. O cálculo dirá se falta algo. ' }), el('button', { type: 'button', class: 'link-button', text: 'Ler de novo', onclick: reread })])]);
  }
  /** Leitura que falhou inteira ou que voltou sem esta parte (nulo no servidor é "não consultado"). */
  const missed = (...keys) => unread || Boolean(factors && keys.some((key) => (factors[key] ?? null) === null));
  const reread = () => { factorsKey = ''; return refresh(); };

  /** Relê o que está registrado para a entidade e a data; resultado de outro recorte sai da tela. */
  async function refresh() {
    const s = scope();
    if (!s.entity || !s.asOf) return;
    const key = `${s.entity}|${s.asOf}`;
    if (key === factorsKey) return;
    factorsKey = key; factors = null;
    onFactors?.(null);
    const mine = ++reading;
    paintForm();
    const answer = await ctx.api(`economic-scenarios?${query(s)}`).catch(() => null);
    if (mine !== reading) return;
    factors = answer?.factors ?? {};
    const before = missed('cdi', 'covenants');
    unread = !answer;
    // Na próxima mudança, ou a pedido, lê de novo.
    if (unread) factorsKey = '';
    onFactors?.(factors, missed('cdi') ? reread : null);
    // Redesenha só quando o que está registrado muda os campos: fator ausente, covenants para escolher ou fatores do combinado.
    if (before || scenarioApplicable(kindSelect.value, factors) !== true || ['covenant', 'combined'].includes(kindSelect.value)) paintForm();
    applyClause();
  }

  const at = (name) => formSlot.querySelector(`[name="${name}"]`);
  const brought = (tone, text) => formSlot.prepend(el('div', { 'data-testid': 'scenario-brought' }, [callout(tone, text)]));
  /** A cláusula do link entra quando o que está registrado chega: escolhe o covenant e a fórmula dela, e o que a pessoa digitou no painel. */
  function applyClause() {
    // Sem leitura a cláusula do link continua esperando: `unreadNote` já diz e deixa ler de novo.
    if (!wantsClause || !factors || unread) return;
    const id = wantsClause, clause = factors.clauses?.find((row) => row.ids?.includes(id)), title = at('covenant.covenant_title');
    wantsClause = null;
    if (kindSelect.value !== 'combined') return;
    if (!clause || !title) {
      brought('warning', factors.clauses ? 'A cláusula do link não está ativa nesta empresa nem no nível do grupo.' : 'As cláusulas não puderam ser lidas agora. Escolha o covenant abaixo.');
      return;
    }
    const values = takeClause(id), other = title.value !== clause.title;
    // Dívida e despesa são números diferentes: o que ficou de outra cláusula não vale para esta.
    if (other) for (const name of ['form', 'denominator_brl', 'denominator_months']) at(`covenant.${name}`).value = '';
    title.value = clause.title; title.dispatchEvent(new Event('change', { bubbles: true }));
    // Escolheu outro covenant: o endereço deixa de pedir este, e recarregar mantém a escolha da pessoa.
    title.addEventListener('change', () => {
      const url = new URL(location.href);
      url.searchParams.delete('clausula');
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    }, { once: true });
    for (const name of ['ebitda_brl', 'denominator_brl']) if (values[name]) at(`covenant.${name}`).value = values[name];
    keep();
    const missing = !at('covenant.ebitda_brl').value || !at('covenant.denominator_brl').value ? 'os valores declarados' : clause.factor === 'cdi' && !at('covenant.denominator_months').value ? 'o período da despesa' : null;
    brought('info', `Covenant “${clause.title}” escolhido. Diga o que muda em ao menos uma alternativa${missing ? `, informe ${missing}` : ''} e calcule.`);
    (at({ cdi: 'alternatives.0.shock_pp', fx: 'alternatives.0.rate' }[clause.factor]) ?? at('alternatives.0.ebitda_pct'))?.focus();
  }

  /** Choques do CDI (outra aba) ou cenários de dólar já calculados, prontos para chegar ao covenant. O que a pessoa já deixou aqui continua como está. */
  function bring({ shocks = [], dollars = [], title = null }) {
    kindSelect.value = 'combined';
    track();
    paintForm();
    const incoming = [...shocks.map((shock) => ({ field: 'shock_pp', value: shock, label: shockLabel(shock), said: shockText(shock) })),
      ...dollars.map((row) => ({ field: row.rate ? 'rate' : 'shock_pct', value: row.rate ?? row.shock_pct, label: row.label, said: `“${row.label}”` }))], left = [];
    for (const { field: key, value, label, said } of incoming) {
      const rows = Array.from({ length: COMBINED_MAX_ALTERNATIVES }, (_, i) => ({ field: at(`alternatives.${i}.${key}`), label: at(`alternatives.${i}.label`), all: controlsIn(formSlot).filter((control) => control.name.startsWith(`alternatives.${i}.`)) }));
      if (rows.some((row) => row.field?.value.trim() === value)) continue;
      const free = rows.find((row) => row.field && !hypotheses(row.all));
      if (!free) { left.push(said); continue; }
      free.field.value = value; free.label.value = label;
    }
    const clause = at('covenant.covenant_title');
    if (clause && !clause.value && title) { clause.value = title; clause.dispatchEvent(new Event('change', { bubbles: true })); }
    keep();
    const came = shocks.length ? (shocks.length === 1 ? 'O choque do CDI veio da outra aba.' : 'Os choques do CDI vieram da outra aba.') : dollars.length === 1 ? 'O cenário de câmbio veio preenchido.' : 'Os cenários de câmbio vieram preenchidos.';
    brought(left.length ? 'warning' : 'info', left.length
      ? `As ${COMBINED_MAX_ALTERNATIVES} alternativas já estavam preenchidas. Apague uma para levar ${left.join(' e ')} ao covenant.`
      : `${came} Complete o covenant abaixo e calcule.`);
    ['covenant_title', 'form', 'ebitda_brl', 'denominator_brl', 'denominator_months'].map((name) => at(`covenant.${name}`)).find((control) => control && !control.value)?.focus();
  }

  // O endereço acompanha o tipo escolhido: voltar de outra tela e recarregar abrem o mesmo formulário. A cláusula do link era do outro.
  const track = () => {
    const url = new URL(location.href);
    if (url.searchParams.get('cenario') === kindSelect.value) return;
    url.searchParams.set('cenario', kindSelect.value);
    url.searchParams.delete('clausula');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  };
  kindSelect.addEventListener('change', () => { track(); paintForm(); });
  for (const type of ['input', 'change']) formSlot.addEventListener(type, keep);
  paintForm();
  return {
    refresh, saveRow, bring,
    /** Link de outra tela (`?cenario=`): abre no tipo pedido, se ele existe. Com `survey`, já traz as expectativas do mercado. */
    open(kind, { survey = false, clause = null } = {}) {
      if (!isScenarioKind(kind) || kind === 'liquidity') return;
      wantsSurvey = survey; wantsClause = clause;
      kindSelect.value = kind;
      paintForm();
      applyClause();
    },
    /** O cenário guardado que a pessoa reabriu, em qualquer aba: guardar de novo pode continuar dele. */
    redo(saved) { redoing = saved.continued_by ? null : { id: saved.id, title: saved.title, version: saved.version, state: saved.state, kind: saved.form.kind, entity: saved.entity }; },
    /** Cenário guardado de volta ao formulário, com as mesmas hipóteses. */
    reopen(saved) {
      if (!saved.form || !isScenarioKind(saved.form.kind)) return;
      painted = null;
      origin = { ...saved.form, title: saved.title, asOf: saved.as_of };
      kindSelect.value = saved.form.kind;
      track();
      paintForm();
      formSlot.querySelector('button[type=submit]')?.focus();
    },
    node: el('div', { class: 'stack scenario-pane' }, [mutedText('Juros, inflação, câmbio, EBITDA e condições de crédito, com a entidade e a data escolhidas acima. Cenário é hipótese, não previsão.'),
      field({ label: 'Tipo de cenário', control: kindSelect, className: 'scenario-kind' }), about, formSlot, out])
  };
}
