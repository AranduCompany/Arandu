// O que uma correção destravou (ARA-34, ARA-44): compara duas conferências da Qualidade dos dados, dado a dado, por operação.
// Função pura sobre o que o servidor já classificou. Não há nota: só o que saiu de pendente, o que voltou a pendente, a contagem
// de operações completas e, por moeda, o saldo delas. Dado que não pôde ser lido numa das pontas não conta como mudança, e a
// frase não diz quem mudou o registro nem por quê.

/** O que passa a valer quando o dado fica em dia. Diz só o que depende dele; o que pede outro dado continua dito na pendência. */
export const QUALITY_GAINS = Object.freeze({
  balance: 'Passa a contar na dívida total e na concentração.',
  rate: 'Já tem a taxa que os cenários de juros e a comparação de estruturas pedem.',
  maturity: 'Aparece nos vencimentos e na janela de refinanciamento.',
  schedule: 'As parcelas entram no calendário, na escada de vencimentos e em pago × cronograma.',
  contract: 'Os termos do contrato e os covenants dele se ligam a esta operação.',
  payments: 'O custo pago e a comparação com o cronograma deixam de estar parciais nesta operação.',
  review: 'Os cálculos usam um cadastro confirmado.'
});
// O que só pedia conferência já entrava nas contas: aqui mudou a confiança no dado, não o alcance dele.
const CHECKED = Object.freeze({ balance: 'A dívida total e a concentração usam um saldo conferido e dentro do prazo de revisão.', payments: 'Os pagamentos desta operação foram conferidos.' });
const PENDING = ['gap', 'check', 'waits'], DONE = ['ok', 'none'];

/** Retrato mínimo de uma conferência, para guardar na aba: sem texto, sem valor por operação. */
export function qualityMark(data) {
  return {
    ready: data.operations_ready, total: data.operations_total,
    money: Object.fromEntries(data.by_currency.map((row) => [row.currency, row.outstanding_ready])),
    operations: Object.fromEntries(data.operations.map((row) => [row.facility_id, { ready: row.ready, cells: Object.fromEntries(Object.entries(row.cells).map(([key, cell]) => [key, cell.state])) }]))
  };
}

/** @returns {null|{resolved:object[], reopened:object[], ready:[number,number], total:[number,number], money:object[], added:number, removed:number}} `null` = nada mudou. */
export function qualityChange(before, data) {
  if (!before?.operations) return null;
  const now = qualityMark(data);
  const resolved = [], reopened = [];
  for (const row of data.operations) {
    const old = before.operations[row.facility_id];
    if (!old) continue;
    const moved = (from, to) => data.dimensions.filter((d) => from.includes(old.cells[d.key]) && to.includes(row.cells[d.key].state));
    const better = moved(PENDING, DONE), worse = moved(DONE, PENDING);
    const base = { facility_id: row.facility_id, operation: row.operation };
    if (better.length) resolved.push({ ...base, complete: row.ready && !old.ready, items: better.map((d) => ({ key: d.key, label: d.label, gain: (old.cells[d.key] === 'check' ? CHECKED[d.key] : null) ?? QUALITY_GAINS[d.key] ?? null })) });
    if (worse.length) reopened.push({ ...base, items: worse.map((d) => ({ key: d.key, label: d.label })) });
  }
  const added = Object.keys(now.operations).filter((id) => !before.operations[id]).length, removed = Object.keys(before.operations).filter((id) => !now.operations[id]).length;
  if (!resolved.length && !reopened.length && !added && !removed) return null;
  return { resolved, reopened, added, removed, ready: [before.ready, now.ready], total: [before.total, now.total],
    money: Object.keys(now.money).filter((currency) => before.money[currency] !== undefined && before.money[currency] !== null && now.money[currency] !== null && before.money[currency] !== now.money[currency])
      .map((currency) => ({ currency, before: before.money[currency], now: now.money[currency] })) };
}
