/* global __ARANDU_DEMO__ */
// Portal da instituição: ver oportunidades, entender a demanda, responder e
// acompanhar. Mais simples que o portal da empresa, de propósito.

import { PRODUCTS, PRODUCT_IDS, requiredProposalFields } from '../../../lib/finance/product-fields.mjs';
import { greeting, el, icon, formatDate, formatDateTime, relativeDays, daysUntil, productLabel, demandHeadline, fieldValue, PROPOSAL_STATUS, timeAgo, textSpan, textStrong, todayIso } from '../core.js';
import { card, pill, tag, button, linkButton, emptyState, errorState, loading, definitionList, toast, confirmDialog, field, catalogControl, formValues, saveIndicator, onSubmit, mutedText } from '../ui.js';
import { collaboration } from './shared/collaboration.js';
import { proposalTermFields, revisionDiff } from './shared/terms.js';
import { institutionRoundsPanel } from './negotiation-rounds.js';
import { proposalChanges } from '../../../lib/finance/comparison-context.mjs';
import { institutionOutcome } from '../../../lib/finance/process-closing.mjs';
import { ownValidityAdvice, proposalValidity } from '../../../lib/finance/proposal-validity.mjs';
import { proposalCashflowMissing, proposalCompletionText } from '../../../lib/finance/proposal-cashflow.mjs';

const OPEN = ['open', 'collecting'];

function assignmentState(row) {
  const open = OPEN.includes(row.rfq_status);
  if (!open && !row.version) return { key: 'closed', label: 'Encerrada sem resposta', tone: 'neutral', icon: 'clock' };
  // Coleta encerrada não é processo encerrado: a empresa ainda está avaliando.
  if (row.rfq_status === 'comparing') return { key: 'sent', label: 'Em avaliação pela empresa', tone: 'accent', icon: 'scale' };
  if (row.rfq_status === 'cancelled') return { key: 'closed', label: 'Cancelada pela empresa', tone: 'neutral', icon: 'x' };
  if (!open) return { key: 'closed', label: row.selected ? 'Proposta escolhida' : 'Processo encerrado', tone: row.selected ? 'success' : 'neutral', icon: row.selected ? 'checkCircle' : 'clock' };
  if (row.version && row.submitted_rfq_revision && row.rfq_revision > row.submitted_rfq_revision) return { key: 'outdated', label: 'Solicitação mudou', tone: 'warning', icon: 'alert' };
  if (!row.version) return { key: 'todo', label: row.has_draft ? 'Rascunho salvo' : 'Responder', tone: 'accent', icon: 'edit' };
  return { key: 'sent', label: `Enviada · v${row.version}`, tone: 'success', icon: 'send' };
}
// Pendências da própria proposta, a partir dos termos da versão enviada:
// condições obrigatórias em branco e validade. Nada da empresa ou de concorrentes.
export function proposalPending(row) {
  const terms = row.terms || {};
  const blank = (value) => value === null || value === undefined || value === '';
  const missing = row.version ? requiredProposalFields(row.product, terms).filter((spec) => spec.key !== 'institution' && blank(terms[spec.key])).map((spec) => spec.label.replace(/\s*\(.*\)$/, '')) : [];
  const live = [...OPEN, 'comparing'].includes(row.rfq_status);
  const days = row.version && terms.valid_until ? daysUntil(terms.valid_until) : null;
  const validity = !row.version || !live ? null
    : !terms.valid_until ? { tone: 'neutral', text: 'Validade da sua proposta não informada' }
      : days < 0 ? { tone: 'danger', text: `Validade da sua proposta venceu em ${formatDate(terms.valid_until)}`, lapsed: ownValidityAdvice(row.rfq_status) }
        : days <= 5 ? { tone: 'warning', text: `Sua proposta vale até ${formatDate(terms.valid_until)} (${relativeDays(terms.valid_until)})` }
          : { tone: 'neutral', text: `Sua proposta vale até ${formatDate(terms.valid_until)}` };
  return { missing, validity, expiring: Boolean(validity && validity.tone !== 'neutral') };
}
function proposalHref(ctx, row) { return ctx.href(`/provider/proposal.html?proposal=${encodeURIComponent(row.proposal_id)}`); }

function opportunityRow(ctx, row) {
  const state = assignmentState(row);
  const pending = proposalPending(row);
  const days = daysUntil(row.response_deadline);
  const cta = { todo: row.has_draft ? 'Continuar' : 'Responder', outdated: 'Revisar proposta', sent: row.rfq_status === 'comparing' ? 'Ver' : 'Ver ou revisar', closed: 'Ver' }[state.key];
  return el('article', { class: `opportunity state-${state.key}`, id: `rfq-${row.rfq_id}` }, [
    el('div', { class: 'opportunity-main' }, [
      el('p', { class: 'opportunity-kicker', text: [row.buyer_name, productLabel(row.product, { short: true })].filter(Boolean).join(' · ') }),
      el('h2', { class: 'opportunity-title' }, el('a', { class: 'stretched', href: proposalHref(ctx, row), text: row.title })),
      el('p', { class: 'opportunity-meta', text: `${demandHeadline({ product: row.product, demand: row.demand })} · revisão ${row.rfq_revision || 1}${OPEN.includes(row.rfq_status) ? ` · ${row.response_deadline ? `prazo ${formatDate(row.response_deadline)}` : 'sem prazo definido'}` : ''}` }),
      pending.missing.length ? el('p', { class: 'opportunity-pending warn-text small', text: `${pending.missing.length === 1 ? 'Condição obrigatória não informada' : 'Condições obrigatórias não informadas'} na versão enviada: ${pending.missing.join(', ')}` }) : null,
      pending.validity ? el('p', { class: `opportunity-pending small${pending.validity.tone === 'neutral' ? ' muted' : ' warn-text'}`, text: `${pending.validity.text}${pending.validity.lapsed && !OPEN.includes(row.rfq_status) ? `. ${pending.validity.lapsed}` : ''}` }) : null
    ]),
    el('div', { class: 'opportunity-side' }, [
      pill(state, { size: 'sm' }),
      OPEN.includes(row.rfq_status) && row.response_deadline ? el('span', { class: `opportunity-deadline${days !== null && days >= 0 && days <= 2 ? ' urgent' : ''}` }, [icon('clock', { size: 12 }), textSpan(days !== null && days < 0 ? `Prazo informado passou ${relativeDays(row.response_deadline)}` : `Prazo ${relativeDays(row.response_deadline)}`)]) : null,
      el('span', { class: 'opportunity-cta', 'aria-hidden': 'true' }, [textSpan(cta), icon('chevronRight', { size: 14 })])
    ])
  ]);
}

// Aceitar participa do processo; não envia proposta nem compromete crédito.
// Quem confirma vê isso antes; sucesso só com a resposta do servidor.
export const ACCEPT_MEANING = 'Aceitar libera a solicitação completa para a sua instituição e registra a participação no processo. Não envia proposta, não aprova crédito e não assume compromisso: a proposta é um envio separado, revisado antes.';
// Offline antes do envio (status 0 sem código) nunca chegou ao servidor; queda, timeout ou 5xx depois do envio são incertos.
const uncertainWrite = (error) => !(error.status === 0 && !error.code) && (!error.status || error.status >= 500 || ['network_error', 'timeout'].includes(error.code));
/** Mensagem de convite que não deu certo, sem confirmar nem negar o que não se sabe. */
export function inviteFailure(error, { retried = false } = {}) {
  if (uncertainWrite(error)) return 'A resposta não confirmou o aceite. Atualize o portal: se a solicitação aparecer em Oportunidades, o convite já foi aceito; não é preciso aceitar de novo.';
  if (error.code === 'invite_invalid' && retried) return 'O convite não pôde ser usado agora. Como a tentativa anterior ficou sem confirmação, ele pode já ter sido aceito por esta conta: confira em Oportunidades antes de pedir um novo link.';
  if (error.code === 'invite_invalid' || error.code === 'invite_unavailable') return `${error.message} Peça um novo link à empresa se precisar participar.`;
  if (error.status === 403) return 'Sua conta não pode aceitar convites por esta organização. Nada foi registrado; peça acesso a quem administra a instituição no Arandu.';
  return error.message;
}
const triedInvites = new Set();
// Token de convite pendente durante o login: só sessionStorage desta aba
// (mesma origem, apagado ao fechar), nunca URL, cookie ou servidor.
const PENDING_INVITE = 'arandu.pending-invite';
export const pendingInvite = {
  read() { try { const value = sessionStorage.getItem(PENDING_INVITE) || ''; return /^[0-9a-f]{64}$/.test(value) ? value : ''; } catch { return ''; } },
  keep(value) { try { sessionStorage.setItem(PENDING_INVITE, value); } catch { /* sem armazenamento: a pessoa cola o token de novo */ } },
  clear() { try { sessionStorage.removeItem(PENDING_INVITE); } catch { /* nada a limpar */ } }
};

