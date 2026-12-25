// Saldo que só tem vencimento final (ARA-51). Módulo pequeno de propósito: a Central, o calendário, o relatório e as contrapartes
// leem daqui a mesma regra, sem carregar a estrutura da dívida inteira no navegador. `maturity_only` nasce em debt-structure.mjs.

/**
 * Operações sem cronograma cujo vencimento final passa de `after`: parcela que vença até lá não está em conta nenhuma. Com o
 * vencimento final dentro do período, o total do período está certo; só a divisão por mês é que não se conhece.
 */
export const maturityOnly = (structure, after = '') => (structure?.operations ?? []).filter((row) => row.maturity_only && row.maturity_on > after);
