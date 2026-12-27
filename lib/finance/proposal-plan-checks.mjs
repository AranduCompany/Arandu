// O que a pessoa precisa conferir antes de usar o caixa de uma proposta (ARA-51). Pura: compara o que a instituição declarou com a
// data do crédito e com o valor de quitação que a pessoa escreveu. Não recusa a conta, não ordena proposta e não estima o que falta.
import { moneyText, readableDates } from './display-text.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const cents = (text) => { const [whole, fraction = ''] = String(text).split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2)); };
const decimal = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
const reais = (value) => moneyText(decimal(value), 'BRL');
const daysAfter = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
const whole = (value) => (value === null || value === undefined || value === '' || !Number.isInteger(Number(value)) || Number(value) < 0 ? null : Number(value));

/** Datas que não combinam. @returns {{code:string,text:string}[]} */
export function proposalDateChecks({ validUntil = null, contractingDays = null } = {}, { receivedOn, asOf }) {
  if (!DATE.test(receivedOn ?? '') || !DATE.test(asOf ?? '')) return [];
  const days = whole(contractingDays), earliest = days ? daysAfter(asOf, days) : null;
  return [
    DATE.test(validUntil ?? '') && validUntil < receivedOn
      ? { code: 'expired_before_credit', text: validUntil < asOf ? `A proposta venceu em ${readableDates(validUntil)}. Confirme com a instituição se as condições continuam.`
        : `A proposta vale até ${readableDates(validUntil)}, antes do crédito em ${readableDates(receivedOn)}. Confirme com a instituição se as condições continuam.` } : null,
    earliest && earliest > receivedOn ? { code: 'credit_too_soon', text: `A instituição estima ${days} ${days === 1 ? 'dia' : 'dias'} para contratar: o crédito sairia a partir de ${readableDates(earliest)}.` } : null
  ].filter(Boolean);
}

/**
 * Valores que não combinam. Tarifa não informada não entra como zero: o crédito líquido é comparado sem ela e a tela diz que ela falta.
 * @param {{gross:string, fees:string|null}} flow
 * @param {{amount:string, principal:bigint|null}|null} settles principal que ainda restaria na operação na data do crédito
 */
export function proposalAmountChecks({ gross, fees }, settles = null) {
  const net = cents(gross) - (fees === null ? 0n : cents(fees));
  if (net <= 0n) return [{ code: 'fees_take_credit', text: 'As tarifas informadas consomem todo o crédito.' }];
  const short = settles ? cents(settles.amount) - net : 0n;
  return short > 0n ? [{ code: 'credit_below_settlement', text: `O crédito${fees === null ? '' : ' menos as tarifas'} fica ${reais(short)} abaixo do valor para quitar; a diferença sai do caixa.` }] : [];
}

/**
 * A solicitação nasceu para trocar uma dívida que o plano ainda paga depois do crédito: sem a quitação, as duas estão na conta.
 * @param {{facility_id:string, operation:string, maturity_on:string|null}[]} replaces
 */
export function proposalReplaceChecks(replaces = [], { receivedOn, settledId = null }) {
  const kept = (replaces ?? []).filter((row) => row.facility_id !== settledId && (!row.maturity_on || row.maturity_on > receivedOn));
  if (!kept.length) return [];
  const names = kept.map((row) => row.operation), list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
  return [{ code: 'replaced_still_counted', facility_id: kept[0].facility_id, operation: kept[0].operation,
    text: `A solicitação é para substituir ${list}. Sem a quitação, as parcelas ${names.length === 1 ? 'dela' : 'delas'} continuam na conta ao lado das novas.` }];
}

/** Quitação informada × principal que ainda restaria: abaixo dele, o plano faria dívida desaparecer. */
export function settlementReading({ amount, principal, on }) {
  if (principal === null || principal === undefined || principal <= 0n) return null;
  const gap = cents(amount) - principal;
  return {
    principal: decimal(principal), covers: gap >= 0n,
    text: gap < 0n ? `O valor para quitar é ${reais(-gap)} menor que o principal que ainda restaria em ${readableDates(on)} (${reais(principal)}). Sem um desconto aceito pelo banco, parte da dívida continua.`
      : gap > 0n ? `Principal que ainda restaria em ${readableDates(on)}: ${reais(principal)}. Quitar custa ${reais(gap)} além dele.` : `O valor para quitar é igual ao principal que ainda restaria em ${readableDates(on)}: sem juros até a data nem multa.`
  };
}

/**
 * Quitação de uma operação cujos juros o plano não calculou: o que o valor do banco precisa trazer e até quando valem os juros informados.
 * @param {{operation:string, on:string, declaredInterest:boolean, others:number}} input `others`: operações que dividem com ela os juros informados
 */
export function settlementInterestNote({ operation, on, declaredInterest, others }) {
  const bank = `Os juros de ${operation} não foram calculados: o valor para quitar precisa trazer os juros até ${readableDates(on)}, como o banco cobra.`;
  if (!declaredInterest) return bank;
  return `${bank} ${others ? 'Os juros por mês que você informou valem também para outras operações e continuam inteiros depois da quitação.' : 'Os juros por mês que você informou são só dela e param no mês da quitação.'}`;
}

/** Valores ou prazos diferentes: o saldo no fim do período não mede custo. */
export const plansNotAlike = (proposals) => new Set(proposals.map((row) => row.gross)).size > 1 || new Set(proposals.map((row) => row.last_payment_on)).size > 1;