async function acceptInvite(ctx, invite, { button: trigger = null } = {}) {
  const ok = await confirmDialog({ title: invite.buyer_name ? `Aceitar o convite de ${invite.buyer_name}?` : 'Aceitar o convite?', confirmLabel: 'Aceitar convite', description: ACCEPT_MEANING,
    body: el('p', { class: 'small', text: [invite.title, productLabel(invite.product, { short: true }), invite.response_deadline ? `prazo ${formatDate(invite.response_deadline)}` : 'sem prazo informado'].filter(Boolean).join(' · ') }) });
  if (!ok) return false;
  if (trigger) trigger.disabled = true;
  const retried = triedInvites.has(invite.demo_token);
  triedInvites.add(invite.demo_token);
  try {
    const result = await ctx.send('invites/accept', { token: invite.demo_token, provider_organization_id: ctx.organization.id });
    toast('Convite aceito. A solicitação já está nas suas oportunidades.');
    if (result.proposal_id) location.assign(ctx.href(`/provider/proposal.html?proposal=${encodeURIComponent(result.proposal_id)}`));
    else location.assign(ctx.href('/provider/rfqs.html'));
    return true;
  } catch (error) {
    const unknown = uncertainWrite(error);
    toast(inviteFailure(error, { retried }), 'error', unknown || retried ? { action: button('Atualizar portal', { size: 'sm', onClick: () => location.reload() }) } : undefined);
    // Sem confirmação, o botão não volta a enviar às cegas: a pessoa atualiza e confere.
    if (trigger) trigger.disabled = unknown;
    return false;
  }
}

export async function providerHome(ctx) {
  const rows = ctx.data.assignments || [];
  const invites = ctx.data.pending_invites || [];
  ctx.header({ title: 'Portal da instituição', subtitle: `${greeting(ctx.viewer?.name)} · ${ctx.organization.legal_name}` });
  const root = el('div', { class: 'provider-home' });
  // O resumo lê até `coverage.limit` oportunidades: só está truncado quando
  // veio cheio. Com menos linhas que o limite, a lista é a carteira inteira.
  const coverage = ctx.data.assignment_coverage;
  const truncated = coverage?.complete === false && rows.length >= (Number(coverage.limit) || 200);
  if (truncated) root.append(el('p', { class: 'muted', role: 'note' }, [textSpan('Resumo de até 200 oportunidades. '), linkButton('Consultar todas as páginas', ctx.href('/provider/rfqs.html'))]));

  // Prazo informado que já passou não é o mais urgente: vai depois dos que
  // ainda estão no prazo (o servidor decide se ainda aceita a resposta).
  const lapsed = (row) => daysUntil(row.response_deadline) !== null && daysUntil(row.response_deadline) < 0;
  const todo = rows.filter((row) => ['todo', 'outdated'].includes(assignmentState(row).key))
    .sort((a, b) => Number(lapsed(a)) - Number(lapsed(b)) || String(a.response_deadline || '9999').localeCompare(String(b.response_deadline || '9999')));
  let hero;
  // O que vence primeiro manda: um rascunho que encerra em 3 dias vem antes de
  // um convite que encerra em 6.
  const deadline = (value) => String(value || '9999');
  const inviteFirst = invites.length && (!todo.length || deadline([...invites].sort((a, b) => deadline(a.response_deadline).localeCompare(deadline(b.response_deadline)))[0].response_deadline) <= deadline(todo[0].response_deadline));
  if (inviteFirst) {
    const invite = [...invites].sort((a, b) => deadline(a.response_deadline).localeCompare(deadline(b.response_deadline)))[0];
    const accept = button('Aceitar convite', { variant: 'primary', iconName: 'check', onClick: (event) => acceptInvite(ctx, invite, { button: event.currentTarget }) });
    // buyer_name é opcional na API: sem ele, nada de comprador inventado nem "undefined".
    hero = { title: invite.buyer_name ? `Aceite o convite de ${invite.buyer_name}` : `Aceite o convite: ${invite.title}`, text: `${invite.buyer_name ? `${invite.title} · ` : ''}${productLabel(invite.product, { short: true })}${invite.response_deadline ? ` · prazo ${relativeDays(invite.response_deadline)}` : ''}`, action: accept };
  } else if (todo.length) {
    const next = todo[0];
    const state = assignmentState(next);
    hero = { title: state.key === 'outdated' ? `Revise sua proposta: ${next.title}` : `Responda: ${next.title}`,
      text: state.key === 'outdated' ? `A empresa publicou a revisão ${next.rfq_revision}. Sua proposta responde à revisão ${next.submitted_rfq_revision}.`
        : [next.buyer_name, lapsed(next) ? `o prazo informado (${formatDate(next.response_deadline)}) já passou; a coleta continua aberta e o envio só vale se o servidor aceitar` : `${next.buyer_name ? 'prazo' : 'Prazo'} ${relativeDays(next.response_deadline) || 'não definido'}`, next.has_draft ? 'rascunho salvo' : null].filter(Boolean).join(' · '),
      action: linkButton(state.key === 'outdated' ? 'Revisar proposta' : next.has_draft ? 'Continuar resposta' : 'Responder agora', proposalHref(ctx, next), { variant: 'primary', iconName: 'arrowRight' }) };
  } else if (rows.some((row) => OPEN.includes(row.rfq_status) && proposalPending(row).expiring)) {
    const next = rows.filter((row) => OPEN.includes(row.rfq_status) && proposalPending(row).expiring).sort((a, b) => String(a.terms?.valid_until).localeCompare(String(b.terms?.valid_until)))[0];
    hero = { title: `Confira a validade da sua proposta: ${next.title}`, text: `${proposalPending(next).validity.text}. A coleta ainda está aberta: você pode enviar uma nova versão.`,
      action: linkButton('Ver ou revisar proposta', proposalHref(ctx, next), { variant: 'primary', iconName: 'arrowRight' }) };
  } else if (rows.some((row) => proposalPending(row).validity?.lapsed)) {
    // Coleta encerrada: nova versão não entra, mas a empresa ainda está escolhendo e só a instituição sabe se mantém as condições.
    const next = rows.find((row) => proposalPending(row).validity?.lapsed);
    hero = { title: `Diga se a sua proposta continua valendo: ${next.title}`, text: `${proposalPending(next).validity.text}, e a empresa ainda está avaliando. ${proposalPending(next).validity.lapsed}`,
      action: linkButton('Abrir a proposta', proposalHref(ctx, next), { variant: 'primary', iconName: 'arrowRight' }) };
  } else {
    hero = { title: rows.length ? (truncated ? 'Nenhuma pendência nesta seleção' : 'Nada pendente agora') : 'Nenhuma oportunidade ainda', text: rows.length ? 'Suas propostas foram enviadas. Você será avisado se a empresa revisar a solicitação ou comentar.' : 'Quando uma empresa convidar a sua instituição, a oportunidade aparece aqui.', action: null };
  }
  root.append(el('section', { class: 'next-hero', id: 'provider-status', 'aria-labelledby': 'next-hero-title' }, [
    el('span', { class: 'next-step-kicker', text: 'Sua próxima ação' }),
    el('h2', { class: 'next-hero-title', id: 'next-hero-title', text: hero.title }),
    el('p', { class: 'next-hero-text', text: hero.text }), hero.action
  ]));

  if (invites.length) {
    root.append(card({ id: 'convites', title: 'Convites recebidos', subtitle: 'Aceitar libera a solicitação completa e registra a participação. Não envia proposta nem aprova crédito: você decide depois se responde.',
      body: el('ul', { class: 'invite-cards', role: 'list' }, invites.map((invite) => el('li', { class: 'invite-card' }, [
        el('div', {}, [el('p', { class: 'opportunity-kicker', text: [invite.buyer_name, productLabel(invite.product, { short: true })].filter(Boolean).join(' · ') }), el('p', { class: 'invite-title', text: invite.title }),
          mutedText(`Recebido ${timeAgo(invite.created_at)} · ${!invite.response_deadline ? 'sem prazo informado' : daysUntil(invite.response_deadline) < 0 ? `o prazo informado (${formatDate(invite.response_deadline)}) já passou; o aceite depende de o convite ainda estar válido` : `prazo ${formatDate(invite.response_deadline)}`}`)]),
        // A ação principal já está no destaque acima: aqui o botão não compete com ela.
        button('Aceitar', { variant: inviteFirst ? 'secondary' : 'primary', size: 'sm', iconName: 'check', attrs: { 'aria-label': `Aceitar convite: ${invite.title}` }, onClick: (event) => acceptInvite(ctx, invite, { button: event.currentTarget }) })
      ]))) }));
  }
  // Caixa por estado: o que ainda não foi começado, o que tem rascunho, o que
  // foi enviado e o que encerrou — cada grupo com o que falta fazer nele.
  const key = (row) => assignmentState(row).key;
  const groups = [
    ['Para responder', 'Ainda sem proposta, ou a solicitação mudou depois do seu envio.', rows.filter((row) => key(row) === 'outdated' || (key(row) === 'todo' && !row.has_draft))],
    ['Rascunhos', 'Salvos só para a sua instituição. A empresa não vê até você enviar.', rows.filter((row) => key(row) === 'todo' && row.has_draft)],
    ['Enviadas', 'Cada alteração cria uma nova versão; as anteriores ficam no histórico da proposta.', rows.filter((row) => key(row) === 'sent')],
    ['Encerradas', null, rows.filter((row) => key(row) === 'closed')]
  ];
  for (const [title, subtitle, list] of groups) {
    if (!list.length) continue;
    root.append(card({ title: `${title} (${list.length})`, subtitle, flush: true, body: el('div', { class: 'opportunity-list' }, list.map((row) => opportunityRow(ctx, row))) }));
  }
  // Fronteira visível: o portal mostra só o que é desta instituição.
  if (rows.length || invites.length) root.append(el('p', { class: 'muted small provider-scope', role: 'note' }, [icon('shield', { size: 14 }),
    textSpan(` Você vê apenas as solicitações para as quais ${ctx.organization.legal_name} foi convidada, e apenas as suas propostas. Propostas de outras instituições e a comparação da empresa nunca aparecem aqui.`)]));
  if (!rows.length && !invites.length) root.append(card({ title: 'Recebeu um link de convite?', body: [el('p', { class: 'muted', text: 'Abra o link que a empresa enviou ou cole o código do convite.' }), linkButton('Aceitar convite', ctx.href('/provider/invite.html'), { iconName: 'send' })] }));
  return root;
}

