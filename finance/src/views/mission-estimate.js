// Estimado e observado de uma missão (ARA-43). O servidor compara; aqui só se mostra: a hipótese aprovada, a leitura publicada,
// a mesma conta às duas taxas e as parcelas que já venceram. A dívida que mudou depois do corte tem página própria no Digital Twin.
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { el, formatDate, textSpan } from '../core.js';
import { errorState, linkButton, loading, mutedText, tag } from '../ui.js';
import { assumptionText, debtText, DUE_STATUS, ESTIMATE_BOUNDARY, estimateHeadline, estimateReason, estimateWhere, observedText, verdictText } from '../../../lib/finance/mission-estimate-copy.mjs';

const signed = (value) => `${Number(value) > 0 ? '+' : ''}${brl(value)}`;
const pair = (label, value, note = null) => [el('dt', { text: label }), el('dd', {}, [textSpan(value), note ? el('span', { class: 'muted small', text: ` ${note}` }) : null])];

function duesTable(dues, plan) {
  const paid = ({ payment }) => (payment === null ? 'Pagamentos não lidos' : payment.status === 'paid' ? `${brl(payment.amount)}${payment.unverified ? ', a conferir' : ''}` : DUE_STATUS[payment.status]);
  const columns = ['Parcela', 'Vencimento', plan === 'aprovada' ? 'Aprovada' : 'Na proposta', 'Com a leitura de hoje', 'Pago'];
  return el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': 'Parcelas que já venceram' }, [
    el('thead', {}, el('tr', {}, columns.map((text) => el('th', { scope: 'col', text })))),
    el('tbody', {}, dues.items.map((row) => el('tr', {}, [row.name ?? 'Operação sem nome', formatDate(row.due_on), brl(row.approved), row.published === null ? 'Não calculada' : brl(row.published), paid(row)]
      .map((text, i) => el('td', { ...(i ? {} : { class: 'cell-primary' }), 'data-label': columns[i], text })))))
  ]));
}

function body(ctx, mission, check) {
  const verdict = verdictText(check), { estimate, debt, dues } = check;
  // Proposta sem decisão, recusada ou vencida não aprovou conta nenhuma.
  const plan = ['approved', 'executing', 'verifying', 'completed'].includes(mission.state) ? 'aprovada' : 'da proposta';
  const redone = estimate?.published === null ? estimateReason(estimate.reason) : null;
  return [
    verdict ? el('p', {}, tag(verdict[0], verdict[1])) : null,
    el('p', { text: estimateHeadline(check, brl, plan) }),
    check.assumption ? el('dl', { class: 'impact-defs' }, [
      ...pair(`Hipótese ${plan}`, assumptionText(check.assumption)),
      ...(check.observed ? pair('Publicado até hoje', observedText(check)) : []),
      // Sem leitura nova não há segunda conta: a do plano já está logo acima.
      ...(estimate.approved === null || check.status === 'waiting' ? [] : pair(`Conta ${plan}`, signed(estimate.approved), estimateWhere(estimate))),
      ...(check.status !== 'compared' ? [] : pair('Com a leitura de hoje', estimate.published === null ? 'Não refeita' : signed(estimate.published), redone)),
      ...(estimate.difference === null ? [] : pair('Diferença entre as contas', signed(estimate.difference))),
      ...(debtText(debt) ? pair('Dívida desde o corte', debtText(debt)) : [])
    ]) : null,
    dues?.items.length ? duesTable(dues, plan) : null,
    debt?.changed ? linkButton('Ver o que mudou na dívida', ctx.href(`/finance/twin.html?${new URLSearchParams({ entidade: mission.legal_entity_id, desde: `missao:${mission.id}` })}#mudancas`), { size: 'sm', variant: 'secondary' }) : null,
    mutedText(ESTIMATE_BOUNDARY)
  ];
}

/** Seção da missão; lê ao abrir e se recupera no lugar quando a leitura falha. */
export function missionEstimateSection(ctx, mission) {
  const slot = el('div', { class: 'stack-sm', 'aria-live': 'polite' }, loading('Comparando com o que foi publicado…'));
  const read = async () => {
    try {
      const { check } = await ctx.api(`economic-missions/estimate-check?organization_id=${ctx.organization.id}&mission_id=${mission.id}`);
      slot.replaceChildren(...body(ctx, mission, check).filter(Boolean));
    } catch (error) {
      slot.replaceChildren(errorState({ title: 'Não foi possível comparar a hipótese agora', error, onRetry: () => { slot.replaceChildren(loading('Comparando com o que foi publicado…')); return read(); } }));
    }
  };
  read();
  return el('section', { class: 'mission-estimate', 'aria-label': 'Estimado e observado' }, [el('h3', { class: 'impact-subhead', text: 'Estimado e observado' }), slot]);
}
