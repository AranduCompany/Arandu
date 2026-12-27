// Covenant no estudo de alternativas (ARA-51): a cláusula vem do registro; EBITDA, dívida e despesa são os que a pessoa informa.
// Só os campos. A conta é do servidor (structure-covenant.mjs), junto com a comparação das estruturas.
import { el } from '../core.js';
import { field, mutedText } from '../ui.js';
import { COVERAGE_PERIODS } from '../../../lib/finance/coverage-proposals.mjs';

const capital = (text) => text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);
const NONE = {
  unread: 'Os covenants não puderam ser lidos agora. A comparação das estruturas continua valendo sem eles.',
  past: 'As cláusulas são lidas como estão hoje. Para comparar com um covenant, use a data de hoje como corte.',
  empty: 'Nenhum limite de dívida sobre EBITDA nem cobertura de juros registrado para esta entidade.',
  units: 'Nenhum limite de dívida sobre EBITDA nem cobertura de juros registrado para esta empresa. As unidades dela têm covenants próprios: para comparar com eles, escolha a unidade.'
};

/** Um grupo de campos que sobrevive à troca de operação: a cláusula e os valores são da empresa, não da operação.
 * `debtOf`: monta a referência da dívida registrada para o campo de dívida (registered-debt.js). */
export function covenantFields(debtOf) {
  const input = (name, placeholder) => el('input', { class: 'input', name: `alternatives_${name}`, type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder });
  const select = el('select', { class: 'input', name: 'alternatives_covenant' });
  const ebitda = input('ebitda', 'Ex.: 19.700.000,00'), value = input('covenant_value', 'Ex.: 41.300.000,00'), drop = input('ebitda_drop', 'Ex.: 15');
  const months = el('select', { class: 'input', name: 'alternatives_covenant_period' }, [el('option', { value: '', text: 'Escolha o período' }), ...Object.entries(COVERAGE_PERIODS).map(([key, text]) => el('option', { value: key, text: capital(text) }))]);
  const body = el('div', { class: 'stack' }), fields = el('div', { class: 'impact-form-grid' });
  const node = el('details', { class: 'eco-details' }, [el('summary', { text: 'Covenant (opcional)' }), body]);
  let clauses = null, wanted = null, kind = null;
  const known = debtOf({ title: select, control: value, clauses: () => clauses, next: ebitda });
  const chosen = () => clauses?.find((row) => row.title === select.value) ?? null;
  function paintFields() {
    const clause = chosen();
    known.refresh();
    // Entre dívida e despesa os valores são de naturezas diferentes: a troca pede de novo.
    if (kind && clause && clause.kind !== kind) { ebitda.value = ''; value.value = ''; }
    kind = clause?.kind ?? kind;
    fields.hidden = !clause;
    if (!clause) return;
    const debt = clause.kind === 'debt', name = capital(clause.name);
    fields.replaceChildren(...[
      clause.company ? el('p', { class: 'muted impact-wide', text: `Cláusula de ${clause.company}, a empresa desta unidade: informe os valores da empresa inteira.` }) : null,
      field({ label: debt ? 'EBITDA (R$)' : 'EBITDA do período (R$)', control: ebitda, required: true, hint: 'Com a definição do contrato.' }),
      field({ label: debt ? `${name} hoje (R$)` : `${name} do período (R$)`, control: value, required: true }),
      debt ? known.node : null,
      debt ? null : field({ label: 'Período dos dois valores', control: months, required: true, hint: 'O mesmo da apuração no contrato.' }),
      field({ label: 'Queda do EBITDA (%)', control: drop, hint: 'Opcional. Mostra o índice também com o EBITDA menor.' })].filter(Boolean));
  }
  select.addEventListener('change', paintFields);
  return {
    node,
    /** Cláusulas da entidade na data de corte; null quando a leitura falhou. */
    load(found, { past = false, units = false } = {}) {
      const keep = wanted ?? select.value;
      clauses = found ?? null;
      const none = !clauses ? 'unread' : past ? 'past' : clauses.length ? null : units ? 'units' : 'empty';
      if (none) { select.replaceChildren(); body.replaceChildren(mutedText(NONE[none])); return; }
      select.replaceChildren(el('option', { value: '', text: 'Não comparar com covenant' }), ...clauses.map((row) => el('option', { value: row.title, text: `${row.title}, ${row.kind === 'debt' ? 'limite' : 'mínimo'} ${row.limit}` })));
      const kept = clauses.some((row) => row.title === keep);
      select.value = kept ? keep : '';
      body.replaceChildren(...[field({ label: 'Cláusula', control: select }), wanted && !kept ? mutedText(`“${wanted}” não está mais entre as cláusulas ativas desta entidade.`) : null, fields].filter(Boolean));
      wanted = null;
      paintFields();
    },
    /** Valores de um cenário guardado. A cláusula só é marcada quando a lista da entidade chega. */
    fill(values) {
      wanted = values?.title ?? ''; kind = null;
      ebitda.value = values?.ebitda ?? ''; value.value = values?.value ?? ''; months.value = values?.months ?? ''; drop.value = values?.drop ?? '';
      node.open = Boolean(values);
    },
    read: () => ({ clause: chosen(), ebitda: ebitda.value, value: value.value, months: months.value, drop: drop.value }),
    /** Os campos como estão, para `fill` devolver depois; null quando não há nada escrito. */
    draft: () => { const values = { title: select.value || wanted || '', ebitda: ebitda.value, value: value.value, months: months.value, drop: drop.value }; return Object.values(values).some(Boolean) ? values : null; }
  };
}
