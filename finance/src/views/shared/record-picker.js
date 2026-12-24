// Escolha de um registro pelo nome (ARA-51), com a busca do espaço da empresa. Substitui o código interno digitado à mão:
// quem decide o que aparece é a mesma permissão da busca, e a tela nunca mostra o identificador.
import { el, formatDate } from '../../core.js';
import { button, field, mutedText } from '../../ui.js';

const LABEL = { entity: 'Qual entidade?', rfq: 'Qual solicitação?', contract: 'Qual contrato?', provider: 'Qual instituição?' };

/** O que distingue registros de nome parecido: instituição e prazo do contrato; nos demais, o detalhe da busca. */
const about = (row) => [row.provider && !row.title.includes(row.provider) ? row.provider : null, row.kind === 'contract' && row.detail ? `até ${formatDate(row.detail)}` : /^\d{4}-/.test(row.detail ?? '') ? null : row.detail].filter(Boolean).join(' · ');

/** `show(kind|null)` troca o tipo procurado e limpa a escolha; `value()` é o registro escolhido; `require()` diz que falta escolher. */
export function recordPicker(ctx) {
  const input = el('input', { type: 'search', autocomplete: 'off', placeholder: 'Digite parte do nome' });
  const wrap = field({ label: 'Registro', control: input });
  const label = wrap.querySelector('label');
  const status = el('p', { class: 'field-hint', role: 'status' });
  const list = el('div', { class: 'record-pick-list' });
  const chosen = el('div', { class: 'record-pick-chosen', hidden: true });
  const node = el('div', { class: 'record-pick', hidden: true }, [wrap, chosen, list, status]);
  let kind = null, picked = null, timer = null, sequence = 0;

  const clear = (text = '') => { list.replaceChildren(); status.textContent = text; };
  const pick = (row) => {
    picked = row;
    const change = button('Trocar', { size: 'sm', variant: 'ghost', onClick: () => { reset(); input.focus(); } });
    chosen.replaceChildren(el('span', { class: 'field-label', text: LABEL[kind] }), el('div', { class: 'record-pick-box' }, [el('strong', { text: row.title }), change]));
    chosen.hidden = false; wrap.hidden = true; clear(); change.focus();
  };
  const reset = () => { clearTimeout(timer); sequence += 1; picked = null; input.value = ''; chosen.hidden = true; wrap.hidden = false; clear(); };
  const search = async () => {
    const term = input.value.trim(), current = (sequence += 1);
    if (term.length < 2) { clear(term ? 'Digite ao menos 2 letras.' : ''); return; }
    status.textContent = 'Buscando…';
    try {
      const { rows = [], has_more: more } = await ctx.api(`search?${new URLSearchParams({ organization_id: ctx.orgId, type: kind, q: term })}`);
      if (current !== sequence) return;
      list.replaceChildren(...rows.map((row) => {
        const option = el('button', { type: 'button', class: 'record-pick-option' }, [el('span', { text: row.title }), about(row) ? mutedText(about(row), 'span') : null].filter(Boolean));
        option.addEventListener('click', () => pick(row));
        return option;
      }));
      status.textContent = rows.length ? (more ? 'Há outros com este nome: escreva mais para encontrá-los.' : '') : 'Nada encontrado com esse nome.';
    } catch { if (current === sequence) clear('A busca não respondeu. Tente de novo.'); }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 200); });
  // Enter busca já; nunca envia o formulário sem a escolha feita.
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); clearTimeout(timer); search(); } });
  return {
    node,
    value: () => picked?.id ?? '',
    show(next) { if (next !== kind) { kind = next; reset(); if (kind) label.textContent = LABEL[kind]; } node.hidden = !kind; },
    require() { status.textContent = 'Escolha na lista o registro que será preservado.'; input.focus(); }
  };
}
