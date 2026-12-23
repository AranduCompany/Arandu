// Outros fatores na página Cenários (ARA-51): IPCA, câmbio, juros com inflação, EBITDA, liquidez e condições de crédito, sem modelo de
// IA. A pessoa declara as hipóteses, o servidor calcula com o motor de cada fator e a tela desenha os blocos devolvidos.
// Calcular não grava. Guardar cria uma investigação, em que o servidor refaz a conta.
import { el, icon, formatDate, textSpan } from '../core.js';
import { button, card, emptyState, errorState, field, linkButton, loading, mutedText, onSubmit, toastError } from '../ui.js';
import { renderBlock, basisTag } from './economic-blocks.js';
import { paramFields } from './economic-param-form.js';
import { combinedForm, renderCombined } from './economic-combined-scenario.js';
import { SCENARIO_KINDS, isScenarioKind, scenarioApplicable, scenarioRefusalText } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { investigationHref } from '../../../lib/finance/economic-mission-copy.mjs';

const SOURCE_SHOWN = 8;

/**
 * @param {object} ctx
 * @param {{ scope: () => ({ok:true, entity:string, asOf:string, declared:object}|{ok:false, errors:string[]}), entityLabel: (id:string)=>string, canWrite: ()=>boolean }} options
 */
export function scenarioFactorsPanel(ctx, { scope, entityLabel, canWrite }) {
  const kindSelect = el('select', { class: 'input', name: 'scenario_kind' }, Object.entries(SCENARIO_KINDS).map(([value, k]) => el('option', { value, text: k.label })));
  const about = el('p', { class: 'muted' });
  const formSlot = el('div');
  const out = el('div', { class: 'stack', 'aria-live': 'polite', 'data-testid': 'scenario-result' });
  let factors = null, factorsKey = null, turn = 0, reading = 0;

  const query = (s) => new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: s.entity, as_of: s.asOf });
  const callout = (tone, text) => el('p', { class: `callout callout-${tone} compact` }, [icon(tone === 'warning' ? 'alert' : 'info', { size: 14 }), textSpan(text)]);

  let painted = null;
  function paintForm() {
    turn += 1;
    const kind = kindSelect.value;
    // Redesenhar o mesmo tipo (entidade ou data nova) mantém o que a pessoa já digitou; trocar de tipo começa limpo.
    const typed = painted === kind ? new Map([...formSlot.querySelectorAll('[name]')].map((control) => [control.name, control.value])) : new Map();
    painted = kind;
    const spec = SCENARIO_KINDS[kind];
    about.textContent = spec.about;
    out.replaceChildren();
    const applicable = scenarioApplicable(kind, factors);
    if (applicable === false) {
      formSlot.replaceChildren(emptyState({ title: 'Sem dado para este cenário', iconName: 'layers', compact: true, text: spec.missing }));
      return;
    }
    const fields = kind === 'combined' ? combinedForm(factors) : paramFields(spec.tool, { choices: kind === 'covenant' && factors?.covenants ? { covenant_title: factors.covenants } : {} });
    // Só os nomes vêm preenchidos; toda hipótese numérica é da pessoa.
    if (fields.spec?.rows) for (let i = 0; i < fields.spec.rows.min; i += 1) {
      const name = fields.nodes[i].querySelector(`[name="rows.${i}.label"]`);
      if (name) name.value = fields.spec.rows.min === 1 ? 'Alternativa' : i === 0 ? 'Base' : 'Alternativa';
    }
    for (const control of fields.nodes.flatMap((node) => [...node.querySelectorAll('[name]')])) {
      if (!typed.has(control.name)) continue;
      control.value = typed.get(control.name);
      if (control.tagName === 'SELECT' && control.selectedIndex < 0) control.value = '';
    }
    const message = el('p', { class: 'field-error', role: 'alert', hidden: true });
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
    formSlot.replaceChildren(...[applicable === null && factors ? callout('warning', 'Não foi possível conferir os registros deste fator. O cálculo dirá se falta algo.') : null, form].filter(Boolean));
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
      return [head, ...renderCombined(result), calls.length && canWrite() ? saveRow(kind, calls, s) : null].filter(Boolean);
    }
    const gaps = result.coverage_gaps?.length ? el('details', { class: 'eco-details' }, [el('summary', { text: `O que ficou fora (${result.coverage_gaps.length})` }),
      el('ul', { class: 'impact-list', role: 'list' }, result.coverage_gaps.map((text) => el('li', { text })))]) : null;
    if (result.status !== 'calculated') return [callout('warning', scenarioRefusalText(result.reason)), head, gaps].filter(Boolean);
    const sources = (result.sources ?? []).slice(0, SOURCE_SHOWN);
    return [
      head, ...result.blocks.map(renderBlock), gaps,
      sources.length ? el('details', { class: 'eco-details' }, [el('summary', { text: `Fontes (${result.sources.length})` }),
        el('ul', { class: 'impact-list', role: 'list' }, sources.map((x) => el('li', {}, [basisTag(x.basis), ' ', x.href?.startsWith('/finance/') ? el('a', { href: x.href, text: x.label }) : textSpan(x.label)])))]) : null,
      canWrite() ? saveRow(kind, [{ tool: SCENARIO_KINDS[kind].tool, args }], s) : null
    ].filter(Boolean);
  }

  // Guardar: a investigação nasce com as mesmas premissas e cada cálculo vira uma etapa, refeita e gravada pelo servidor.
  function saveRow(kind, calls, s) {
    const row = el('div', { class: 'form-actions' });
    const requestKey = crypto.randomUUID();
    const save = button('Guardar como investigação', { variant: 'secondary', iconName: 'flag', onClick: async () => {
      save.disabled = true;
      const spec = SCENARIO_KINDS[kind];
      try {
        const { investigation } = await ctx.send('economic-investigations/create', { organization_id: ctx.organization.id, legal_entity_id: s.entity, objective_kind: spec.objective,
          title: `Cenário: ${spec.label}, ${entityLabel(s.entity)}`.slice(0, 160), as_of: s.asOf, premises: s.declared, request_key: requestKey });
        const open = linkButton('Abrir a investigação', investigationHref({ id: investigation.id, legal_entity_id: s.entity }), { variant: 'secondary' });
        let version = investigation.version, stored = 0;
        try {
          for (const { tool, args } of calls) {
            const step = await ctx.send('economic-investigations/steps', { organization_id: ctx.organization.id, investigation_id: investigation.id, version, tool, args });
            stored += 1;
            version = step.version ?? version;
          }
          row.replaceChildren(callout('info', 'Investigação guardada. O servidor refez o cálculo.'), open);
        } catch (error) {
          // A investigação existe, mas incompleta: dizer isso, em vez de tratar como guardada.
          row.replaceChildren(callout('warning', stored ? `A investigação foi criada com ${stored} de ${calls.length} cálculos. Abra e execute os que faltam.`
            : 'A investigação foi criada, mas o cálculo não foi guardado nela. Abra e execute a etapa de novo.'), open);
          toastError(error);
        }
      } catch (error) { toastError(error); save.disabled = false; }
    } });
    row.append(save);
    return row;
  }

  /** Relê o que está registrado para a entidade e a data; resultado de outro recorte sai da tela. */
  async function refresh() {
    const s = scope();
    if (!s.entity || !s.asOf) return;
    const key = `${s.entity}|${s.asOf}`;
    if (key === factorsKey) return;
    factorsKey = key; factors = null;
    const mine = ++reading;
    paintForm();
    const answer = await ctx.api(`economic-scenarios?${query(s)}`).catch(() => ({ factors: {} }));
    if (mine !== reading) return;
    factors = answer.factors ?? {};
    // Redesenha só quando o que está registrado muda os campos: fator ausente, covenants para escolher ou fatores do combinado.
    if (scenarioApplicable(kindSelect.value, factors) !== true || ['covenant', 'combined'].includes(kindSelect.value)) paintForm();
  }

  kindSelect.addEventListener('change', paintForm);
  paintForm();
  return {
    refresh,
    /** Link de outra tela (`?cenario=`): abre no tipo pedido, se ele existe. */
    open(kind) {
      if (!isScenarioKind(kind)) return;
      kindSelect.value = kind;
      paintForm();
      requestAnimationFrame(() => kindSelect.scrollIntoView({ block: 'center' }));
    },
    node: card({ title: 'Outros fatores', subtitle: 'Juros, inflação, câmbio, EBITDA, liquidez e condições de crédito, com a entidade e a data escolhidas acima. Cenário é hipótese, não previsão.',
      body: el('div', { class: 'stack' }, [el('div', { class: 'impact-form-grid' }, [field({ label: 'Tipo de cenário', control: kindSelect })]), about, formSlot, out]) })
  };
}
