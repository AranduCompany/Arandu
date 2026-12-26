// Dívida registrada no nível do grupo quando a leitura é de uma empresa (ARA-44, ARA-58).
//
// Operação sem uma empresa específica não entra na conta de nenhuma delas. Quem lê empresa por empresa nunca a veria, então a
// leitura diz quantas são e quanto somam por moeda. É um aviso ao lado: não entra em total, participação nem cálculo.
import { centsText } from './debt-concentration.mjs';
import { moneyText } from './display-text.mjs';

const cents = (value) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ''));
  return match ? BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : null;
};

/** @param {object[]} exposures Exposições do snapshot no nível do grupo, no mesmo corte da leitura. `null` = nenhuma que a pessoa enxergue. */
export function groupLevelDebt(exposures = []) {
  const active = exposures.filter((row) => row.status === 'active');
  if (!active.length) return null;
  const totals = new Map();
  let without = 0;
  for (const row of active) {
    const value = row.balance?.conflict ? null : cents(row.balance?.outstanding);
    if (value === null || !row.currency) without += 1;
    else totals.set(row.currency, (totals.get(row.currency) ?? 0n) + value);
  }
  return { operations: active.length, without_balance: without, totals: [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, total]) => ({ currency, outstanding: centsText(total) })) };
}

/** Uma frase, a mesma em todas as telas. */
export function groupLevelText(debt) {
  if (!debt) return null;
  const one = debt.operations === 1;
  const values = debt.totals.map((row) => moneyText(row.outstanding, row.currency));
  const missing = !debt.without_balance ? null : one ? 'sem saldo registrado' : `${debt.without_balance} sem saldo registrado`;
  const detail = [values.length ? `${values.join(' e ')} de saldo` : null, missing].filter(Boolean).join('; ');
  return `${debt.operations} ${one ? 'operação' : 'operações'} no nível do grupo, sem uma empresa específica, ${one ? 'fica' : 'ficam'} fora desta leitura: ${detail}.`;
}
