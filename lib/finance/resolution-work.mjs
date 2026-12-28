// O que espera por alguém nos processos da empresa (ARA-51): solicitações, pedidos de aprovação, cláusulas de covenant e renovações.
// Entra na mesma fila da Central (resolution-queue.mjs). Função pura: lê o que as telas donas já leem e usa as mesmas
// regras delas (vez de quem aprova, passo da cláusula, prazo do aviso). Não decide, não grava e não recomenda.
//
//  - leitura que falhou vira aviso; processo fora do acesso da pessoa não é dito como vazio nem como pendência;
//  - "Sua vez" só quando o servidor diz que a etapa é da pessoa; de resto, a linha diz com quem está;
//  - o valor é o da proposta enviada para aprovação, nunca estimado.
import { currentStep, contextBlocked, isViewerTurn, approvalSummaryLine, needsNewRequest, offeredAmount } from './approval-turn.mjs';
import { renewalPosition } from './contract-portfolio.mjs';
import { BOARD_STEPS } from './covenant-board.mjs';
import { STEP_FORM, boardStep } from './covenant-actions.mjs';
import { recordPage, recordRef } from './record-links.mjs';
import { CLOSE_CONTRACT, debtClosed, debtClosedText, endingsUnread } from './settled-contracts.mjs';
import { replacedStep } from './contract-successor.mjs';
import { requestValidity, validityLine } from './proposal-validity.mjs';
import { negotiationNextStep } from './negotiation-next-step.mjs';

const OPEN_RFQ = ['collecting', 'comparing'];
const NOTICE_SOON_DAYS = 90;
const contractName = (c) => c.title || (c.provider_name ? `Contrato com ${c.provider_name}` : 'Contrato');
const record = (kind, id, act = null) => ({ ref: recordRef(kind, id), act });

