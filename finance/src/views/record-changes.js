// O que mudou nos registros desde um cálculo guardado (ARA-51/ARA-44): o mesmo aviso em Cenários e na solicitação.
import { recordAttrs } from '../../../lib/finance/record-links.mjs';
import { el, plural, textSpan } from '../core.js';
import { mutedText, tag } from '../ui.js';

/** O que mudou nos registros desde o cálculo. Não diz que o resultado muda: isso só se sabe calculando de novo. */
export function sinceNodes(ctx, change) {
  if (!change) return [mutedText('Não foi possível conferir se os registros mudaram desde o cálculo.')];
  const named = [...change.operations.map((row) => ({ ...row, href: `/finance/portfolio.html#facility-${row.facility_id}`, attrs: recordAttrs('operacao', row.facility_id) })),
    ...change.covenants.map((row) => ({ ...row, href: row.period_id ? `/finance/covenants.html#period-${row.period_id}` : null, attrs: row.period_id ? recordAttrs('covenant', row.period_id) : {} }))];
  const unread = change.unread.length ? mutedText('Parte dos registros não pôde ser conferida agora.') : null;
  if (!named.length) return [unread ?? mutedText('Registros iguais aos do cálculo.')];
  const count = [change.operations.length ? plural(change.operations.length, 'operação', 'operações') : null, change.covenants.length ? plural(change.covenants.length, 'covenant', 'covenants') : null].filter(Boolean).join(' e ');
  return [el('details', { class: 'saved-changes' }, [
    el('summary', {}, [tag('Registros mudaram', 'warning'), textSpan(` ${count} desde o cálculo`)]),
    el('ul', { class: 'twin-changes-list', role: 'list' }, named.map((row) => el('li', {}, [
      row.href ? el('a', { class: 'row-open', href: ctx.href(row.href), ...row.attrs, text: row.name }) : textSpan(row.name),
      el('ul', { class: 'twin-changes-lines', role: 'list' }, row.lines.map((text) => el('li', { text })))]))),
    mutedText('O resultado pode ou não mudar. Reabra para calcular com os registros de hoje.')
  ]), unread].filter(Boolean);
}
