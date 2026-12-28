// Solicitação em que a vez é da empresa (ARA-58, ARA-51): o que falta, desde quando e onde se resolve. Mesma regra da lista de
// solicitações (negotiation-next-step.mjs); aqui só se dá a frase, igual na fila da Central e no relatório executivo.
import { negotiationNextStep, offersOf, receivedText } from './negotiation-next-step.mjs';

/** Passo da empresa numa solicitação. `turn` é a frase que outra linha usa quando já cita a solicitação; `fact`, a que abre a linha própria. */
const REQUEST_STEP = {
  complete: { status: ['Rascunho incompleto', 'neutral'], rank: 'open', next: 'Completar demanda', turn: 'Falta completar a demanda.' },
  deadline: { status: ['Rascunho com prazo vencido', 'warning'], rank: 'open', next: 'Rever prazo', turn: 'Falta rever o prazo de resposta antes de abrir.' },
  open: { status: ['Rascunho', 'neutral'], rank: 'open', next: 'Abrir solicitação', fact: 'Ainda não foi enviada a nenhuma instituição.', turn: 'Falta abri-la para as instituições.' },
  invite: { status: ['Ninguém para responder', 'warning'], rank: 'due', next: 'Convidar', fact: 'A solicitação está aberta e nenhuma instituição foi convidada.', turn: 'Falta convidar instituições.' },
  confer: { status: ['Transcrição a conferir', 'warning'], rank: 'due', next: 'Conferir', hash: '#propostas', turn: 'Falta conferir a transcrição com o material recebido.' },
  no_answer: { status: ['Prazo encerrado sem proposta', 'warning'], rank: 'due', next: 'Rever prazo', turn: 'Falta rever o prazo, convidar outras instituições ou cancelar.' },
  close: { status: ['Todas responderam', 'info'], rank: 'due', next: 'Encerrar coleta', turn: 'Falta encerrar a coleta e avaliar.' },
  no_offers: { status: ['Sem proposta pelo portal', 'warning'], rank: 'due', next: 'Ver solicitação', turn: 'Falta conferir as propostas registradas pela empresa ou reabrir a coleta.' },
  decide: { status: ['Propostas para avaliar', 'info'], rank: 'decide', next: 'Comparar', hash: '#comparacao', turn: 'Falta comparar, pedir aprovação e decidir.' },
  contract: { status: ['Escolha registrada', 'success'], rank: 'due', next: 'Registrar contrato', hash: '#decisao', turn: 'Falta registrar o contrato, com vigência e aviso prévio.' }
};

/** Quantas foram transcritas sem conferência; o que já pode ser comparado é dito junto, para não parecer que não há nada. */
export function unconfirmedText(rfq) {
  const waiting = (rfq.unconfirmed_proposals ?? []).length, { received } = offersOf(rfq);
  return `${waiting} ${waiting === 1 ? 'proposta recebida fora do portal foi transcrita' : 'propostas recebidas fora do portal foram transcritas'}${received ? `; ${receivedText(rfq)} para comparar` : ''}.`;
}

/**
 * @returns {{code:string, status:{label:string,tone:string}, rank:string, late:boolean, fact:string, turn:string, deadline:string|null, href:string, next:string}|null}
 *   null quando não é a vez da empresa ou quando a escolha já foi registrada.
 */
export function requestTurn(rfq, today) {
  const { actor, code, detail } = negotiationNextStep(rfq, today), step = REQUEST_STEP[code];
  // Escolha já registrada e estado ainda não atualizado: pedir a decisão de novo seria errado.
  if (actor !== 'company' || !step || (rfq.decision_id && code !== 'contract')) return null;
  const { answered, institutions } = offersOf(rfq), on = rfq.response_deadline?.slice(0, 10) ?? null, late = ['close', 'no_answer'].includes(code) && Boolean(on) && on < today;
  const fact = code === 'confer' ? unconfirmedText(rfq) : code === 'decide' ? [`${receivedText(rfq)}.`, detail].filter(Boolean).join(' ') : (detail || step.fact) ?? '';
  const [label, tone] = late && code === 'close' ? ['Prazo de resposta encerrado', 'warning'] : code === 'close' && answered < institutions ? ['Ninguém mais a esperar', step.status[1]] : step.status;
  return { code, status: { label, tone }, rank: step.rank, late, fact: fact && !fact.endsWith('.') ? `${fact}.` : fact, turn: step.turn, deadline: ['close', 'invite', 'no_answer'].includes(code) ? on : null, href: `/finance/rfq.html?id=${encodeURIComponent(rfq.id)}${step.hash ?? ''}`, next: step.next };
}
