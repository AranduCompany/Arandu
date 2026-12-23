// Formulário das hipóteses de uma ferramenta de cenário: mesma montagem na investigação salva e na página Cenários.
// Espelha o esquema do servidor (economic-investigation-params.mjs); não calcula nada.
import { el } from '../core.js';
import { field } from '../ui.js';
import { PARAM_FORMS, buildArgs } from '../../../lib/finance/economic-investigation-params.mjs';

/** @param {{choices?: Record<string, string[]>}} [options] choices: opções registradas para um campo de texto (ex.: covenants). */
export function paramFields(tool, { choices = {} } = {}) {
  const spec = PARAM_FORMS[tool];
  const controls = [];
  const input = (key, f) => {
    const options = f.type === 'select' ? f.options : choices[key]?.map((text) => [text, text]);
    const control = options
      ? el('select', { class: 'input', name: key }, [el('option', { value: '', text: 'Escolha' }), ...options.map(([value, text]) => el('option', { value, text }))])
      : el('input', { class: 'input', name: key, type: 'text', inputmode: f.number || f.integer ? 'decimal' : 'text', autocomplete: 'off' });
    controls.push([key, control]);
    return field({ label: `${f.label}${f.unit ? ` (${f.unit})` : ''}`, control, hint: f.hint ?? null, required: Boolean(f.required), optionalLabel: !f.required });
  };
  const nodes = spec.rows
    ? Array.from({ length: spec.rows.max }, (_, i) => el('fieldset', { class: 'eco-param-row' }, [el('legend', { text: `Cenário ${i + 1}${i < spec.rows.min ? '' : ' (opcional)'}` }),
      ...spec.rows.columns.map((c) => input(`rows.${i}.${c.key}`, { ...c, required: i < spec.rows.min && c.required }))]))
    : spec.fields.map((f) => input(f.key, f));
  return {
    nodes, spec,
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