export async function providerRfqs(ctx) {
  let rows = ctx.data.assignments || [];
  const paged = Boolean(ctx.data.assignment_page);
  ctx.header({ title: 'Oportunidades', subtitle: 'Solicitações para as quais a sua instituição foi convidada.' });
  // Primeira página vazia e sem continuação: a instituição ainda não tem oportunidades
  // (paginado ou não). Com mais páginas, não é "nenhuma" — é só esta página.
  if (!rows.length && (!paged || !ctx.data.assignment_page.has_more)) return emptyState({ title: 'Nenhuma oportunidade ainda', text: 'Oportunidades aparecem aqui quando uma empresa convida a sua instituição e o convite é aceito. O convite chega por um link enviado pela empresa; se você recebeu um, abra-o ou cole o código na página de convite.', iconName: 'inbox', action: linkButton('Aceitar convite', ctx.href('/provider/invite.html'), { iconName: 'send' }) });
  const filters = el('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar oportunidades' });
  const list = el('div', { class: 'opportunity-list card card-flush' });
  let active = '';
  const options = [['', 'Todas'], ['todo', 'Para responder'], ['sent', 'Enviadas'], ['closed', 'Encerradas']];
  const draw = () => {
    for (const chip of filters.children) { const key = chip.dataset.value; chip.querySelector('.chip-count').textContent = String(key ? rows.filter(row => assignmentState(row).key === key || (key === 'todo' && assignmentState(row).key === 'outdated')).length : rows.length); }
    const visible = rows.filter((row) => !active || assignmentState(row).key === active || (active === 'todo' && assignmentState(row).key === 'outdated'));
    list.replaceChildren(...(visible.length ? visible.map((row) => opportunityRow(ctx, row)) : [emptyState({ title: paged ? 'Nada neste filtro nesta página' : 'Nada neste filtro', text: paged ? 'Os filtros valem para a página exibida; outras páginas podem ter oportunidades nesta situação.' : undefined, compact: true })]));
  };
  for (const [value, label] of options) {
    const count = value ? rows.filter((row) => assignmentState(row).key === value || (value === 'todo' && assignmentState(row).key === 'outdated')).length : rows.length;
    const chip = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(value === active), dataset: { value } }, [textSpan(label), el('span', { class: 'chip-count', text: String(count) })]);
    chip.addEventListener('click', () => { active = value; for (const node of filters.children) node.setAttribute('aria-pressed', String(node.dataset.value === value)); draw(); });
    filters.append(chip);
  }
  draw();
  if (location.hash.startsWith('#rfq-')) queueMicrotask(() => document.querySelector(location.hash)?.scrollIntoView({ block: 'center' }));
  const root = el('div', { class: 'stack' }, [el('div', { class: 'toolbar-chips' }, filters), list]);
  if (paged) {
    let info = ctx.data.assignment_page, current = null;
    const cursors = [];
    const note = el('p', { class: 'muted', role: 'status' });
    const retry = button('Tentar novamente', { onClick: () => load(current) });
    retry.hidden = true;
    const previous = button('Página anterior', { onClick: () => load(cursors.pop() ?? null) });
    const next = button('Próxima página', { onClick: () => { cursors.push(current); load(info.next_cursor); } });
    const update = () => {
      note.textContent = `${rows.length} oportunidades nesta página. ${info.has_more ? 'Há mais oportunidades.' : 'Fim deste recorte.'} Os filtros se aplicam a esta página.`;
      previous.disabled = cursors.length === 0; next.disabled = !info.has_more;
    };
    async function load(cursor) {
      current = cursor; previous.disabled = true; next.disabled = true; retry.hidden = true;
      note.textContent = 'Carregando oportunidades…';
      const q = new URLSearchParams({ organization_id: ctx.orgId, paged: '1', limit: '25' });
      if (cursor) q.set('cursor', cursor);
      try {
        const result = await ctx.api(`assignments?${q}`);
        if (!Array.isArray(result.rows) || !result.page || (result.page.has_more && !result.page.next_cursor)) throw new Error('invalid page');
        rows = result.rows; info = result.page;
        ctx.data.assignments = rows; ctx.data.assignment_page = info;
        draw(); update();
      } catch (error) {
        rows = []; draw();
        note.textContent = error.status === 401 ? 'Sua sessão expirou. Entre novamente.' : error.status === 403 ? 'Você não tem acesso a estas oportunidades.' : 'Não foi possível carregar esta página. Tente novamente.';
        retry.hidden = error.status === 401 || error.status === 403;
        previous.disabled = cursors.length === 0;
      }
    }
    update(); root.append(note, el('div', { class: 'toolbar' }, [previous, next, retry]));
  }
  return root;
}

