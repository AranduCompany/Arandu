// Dívida registrada no nível do grupo quando a leitura é de uma empresa (ARA-44, ARA-58).
//
// Operação sem uma empresa específica não entra na conta de nenhuma delas. Quem lê empresa por empresa nunca a veria, então a
// leitura diz quantas são e quanto somam por moeda. É um aviso ao lado: não entra em total, participação nem cálculo.
// O mesmo vale para as unidades (filiais) da empresa: a dívida registrada numa delas é lida na própria unidade, e a Carteira soma as duas.
import { centsText } from './debt-concentration.mjs';
import { moneyText } from './display-text.mjs';

const cents = (value) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ''));
  return match ? BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : null;
};

/** Saldo das operações ativas por moeda, sem somar moedas. Saldo ausente ou em conflito fica fora do total e é contado. */
export function balancesByCurrency(exposures) {
  const totals = new Map(), active = exposures.filter((item) => item.status === 'active');
  let without = 0;
  for (const row of active.filter((item) => !item.begins_on)) {
    const value = row.balance?.conflict ? null : cents(row.balance?.outstanding);
    if (value === null || !row.currency) without += 1;
    else totals.set(row.currency, (totals.get(row.currency) ?? 0n) + value);
  }
  const later = active.filter((item) => item.begins_on).length;
  return { without_balance: without, ...(later ? { not_started: later } : {}), totals: [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, total]) => ({ currency, outstanding: centsText(total) })) };
}

/** @param {object[]} exposures Exposições do snapshot no nível do grupo, no mesmo corte da leitura. `null` = nenhuma que a pessoa enxergue. */
export function groupLevelDebt(exposures = []) {
  const active = exposures.filter((row) => row.status === 'active');
  return active.length ? { operations: active.length, ...balancesByCurrency(active) } : null;
}

/** Dívida das unidades da empresa lida, no mesmo corte. @param {{id:string,name:string,exposures:object[]}[]} units */
export function unitLevelDebt(units = [], entity = null) {
  const holding = units.filter((unit) => unit.exposures.some((row) => row.status === 'active'));
  const debt = groupLevelDebt(holding.flatMap((unit) => unit.exposures));
  return debt && { ...debt, entity, units: holding.map(({ id, name }) => ({ id, name })) };
}

/** "N operações … ficam fora desta leitura: saldo por moeda". A mesma frase em todas as telas. */
const outsideText = (debt, where) => {
  const one = debt.operations === 1;
  const values = debt.totals.map((row) => moneyText(row.outstanding, row.currency));
  const missing = !debt.without_balance ? null : one ? 'sem saldo registrado' : `${debt.without_balance} sem saldo registrado`;
  const later = !debt.not_started ? null : one ? 'ainda não começou' : `${debt.not_started} ainda ${debt.not_started === 1 ? 'não começou' : 'não começaram'}`;
  const detail = [values.length ? `${values.join(' e ')} de saldo` : null, missing, later].filter(Boolean).join('; ');
  return `${debt.operations} ${one ? 'operação' : 'operações'} ${where} ${one ? 'fica' : 'ficam'} fora desta leitura: ${detail}.`;
};
const unitNames = (units) => {
  const names = units.slice(0, 3).map((unit) => unit.name), parts = units.length > names.length ? [...names, `mais ${units.length - names.length}`] : names;
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}` : parts[0];
};
export const groupLevelText = (debt) => (debt ? outsideText(debt, 'no nível do grupo, sem uma empresa específica,') : null);
export const unitLevelText = (debt) => (debt ? outsideText(debt, `em ${debt.units.length === 1 ? 'unidade' : 'unidades'} desta empresa (${unitNames(debt.units)})`) : null);
/** Tudo o que a leitura de uma empresa deixa de fora, para quem mostra em uma lista. */
export const outsideTexts = (structure) => [groupLevelText(structure?.group_level), unitLevelText(structure?.unit_level)].filter(Boolean);

/** A lacuna gravada é uma dessas frases? Vale também para etapa antiga, com outra quantidade ou outro saldo. */
export const isGroupLevelGap = (gap) => /^(?:\d+ opera(?:ção|ções) no nível do grupo|No nível do grupo), sem uma empresa específica, /.test(String(gap ?? ''));
export const isUnitLevelGap = (gap) => /^(?:\d+ opera(?:ção|ções) em unidades? desta empresa \(|Nas unidades desta empresa há )/.test(String(gap ?? ''));
/** Lacunas do cálculo da própria empresa. Os avisos do grupo e das unidades falam do que está fora do escopo: não deixam a conta parcial nem incomparável. */
export const ownGaps = (gaps) => (Array.isArray(gaps) ? gaps : []).filter((gap) => !isGroupLevelGap(gap) && !isUnitLevelGap(gap));

/** O que foi lançado sem uma empresa específica, para dizer ao lado da leitura de uma delas. `null` = nada no período; `fees` nulo = tarifas não lidas. */
export function groupLevelPayments(history) {
  const payments = history.currencies.filter((row) => row.entries > 0).map(({ currency, entries, cost_total, principal_paid }) => ({ currency, entries, cost_total, principal_paid }));
  const fees = history.fees && history.fees.by_currency.filter((row) => row.count > 0).map(({ currency, total }) => ({ currency, total }));
  if (!fees) return payments.length ? { status: 'available', payments, fees: null } : { status: 'unavailable' };
  return payments.length || fees.length ? { status: 'available', payments, fees } : null;
}

export const groupLevelPaymentsText = (level) => paymentsText(level, 'no nível do grupo', 'No nível do grupo, sem uma empresa específica,', 'do grupo');
export const unitLevelPaymentsText = (level) => paymentsText(level, 'nas unidades desta empresa', 'Nas unidades desta empresa', 'das unidades');
export const outsidePaymentsTexts = (history) => [groupLevelPaymentsText(history?.group_level), unitLevelPaymentsText(history?.unit_level)].filter(Boolean);

function paymentsText(level, place, start, of) {
  if (!level) return null;
  if (level.status !== 'available') return `Não foi possível verificar agora se há pagamentos ou tarifas ${place}.`;
  const entries = level.payments.reduce((sum, row) => sum + row.entries, 0);
  const paid = level.payments.flatMap((row) => [row.cost_total && `${moneyText(row.cost_total, row.currency)} de custo informado`, row.principal_paid && `${moneyText(row.principal_paid, row.currency)} de principal`]).filter(Boolean);
  const parts = [entries ? `${entries} ${entries === 1 ? 'lançamento' : 'lançamentos'} de pagamento${paid.length ? ` (${paid.join(', ')})` : ''}` : null,
    level.fees?.length ? `${level.fees.map((row) => moneyText(row.total, row.currency)).join(' e ')} em tarifas observadas` : null].filter(Boolean);
  return `${start} há ${parts.join(' e ')} no período. Nada disso entra nesta leitura.${level.fees ? '' : ` As tarifas ${of} não puderam ser lidas agora.`}`;
}
