// O que o aviso de renovação diz hoje (ARA-58). O texto foi gravado no dia do marco: "Faltam 90 dias" segue escrito uma semana depois.
// O contrato que a pessoa já lê responde pelo estado atual; sem ele, a frase é dita no passado, e nada é afirmado sobre hoje.
import { renewalOver } from './settled-contracts.mjs';

const LIVE = ['active', 'renewing'], OVER = { expired: 'Contrato encerrado', terminated: 'Contrato encerrado' };
const MARK = /^Faltam (\d+) dias para o fim do contrato\.$/, EXPIRED = /^O contrato chegou ao fim\./;

/**
 * @param {{event_type:string, body:string, settled?:string, subject?:string}} row
 * @param {object|null} contract como a visão geral traz, com `replaced_by` e `debt_closed`
 * @param {{ date:(day:string)=>string, days:(day:string)=>number|null, relative:(day:string)=>string }} format
 */
export function renewalNotice(row, contract, { date, days, relative }) {
  // Marco do contrato (`subject`) usa o mesmo tipo de aviso, com nome e prazo próprios: o fim do contrato não responde por ele.
  if (row.event_type !== 'renewal_due' || row.settled || row.subject) return row;
  const body = String(row.body ?? ''), mark = Number(MARK.exec(body)?.[1] ?? NaN);
  const past = Number.isNaN(mark) ? body : `Quando este aviso saiu, faltavam ${mark} dias para o fim do contrato.`;
  if (!contract) return { ...row, body: past };
  if (!LIVE.includes(contract.status)) return OVER[contract.status] ? { ...row, settled: OVER[contract.status] } : { ...row, body: past };
  const left = contract.ends_on ? days(contract.ends_on) : null;
  if (left === null) return { ...row, body: past };
  // O fim ficou mais longe do que o marco avisava: houve renovação ou aditivo depois dele.
  if (left > mark || (EXPIRED.test(body) && left > 0)) return { ...row, settled: `O contrato agora termina em ${date(contract.ends_on)}` };
  const over = renewalOver(contract), ends = `${left < 0 ? 'Terminou' : 'Termina'} em ${date(contract.ends_on)}, ${relative(contract.ends_on)}.`;
  return { ...row, body: [Number.isNaN(mark) && !EXPIRED.test(body) ? body : null, ends, over ? `${over}.` : EXPIRED.test(body) ? 'Registre a decisão de renovação.' : null].filter(Boolean).join(' ') };
}