// ------------------------------------------------------------- proposta
const REQUIRED_FIRST = {
  credit: [['Condições principais', ['institution', 'product_name', 'offered_amount', 'term_months', 'index', 'index_percentage', 'index_spread', 'interest_rate_month']], ['Custo e amortização', ['cet_year', 'fees_amount', 'declared_total_cost', 'amortization', 'grace_months']], ['Garantias, prazo e observações', ['collateral_required', 'valid_until', 'contracting_days', 'conditions_precedent', 'notes']], ['Contratação parcial', ['accepts_partial_award', 'min_award_amount', 'max_award_amount']]],
  acquiring: [['Condições principais', ['institution', 'product_name', 'mdr_debit', 'mdr_credit_cash']], ['Demais taxas e liquidação', ['mdr_credit_installment', 'pix_fee', 'anticipation_rate', 'settlement_days', 'terminal_rent', 'gateway_cost']], ['Contrato e observações', ['contract_months', 'early_exit_penalty', 'chargeback_terms', 'extra_services', 'valid_until', 'contracting_days', 'conditions_precedent', 'notes']]]
};

// Prefixada tem taxa mensal; em CDI, IPCA ou outro índice, a taxa é o índice mais o spread, ou um percentual do CDI.
const RATE_HINTS = { index: 'Pré-fixado ou em branco: a taxa é a mensal.', index_percentage: 'Em 110% do CDI, informe 110 e deixe o spread em branco.', interest_rate_month: 'Dispensada quando o índice já define a taxa.' };
const rateGap = (index) => (index === 'cdi' ? 'Informe o percentual do CDI, o spread ou esta taxa.' : index && index !== 'pre' ? 'Informe o spread do índice ou esta taxa.' : 'Obrigatório para enviar.');

