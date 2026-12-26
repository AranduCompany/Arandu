// O que a pessoa digitou no painel do covenant, a caminho do cenário (ARA-51). Fica só nesta aba, vale uma vez e só para a mesma
// cláusula. Sair da conta apaga: a chave está na lista de `shell.js`.
const KEY = 'arandu-clausula';

export function carryClause(obligation, values) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ obligation, values })); } catch { /* segue sem os valores */ }
}
export function takeClause(obligation) {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    sessionStorage.removeItem(KEY);
    return kept?.obligation === obligation && kept.values && typeof kept.values === 'object' ? kept.values : {};
  } catch { return {}; }
}
