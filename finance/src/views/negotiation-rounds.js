/* global __ARANDU_DEMO__ */
// Mesa de negociação de crédito (ARA-38 empresa · ARA-39 instituição).
// Consome a API /finance/negotiation (lib/api/domains/finance-negotiation.mjs) e a apresentação
// pura lib/finance/negotiation-round-view.mjs. Não decide estado nem autorização: o banco é a
// autoridade. Não exibe ids, enums nem ISO; nomes vêm dos convites já carregados.
import { chosenText } from '../../../lib/finance/process-closing.mjs';
import { el, icon, money, percent, formatDate, formatDateTime, textSpan, textStrong } from '../core.js';
import { card, button, linkButton, emptyState, errorState, loading, moneyControl, rateControl, mutedText, field, toast, toastError, confirmDialog } from '../ui.js';
import { RFQ_STATUSES_FOR_ROUNDS } from '../../../lib/finance/negotiation-rounds.mjs';
import {
  stateText, comparisonRows, companyActions, decisionRows, institutionAction, ballFor, historyRows, AMORTIZATION_LABEL
} from '../../../lib/finance/negotiation-round-view.mjs';

const ACTIVE = ['draft', 'open', 'bafo', 'closed'];
const KIND_LABEL = { offer: 'Proposta', counter_response: 'Resposta à contraproposta', bafo: 'Oferta final' };
const BALL_TEXT = { institution: 'Aguardando a instituição', company: 'Aguardando a empresa', none: 'Sem pendência nesta etapa' };
const STATUS_FOR_INSTITUTION = {
  respond_counter: 'A empresa enviou uma contraproposta: responda abaixo.',
  waiting_company: 'Sua proposta foi enviada. Aguardando a empresa.',
  offer: 'Envie sua proposta nesta rodada até o prazo.',
  bafo_offer: 'Fase de oferta final: envie sua melhor condição, sem piorar a proposta anterior.',
  not_eligible: 'Fase de oferta final: sua instituição não segue nesta etapa.'
};
// Retentativa segura: o mesmo comando reusa o id enquanto não houver resposta definitiva.
const pendingCommands = new Map();

function commandFor(key) {
  if (!pendingCommands.has(key)) pendingCommands.set(key, `neg-${crypto.randomUUID()}`);
  return pendingCommands.get(key);
}
function settle(key, error = null) {
  // Falha de rede ou 5xx pode ter gravado: mantém o id. Recusa definitiva libera.
  if (error && (error.status === 0 || error.status >= 500 || error.status === undefined)) return;
  pendingCommands.delete(key);
}

/** Envia um comando da mesa. Devolve true se gravou; mostra o motivo se a mesa recusou. */
async function send(ctx, key, body, okText) {
  const command_id = commandFor(key);
  try {
    await ctx.send('negotiation', { ...body, command_id });
    settle(key);
    toast(okText);
    return true;
  } catch (error) {
    settle(key, error);
    toastError(error);
    return false;
  }
}

/** Campos das condições econômicas. Campo vazio fica ausente (o servidor recusa), nunca vira zero. */
function termsForm(initial = {}) {
  const ids = { amount: 'neg-amount', rate: 'neg-rate', fees: 'neg-fees', term: 'neg-term', amort: 'neg-amort' };
  const num = (id, label, value, step, min) => field({ label, control: el('input', { id, type: 'number', inputmode: 'decimal', step, min, value: value ?? '', required: true }) });
  const cash = (id, label, value) => field({ label, control: moneyControl({ id, value, decimals: 2, readout: 'money', required: true }) });
  const amort = el('select', { id: ids.amort, required: true }, Object.entries(AMORTIZATION_LABEL).map(([value, text]) =>
    el('option', { value, text, selected: initial.amortization === value })));
  const nodes = [
    cash(ids.amount, 'Valor (R$)', initial.offered_amount),
    field({ label: 'Taxa mensal (%)', control: rateControl({ id: ids.rate, value: initial.interest_rate_month, decimals: 4, required: true }) }),
    cash(ids.fees, 'Tarifas (R$)', initial.fees_amount),
    num(ids.term, 'Prazo (meses)', initial.term_months, '1', '1'),
    field({ label: 'Amortização', control: amort })
  ];
  const node = el('div', { class: 'negotiation-terms', role: 'group', 'aria-label': 'Condições' }, nodes);
  const read = () => {
    const value = (id) => node.querySelector(`#${id}`)?.value ?? '';
    const numberOrUndefined = (id) => (value(id) === '' ? undefined : Number(value(id)));
    return {
      offered_amount: numberOrUndefined(ids.amount),
      interest_rate_month: numberOrUndefined(ids.rate),
      fees_amount: numberOrUndefined(ids.fees),
      term_months: numberOrUndefined(ids.term),
      amortization: value(ids.amort) || undefined
    };
  };
  return { node, read };
}