export async function providerProposal(ctx) {
  const rows = ctx.data.assignments || [];
  const wanted = new URLSearchParams(location.search).get('proposal');
  let assignment = rows.find((row) => row.proposal_id === wanted) || (!wanted ? rows.find((row) => ['todo', 'outdated'].includes(assignmentState(row).key)) || rows[0] : null);
  if (wanted && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) {
    try {
      const result = await ctx.api(`assignments?organization_id=${ctx.orgId}&proposal_id=${encodeURIComponent(wanted)}`);
      assignment = result.rows?.find(row=>row.proposal_id === wanted);
    } catch (error) { return errorState({error, onRetry:()=>ctx.reload()}); }
  }
  if (!assignment) {
    ctx.header({ title: 'Responder proposta', crumbs: [{ label: 'Oportunidades', href: ctx.href('/provider/rfqs.html') }] });
    return emptyState({ title: wanted ? 'Proposta não encontrada' : 'Nada para responder', text: wanted ? 'Este link não pertence à sua instituição ou a solicitação foi removida.' : 'Aceite um convite para responder a uma solicitação.', iconName: 'inbox',
      action: linkButton('Ver oportunidades', ctx.href('/provider/rfqs.html'), { iconName: 'arrowRight' }) });
  }
  const spec = PRODUCTS[PRODUCT_IDS.includes(assignment.product) ? assignment.product : 'credit'];
  const state = assignmentState(assignment);
  const open = OPEN.includes(assignment.rfq_status);
  const days = daysUntil(assignment.response_deadline);
  ctx.header({ crumbs: [{ label: 'Oportunidades', href: ctx.href('/provider/rfqs.html') }, { label: assignment.title }], title: assignment.title,
    // Quem pediu vem no topo, também no celular: a instituição responde sabendo a quem.
    meta: [tag(productLabel(assignment.product, { short: true })), pill(state),
      assignment.buyer_name ? el('span', { class: 'meta-item meta-buyer' }, [icon('building', { size: 14 }), textSpan(`Solicitado por ${assignment.buyer_name}`)]) : null,
      el('span', { class: 'meta-item' }, [icon('repeat', { size: 14 }), textSpan(`Revisão ${assignment.rfq_revision || 1} da solicitação`)]),
      assignment.response_deadline ? el('span', { class: `meta-item${open && days !== null && days <= 2 ? ' urgent' : ''}` }, [icon('calendar', { size: 14 }), textSpan(`Prazo ${formatDate(assignment.response_deadline)}${open ? ` · ${relativeDays(assignment.response_deadline)}` : ''}`)]) : null] });
  const root = el('div', { class: 'split provider-proposal' });

  // Estado da proposta em linguagem direta.
  const status = el('div', { class: 'proposal-status', role: 'status' });
  const setStatus = (kind, title, text) => status.replaceChildren(el('div', { class: `callout callout-${kind}` }, [icon(kind === 'success' ? 'checkCircle' : kind === 'warning' ? 'alert' : 'info'), el('div', {}, [textStrong(title), text ? el('p', { text }) : null])]));
  const outcome = open ? null : institutionOutcome(assignment);
  const own = proposalPending(assignment).validity, lapsed = own?.lapsed ? `${own.text}. ${own.lapsed}` : null;
  if (outcome) setStatus(lapsed ? 'warning' : 'info', outcome.title, [outcome.text, lapsed].filter(Boolean).join(' '));
  else if (state.key === 'outdated') {
    setStatus('warning', `A solicitação mudou desde a sua proposta (revisão ${assignment.submitted_rfq_revision} → ${assignment.rfq_revision}).`, 'Confira o que mudou e envie uma nova versão se necessário. A versão anterior continua registrada.');
    const review = el('div', {class:'revision-review', 'aria-live':'polite'});
    status.querySelector('.callout > div').append(review);
    let reading = false;
    const loadRevisions = async () => {
      if (reading) return;
      reading = true;
      review.replaceChildren(loading('Conferindo as revisões da solicitação…'));
      try {
        const {rows: revisions} = await ctx.api(`rfq-revisions?organization_id=${ctx.orgId}&rfq_id=${encodeURIComponent(assignment.rfq_id)}&from_revision=${assignment.submitted_rfq_revision}&to_revision=${assignment.rfq_revision}`);
        const before = revisions?.find(row => row.revision === assignment.submitted_rfq_revision)?.snapshot;
        const after = revisions?.find(row => row.revision === assignment.rfq_revision)?.snapshot;
        if (!before || !after) throw new Error('Não recuperamos as duas revisões autorizadas. Confira a demanda atual ao lado antes de revisar sua proposta.');
        const changes = revisionDiff(assignment.product, before, after);
        review.replaceChildren(changes.length ? el('ul', {class:'diff-list'}, changes.map(change => el('li', {}, [el('span', {class:'diff-label', text:`${change.label}: `}), el('span', {class:'diff-before', text:change.before}), ' → ', el('span', {class:'diff-after', text:change.after})])))
          : el('p', {class:'small', text:'Nenhuma diferença nos campos comparáveis dessas duas revisões. Confira também os documentos e esclarecimentos atuais.'}));
      } catch (error) { review.replaceChildren(errorState({error, onRetry:loadRevisions})); }
      finally { reading = false; }
    };
    loadRevisions();
  } else if (assignment.version && lapsed) setStatus('warning', `Proposta enviada · versão ${assignment.version}, com a validade vencida`, `${lapsed} A versão anterior continua registrada para a empresa.`);
  else if (assignment.version) setStatus('success', `Proposta enviada · versão ${assignment.version}`, `Respondendo à revisão ${assignment.submitted_rfq_revision || assignment.rfq_revision}. Alterações criam uma nova versão; a anterior continua registrada para a empresa.`);
  else if (days !== null && days < 0) setStatus('warning', 'O prazo de resposta já passou.', 'A empresa ainda não encerrou a coleta, então o envio continua possível, mas a proposta fica registrada como enviada após o prazo.');
  else setStatus('info', 'Rascunho — ainda não enviado.', 'A empresa só vê sua proposta depois que você enviar. O rascunho é salvo automaticamente e é visível apenas para a sua instituição.');

  // Formulário em blocos: o obrigatório primeiro, o resto sob demanda.
  const form = el('form', { id: 'proposal-form', class: 'proposal-form', novalidate: true });
  const specs = Object.fromEntries(spec.proposalFields.map((item) => [item.key, item]));
  const wraps = new Map();
  (REQUIRED_FIRST[assignment.product] || []).forEach(([title, keys], index) => {
    const grid = el('div', { class: 'field-grid' });
    for (const key of keys) {
      const item = specs[key];
      if (!item) continue;
      const control = catalogControl(item, assignment.terms?.[key] ?? null);
      control.setAttribute('aria-label', item.label);
      if (key === 'institution' && !control.value) control.value = ctx.organization.legal_name;
      const wrap = field({ label: item.label, control, required: Boolean(item.required), hint: assignment.product === 'credit' ? RATE_HINTS[key] : null, className: item.type === 'text' && (item.max ?? 0) > 400 ? 'span-2' : '' });
      wraps.set(key, wrap);
      grid.append(wrap);
    }
    if (index === 0) form.append(el('fieldset', { class: 'form-section' }, [el('legend', { class: 'form-section-title', text: title }), grid]));
    else form.append(el('details', { class: 'form-section collapsible', open: Object.keys(assignment.terms || {}).some((key) => keys.includes(key)) || null }, [el('summary', { class: 'form-section-title', text: `${title} (opcional)` }), grid]));
  });
  const note = el('input', { name: '__note', maxlength: '1000', placeholder: 'Ex.: ajustamos a carência conforme a revisão 3' });
  form.append(field({ label: 'Nota para a empresa', control: note, optionalLabel: true, hint: 'Aparece junto da versão enviada.' }));
  const completion = el('p', { class: 'completion', role: 'status', 'aria-live': 'polite' });
  const indicator = saveIndicator('idle', 'Rascunho ainda não salvo');
  const saveButton = button('Salvar agora', { size: 'sm', iconName: 'check', attrs: { id: 'save-draft' } });
  // O nome acessível é completo; no celular o texto visível encurta para caber em uma linha.
  const submitLabel = () => [textSpan('Revisar e enviar'), el('span', { class: 'label-extra', text: ' proposta' })];
  const submit = el('button', { type: 'submit', class: 'btn btn-primary', 'aria-label': 'Revisar e enviar proposta' }, [icon('send'), el('span', { class: 'btn-label' }, submitLabel())]);
  form.append(el('div', { class: 'proposal-bar' }, [el('div', { class: 'proposal-bar-status' }, [completion, indicator.node]), el('div', { class: 'proposal-bar-actions' }, [saveButton, submit])]),
    mutedText('Depois do envio, cada alteração cria uma nova versão. A empresa vê todas as versões, com data e a revisão da solicitação que cada uma respondeu.'));

  const values = () => {
    const entries = formValues(form);
    delete entries.__note;
    for (const [key, value] of Object.entries(entries)) if (value === '') delete entries[key];
    // Campo que só existe em CDI: fora dele fica escondido, e o que foi digitado antes não vai junto.
    if (entries.index !== 'cdi') delete entries.index_percentage;
    return entries;
  };
  const updateCompletion = () => {
    const current = values();
    const share = wraps.get('index_percentage');
    if (share) share.hidden = current.index !== 'cdi';
    const required = requiredProposalFields(assignment.product, current), missing = required.filter((item) => current[item.key] === undefined);
    // O asterisco acompanha o que está digitado: com a taxa definida pelo índice, a mensal deixa de ser obrigatória.
    for (const item of spec.proposalFields.filter((entry) => entry.required)) {
      const needed = required.includes(item), mark = wraps.get(item.key)?.querySelector('.req'), control = form.elements.namedItem(item.key);
      if (mark) mark.hidden = !needed;
      if (control) control.required = needed;
    }
    completion.replaceChildren(icon(missing.length ? 'edit' : 'checkCircle', { size: 14 }), textSpan(missing.length ? `${required.length - missing.length} de ${required.length} campos obrigatórios · falta ${missing.map((item) => item.label.replace(/\s*\(.*\)$/, '')).join(', ')}` : 'Campos obrigatórios completos'));
  };
  updateCompletion();
  if (!open) { for (const control of form.querySelectorAll('input,select,textarea,button')) control.disabled = true; }

  let revision = 0;
  let dirty = false;
  let blocked = false;
  let timer;
  let chain = Promise.resolve();
  let ready = Promise.resolve();
  let saving = 0;
  let sending = false;
  const save = async () => {
    if (!dirty || blocked || !open) return;
    clearTimeout(timer);
    const terms = values();
    dirty = false;
    saving += 1;
    indicator.set('saving', 'Salvando…');
    chain = chain.then(async () => {
      await ready;
      const result = await ctx.send('proposal-draft', { proposal_id: assignment.proposal_id, terms, expected_revision: revision, base_version: assignment.version || 0 }, 'PATCH');
      revision = result.revision;
      indicator.set(dirty ? 'dirty' : 'saved', dirty ? 'Alterações não salvas…' : `Rascunho salvo às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
    }).catch((error) => {
      dirty = true;
      blocked = error.status === 409;
      indicator.set(blocked ? 'conflict' : 'error', blocked ? 'Rascunho alterado em outra aba — recarregue a página' : 'Falha ao salvar — use “Salvar agora”');
      if (blocked) toast('Este rascunho mudou em outra aba ou a proposta já foi enviada. Recarregue para continuar com a versão mais recente.', 'error', { action: button('Recarregar', { size: 'sm', onClick: () => location.reload() }) });
    }).finally(() => { saving -= 1; });
    await chain;
  };
  if (open) {
    ready = ctx.api(`proposal-draft?proposal_id=${encodeURIComponent(assignment.proposal_id)}`).then(({ draft }) => {
      if (!draft) { indicator.set('idle', assignment.version ? 'Sem alterações desde o envio' : 'Rascunho ainda não salvo'); return; }
      revision = draft.revision;
      if (dirty) return;
      for (const [key, value] of Object.entries(draft.terms || {})) {
        const input = form.elements.namedItem(key);
        if (input && value !== null && value !== undefined) { input.value = String(value); input.dispatchEvent(new Event('field:sync')); }
      }
      updateCompletion();
      indicator.set('saved', `Rascunho recuperado (salvo ${formatDateTime(draft.updated_at)})`);
    }).catch((error) => indicator.set('error', `Não foi possível carregar o rascunho: ${error.message}`));
    const touched = (event) => {
      wraps.get(event.target.name)?.setError('');
      if (['index', 'index_spread', 'index_percentage'].includes(event.target.name)) wraps.get('interest_rate_month')?.setError('');
      dirty = true;
      updateCompletion();
      if (blocked) return;
      indicator.set('dirty', 'Alterações não salvas…');
      clearTimeout(timer);
      timer = setTimeout(save, 900);
    };
    form.addEventListener('input', touched);
    form.addEventListener('change', touched);
    saveButton.addEventListener('click', () => { if (!blocked) { dirty = true; save(); } });
    // Mesma proteção do editor de solicitação: antes, fechar a aba na espera do
    // salvamento automático (ou depois de uma falha de rede) perdia o que foi
    // digitado sem aviso, e a volta da conexão não tentava salvar de novo.
    const pendingChanges = () => form.isConnected && !blocked && !sending && (dirty || saving > 0);
    window.addEventListener('online', () => { if (pendingChanges() && dirty) save(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && pendingChanges() && dirty) save(); });
    window.addEventListener('beforeunload', (event) => {
      if (!pendingChanges()) return;
      if (dirty) save();
      if (!(__ARANDU_DEMO__ && ctx.mode === 'demo')) event.preventDefault();
    });
  }

  onSubmit(form, async (event) => {
    event.preventDefault();
    const terms = values();
    let firstInvalid = null;
    for (const item of requiredProposalFields(assignment.product, terms)) {
      if (terms[item.key] === undefined) { wraps.get(item.key)?.setError(item.key === 'interest_rate_month' ? rateGap(terms.index) : 'Obrigatório para enviar.'); firstInvalid ||= form.elements.namedItem(item.key); }
    }
    for (const control of form.querySelectorAll('input[type=number], [data-typed]')) if (control.value !== '' && !control.checkValidity()) { wraps.get(control.name)?.setError(control.validationMessage); firstInvalid ||= control; }
    if (firstInvalid) { firstInvalid.closest('details')?.setAttribute('open', ''); firstInvalid.focus(); toast('Preencha os campos obrigatórios antes de enviar.', 'error'); return; }
    clearTimeout(timer);
    if (dirty) await save();
    await chain;
    if (blocked) { toast('Recarregue a página para resolver o conflito de rascunho.', 'error'); return; }
    const summary = el('dl', { class: 'deflist deflist-2' }, spec.proposalFields.filter((item) => terms[item.key] !== undefined).map((item) =>
      el('div', { class: 'deflist-row' }, [el('dt', { text: item.label }), el('dd', { text: fieldValue(item, terms[item.key]) })])));
    // Nada disso é obrigatório para enviar; sem isso a proposta chega e fica fora do plano de caixa da empresa, que teria de pedir de novo.
    const gaps = assignment.product === 'credit' ? proposalCashflowMissing(terms) : [];
    let completing = null;
    const gapNote = gaps.length ? el('div', { class: 'callout callout-info', id: 'proposal-gaps' }, [icon('info'), el('div', { class: 'stack' }, [textSpan(proposalCompletionText(gaps)),
      el('div', {}, button('Completar agora', { size: 'sm', onClick: (event) => { completing = gaps.map((gap) => gap.field); event.currentTarget.closest('dialog').close('cancel'); } }))])]) : null;
    // Data já passada costuma vir da versão anterior: a empresa leria a proposta nova como vencida.
    const until = proposalValidity(terms, todayIso());
    const lateNote = until?.expired ? el('div', { class: 'callout callout-warning', id: 'proposal-late' }, [icon('alert'), el('div', { class: 'stack' }, [textSpan(`A validade informada, ${formatDate(until.on)}, já passou. A empresa vai receber esta versão como vencida.`),
      el('div', {}, button('Corrigir a validade', { size: 'sm', onClick: (event) => { completing = ['valid_until']; event.currentTarget.closest('dialog').close('cancel'); } }))])]) : null;
    const ok = await confirmDialog({ title: assignment.version ? `Enviar a versão ${assignment.version + 1}?` : 'Enviar proposta?', confirmLabel: 'Enviar proposta',
      description: `A empresa verá estas condições como resposta à revisão ${assignment.rfq_revision || 1} da solicitação.`, body: [lateNote, gapNote, summary].filter(Boolean) });
    if (!ok && completing) {
      // Tudo o que falta fica à vista, mesmo em seção recolhida; o foco vai para o primeiro.
      const controls = completing.map((key) => form.elements.namedItem(key)).filter(Boolean);
      for (const control of controls) control.closest('details')?.setAttribute('open', '');
      controls[0]?.focus();
    }
    if (!ok) return;
    submit.disabled = true;
    sending = true;
    submit.querySelector('.btn-label').textContent = 'Enviando…';
    try {
      const result = await ctx.send('proposals', { proposal_id: assignment.proposal_id, terms, note: note.value || null });
      toast(result.replay ? 'Nada mudou desde a última versão enviada.' : `Proposta enviada como versão ${result.version}.`);
      setTimeout(() => location.reload(), 600);
    } catch (error) {
      sending = false;
      submit.querySelector('.btn-label').replaceChildren(...submitLabel());
      if (uncertainWrite(error)) {
        // Envio sem confirmação: não reenviar às cegas; conferir a versão registrada no servidor.
        const before = assignment.version || 0;
        const check = button('Conferir envio', { size: 'sm', iconName: 'refresh', onClick: async () => {
          check.disabled = true;
          try {
            const found = (await ctx.api(`assignments?organization_id=${ctx.orgId}&proposal_id=${encodeURIComponent(assignment.proposal_id)}`)).rows?.find((row) => row.proposal_id === assignment.proposal_id);
            if (!found) throw new Error('Não encontramos esta proposta para a sua instituição. Atualize a página.');
            if ((found.version || 0) > before) { setStatus('success', `Proposta enviada · versão ${found.version}`, 'O envio foi registrado. Nada foi enviado de novo.'); setTimeout(() => location.reload(), 900); return; }
            setStatus('info', 'O envio não foi registrado.', 'Nenhuma nova versão consta no servidor. Seus dados continuam no formulário; revise e envie quando quiser.');
            submit.disabled = false;
          } catch (readError) { setStatus('warning', 'Ainda não foi possível conferir o envio.', readError.message); status.querySelector('.callout > div').append(check); }
          finally { check.disabled = false; }
        } });
        setStatus('warning', 'O envio não foi confirmado.', 'A proposta pode ter sido registrada. Confira antes de enviar de novo; seus dados continuam no formulário.');
        status.querySelector('.callout > div').append(check);
        status.scrollIntoView({ block: 'center' });
        return;
      }
      toast(error.status === 403 ? 'Sua conta não pode enviar propostas por esta instituição. Nada foi enviado.' : error.message, 'error');
      submit.disabled = false;
    }
  });

  // No celular o resumo do pedido vem antes do formulário: ninguém responde sem saber o que foi pedido.
  const peek = el('details', { class: 'demand-peek card' }, [
    el('summary', {}, [el('span', { class: 'demand-peek-title', text: assignment.buyer_name ? `O que ${assignment.buyer_name} pediu` : 'O que a empresa pediu' }), mutedText(demandHeadline({ product: assignment.product, demand: assignment.demand }), 'span')]),
    el('div', { class: 'card-body' }, definitionList(PRODUCTS[assignment.product].demandFields, assignment.demand, { columns: 1 }))
  ]);
  // Processo sem coleta aberta: nada editável na tela, só o que foi enviado.
  const formCard = open
    ? card({ title: assignment.version ? 'Suas condições' : 'Sua proposta', subtitle: 'Preencha o essencial; os demais blocos são opcionais e ajudam a empresa a comparar.', body: form })
    : card({ title: assignment.version ? `Condições enviadas (versão ${assignment.version})` : 'Nenhuma proposta enviada', subtitle: assignment.version ? 'Registro somente leitura. A coleta desta solicitação está encerrada.' : null,
      body: assignment.version ? definitionList(proposalTermFields(spec.id, assignment.terms), assignment.terms, { showMissing: true }) : emptyState({ title: 'A coleta encerrou sem proposta da sua instituição', compact: true }) });
  const proposalDocs = card({ title: 'Documentos da proposta', headingLevel: 3, subtitle: 'Anexe term sheet, minuta ou planilha de condições para a empresa compradora.', body: el('div', {}, loading()) });
  const buyerDocs = card({ title: 'Documentos da empresa', headingLevel: 3, subtitle: 'Arquivos que a empresa compartilhou com as instituições convidadas.', body: el('div', {}, loading()) });
  import('./documents.js').then(({ documentsPanel }) => {
    proposalDocs.querySelector('.card-body').replaceChildren(documentsPanel(ctx, { entityType: 'proposal', entityId: assignment.proposal_id, canUpload: open,
      shareLabel: 'Compartilhado com a empresa compradora', ownerLabel: 'Somente sua instituição' }));
    buyerDocs.querySelector('.card-body').replaceChildren(documentsPanel(ctx, { entityType: 'rfq', entityId: assignment.rfq_id, canUpload: false }));
  });
  const main = el('div', { class: 'split-main' }, [status, peek, formCard, proposalDocs]);
  const history = (assignment.history || []).length ? card({ title: 'Histórico de versões', headingLevel: 3, subtitle: 'Só as versões da sua instituição, como foram enviadas.', body: versionHistory(assignment, spec) }) : null;
  const side = el('div', { class: 'split-side' }, [
    card({ title: 'O que a empresa quer', subtitle: `${assignment.buyer_name || 'Empresa compradora'} · revisão ${assignment.rfq_revision || 1}`, body: [
      assignment.description ? el('p', { class: 'prose', text: assignment.description }) : null,
      definitionList(PRODUCTS[assignment.product].demandFields, assignment.demand, { columns: 1 }),
      el('p', { class: 'callout callout-info compact' }, [icon('lock', { size: 14 }), textSpan('Você não vê propostas de outras instituições, notas internas nem a comparação da empresa.')])
    ] }),
    buyerDocs,
    history,
    card({ title: 'Perguntas e esclarecimentos', headingLevel: 3, body: collaboration(ctx, { id: assignment.rfq_id, title: assignment.title }, { provider: true }) })
  ]);
  // Mesa de negociação de crédito (ARA-39): só rodadas que a instituição pode ver.
  if (assignment.product === 'credit') main.prepend(institutionRoundsPanel(ctx, assignment, { onChosen: (text) => { if (!open) setStatus('success', text, institutionOutcome({ ...assignment, selected: true }).text); } }));
  root.append(main, side);
  return root;
}

/**
 * Versões enviadas pela própria instituição: o snapshot imutável que o servidor
 * devolve (history[].terms), com o que mudou em relação à versão anterior pela
 * mesma regra da comparação (proposalChanges). Nunca usa o rascunho atual.
 */
export function versionHistory(assignment, spec) {
  const entries = [...(assignment.history || [])].sort((a, b) => b.version - a.version);
  const fields = Object.fromEntries(spec.proposalFields.map((item) => [item.key, item]));
  const show = (item, value) => fieldValue(item, value) ?? 'não informado';
  return el('ol', { class: 'timeline version-history' }, entries.map((entry) => {
    const previous = entries.find((row) => row.version === entry.version - 1);
    const hasTerms = entry.terms && typeof entry.terms === 'object';
    const changes = hasTerms && previous?.terms ? proposalChanges(assignment.product, entry, previous).map((key) => fields[key]).filter(Boolean) : [];
    return el('li', { class: 'timeline-item', id: `versao-${entry.version}` }, [
      el('span', { class: 'timeline-dot', 'aria-hidden': 'true' }), el('div', { class: 'timeline-content' }, [
        el('p', { class: 'timeline-title' }, [textStrong(`Versão ${entry.version}`), entry.rfq_revision ? tag(`responde à rev. ${entry.rfq_revision}`) : null]),
        el('p', { class: 'timeline-meta', text: `Enviada ${formatDateTime(entry.submitted_at)}` }),
        entry.note ? mutedText(`Nota: ${entry.note}`) : null,
        previous && hasTerms && previous.terms ? (changes.length
          ? el('ul', { class: 'diff-list small', 'aria-label': `Mudanças desde a versão ${previous.version}` }, changes.map((item) => el('li', {}, [el('span', { class: 'diff-label', text: `${item.label}: ` }),
            el('span', { class: 'diff-before', text: show(item, previous.terms[item.key]) }), ' → ', el('span', { class: 'diff-after', text: show(item, entry.terms[item.key]) })])))
          : mutedText(`Mesmas condições da versão ${previous.version}.`)) : null,
        hasTerms ? el('details', { class: 'version-terms' }, [el('summary', { text: 'Condições desta versão' }), definitionList(proposalTermFields(spec.id, entry.terms), entry.terms, { showMissing: true, columns: 1 })]) : null
      ])]);
  }));
}

const INVITE_PREVIEW_STATE = Object.freeze({
  open: { label: 'Aguardando sua resposta', tone: 'info', text: '' },
  accepted: { label: 'Já aceito', tone: 'success', text: 'Este convite já foi aceito pela sua instituição. A solicitação está nas suas oportunidades.' },
  declined: { label: 'Recusado', tone: 'neutral', text: 'Este convite já foi recusado pela sua instituição.' },
  closed: { label: 'Coleta encerrada', tone: 'neutral', text: 'A empresa encerrou a coleta de propostas desta solicitação. Não é mais possível responder.' },
  expired: { label: 'Expirado', tone: 'warning', text: 'Este convite expirou ou foi revogado. Peça um novo link à empresa.' }
});

const DECLINE_REASONS = Object.freeze({ '': 'Sem motivo informado', not_offered: 'Não oferecemos este produto', capacity: 'Sem capacidade no momento', deadline: 'Prazo insuficiente', other: 'Outro motivo' });

export async function providerInvite(ctx) {
  ctx.header({ title: 'Aceitar convite', subtitle: 'Aceite para ver a solicitação e preparar proposta, ou recuse sem acessar o conteúdo.' });
  let token = '';
  const hash = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
  const query = new URLSearchParams(location.search);
  token = (hash.get('token') || query.get('token') || '').trim();
  if (query.has('token')) {
    // Token é segredo de uso único: sai do endereço imediatamente.
    query.delete('token');
    try { history.replaceState(null, '', `${location.pathname}${query.toString() ? `?${query}` : ''}`); } catch { /* segue com o token em memória */ }
  }
  // Quem abre o link sem sessão entra e volta para cá: o token (já fora do
  // endereço) fica só nesta aba, nunca na URL do login, e sai no fim do uso.
  let restored = false;
  if (!token) { token = pendingInvite.read(); restored = Boolean(token); }
  if (ctx.signedOut && /^[0-9a-f]{64}$/.test(token)) pendingInvite.keep(token);
  const stateNode = el('p', { id: 'invite-state' });
  const reenter = () => el('a', { href: `/login.html?next=${encodeURIComponent('/provider/invite.html')}`, text: 'Entrar de novo e retomar este convite' });
  if (restored && /^[0-9a-f]{64}$/.test(token) && !ctx.signedOut) { stateNode.className = 'callout callout-info'; stateNode.textContent = 'Retomamos o convite que você abriu antes de entrar. Confirme a organização que vai responder e aceite ou recuse.'; }
  else if (!token) { stateNode.className = 'callout callout-info'; stateNode.textContent = 'Nenhum token no endereço. Cole abaixo o token que você recebeu.'; }
  else if (!/^[0-9a-f]{64}$/.test(token)) { stateNode.className = 'callout callout-danger'; stateNode.textContent = 'Este link não tem o formato de um convite do Arandu. Confira se ele foi copiado por inteiro.'; }
  else { stateNode.className = 'callout callout-info'; stateNode.textContent = 'Confirme a organização que vai responder e aceite o convite.'; }
  const form = el('form', { id: 'invite-form', class: 'stack', novalidate: true });
  const tokenInput = el('input', { name: 'token', value: token, minlength: '64', maxlength: '64', autocomplete: 'off', spellcheck: 'false', class: 'mono' });
  form.append(field({ label: 'Token do convite', control: tokenInput, hint: '64 caracteres. Chega por e-mail ou pelo link que a empresa enviou.' }));
  // Erro de formato some quando a pessoa corrige; não fica pendurado na tela.
  tokenInput.addEventListener('input', () => tokenInput.closest('.field')?.setError(''));
  if (ctx.signedOut) {
    tokenInput.addEventListener('change', () => { if (/^[0-9a-f]{64}$/.test(tokenInput.value.trim())) pendingInvite.keep(tokenInput.value.trim()); });
    form.append(el('div', { class: 'callout callout-info' }, [icon('lock'), textSpan(/^[0-9a-f]{64}$/.test(token) ? 'Entre na conta da sua instituição para aceitar ou recusar. O convite é retomado nesta aba depois do login.' : 'Entre na conta da sua instituição para aceitar.'), linkButton('Entrar', `/login.html?next=${encodeURIComponent('/provider/invite.html')}`, { size: 'sm', variant: 'primary' })]));
  } else if (!ctx.organizations?.length) {
    form.append(el('p', { class: 'callout callout-warning', text: 'Esta conta ainda não pertence a nenhuma organização provedora. Crie a organização da sua instituição antes de aceitar: o convite é vinculado a ela.' }));
  } else {
    const select = el('select', { name: 'provider_organization_id' });
    for (const organization of ctx.organizations) select.add(new Option(organization.legal_name, organization.id));
    select.value = ctx.organization?.id;
    const submit = button('Aceitar convite', { variant: 'primary', type: 'submit', iconName: 'check' });
    let confirmed = false, attempts = 0;
    // Recusa direta (POST invites/decline): sem aceitar, sem proposta, sem acesso à solicitação.
    const reason = el('select', { name: 'decline_reason' }, Object.entries(DECLINE_REASONS).map(([value, text]) => el('option', { value, text })));
    const decline = button('Recusar convite', { variant: 'ghost', iconName: 'x', attrs: { 'data-intent': 'recusar-convite' } });
    let declinePayload = null;
    decline.addEventListener('click', async () => {
      if (!/^[0-9a-f]{64}$/.test(tokenInput.value.trim())) { tokenInput.closest('.field').setError('O token tem 64 caracteres (0-9, a-f).'); return; }
      // Repetição após falha reenvia o MESMO payload: o servidor reconcilia (replay), sem novo evento.
      if (!declinePayload) {
        const ok = await confirmDialog({ title: 'Recusar o convite?', confirmLabel: 'Recusar convite', tone: 'danger',
          description: 'A empresa vê que a sua instituição recusou, com data e o motivo escolhido. Você não acessa a solicitação, nenhuma proposta é criada e não há como aceitar depois por este convite.',
          body: el('div', { class: 'stack-xs' }, [el('p', { class: 'small', text: `Organização: ${select.selectedOptions[0]?.text || 'não identificada'}` }), field({ label: 'Motivo (opcional)', control: reason })]) });
        if (!ok) return;
        declinePayload = { token: tokenInput.value.trim(), provider_organization_id: select.value, expected_status: 'invited', confirmed: true, reason: reason.value || null };
      }
      decline.disabled = true; submit.disabled = true;
      try {
        const result = await ctx.send('invites/decline', declinePayload);
        stateNode.className = 'callout callout-success';
        stateNode.textContent = `Convite recusado${result.declined_at ? ` em ${formatDateTime(result.declined_at)}` : ''}. A empresa vê a recusa; nenhuma proposta foi criada.${result.replayed ? ' (A recusa já estava registrada.)' : ''}`;
        stateNode.dataset.state = 'declined';
        pendingInvite.clear();
        form.querySelectorAll('button, input, select').forEach((node) => { node.disabled = true; });
        toast('Convite recusado.');
      } catch (error) {
        const uncertain = uncertainWrite(error);
        stateNode.className = uncertain ? 'callout callout-warning' : 'callout callout-danger';
        stateNode.textContent = error.status === 401 ? 'Sua sessão expirou. Nada foi registrado; entre de novo para responder.'
          : error.status === 409 ? 'Este convite não pode mais ser recusado: ele pode ter sido aceito, revogado, expirado ou pertencer a outra instituição.'
          : uncertain ? 'Não foi possível confirmar a recusa. Tente de novo: o mesmo pedido é reenviado e não duplica o registro.' : (error.message || 'A recusa não foi registrada.');
        if (error.status === 409) pendingInvite.clear();
        if (error.status === 401) { pendingInvite.keep(declinePayload?.token || tokenInput.value.trim()); stateNode.append(' ', reenter()); }
        if (error.status === 409 || error.status === 401) declinePayload = null;
        decline.disabled = error.status === 409; submit.disabled = false;
      }
    });
    // Prévia: só o que o e-mail do convite já informou, consultada para a
    // organização escolhida. Resposta atrasada de outra organização ou de
    // outro token é descartada (sequência), e falha apenas esconde a prévia.
    const preview = el('div', { id: 'invite-preview', hidden: true, 'aria-live': 'polite' });
    let previewSeq = 0;
    const refreshPreview = async () => {
      const seq = ++previewSeq;
      const value = tokenInput.value.trim();
      preview.hidden = true; preview.replaceChildren();
      if (!/^[0-9a-f]{64}$/.test(value) || !select.value) return;
      let result;
      try { result = await ctx.send('invites/preview', { token: value, provider_organization_id: select.value }); } catch { return; }
      if (seq !== previewSeq || !result?.available || !result.preview) return;
      const p = result.preview;
      const situation = INVITE_PREVIEW_STATE[p.state] || INVITE_PREVIEW_STATE.expired;
      preview.replaceChildren(card({ title: 'O que este convite pede', actions: [pill(situation)], body: [
        el('dl', { class: 'deflist deflist-2' }, [
          ['Empresa', p.buyer || 'Não informada'],
          ['Produto', p.product ? productLabel(p.product) : 'Não informado'],
          ['Prazo para proposta', p.response_deadline ? `${formatDate(p.response_deadline)} · ${relativeDays(p.response_deadline)}` : 'Sem prazo informado'],
          ['Convite válido até', p.expires_at ? formatDate(p.expires_at) : 'Não informado']
        ].map(([label, value]) => el('div', { class: 'deflist-row' }, [el('dt', { text: label }), el('dd', { text: value })]))),
        mutedText('Os detalhes da demanda ficam visíveis depois do aceite. Recusar não dá acesso a eles.')
      ] }));
      preview.hidden = false;
      if (p.state !== 'open') { submit.disabled = true; decline.disabled = true; stateNode.className = 'callout callout-warning'; stateNode.textContent = situation.text; }
    };
    select.addEventListener('change', refreshPreview);
    tokenInput.addEventListener('change', refreshPreview);
    form.append(field({ label: 'Organização que vai responder', control: select }), preview, el('div', { class: 'form-actions' }, [submit, decline]));
    refreshPreview();
    onSubmit(form, async (event) => {
      event.preventDefault();
      if (!/^[0-9a-f]{64}$/.test(tokenInput.value.trim())) { tokenInput.closest('.field').setError('O token tem 64 caracteres (0-9, a-f).'); return; }
      if (!confirmed) {
        const ok = await confirmDialog({ title: 'Aceitar o convite?', confirmLabel: 'Aceitar convite', description: ACCEPT_MEANING,
          body: el('p', { class: 'small', text: `Organização que vai responder: ${select.selectedOptions[0]?.text || 'não identificada'}` }) });
        if (!ok) return;
      }
      confirmed = true;
      submit.disabled = true;
      const retried = attempts++ > 0;
      try {
        const result = await ctx.send('invites/accept', { token: tokenInput.value.trim(), provider_organization_id: select.value });
        stateNode.className = 'callout callout-success';
        stateNode.textContent = 'Convite aceito. A solicitação já aparece nas suas oportunidades.';
        pendingInvite.clear();
        toast('Convite aceito.');
        location.assign(ctx.href(result.proposal_id ? `/provider/proposal.html?proposal=${encodeURIComponent(result.proposal_id)}` : '/provider/rfqs.html'));
      } catch (error) {
        stateNode.className = uncertainWrite(error) ? 'callout callout-warning' : 'callout callout-danger';
        stateNode.textContent = error.status === 401 ? 'Sua sessão expirou. Nada foi registrado; entre de novo na conta da sua instituição para aceitar.' : inviteFailure(error, { retried });
        if (uncertainWrite(error)) stateNode.append(' ', el('a', { href: ctx.href('/provider/rfqs.html'), text: 'Conferir em Oportunidades' }));
        if (error.status === 401) { pendingInvite.keep(tokenInput.value.trim()); stateNode.append(' ', reenter()); }
        else if (!retried && ['invite_invalid', 'invite_unavailable'].includes(error.code)) pendingInvite.clear();
        submit.disabled = false;
      }
    });
  }
  return el('div', { class: 'narrow' }, card({ body: [stateNode, form, mutedText('O convite vale uma vez e expira. Ele vincula a solicitação à organização provedora da qual você é membro — não é possível responder em nome de outra instituição.')] }));
}

export { loading, errorState, PROPOSAL_STATUS };