/** Pedidos em andamento e, para quem conduz a solicitação, o que voltou da aprovação e ainda não seguiu. */
function approvals({ rows, rfqs, viewer, nameOf, manage, today }) {
  const byId = new Map(rfqs.map((r) => [r.id, r]));
  const latest = new Map();
  for (const request of rows) if (!latest.has(request.rfq_id)) latest.set(request.rfq_id, request);
  return rows.flatMap((request) => {
    const rfq = byId.get(request.rfq_id) ?? null;
    const proposal = rfq?.proposals?.find((p) => p.id === request.proposal_id) ?? null;
    const terms = request.snapshot?.terms ?? proposal?.terms ?? {};
    const provider = proposal?.provider_name ?? terms.institution ?? null;
    const offered = offeredAmount(request, terms);
    const rfqHref = (hash) => `/finance/rfq.html?id=${encodeURIComponent(request.rfq_id)}#${hash}`;
    const base = { key: `approval:${request.id}`, kind: 'approval', rfq_id: request.rfq_id, entity_id: rfq?.legal_entity_id ?? null, title: rfq?.title ?? request.snapshot?.rfq_title ?? 'Pedido de aprovação', approval: rfq ? { request, rfq } : null,
      figures: offered ? [{ ...offered, label: 'na proposta', plain: true }] : [], href: `/finance/approvals.html#request-${encodeURIComponent(request.id)}`,
      when: request.requested_at ? { at: request.requested_at, label: 'Pedida em' } : null };
    // Quem decide pela fila precisa saber que as condições já passaram da validade, sem abrir o pedido.
    const validity = validityLine(requestValidity(request, rfq, today)), dated = (text) => (validity ? `${text} ${validity}` : text);
    const from = [provider ? `Proposta de ${provider}` : 'Proposta', request.requested_by ? `pedida por ${nameOf(request.requested_by)}` : null].filter(Boolean).join(', ');
    if (request.status === 'pending') {
      if (needsNewRequest(request)) return [{ ...base, group: 'act', rank: 'blocked', status: { label: request.expired ? 'Pedido vencido' : 'Pedido desatualizado', tone: 'danger' },
        who: request.requested_by ? nameOf(request.requested_by) : 'Quem pediu a aprovação', next: 'Ver pedido', what: `${from}. ${request.expired ? 'O prazo do pedido venceu' : 'A solicitação ou a proposta mudou depois do pedido'}: ninguém consegue decidir até um pedido novo.` }];
      if (request.stale || contextBlocked(request)) return [{ ...base, group: 'act', rank: 'blocked', status: { label: 'Decisão bloqueada', tone: 'danger' }, who: 'Quem administra a equipe', next: 'Ver pedido',
        what: `${from}. O contexto do pedido não pôde ser conferido, e sem isso a decisão fica bloqueada.` }];
      const turn = isViewerTurn(request, viewer?.id);
      const approver = currentStep(request)?.approver_id ?? null;
      return [{ ...base, group: 'decide', mine: turn, rank: turn ? 'yours' : 'decide', status: turn ? { label: 'Sua vez de decidir', tone: 'warning' } : { label: 'Em aprovação', tone: 'info' },
        who: turn ? null : approver ? nameOf(approver) : 'Aprovador da etapa', next: turn ? 'Decidir' : 'Ver pedido', what: dated(`${from}. ${approvalSummaryLine(request)}.`) }];
    }
    // O resto só interessa a quem conduz a solicitação, e só pelo pedido mais recente dela.
    if (!manage || latest.get(request.rfq_id) !== request || !rfq || !OPEN_RFQ.includes(rfq.status) || rfq.decision_id) return [];
    if (request.status === 'approved' && !request.stale) return [{ ...base, group: 'act', rank: 'due', approval: null, href: rfqHref('decisao'), status: { label: 'Aprovada', tone: 'success' }, who: rfq.owner_id ? nameOf(rfq.owner_id) : 'Quem conduz a solicitação',
      next: 'Registrar decisão', what: dated(`${from}. Falta registrar a escolha para seguir ao contrato.`) }];
    if (!['changes_requested', 'rejected'].includes(request.status)) return [];
    const reply = (request.steps ?? []).find((step) => step.status === request.status);
    return [{ ...base, group: 'act', rank: 'due', approval: null, href: rfqHref('aprovacoes'), status: request.status === 'rejected' ? { label: 'Rejeitada', tone: 'danger' } : { label: 'Alterações pedidas', tone: 'warning' },
      who: rfq.owner_id ? nameOf(rfq.owner_id) : 'Quem conduz a solicitação', next: 'Ver motivo', what: reply?.comment ? `${nameOf(reply.approver_id)}: “${reply.comment}”` : `${from}. Revise e peça uma nova aprovação.` }];
  });
}

/** Passo da empresa numa solicitação. `turn` é a frase que outra linha usa quando já cita a solicitação; `fact`, a que abre a linha própria. */
const REQUEST_STEP = {
  complete: { status: ['Rascunho incompleto', 'neutral'], rank: 'open', next: 'Completar demanda', turn: 'Falta completar a demanda.' },
  deadline: { status: ['Rascunho com prazo vencido', 'warning'], rank: 'open', next: 'Rever prazo', turn: 'Falta rever o prazo de resposta antes de abrir.' },
  open: { status: ['Rascunho', 'neutral'], rank: 'open', next: 'Abrir solicitação', fact: 'Ainda não foi enviada a nenhuma instituição.', turn: 'Falta abri-la para as instituições.' },
  invite: { status: ['Ninguém para responder', 'warning'], rank: 'due', next: 'Convidar', fact: 'A solicitação está aberta e nenhuma instituição foi convidada.', turn: 'Falta convidar instituições.' },
  close: { status: ['Todas responderam', 'info'], rank: 'due', next: 'Encerrar coleta', turn: 'Falta encerrar a coleta e avaliar.' },
  no_offers: { status: ['Sem proposta pelo portal', 'warning'], rank: 'due', next: 'Ver solicitação', turn: 'Falta conferir as propostas registradas pela empresa ou reabrir a coleta.' },
  decide: { group: 'decide', status: ['Propostas para avaliar', 'info'], rank: 'decide', next: 'Comparar', hash: '#comparacao', turn: 'Falta comparar, pedir aprovação e decidir.' },
  contract: { status: ['Escolha registrada', 'success'], rank: 'due', next: 'Registrar contrato', hash: '#decisao', turn: 'Falta registrar o contrato, com vigência e aviso prévio.' }
};

