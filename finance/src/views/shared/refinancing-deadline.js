// O vencimento da dívida ao lado dos prazos da solicitação que quer substituí-la (ARA-51): até quando as instituições respondem e
// quanto elas dizem levar para contratar. As datas vêm dos registros e da operação em vigor; nada é estimado.
import { el, formatDate, icon, relativeDays, todayIso } from '../../core.js';
import { button, linkButton } from '../../ui.js';
import { AWAITING_RESPONSE, contractingTiming, contractingTimingLines, responseTiming, responseTimingText } from '../../../../lib/finance/refinancing-timeline.mjs';
import { originOperations } from './current-operation.js';
import { deadlineNote } from './deadline-note.js';

const sent = (proposal) => !proposal.status || ['submitted', 'revised'].includes(proposal.status);
const received = (rfq) => [...new Map([...(rfq.proposals ?? []), ...(rfq.external_decision_alternatives ?? [])].filter(sent).map((row) => [String(row.id), row])).values()];

/** A operação do contrato de origem que vence primeiro; as outras vencem depois dela. */
const firstToEnd = (rows) => rows.map((row) => row.facility).filter((facility) => facility.maturity_on).sort((a, b) => a.maturity_on.localeCompare(b.maturity_on));

/** Aviso no cartão da renegociação, em qualquer aba. Sem vencimento registrado, sem leitura ou depois da decisão, não aparece. */
export function refinancingDeadline(ctx, rfq, { onEdit = null } = {}) {
  const slot = el('div', { hidden: true }), waiting = AWAITING_RESPONSE.includes(rfq.status);
  if (!waiting && rfq.status !== 'comparing') return slot;
  originOperations(ctx, rfq).then((rows) => {
    const [facility, ...others] = firstToEnd(rows);
    if (!facility) return;
    const maturityOn = facility.maturity_on, asOf = todayIso();
    const timing = waiting ? responseTiming({ deadline: rfq.response_deadline ?? null, maturityOn, asOf }) : null;
    const contracting = contractingTiming({ proposals: received(rfq).map((row) => ({ provider: row.provider_name || 'Instituição', contracting_days: row.terms?.contracting_days ?? null })), maturityOn, asOf });
    const late = timing?.state === 'late' || Boolean(contracting?.late.length), over = maturityOn < asOf;
    const lines = [timing ? responseTimingText(timing, rfq.response_deadline, formatDate) : null, ...contractingTimingLines(contracting, formatDate)].filter(Boolean);
    const actions = [
      onEdit && timing && timing.state !== 'before' ? button(timing.state === 'missing' ? 'Definir prazo de resposta' : 'Rever prazo de resposta', { size: 'sm', onClick: () => onEdit('response_deadline') }) : null,
      // A dívida vence de qualquer jeito: o caixa até lá é a outra leitura que a empresa precisa.
      late && facility.legal_entity_id && facility.currency === 'BRL' ? linkButton('Ver o caixa até o vencimento', ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ entidade: facility.legal_entity_id, cenario: 'liquidity' })}`), { size: 'sm', variant: 'ghost' }) : null
    ].filter(Boolean);
    slot.replaceChildren(el('section', { class: `callout callout-${late || over ? 'warning' : 'info'} compact refinancing-deadline`, 'aria-label': 'Prazo do refinanciamento' }, [icon(late || over ? 'alert' : 'calendar', { size: 14 }), el('div', { class: 'stack-tight' }, [
      el('p', {}, el('strong', { text: `${others.length ? `Das ${others.length + 1} operações do contrato, ${facility.name} é a primeira a vencer: ${formatDate(maturityOn)}` : `${facility.name} ${over ? 'venceu' : 'vence'} em ${formatDate(maturityOn)}`}, ${relativeDays(maturityOn)}.` })),
      ...lines.map((text) => el('p', { text })), actions.length ? el('div', { class: 'context-links' }, actions) : null
    ].filter(Boolean))]));
    slot.hidden = false;
  }).catch(() => { /* A operação em vigor não lida já é dita na comparação; o processo segue sem este aviso. */ });
  return slot;
}

/** O mesmo aviso no formulário que edita a solicitação. */
export function editDeadlineNote(ctx, rfq, input) {
  const slot = el('div', { hidden: true });
  originOperations(ctx, rfq).then((rows) => {
    const [facility] = firstToEnd(rows);
    if (facility) { slot.replaceChildren(deadlineNote(input, { name: facility.name, maturityOn: facility.maturity_on })); slot.hidden = false; }
  }).catch(() => {});
  return slot;
}
