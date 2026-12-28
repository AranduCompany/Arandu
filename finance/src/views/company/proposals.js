// Propostas recebidas em todas as solicitações da organização.
// Extraído de company.js (v7.0): uma capability por módulo e rota.

import { el, formatDate, relativeDays, daysUntil, RFQ_STATUS, PROPOSAL_STATUS, PROVIDER_KINDS, textSpan, plural } from '../../core.js';
import { linkButton, emptyState, pill, mutedText } from '../../ui.js';
import { coverage, summaryTerms } from '../shared/terms.js';

const LIVE = ['open', 'collecting', 'comparing'];

// Uma solicitação, um quadro: as respostas dela lado a lado, com as condições do produto em colunas próprias.
// A ordem é a de chegada; a tela não ordena por preço nem aponta uma proposta.
function group(ctx, rfq) {
  const live = LIVE.includes(rfq.status);
  const proposals = [...rfq.proposals].sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at)));
  const heads = summaryTerms(rfq.product, {}).map((term) => term.label);
  const row = (proposal) => {
    const outdated = proposal.rfq_revision && proposal.rfq_revision < (rfq.revision || 1);
    const cov = coverage(rfq.product, proposal.terms);
    const validDays = daysUntil(proposal.terms?.valid_until);
    const inactive = proposal.status && !['submitted', 'revised'].includes(proposal.status);
    return el('tr', { class: 'row-link', dataset: { entity: 'proposal', id: proposal.id, rfq: rfq.id } }, [
      el('td', { 'data-label': 'Instituição', class: 'cell-primary' }, [
        el('a', { class: 'row-title stretched', href: ctx.href(`/finance/rfq.html?id=${rfq.id}#propostas`) }, [textSpan(proposal.provider_name), el('span', { class: 'sr-only', text: `, proposta para ${rfq.title}` })]),
        el('span', { class: 'row-sub', text: [PROVIDER_KINDS[proposal.provider_kind], `versão ${proposal.version}`].filter(Boolean).join(' · ') }),
        // Retirada ou em preparação não pode parecer resposta válida.
        inactive ? el('span', { class: 'row-sub warn-text', text: PROPOSAL_STATUS[proposal.status]?.label || 'Situação desconhecida' }) : null,
        outdated ? el('span', { class: 'row-sub warn-text', text: `Respondeu à revisão ${proposal.rfq_revision}; a solicitação está na ${rfq.revision}` }) : null]),
      ...summaryTerms(rfq.product, proposal.terms).map((term) => el('td', { 'data-label': term.label, class: 'num' }, term.value === null ? mutedText('não informado', 'span') : textSpan(term.value))),
      // Resposta depois do prazo informado é registrada como tal (fato, não juízo).
      el('td', { 'data-label': 'Enviada' }, [textSpan(formatDate(proposal.submitted_at)),
        rfq.response_deadline && proposal.submitted_at && String(proposal.submitted_at).slice(0, 10) > rfq.response_deadline ? el('span', { class: 'row-sub warn-text', text: 'após o prazo de resposta' }) : null]),
      // Validade só é alerta enquanto o processo ainda decide; em processo encerrado
      // é registro histórico (com ano), sem vermelho de urgência.
      el('td', { 'data-label': 'Validade', class: live && validDays !== null && validDays < 5 ? 'urgent' : '' }, proposal.terms?.valid_until
        ? [el('span', { class: live ? '' : 'muted', text: formatDate(proposal.terms.valid_until) }), el('span', { class: 'row-sub', text: validDays < 0 ? (live ? 'vencida' : 'expirou') : relativeDays(proposal.terms.valid_until) })]
        : mutedText('não informada', 'span')),
      el('td', { 'data-label': 'Cobertura' }, el('span', { class: 'coverage-inline', title: `${cov.filled} de ${cov.total} campos comparáveis informados` }, [
        el('span', { class: 'coverage-bar' }, el('span', { class: 'coverage-fill', style: `width:${Math.round(cov.ratio * 100)}%` })), el('span', { class: 'small', text: `${cov.filled}/${cov.total}` })]))
    ]);
  };
  const title = el('h3', { class: 'card-title' }, el('a', { class: 'plain-link', href: ctx.href(`/finance/rfq.html?id=${rfq.id}`), text: rfq.title }));
  return el('section', { class: 'card card-flush proposal-group', 'aria-label': rfq.title }, [
    el('div', { class: 'card-head' }, [el('div', { class: 'card-head-text proposal-group-head' }, [title, pill(RFQ_STATUS[rfq.status], { size: 'sm' }), mutedText(plural(proposals.length, 'proposta', 'propostas'), 'span')]),
      proposals.length > 1 ? el('div', { class: 'card-actions' }, linkButton('Comparar', ctx.href(`/finance/rfq.html?id=${rfq.id}#comparacao`), { size: 'sm', attrs: { 'aria-label': `Comparar as propostas de ${rfq.title}` } })) : null]),
    el('div', { class: 'table-scroll' }, el('table', { class: 'data-table proposal-table' }, [
      el('thead', {}, el('tr', {}, [textHead('Instituição'), ...heads.map((label) => textHead(label, 'num')), ...['Enviada', 'Validade', 'Cobertura'].map((label) => textHead(label))])),
      el('tbody', {}, proposals.map(row))]))]);
}
const textHead = (text, className = null) => el('th', { scope: 'col', class: className, text });

export async function proposalsList(ctx) {
  ctx.header({ title: 'Propostas recebidas', subtitle: 'Respostas das instituições convidadas, com versão, validade e cobertura dos campos pedidos.' });
  const rfqs = (ctx.data.rfqs || []).filter((rfq) => rfq.proposals?.length);
  // O registro do que chegou por outro canal fica na solicitação; aqui a tela diz que ele existe e onde está.
  const recorded = (ctx.data.rfqs || []).filter((rfq) => rfq.recorded_proposals?.length);
  const outside = recorded.length ? el('section', { class: 'callout callout-neutral', 'aria-label': 'Propostas recebidas fora do portal', 'data-testid': 'recorded-proposals' }, el('div', { class: 'stack-sm' }, [
    el('p', { text: 'Propostas recebidas fora do portal, registradas e conferidas pela empresa:' }),
    el('ul', { class: 'plain-list' }, recorded.map((rfq) => el('li', {}, [el('a', { href: ctx.href(`/finance/rfq.html?id=${rfq.id}#propostas`), text: rfq.title }), textSpan(` · ${plural(rfq.recorded_proposals.length, 'proposta', 'propostas')}`)])))])) : null;
  if (!rfqs.length) return outside ?? emptyState({ title: 'Nenhuma proposta recebida ainda', text: 'Convide instituições em uma solicitação aberta. As respostas aparecem aqui.', iconName: 'inbox', action: linkButton('Ver solicitações', ctx.href('/finance/rfqs.html'), { iconName: 'arrowRight' }) });
  const latest = (rfq) => rfq.proposals.reduce((last, proposal) => (String(proposal.submitted_at) > last ? String(proposal.submitted_at) : last), '');
  const sorted = [...rfqs].sort((a, b) => latest(b).localeCompare(latest(a)));
  const live = sorted.filter((rfq) => LIVE.includes(rfq.status));
  const past = sorted.filter((rfq) => !LIVE.includes(rfq.status));
  const block = (label, rows) => rows.length ? [el('h2', { class: 'group-label', text: `${label} · ${rows.length}` }), ...rows.map((rfq) => group(ctx, rfq))] : [];
  return el('div', { class: 'stack proposal-groups' }, [outside, ...block('Em decisão', live), ...block('Decididas e encerradas', past)].filter(Boolean));
}
