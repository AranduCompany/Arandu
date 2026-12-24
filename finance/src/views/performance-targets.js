// Metas de um período de performance: a pessoa marca as dimensões da empresa e diz a meta de cada uma, com a cláusula de origem.
// Meta é opcional: sem ela a dimensão é medida e revisada, mas não comparada.
import { el, textSpan } from '../core.js';
import { field } from '../ui.js';

const UNITS = { percent: '%', days: 'dias', count: 'registros' };
const GOALS = [['', 'Sem meta, só medir'], ['ge', 'No mínimo'], ['le', 'No máximo'], ['eq', 'Igual a']];

export function targetFields(dimensions) {
  const rows = dimensions.map((dimension) => {
    const unit = UNITS[dimension.unit] || '';
    const pick = el('input', { type: 'checkbox', checked: dimensions.length === 1 });
    const operator = el('select', {}, GOALS.map(([value, text]) => el('option', { value, text })));
    const threshold = el('input', { type: 'number', min: 0, max: dimension.unit === 'percent' ? 100 : null, step: 'any', inputmode: 'decimal' });
    const source = el('input', { type: 'text', minlength: 3, maxlength: 200, placeholder: 'Cláusula 10 do contrato' });
    const amount = field({ label: `Meta${unit ? ` (${unit})` : ''}`, control: threshold, required: true });
    const goal = el('div', { class: 'target-goal' }, [field({ label: 'Comparação', control: operator }), amount, field({ label: 'Onde está no contrato', control: source, required: true })]);
    const sync = () => {
      goal.hidden = !pick.checked;
      amount.hidden = !operator.value;
      threshold.required = pick.checked && Boolean(operator.value);
      source.required = pick.checked;
      // Só a primeira caixa carrega a exigência, para o navegador apontar a lista quando nada foi marcado.
      rows[0]?.pick.setCustomValidity(rows.some((row) => row.pick.checked) ? '' : 'Marque pelo menos uma dimensão.');
    };
    pick.addEventListener('change', () => sync());
    operator.addEventListener('change', () => sync());
    return { pick, sync, node: el('div', { class: 'target-row', role: 'group', 'aria-label': dimension.title }, [
      el('label', { class: 'check-row' }, [pick, el('span', { class: 'target-name' }, [textSpan(dimension.title), dimension.meta ? el('span', { class: 'row-sub', text: dimension.meta }) : null])]), goal]),
    read: () => pick.checked ? { dimension_id: dimension.id, ...(operator.value ? { operator: operator.value, threshold: threshold.value } : {}), source_reference: source.value.trim() } : null };
  });
  rows.forEach((row) => row.sync());
  return { node: el('fieldset', { class: 'target-list' }, [el('legend', { class: 'field-label', text: 'O que acompanhar neste período' }), ...rows.map((row) => row.node)]), read: () => rows.map((row) => row.read()).filter(Boolean) };
}