/**
 * Solicitações em que a vez é da empresa, pela mesma regra da lista de solicitações. Só para quem as conduz; rascunho, só para quem
 * responde por ele. A que tem pedido de aprovação na fila já está representada por ele.
 */
function requests({ rfqs, viewer, nameOf, manage, today, told }) {
  if (!manage) return [];
  return rfqs.flatMap((rfq) => {
    if (told.has(rfq.id) || (rfq.status === 'draft' && rfq.owner_id !== viewer?.id)) return [];
    const { actor, code, detail } = negotiationNextStep(rfq, today), step = REQUEST_STEP[code];
    // Escolha já registrada e estado ainda não atualizado: pedir a decisão de novo seria errado.
    if (actor !== 'company' || !step || (rfq.decision_id && code !== 'contract')) return [];
    const offers = new Set((rfq.proposals ?? []).map((p) => p.provider_id)).size, deadline = rfq.response_deadline?.slice(0, 10) ?? null, late = code === 'close' && deadline && deadline < today;
    const amount = rfq.product === 'credit' && Number(rfq.demand?.amount) > 0 ? { amount: String(rfq.demand.amount), currency: 'BRL', label: 'pedidos na solicitação', plain: true, nature: 'request' } : null;
    const fact = code === 'decide' ? [`${offers} ${offers === 1 ? 'proposta recebida' : 'propostas recebidas'}.`, detail].filter(Boolean).join(' ') : (detail || step.fact) ?? '';
    return [{ key: `rfq:${rfq.id}`, kind: 'rfq', rfq_id: rfq.id, group: step.group ?? 'act', rank: late ? 'late' : step.rank, entity_id: rfq.legal_entity_id ?? null, title: rfq.title || 'Solicitação sem título', figures: amount ? [amount] : [],
      status: { label: late ? 'Prazo de resposta encerrado' : code === 'close' && offers < (rfq.invites?.length ?? 0) ? 'Ninguém mais a esperar' : step.status[0], tone: late ? 'warning' : step.status[1] },
      what: [fact && !fact.endsWith('.') ? `${fact}.` : fact, step.turn].filter(Boolean).join(' '), turn: step.turn,
      when: deadline && ['close', 'invite'].includes(code) ? { at: deadline, label: deadline < today ? 'Prazo venceu em' : 'Respostas até' } : null, who: rfq.owner_id ? nameOf(rfq.owner_id) : 'Quem conduz a solicitação',
      href: `/finance/rfq.html?id=${encodeURIComponent(rfq.id)}${step.hash ?? ''}`, next: step.next }];
  });
}

const STEP_GROUP = { decide: 'decide', treat: 'act', review: 'act', measure: 'data', deliver: 'data' };
const STEP_STATUS = { decide: ['Exceção pedida', 'warning'], treat: ['Limite não cumprido', 'danger'], review: ['Espera revisão', 'info'], measure: ['Falta a medição', 'warning'], deliver: ['Falta a entrega', 'warning'] };

