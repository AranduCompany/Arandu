// O calendário de uma solicitação de crédito contra o vencimento da dívida que ela quer substituir (ARA-51). Pura: só compara
// datas registradas. Não diz quanto tempo aprovar e contratar deveriam levar, não ordena propostas e não supõe que a troca seja
// a única saída: quitar com o próprio caixa continua possível.
import { brDay } from './format.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/, DAY = 86400000;
const isDay = (value) => DATE.test(value ?? '');
const gap = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const daysAfter = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
const plural = (count) => `${count} ${count === 1 ? 'dia' : 'dias'}`;
const listed = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`);

/** Estados em que a instituição ainda pode responder. Rascunho entra: o prazo já pode ser corrigido nele. */
export const AWAITING_RESPONSE = Object.freeze(['draft', 'open', 'collecting']);

/**
 * Prazo de resposta contra o vencimento. `late`: a resposta pode chegar no dia do vencimento ou depois dele. `days`: dias entre os dois.
 * @returns {{state:'late'|'passed'|'before'|'missing', days:number|null}|null} nulo sem vencimento, ou com a dívida já vencida
 */
export function responseTiming({ deadline = null, maturityOn = null, asOf }) {
  if (!isDay(maturityOn) || !isDay(asOf) || maturityOn < asOf) return null;
  if (!isDay(deadline)) return { state: 'missing', days: null };
  if (deadline < asOf) return { state: 'passed', days: null };
  return { state: deadline >= maturityOn ? 'late' : 'before', days: Math.abs(gap(deadline, maturityOn)) };
}

/** A frase do prazo, sem repetir o vencimento: quem usa já o disse. `day`: como a tela escreve datas. */
export function responseTimingText(timing, deadline, day = brDay) {
  if (!timing) return '';
  return { missing: 'Sem prazo de resposta definido.', passed: `O prazo de resposta terminou em ${day(deadline)}.`,
    late: timing.days ? `O prazo de resposta, ${day(deadline)}, é ${plural(timing.days)} depois do vencimento.` : 'O prazo de resposta é no próprio dia do vencimento.',
    before: `Respostas até ${day(deadline)}, ${plural(timing.days)} antes do vencimento.` }[timing.state];
}

/** Dias que a instituição informou para contratar; `null` quando ela não informou. Zero é resposta. */
const daysTold = (raw) => (raw === null || raw === undefined || raw === '' || !Number.isInteger(Number(raw)) || Number(raw) < 0 ? null : Number(raw));
/** O dia em que a operação ficaria pronta, contado da escolha. */
export const availableOn = (chosenOn, raw) => (daysTold(raw) === null ? null : daysAfter(chosenOn, daysTold(raw)));

/**
 * Prazo que cada instituição estima para contratar, contado de hoje, contra o vencimento. Só o que ela informou.
 * @param {{proposals:{provider:string, contracting_days:number|string|null}[], maturityOn:string|null, asOf:string}} input
 * @returns {{late:{provider:string, days:number, available_on:string}[], unknown:string[]}|null}
 */
export function contractingTiming({ proposals = [], maturityOn = null, asOf }) {
  if (!isDay(maturityOn) || !isDay(asOf) || maturityOn < asOf) return null;
  const read = proposals.map(({ provider, contracting_days: raw }) => ({ provider, days: daysTold(raw), available_on: availableOn(asOf, raw) }));
  return { late: read.filter((row) => row.available_on > maturityOn), unknown: read.filter((row) => row.days === null).map((row) => row.provider) };
}

/** Uma linha por proposta que ficaria pronta tarde demais e uma para as que não informaram. */
export function contractingTimingLines(timing, day = brDay) {
  if (!timing) return [];
  return [
    ...timing.late.map((row) => `${row.provider} estima ${plural(row.days)} para contratar: escolhida hoje, a operação ficaria disponível em ${day(row.available_on)}, depois do vencimento.`),
    timing.unknown.length ? `${listed(timing.unknown)} não ${timing.unknown.length === 1 ? 'informou' : 'informaram'} o prazo para contratar.` : null
  ].filter(Boolean);
}
