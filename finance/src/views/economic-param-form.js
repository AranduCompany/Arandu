// Formulário das hipóteses de uma ferramenta de cenário: mesma montagem na investigação salva e na página Cenários.
// Espelha o esquema do servidor (economic-investigation-params.mjs); não calcula nada.
import { el } from '../core.js';
import { field } from '../ui.js';
import { PARAM_FORMS, buildArgs } from '../../../lib/finance/economic-investigation-params.mjs';
import { choiceSources, paramChoices } from '../../../lib/finance/economic-param-choices.mjs';

export const FORMULA_HINT = 'Vem da cláusula registrada, quando o texto dela diz qual é. Confira.';
export const clausesSayFormula = (clauses) => Boolean(clauses?.some((row) => row.form));

/** A cláusula registrada diz a fórmula: ela entra ao escolher o covenant e fica à vista. Cláusula que não diz mantém só a escolha da pessoa. */
export function followClause(title, form, clauses) {
  if (!title || !form) return;
  let own = false;
  form.addEventListener('change', () => { own = Boolean(form.value); });
  title.addEventListener('change', () => {
    const next = clauses?.find((row) => row.title === title.value)?.form ?? null;
    if (next) { form.value = next; own = false; } else if (!own) form.value = '';
  });
}

/** O que a etapa aceita, lido ao abrir o formulário. Falha de leitura volta ao campo de texto. */
export async function readParamChoices(ctx, tool, { organization_id, legal_entity_id, as_of }) {
  const need = choiceSources(tool), scope = { organization_id, legal_entity_id };
  const [factors, operations] = await Promise.all([
    need.clauses ? ctx.api(`economic-scenarios?${new URLSearchParams({ ...scope, as_of })}`).then((read) => read.factors ?? null).catch(() => null) : null,
    need.operations ? ctx.api(`counterparties?${new URLSearchParams(scope)}`).then((read) => read.operations ?? null).catch(() => null) : null
  ]);
  return paramChoices(tool, { clauses: factors?.clauses ?? null, company: factors?.company_clauses, operations });
}
export const hasParamChoices = (tool) => Object.values(choiceSources(tool)).some(Boolean);

/**
 * @param {{choices?: Record<string, string[]>, notes?: Record<string, string>, clauses?: {title:string, form:string|null}[]|null}} [options]
 *   choices: opções registradas para um campo de texto (ex.: covenants); notes: dica no lugar da do campo; clauses: fórmula de cada covenant;
 *   debtOf: monta a referência da dívida registrada para o campo de dívida (registered-debt.js).
 */
export function paramFields(tool, { choices = {}, notes = {}, clauses = null, debtOf = null } = {}) {
  const spec = PARAM_FORMS[tool];
  const controls = [];
  const input = (key, f) => {
    const options = f.type === 'select' ? f.options : choices[key]?.map((text) => [text, text]);
    const control = options
      ? el('select', { class: 'input', name: key }, [el('option', { value: '', text: 'Escolha' }), ...options.map(([value, text]) => el('option', { value, text }))])
      : el('input', { class: 'input', name: key, type: 'text', inputmode: f.number || f.integer ? 'decimal' : 'text', autocomplete: 'off' });
    if (options && !options.length) control.disabled = true;
    controls.push([key, control]);
    return field({ label: `${f.label}${f.unit ? ` (${f.unit})` : ''}`, control, hint: notes[key] ?? (key === 'form' && clausesSayFormula(clauses) ? FORMULA_HINT : choices[key] ? null : f.hint ?? null), required: Boolean(f.required), optionalLabel: !f.required });
  };
  const nodes = spec.rows
    ? Array.from({ length: spec.rows.max }, (_, i) => el('fieldset', { class: 'eco-param-row' }, [el('legend', { text: `Cenário ${i + 1}${i < spec.rows.min ? '' : ' (opcional)'}` }),
      ...spec.rows.columns.map((c) => input(`rows.${i}.${c.key}`, { ...c, required: i < spec.rows.min && c.required }))]))
    : spec.fields.map((f) => input(f.key, f));
  const named = new Map(controls);
  const title = named.get('covenant_title'), amount = named.get('denominator_brl') ?? named.get('debt_brl');
  followClause(title, named.get('form'), clauses);
  const known = title && amount && debtOf ? debtOf({ title, control: amount, clauses: () => clauses, next: named.get('ebitda_brl') }) : null;
  if (known) nodes.splice(nodes.findIndex((node) => node.contains(amount)) + 1, 0, known.node);
  return {
    nodes, spec,
    /** Valores que voltaram ao formulário sem passar pela escolha da pessoa. */
    refresh: () => known?.refresh(),
    /** Argumentos da ferramenta ou lista de erros em texto. */
    read() {
      const values = { rows: [] };
      for (const [key, control] of controls) {
        const m = key.match(/^rows\.(\d+)\.(.+)$/);
        if (m) (values.rows[Number(m[1])] ??= {})[m[2]] = control.value; else values[key] = control.value;
      }
      return buildArgs(tool, values);
    }
  };
}