function termsSummary(terms) {
  if (!terms) return null;
  return el('dl', { class: 'negotiation-summary small' }, [
    el('dt', { text: 'Valor' }), el('dd', { text: money(terms.offered_amount) }),
    el('dt', { text: 'Taxa mensal' }), el('dd', { text: percent(terms.interest_rate_month) }),
    el('dt', { text: 'Tarifas' }), el('dd', { text: money(terms.fees_amount) }),
    el('dt', { text: 'Prazo' }), el('dd', { text: `${terms.term_months} ${terms.term_months === 1 ? 'mês' : 'meses'}` }),
    el('dt', { text: 'Amortização' }), el('dd', { text: AMORTIZATION_LABEL[terms.amortization] || '—' })
  ]);
}

function deadlineText(round) {
  return round.deadline ? `Prazo ${formatDate(round.deadline)}` : 'Sem prazo';
}

function statusCell(row, round) {
  if (row.missing.length) return `${row.missing.length} ${row.missing.length === 1 ? 'condição em branco' : 'condições em branco'}`;
  if (row.stale) return 'Oferta de outra revisão da solicitação';
  if (row.openCounter) return 'Contraproposta aguardando resposta';
  if (row.hasOffer) return 'Proposta recebida';
  return 'Sem proposta';
}

/** Tabela de comparação econômica: lado a lado, sem ordenar por preferência. */
function comparisonTable(round, names) {
  const rows = comparisonRows(round, names);
  if (!rows.length) return mutedText('Nenhuma instituição convidada nesta rodada.');
  const head = ['Instituição', 'Proposta', 'Valor', 'Taxa mensal', 'Tarifas', 'Prazo', 'Amortização', 'Situação'];
  return el('div', { class: 'negotiation-table-wrap' }, [el('table', { class: 'data-table negotiation-table' }, [
    el('thead', {}, [el('tr', {}, head.map((text) => el('th', { scope: 'col', text })))]),
    el('tbody', {}, rows.map((row) => el('tr', { dataset: { provider: row.providerId } }, [
      el('th', { scope: 'row', class: 'cell-primary', text: row.name }),
      el('td', { text: row.hasOffer ? `v${row.version} · ${KIND_LABEL[row.kind] || 'Proposta'}` : '—' }),
      el('td', { text: row.hasOffer ? money(row.offered_amount) : '—' }),
      el('td', { text: row.hasOffer ? percent(row.interest_rate_month) : '—' }),
      el('td', { text: row.hasOffer ? money(row.fees_amount) : '—' }),
      el('td', { text: row.hasOffer ? `${row.term_months} meses` : '—' }),
      el('td', { text: row.amortization || '—' }),
      el('td', {}, [textSpan(statusCell(row, round)), row.hasOffer ? el('span', { class: 'small muted', text: ` · ${BALL_TEXT[ballFor(round, row.providerId)]}` }) : null])
    ])))
  ])]);
}

function historyList(round, names) {
  const rows = historyRows(round, names);
  if (!rows.length) return mutedText('Sem eventos ainda.');
  return el('ol', { class: 'negotiation-history small', role: 'list' }, rows.map((row) => el('li', {}, [
    textSpan(`${formatDateTime(row.at)} · ${row.text}${row.who ? ` · ${row.who}` : ''}`)
  ])));
}

/* ───────────────────────── Empresa (ARA-38) ───────────────────────── */

async function loadRounds(ctx, rfqId) {
  const result = await ctx.api(`negotiation?rfq_id=${encodeURIComponent(rfqId)}`);
  return result.rounds || [];
}