/** Cláusulas com um passo a dar, como o acompanhamento de covenants as agrupa: uma por cláusula, no período que pede atenção. */
function clauses({ items, viewer, nameOf }) {
  return items.filter((i) => i.step && BOARD_STEPS[i.step]).map((i) => {
    const { able, own, label: next, text } = boardStep(i, viewer);
    const collecting = i.step === 'measure' || i.step === 'deliver';
    const [label, tone] = STEP_STATUS[i.step];
    return { key: `clause:${i.obligation_id}`, kind: 'clause', obligation_id: i.obligation_id, group: STEP_GROUP[i.step], rank: i.step === 'treat' ? 'limit' : i.late ? 'late' : i.step === 'decide' ? 'decide' : 'due', entity_id: i.legal_entity_id ?? null, title: i.title,
      status: i.late ? { label: 'Prazo vencido', tone: 'danger' } : { label, tone }, what: `${text}${collecting ? ' Falta de dado não é conformidade.' : ''}`,
      when: i.due_on ? { at: i.due_on, label: i.late ? 'Venceu em' : 'Prazo' } : null, who: own ? 'Outra pessoa que administra a equipe' : !collecting ? 'Quem administra a equipe' : i.owner_id ? nameOf(i.owner_id) : 'Sem responsável',
      href: recordPage('covenant', i.period_id), record: record('covenant', i.period_id, able && i.step !== 'treat' ? STEP_FORM[i.step] : null), next };
  });
}

/** Quem responde por cada cláusula e onde ela está, com ou sem passo a dar. `null` = a leitura falhou ou está fora do acesso. */
const clauseOwners = ({ items, nameOf }) => new Map(items.map((i) => [i.obligation_id, { who: i.owner_id ? nameOf(i.owner_id) : 'Sem responsável', href: recordPage('covenant', i.period_id), record: record('covenant', i.period_id, null) }]));

/** Contratos vigentes em que o prazo do aviso prévio passou, está aberto ou não se sabe qual é. */
function renewals({ contracts, today, nameOf, productOf, manage }) {
  return contracts.flatMap((c) => {
    const p = renewalPosition(c, today);
    const base = { key: `renewal:${c.id}`, kind: 'renewal', entity_id: c.legal_entity_id ?? null, title: contractName(c), href: recordPage('contrato', c.id), record: record('contrato', c.id), who: c.owner_id ? nameOf(c.owner_id) : 'Sem responsável',
      when: { at: c.ends_on, label: 'Termina em' } };
    const what = [c.title && c.provider_name ? `Contrato com ${c.provider_name}` : null, productOf(c.product)].filter(Boolean).join(' · ');
    const about = what ? `${what}. ` : '';
    const verb = (text) => (manage ? text : 'Ver contrato');
    const renewing = c.status === 'renewing';
    // Quitada a dívida, renovar não é mais a pergunta: falta encerrar o contrato, ainda que o prazo dele não tenha chegado.
    if (debtClosed(c)) return [{ ...base, group: 'act', rank: p.stage === 'expired' ? 'late' : 'open', status: { label: 'Dívida encerrada, contrato vigente', tone: 'warning' }, when: { at: c.ends_on, label: p.stage === 'expired' ? 'Terminou em' : 'Termina em' }, next: verb(CLOSE_CONTRACT),
      what: `${about}${debtClosedText(c.debt_closed)} Se não há mais nada nele, encerre-o.` }];
    // Assinado o substituto, decidir a renovação ficou para trás: sobra avisar, conferir ou encerrar este.
    const swap = replacedStep(c, today);
    if (swap) return p.stage === 'none' || (p.stage === 'upcoming' && swap.kind === 'notice') || (p.stage === 'unknown_notice' && p.daysToEnd > NOTICE_SOON_DAYS) ? [] : [{ ...base, group: swap.kind === 'expired' ? 'data' : 'act', swap: swap.kind,
      rank: { auto: 'late', expired: 'late', notice: 'due', unknown: 'due' }[swap.kind] ?? (swap.tone === 'warning' ? 'due' : 'open'), status: { label: swap.label, tone: swap.tone },
      when: swap.kind === 'notice' ? { at: swap.deadline, label: 'Avisar até' } : { at: c.ends_on, label: p.stage === 'expired' ? 'Terminou em' : 'Termina em' }, next: verb(swap.kind === 'expired' ? 'Atualizar contrato' : 'Abrir contrato'),
      what: `${about}${swap.text}`, links: [{ label: 'Ver o novo contrato', href: recordPage('contrato', swap.next.contract_id) }] }];
    if (p.stage === 'past_notice') return [{ ...base, group: 'decide', rank: 'late', status: { label: 'Aviso prévio vencido', tone: 'danger' }, next: verb(renewing ? 'Acompanhar renovação' : 'Decidir renovação'),
      what: `${about}O prazo para avisar a não renovação já passou${c.auto_renew ? ' e o contrato renova sozinho' : ''}. ${renewing ? 'A renovação foi iniciada e ainda não terminou.' : 'Falta decidir entre renovar, renegociar e substituir.'}` }];
    if (p.stage === 'window') return [{ ...base, group: renewing ? 'act' : 'decide', rank: renewing ? 'open' : 'due', status: renewing ? { label: 'Renovação em andamento', tone: 'info' } : { label: 'Janela de renovação aberta', tone: 'warning' },
      when: { at: p.deadline, label: 'Avisar até' }, next: verb(renewing ? 'Acompanhar renovação' : 'Decidir renovação'), what: `${about}${renewing ? 'Conclua a renovação, ou avise que não vai renovar, antes do prazo do aviso.' : 'Falta decidir entre renovar, renegociar e encerrar antes do prazo do aviso.'}` }];
    if (p.stage === 'unknown_notice' && p.daysToEnd <= NOTICE_SOON_DAYS) return [{ ...base, group: 'data', rank: 'due', status: { label: 'Aviso prévio não informado', tone: 'warning' }, next: verb('Completar contrato'),
      what: `${about}Sem o aviso prévio, a data-limite para avisar a não renovação é desconhecida.` }];
    if (p.stage === 'expired') return [{ ...base, group: 'data', swap: 'ended', rank: 'late', status: { label: 'Vigência encerrada', tone: 'warning' }, when: { at: c.ends_on, label: 'Terminou em' }, next: verb('Atualizar contrato'),
      what: `${about}A data de fim passou e o contrato segue registrado como vigente.` }];
    return [];
  });
}

