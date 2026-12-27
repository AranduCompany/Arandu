// Contrato cujo substituto já foi assinado (ARA-51, ARA-58).
//
// Assinado o novo, renovar, negociar ou abrir outra concorrência deixa de ser a pergunta, e as telas seguiam pedindo isso. A ligação é
// só de registro: solicitação criada a partir deste contrato → decisão → contrato vigente. Não se afirma que o novo cobre a dívida
// inteira nem que a instituição foi avisada: o texto diz o que está assinado e o que ainda cabe a este contrato.
import { renewalPosition } from './contract-portfolio.mjs';
import { startedText, startsText } from './operation-start.mjs';
import { brDay } from './format.mjs';
import { replacedBy } from './settled-contracts.mjs';

const day = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

/**
 * @param {{ origins:{contract_id:string,rfq_id:string}[], decisions:{id:string,rfq_id:string}[], signed:object[], underway?:string[] }} input
 *   `signed`: contratos vigentes que nasceram de uma decisão; `underway`: solicitações ainda sem desfecho
 * @returns {Map<string,{contract_id:string,title:string|null,provider_name:string|null,starts_on:string|null}[]>} contrato → os novos, do que começa antes para o que começa depois
 */
export function contractSuccessors({ origins, decisions, signed, underway = [] }) {
  const going = new Set(underway), busy = new Set(origins.filter((row) => going.has(row.rfq_id)).map((row) => row.contract_id));
  const request = new Map(decisions.map((row) => [row.id, row.rfq_id])), out = new Map();
  for (const { contract_id: id, rfq_id: rfq } of origins) {
    // Outra solicitação do mesmo contrato ainda corre: a empresa continua procurando, e a renovação segue sendo a pergunta.
    if (busy.has(id)) continue;
    const next = signed.filter((row) => row.id !== id && request.get(row.decision_id) === rfq)
      .map((row) => ({ contract_id: row.id, title: row.title ?? null, provider_name: row.provider_name ?? null, starts_on: day(row.starts_on) }));
    if (next.length) out.set(id, [...(out.get(id) ?? []), ...next].sort((a, b) => (a.starts_on ?? '9999').localeCompare(b.starts_on ?? '9999')));
  }
  return out;
}

/**
 * O que ainda cabe ao contrato que já tem substituto assinado.
 * @returns {{ kind:'notice'|'auto'|'unknown'|'expired'|'close', label:string, tone:string, deadline:string|null, next:object, text:string }|null}
 */
export function replacedStep(contract, today) {
  const [next] = replacedBy(contract) ?? [];
  if (!next) return null;
  const { stage, deadline = null } = renewalPosition(contract, today), who = contract.provider_name || 'a instituição', ends = day(contract.ends_on);
  const starts = !next.starts_on ? 'já foi assinado' : next.starts_on > today ? startsText(next.starts_on) : startedText(next.starts_on);
  const gap = Boolean(ends && next.starts_on && next.starts_on > ends);
  const signed = `Um novo contrato com ${next.provider_name || 'outra instituição'}, da solicitação criada a partir deste, ${starts}${gap ? `, depois do fim deste, em ${brDay(ends)}` : ''}.`;
  const close = contract.product === 'credit' ? 'Quando a dívida deste contrato for quitada, encerre-o.' : 'Quando este contrato deixar de ser usado, encerre-o.';
  const step = (kind, label, tone, text) => ({ kind, label, tone, deadline, next, text: `${signed} ${text}` });
  if (stage === 'expired') return step('expired', 'Vigência encerrada', 'warning', `A vigência deste terminou em ${brDay(ends)}. ${close}`);
  if (stage === 'past_notice') return contract.auto_renew ? step('auto', 'Aviso prévio vencido', 'danger', `O prazo para avisar a não renovação passou em ${brDay(deadline)} e este contrato renova sozinho: confirme com ${who} como ele termina.`)
    : step('close', 'Substituto contratado', gap ? 'warning' : 'info', close);
  if (stage === 'window' || stage === 'upcoming') return step('notice', 'Avisar a não renovação', stage === 'window' ? 'warning' : 'info', `Se este não vai ser renovado, avise ${who} até ${brDay(deadline)}.${contract.auto_renew ? ' Sem aviso, ele renova sozinho.' : ''}`);
  if (stage === 'unknown_notice') return step('unknown', 'Substituto contratado', 'warning', 'O aviso prévio deste não está registrado: confira no documento até quando avisar a não renovação.');
  return step('close', 'Substituto contratado', 'info', close);
}