/** Estado da decisão corporativa (vínculos, aprovação e decisão) das rodadas encerradas ou decididas. */
async function loadDecisionStates(ctx, rounds) {
  const states = new Map();
  await Promise.all(rounds.filter((round) => ['closed', 'decided'].includes(round.state)).map(async (round) => {
    try {
      const result = await ctx.api(`negotiation?round_id=${encodeURIComponent(round.id)}&view=decision`);
      states.set(round.id, result.decision || null);
    } catch { states.set(round.id, { failed: true }); }
  }));
  return states;
}

/** Aba "Mesa de negociação" da solicitação de crédito. */
export function roundsTab(ctx, rfq) {
  if (__ARANDU_DEMO__ && ctx.mode === 'demo') {
    return emptyState({ title: 'Mesa indisponível na demonstração', text: 'A mesa de negociação é apresentada na conta de teste, com dados reais da API.', iconName: 'inbox', compact: true });
  }
  const names = Object.fromEntries((rfq.invites || []).map((invite) => [invite.provider_id, invite.provider_name || 'Instituição']));
  const accepted = (rfq.invites || []).filter((invite) => invite.status === 'accepted' && invite.provider_id);
  const root = el('div', { class: 'stack negotiation-rounds' });
  const slot = el('div', {}, loading('Carregando a mesa de negociação…'));
  root.append(slot);

  const render = async () => {
    slot.replaceChildren(loading('Carregando a mesa de negociação…'));
    let rounds;
    try { rounds = await loadRounds(ctx, rfq.id); } catch (error) {
      slot.replaceChildren(errorState({ error, onRetry: render }));
      return;
    }
    const active = rounds.find((round) => ACTIVE.includes(round.state));
    const parts = [];
    if (active) parts.push(mutedText('Há uma rodada ativa. Encerre ou cancele a atual antes de abrir outra.'));
    else if (RFQ_STATUSES_FOR_ROUNDS.includes(rfq.status)) parts.push(createRoundCard(ctx, rfq, accepted, rounds, render));
    else if (!rounds.length) parts.push(emptyState({ title: 'A mesa abre depois da publicação', text: 'Publique a solicitação para abrir uma rodada de negociação.', iconName: 'inbox', compact: true }));
    const decisionStates = await loadDecisionStates(ctx, rounds);
    for (const round of rounds) parts.push(roundCard(ctx, rfq, round, names, render, decisionStates.get(round.id) || null));
    slot.replaceChildren(...parts);
  };
  render();
  return root;
}