/**
 * @param {{ approvals:object[]|null, clauses:object[]|null|undefined, contracts:object[], rfqs:object[], partial?:boolean, viewer:{id?:string,role?:string},
 *           manage:boolean, today:string, nameOf:(id:string)=>string, productOf?:(product:string)=>string }} input
 *   `null` = a leitura falhou; `undefined` em `clauses` = fora do acesso da pessoa ou inexistente neste ambiente.
 */
export function resolutionWork({ approvals: approvalRows, clauses: board, contracts = [], rfqs = [], partial = false, viewer = {}, manage = false, today, nameOf, productOf = () => '' }) {
  const unread = [];
  if (approvalRows === null) unread.push('Os pedidos de aprovação não puderam ser lidos agora. Isso não indica que não existam.');
  if (board === null) unread.push('Os prazos de covenants e obrigações não puderam ser lidos agora. Isso não indica que não existam.');
  const endings = endingsUnread(contracts);
  if (endings) unread.push(endings);
  if (partial) unread.push('Só parte dos contratos, solicitações ou aprovações foi lida: pode haver outros prazos nas telas de cada um.');
  const asked = approvals({ rows: approvalRows ?? [], rfqs, viewer, nameOf, manage, today });
  return { unread, clauses: board ? clauseOwners({ items: board, nameOf }) : null, items: [...asked, ...requests({ rfqs, viewer, nameOf, manage, today, told: new Set(asked.map((i) => i.rfq_id)) }), ...clauses({ items: board ?? [], viewer, nameOf }), ...renewals({ contracts, today, nameOf, productOf, manage })] };
}
