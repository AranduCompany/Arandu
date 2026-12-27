// Rascunho de renovação (ARA-51): nasce do contrato sem valor nem finalidade, embora a carteira já tenha o saldo da operação.
// A oferta fica no formulário; só preenche o que está em branco, só quando a pessoa pede, e nada é gravado antes de ela salvar.
import { el, formatDate, moneyIn } from '../../core.js';
import { button } from '../../ui.js';
import { draftFill } from '../refinancing-intake.js';
import { originOperations } from '../shared/current-operation.js';

export function operationFillOffer(ctx, rfq, form) {
  const slot = el('div', { hidden: true });
  const control = (name) => form.elements.namedItem(name);
  originOperations(ctx, rfq).then((rows) => {
    const fill = draftFill(rfq, rows);
    if (!fill || control('amount')?.value) return;
    const [{ facility, outstanding, last }] = rows;
    const apply = () => {
      const values = { description: fill.description, ...fill.demand };
      for (const [name, value] of Object.entries(values)) {
        const input = control(name);
        if (input && input.value === '') { input.value = String(value); for (const type of ['field:sync', 'input']) input.dispatchEvent(new Event(type, { bubbles: true })); }
      }
      const title = fill.title && control('title');
      if (title && title.value === rfq.title) { title.value = fill.title; title.dispatchEvent(new Event('input', { bubbles: true })); }
      slot.replaceChildren(el('p', { class: 'callout callout-info compact', role: 'status', text: `Campos em branco preenchidos com a operação. Nada foi salvo ainda: revise${control('term_months')?.value === '' ? ' e informe o prazo desejado' : ' antes de salvar'}.${title ? ' O título deixou de citar o contrato, porque as instituições convidadas o leem.' : ''}` }));
      (control('term_months')?.value === '' ? control('term_months') : control('amount'))?.focus();
    };
    slot.replaceChildren(el('div', { class: 'callout callout-info compact callout-line operation-fill' }, [
      el('p', { text: `A operação em vigor, ${facility.name}, tem saldo de ${moneyIn(outstanding, facility.currency)} em ${formatDate(last.as_of)}${facility.maturity_on ? ` e termina em ${formatDate(facility.maturity_on)}` : ''}.` }),
      button('Usar os dados da operação', { size: 'sm', onClick: apply })
    ]));
    slot.hidden = false;
  }).catch(() => { /* A oferta é só atalho: sem ela, o formulário segue igual. */ });
  return slot;
}