function createRoundCard(ctx, rfq, accepted, rounds, onDone) {
  if (!accepted.length) {
    return card({ title: 'Nova rodada', subtitle: 'Uma rodada só pode incluir instituições que aceitaram o convite.', body: [mutedText('Nenhuma instituição aceitou o convite ainda.')] });
  }
  const nextNumber = Math.max(0, ...rounds.map((round) => round.number || 0)) + 1;
  const boxes = accepted.map((invite) => el('label', { class: 'checkbox-row' }, [
    el('input', { type: 'checkbox', name: 'institution', value: invite.provider_id }),
    textSpan(invite.provider_name || 'Instituição')
  ]));
  // Valor padrão do campo datetime-local: horário local, sete dias à frente.
  const localDefault = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const localValue = new Date(localDefault.getTime() - localDefault.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const deadline = el('input', { type: 'datetime-local', name: 'deadline', required: true, value: localValue });
  const approval = el('input', { type: 'checkbox', name: 'approval_required', checked: true });
  const form = el('form', { class: 'stack' }, [
    field({ label: 'Instituições da rodada', control: el('div', { class: 'stack' }, boxes), hint: 'Selecione de 1 a 10 instituições.' }),
    field({ label: 'Prazo para respostas', control: deadline }),
    el('label', { class: 'checkbox-row' }, [approval, textSpan('Exigir aprovação antes da decisão')]),
    mutedText('Com aprovação exigida, a rodada só é decidida depois que a proposta escolhida for aprovada na aba Aprovações, e por alguém que não criou a rodada, não pediu nem deu a aprovação. A política da empresa pode exigir aprovação mesmo sem esta marca.', 'p'),
    el('div', { class: 'row-actions' }, [button('Criar rodada', { variant: 'primary', iconName: 'send', type: 'submit' })])
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const picked = [...form.querySelectorAll('input[name=institution]:checked')].map((node) => node.value);
    if (!picked.length) { toast('Selecione ao menos uma instituição.', 'error'); return; }
    if (!deadline.value) { toast('Informe o prazo.', 'error'); return; }
    const submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    const ok = await send(ctx, `create:${rfq.id}:${nextNumber}`, {
      action: 'create', rfq_id: rfq.id, number: nextNumber, institutions: picked,
      deadline: new Date(deadline.value).toISOString(), approval_required: approval.checked
    }, 'Rodada criada em rascunho.');
    submit.disabled = false;
    if (ok) onDone();
  });
  return card({ title: 'Nova rodada', subtitle: 'Cria a rodada em rascunho. Só a empresa pode criar e publicar.', body: [form] });
}

function roundCard(ctx, rfq, round, names, onDone, decisionState = null) {
  const title = `Rodada ${round.number}`;
  const actions = companyActions(round, { decisionState }).filter((action) => !(decisionState?.failed && action.id === 'link_proposals'));
  const buttons = actions.map((action) => {
    const handler = async () => {
      if (action.id === 'cancel') return cancelRound(ctx, round, onDone);
      const labels = { publish: 'Rodada publicada.', bafo_open: 'Oferta final aberta.', close: 'Rodada encerrada.', link_proposals: 'Ofertas finais gravadas como propostas.' };
      const ok = await send(ctx, `${action.id}:${round.id}:${round.version}`, { action: action.id, round_id: round.id, expected_version: round.version }, labels[action.id] || 'Feito.');
      if (ok) onDone();
      return null;
    };
    const control = button(action.label, { variant: action.id === 'publish' ? 'primary' : 'secondary', onClick: handler });
    control.disabled = !action.enabled;
    return el('span', { class: 'negotiation-action' }, [control, action.enabled || !action.reason ? null : mutedText(action.reason, 'span')]);
  });

  const body = [];
  body.push(el('p', { class: 'small', text: `${deadlineText(round)} · ${stateText(round.state)}` }));
  if (round.state === 'closed') body.push(decisionPanel(ctx, round, names, decisionState, onDone));
  if (round.state === 'decided') {
    body.push(mutedText('Rodada decidida. O contrato é registrado na aba Decisão da solicitação, a partir da decisão registrada.'));
  }
  body.push(comparisonTable(round, names));
  // Contraproposta por instituição, enquanto a rodada está aberta e a instituição já tem proposta.
  if (round.state === 'open') {
    for (const row of comparisonRows(round, names).filter((r) => r.hasOffer && !r.openCounter)) {
      body.push(counterForm(ctx, round, row, onDone));
    }
  }
  body.push(el('div', { class: 'row-actions negotiation-actions', role: 'group', 'aria-label': 'Ações da rodada' }, buttons));
  body.push(el('details', { class: 'negotiation-details' }, [
    el('summary', { text: 'Histórico da rodada' }),
    historyList(round, names)
  ]));
  return card({ id: `rodada-${round.number}`, title, subtitle: `Mesa de negociação · ${stateText(round.state)}`, body });
}

/** Decisão da rodada encerrada: grava as ofertas finais como propostas, depois decide por instituição. */
function decisionPanel(ctx, round, names, decisionState, onDone) {
  if (decisionState?.failed) return errorState({ title: 'Não foi possível ler a decisão desta rodada', error: 'O que já foi gravado continua salvo.', onRetry: onDone });
  if (!decisionState?.linked) {
    return el('div', { class: 'callout callout-info', role: 'note' }, [icon('info'), el('div', {}, [
      textStrong('Encerrada. '),
      textSpan('Para decidir, use "Preparar decisão": a oferta final de cada instituição vira a proposta vigente dela e aprovações anteriores deixam de valer. A aprovação e a decisão seguem o fluxo corporativo da solicitação.')
    ])]);
  }
  const rows = decisionRows(decisionState, names);
  const list = rows.map((row) => {
    const decide = button(`Decidir por ${row.name}`, { variant: 'primary', iconName: 'flag', onClick: () => decideFor(ctx, round, row, onDone) });
    decide.disabled = !row.canDecide;
    return el('li', { class: 'negotiation-decision-row' }, [
      el('div', {}, [textStrong(row.name), textSpan(` · ${row.approvalText}`)]),
      row.canDecide ? null : mutedText(row.reason, 'span'),
      el('div', { class: 'row-actions' }, [linkButton('Pedir ou acompanhar aprovação', '#decisao', { iconName: 'arrowRight' }), decide])
    ]);
  });
  return el('div', { class: 'stack', role: 'group', 'aria-label': 'Decisão da rodada' }, [
    el('div', { class: 'callout callout-info', role: 'note' }, [icon('info'), el('div', {}, [
      textStrong('Ofertas finais gravadas como propostas. '),
      textSpan('Peça a aprovação pela proposta da instituição na aba Decisão e, concluída, decida aqui. Quem pediu a aprovação, quem votou e quem criou a rodada não decidem.')
    ])]),
    el('ul', { class: 'stack negotiation-decision', role: 'list' }, list)
  ]);
}

async function decideFor(ctx, round, row, onDone) {
  const rationale = el('textarea', { id: 'neg-decision-rationale', rows: '4', maxlength: '4000', 'aria-label': 'Justificativa da decisão' });
  const ok = await confirmDialog({
    title: `Decidir por ${row.name}?`,
    description: 'A decisão é registrada na solicitação, que passa a decidida. Ela não pode ser desfeita por esta tela.',
    body: field({ label: 'Justificativa', control: rationale, hint: 'Registre o motivo da escolha. Pesos e critérios são seus.', optionalLabel: true }),
    confirmLabel: 'Registrar decisão'
  });
  if (!ok) return null;
  const done = await send(ctx, `decide_corporate:${round.id}:${row.providerId}:${round.version}`, {
    action: 'decide_corporate', round_id: round.id, provider_id: row.providerId, rationale: rationale.value.trim(), expected_version: round.version
  }, 'Decisão registrada.');
  if (done) onDone();
  return null;
}

function counterForm(ctx, round, row, onDone) {
  const offer = (round.offers || []).filter((o) => o.provider_id === row.providerId).sort((a, b) => b.version - a.version)[0];
  const terms = termsForm(offer?.terms || {});
  const submit = button('Enviar contraproposta', { variant: 'secondary', iconName: 'send', type: 'submit' });
  const form = el('form', { class: 'stack negotiation-counter', 'aria-label': `Contraproposta para ${row.name}` }, [
    el('h3', { class: 'small', text: `Contraproposta · ${row.name}` }),
    terms.node, el('div', { class: 'row-actions' }, [submit])
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    const ok = await send(ctx, `counter:${round.id}:${row.providerId}:${round.version}`, {
      action: 'counter', round_id: round.id, provider_id: row.providerId, terms: terms.read(), expected_version: round.version
    }, `Contraproposta enviada a ${row.name}.`);
    submit.disabled = false;
    if (ok) onDone();
  });
  return form;
}

async function cancelRound(ctx, round, onDone) {
  const reason = el('input', { type: 'text', id: 'neg-cancel-reason', maxlength: '500', required: true, 'aria-label': 'Motivo do cancelamento' });
  const ok = await confirmDialog({
    title: `Cancelar a rodada ${round.number}?`,
    description: 'O histórico é preservado. As instituições deixam de poder responder nesta rodada.',
    body: field({ label: 'Motivo', control: reason, required: true }),
    confirmLabel: 'Cancelar rodada', tone: 'danger'
  });
  if (!ok) return null;
  if (!reason.value.trim()) { toast('Informe o motivo do cancelamento.', 'error'); return null; }
  const done = await send(ctx, `cancel:${round.id}:${round.version}`, { action: 'cancel', round_id: round.id, reason: reason.value.trim(), expected_version: round.version }, 'Rodada cancelada.');
  if (done) onDone();
  return null;
}

/* ───────────────────────── Instituição (ARA-39) ───────────────────────── */

/**
 * Painel da instituição na proposta de uma solicitação: só rodadas autorizadas, as próprias
 * ofertas, contrapropostas e histórico. A API resolve a instituição pelo token do ator.
 */
/** `onChosen`: a empresa decidiu pela oferta desta instituição. O servidor só manda a decisão a quem foi escolhido. */
export function institutionRoundsPanel(ctx, assignment, { onChosen = null } = {}) {
  const root = el('section', { class: 'stack negotiation-institution', 'aria-label': 'Mesa de negociação' });
  if (__ARANDU_DEMO__ && ctx.mode === 'demo') return root;
  const slot = el('div', {}, loading('Carregando a mesa de negociação…'));
  root.append(slot);
  const render = async () => {
    slot.replaceChildren(loading('Carregando a mesa de negociação…'));
    let rounds;
    try { rounds = await loadRounds(ctx, assignment.rfq_id); } catch (error) {
      slot.replaceChildren(errorState({ error, onRetry: render }));
      return;
    }
    if (!rounds.length) { slot.replaceChildren(); return; }
    const chosen = rounds.map(chosenText).filter(Boolean).at(-1);
    if (chosen) onChosen?.(chosen);
    slot.replaceChildren(card({ title: 'Negociação', subtitle: 'Rodadas em que a sua instituição foi convidada.', body: rounds.map((round) => institutionRound(ctx, assignment, round, render)) }));
  };
  render();
  return root;
}

function institutionRound(ctx, assignment, round, onDone) {
  const names = { [round.provider_id]: 'Sua instituição' };
  const action = institutionAction(round, round.provider_id);
  const body = [el('p', { class: 'small', text: `Rodada ${round.number} · ${deadlineText(round)} · ${stateText(round.state)}` })];
  if (chosenText(round)) body.push(el('p', { class: 'small', text: chosenText(round) }));
  if (STATUS_FOR_INSTITUTION[action.kind]) body.push(el('p', { class: 'small', text: STATUS_FOR_INSTITUTION[action.kind] }));
  const mine = (round.your_offers || []).slice().sort((a, b) => b.version - a.version);
  if (mine.length) body.push(el('div', { class: 'stack' }, [mutedText(`Suas condições enviadas (v${mine[0].version} · ${KIND_LABEL[mine[0].kind] || 'Proposta'}):`), termsSummary(mine[0].terms)]));
  if (action.kind === 'respond_counter') {
    body.push(counterResponseForm(ctx, assignment, round, action.counter, onDone));
  } else if (action.kind === 'offer' || action.kind === 'bafo_offer') {
    body.push(offerForm(ctx, assignment, round, action, onDone));
  } else if (action.kind === 'not_eligible') {
    body.push(mutedText('Sua instituição não está na oferta final desta rodada.'));
  }
  body.push(el('details', { class: 'negotiation-details' }, [el('summary', { text: 'Histórico autorizado' }), historyList(round, names)]));
  return el('article', { class: 'negotiation-round', id: `negociacao-${round.number}` }, body);
}

function offerForm(ctx, assignment, round, action, onDone) {
  const isBafo = action.kind === 'bafo_offer';
  const terms = termsForm({});
  const submit = button(isBafo ? 'Enviar oferta final' : 'Enviar proposta', { variant: 'primary', iconName: 'send', type: 'submit' });
  const form = el('form', { class: 'stack', 'aria-label': isBafo ? 'Oferta final' : 'Enviar proposta na rodada' }, [
    el('h3', { class: 'small', text: isBafo ? 'Oferta final' : 'Proposta' }),
    terms.node, el('div', { class: 'row-actions' }, [submit])
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    const body = { action: isBafo ? 'bafo_offer' : 'offer', round_id: round.id, provider_id: round.provider_id, terms: terms.read(), rfq_revision: round.rfq_revision, expected_version: round.version };
    const ok = await send(ctx, `${body.action}:${round.id}:${round.version}`, body, isBafo ? 'Oferta final enviada.' : 'Proposta enviada.');
    submit.disabled = false;
    if (ok) onDone();
  });
  return form;
}

function counterResponseForm(ctx, assignment, round, counter, onDone) {
  const terms = termsForm(counter.terms || {});
  const submit = button('Responder contraproposta', { variant: 'primary', iconName: 'send', type: 'submit' });
  const form = el('form', { class: 'stack', 'aria-label': 'Responder contraproposta' }, [
    el('h3', { class: 'small', text: `Contraproposta da empresa (${counter.number}ª)` }),
    termsSummary(counter.terms),
    mutedText('Ajuste as condições se quiser responder com outra oferta:'),
    terms.node, el('div', { class: 'row-actions' }, [submit])
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    const body = { action: 'counter_response', round_id: round.id, provider_id: round.provider_id, counter_id: counter.id, terms: terms.read(), rfq_revision: round.rfq_revision, expected_version: round.version };
    const ok = await send(ctx, `counter_response:${counter.id}:${round.version}`, body, 'Resposta enviada.');
    submit.disabled = false;
    if (ok) onDone();
  });
  return form;
}
