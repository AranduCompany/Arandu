// Saldo que só tem vencimento final (ARA-51). Módulo pequeno de propósito: a Central, o calendário, o relatório e as contrapartes
// leem daqui a mesma regra, sem carregar a estrutura da dívida inteira no navegador. `maturity_only` nasce em debt-structure.mjs.
import { startsText } from './operation-start.mjs';

/**
 * Operações sem cronograma cujo vencimento final passa de `after`: parcela que vença até lá não está em conta nenhuma. Com o
 * vencimento final dentro do período, o total do período está certo; só a divisão por mês é que não se conhece.
 */
export const maturityOnly = (structure, after = '') => (structure?.operations ?? []).filter((row) => row.maturity_only && row.maturity_on > after);

/** Por que uma parte do saldo não entra na escada de vencimentos. */
export const LADDER_REASON = Object.freeze({
  maturity_missing: 'sem vencimento final nem cronograma registrado',
  maturity_past: 'vencimento final anterior à data de corte: confirme se a operação foi quitada ou prorrogada',
  payment_on_balance_date_unknown: 'há parcela na data do saldo: confirme se o pagamento já está refletido',
  payments_since_balance_unknown: 'há parcelas vencidas depois do último saldo: atualize o saldo',
  principal_exceeds_balance: 'as parcelas declaradas somam mais que o saldo',
  principal_missing_or_invalid: 'há parcela sem valor de principal',
  schedule_remainder: 'saldo sem parcela declarada: o cronograma não cobre o saldo inteiro',
  schedule_inconsistent: 'saldo e cronograma não conferem'
});

// O mesmo motivo em poucas palavras, para somas por instituição ou por moeda, na ordem em que pedem alguém.
const LEFT_CODES = { overdue: ['maturity_past'], stale: ['payments_since_balance_unknown', 'payment_on_balance_date_unknown'],
  mismatch: ['principal_exceeds_balance', 'principal_missing_or_invalid', 'schedule_inconsistent'], undated: ['maturity_missing', 'schedule_remainder'] };
const LEFT_TEXT = { overdue: 'com vencimento já passado', stale: 'com o saldo a atualizar', mismatch: 'com cronograma a conferir', undated: 'sem data' };
export const LEFT_KINDS = Object.freeze(Object.keys(LEFT_CODES));
/** `past`: o vencimento final da operação já passou, e isso vem antes de qualquer problema do cronograma. */
export const leftKind = (reason, past = false) => (past ? 'overdue' : LEFT_KINDS.find((kind) => LEFT_CODES[kind].some((code) => LADDER_REASON[code] === reason)) ?? 'undated');
const NO_BALANCE = 'sem saldo registrado', REMAINDER = 'com parte do saldo sem parcela', COUNT_ORDER = [...LEFT_KINDS, 'remainder', 'no_balance'];
/**
 * Operações fora de um "principal a vencer", contadas por motivo: cada uma conta uma vez. `rows`: {id, reason, amount}, com
 * `amount` nulo quando nem o saldo é conhecido.
 */
export function leftCounts(rows = []) {
  const kinds = new Map();
  for (const row of rows) {
    const kind = row.amount === null ? 'no_balance' : row.reason === LADDER_REASON.schedule_remainder ? 'remainder' : leftKind(row.reason);
    if (!kinds.has(row.id) || COUNT_ORDER.indexOf(kind) < COUNT_ORDER.indexOf(kinds.get(row.id))) kinds.set(row.id, kind);
  }
  return COUNT_ORDER.map((kind) => ({ kind, operations: [...kinds.values()].filter((own) => own === kind).length })).filter((row) => row.operations);
}
/** ["6 operações com o saldo a atualizar", "1 sem cronograma"]: o substantivo sai uma vez. `unscheduled`: sem cronograma e com fim depois do período. */
export function leftCountTexts(counts = [], unscheduled = 0) {
  return [...(unscheduled ? [[unscheduled, 'sem cronograma']] : []), ...counts.map((row) => [row.operations, { ...LEFT_TEXT, remainder: REMAINDER, no_balance: NO_BALANCE }[row.kind]])]
    .map(([count, text], position) => `${count}${position ? '' : count === 1 ? ' operação' : ' operações'} ${text}`);
}
/** O mesmo numa frase: "1 operação sem cronograma e 6 com o saldo a atualizar". */
export const leftCountLine = (counts, unscheduled = 0) => leftCountTexts(counts, unscheduled).join(', ').replace(/, ([^,]*)$/, ' e $1');
/** "R$ 10,00 com vencimento já passado", uma parte por motivo. */
export const leftTexts = (parts, money) => (parts ?? []).map((part) => `${money(part.amount)} ${LEFT_TEXT[part.kind] ?? LEFT_TEXT.undated}`);

/**
 * Por que o cronograma declarado não serve de base, a partir das razões de declaredDebtSchedule. null quando ele não existe:
 * aí falta registrar, não corrigir.
 */
export function scheduleGapText(reasons = []) {
  const text = { ...LADDER_REASON, balance_missing_or_invalid: 'falta o saldo registrado', balance_date_missing: 'o saldo registrado não tem data', balance_date_in_future: 'o saldo registrado tem data futura' };
  return reasons.filter((reason) => text[reason]).map((reason) => text[reason]).join('; ') || null;
}

// O cronograma existe, mas o que ficou para trás é o saldo: a correção é registrar o saldo de hoje, não mexer nas parcelas.
const STALE_BALANCE = ['payments_since_balance_unknown', 'payment_on_balance_date_unknown'];
export const staleBalance = (reasons = []) => reasons.some((code) => STALE_BALANCE.includes(code));

/**
 * Próxima parcela de uma operação de economic-twin/structure, e o que falta quando não há data. Cronograma que existe mas não
 * confere não é "sem parcela", e vencimento final não é parcela: cada caso é dito.
 */
export function nextDue(o) {
  if (o.next_due_on) return { on: o.next_due_on, text: null, note: o.schedule_state !== 'missing' ? null : o.maturity_only ? 'Vencimento final: falta o cronograma' : 'Vencimento final' };
  if (o.balance_state === 'conflict') return { on: null, text: 'Não calculada', note: 'saldos em conflito na mesma data' };
  if (o.balance_state === 'not_started') return { on: null, text: 'Ainda não começou', note: startsText(o.starts_on) };
  if (o.outstanding === null) return { on: null, text: 'Não calculada', note: 'falta o saldo registrado' };
  if (o.schedule_state === 'inconsistent') return { on: null, text: 'Cronograma a conferir', note: scheduleGapText(o.schedule_reasons) ?? LADDER_REASON.schedule_inconsistent };
  if (o.schedule_state === 'missing' && Number(o.outstanding) > 0) return { on: null, text: 'Sem data', note: o.maturity_on ? 'o vencimento final já passou' : 'falta o vencimento ou o cronograma' };
  if (o.schedule_state === 'missing' || o.schedule_state === 'declared') return { on: null, text: 'Nada a vencer', note: null };
  return { on: null, text: 'Não verificada', note: 'o cronograma não pôde ser lido agora' };
}
