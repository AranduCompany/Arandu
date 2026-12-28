// Ordem da fila da Central, escolhida pela pessoa (ARA-58): urgência, prazo ou valor. Puro: recebe a fila pronta e a divide em
// blocos. Valores só são comparados dentro do mesmo bloco, que tem uma natureza, uma moeda e um horizonte; não existe nota nem
// posição geral. O que não tem prazo ou valor fica num bloco próprio, dito como falta, nunca como o menor.
import { centsText } from './debt-concentration.mjs';

export const QUEUE_ORDERS = Object.freeze([{ key: 'urgency', label: 'Urgência' }, { key: 'deadline', label: 'Prazo' }, { key: 'amount', label: 'Valor' }]);
export const SOON_DAYS = 30;
/** Datas do que já aconteceu. Servem de contexto na linha, mas não são prazo de ninguém. */
export const SINCE_LABELS = Object.freeze(['Possível desde', 'Aberta desde', 'Proposta em', 'Detectado em', 'Calculado com os registros de', 'Atualizada em', 'Pedida em', 'Substituta começou em', 'A mais antiga venceu em', 'O mais antigo é de', 'A mais antiga é de']);

const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 10) : null);
const shift = (on, days) => new Date(Date.parse(`${on}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const cents = (value) => { const m = /^-?(\d+)(?:\.(\d{1,2})\d*)?$/.exec(String(value ?? '')); return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null; };
const symbol = (currency) => ({ BRL: 'R$', USD: 'US$', EUR: '€' }[currency] ?? currency);
export const deadlineOf = (item) => (item.when && !SINCE_LABELS.includes(item.when.label) ? day(item.when.at) : null);

function byDeadline(items, today) {
  const soon = shift(today, SOON_DAYS), dated = items.map((item) => ({ item, on: deadlineOf(item) }));
  const pick = (test) => dated.filter((x) => x.on && test(x.on)).sort((a, b) => a.on.localeCompare(b.on)).map(({ item }) => ({ item }));
  return [{ key: 'late', label: 'Prazo vencido', rows: pick((on) => on < today) }, { key: 'soon', label: `Até ${SOON_DAYS} dias`, rows: pick((on) => on >= today && on <= soon) }, { key: 'later', label: 'Depois', rows: pick((on) => on > soon) },
    { key: 'none', label: 'Sem prazo registrado', note: 'Não ter prazo registrado não quer dizer que possa esperar.', rows: dated.filter((x) => !x.on).map(({ item }) => ({ item })) }];
}

/** Saldo registrado das operações do item. Mais de uma moeda não vira número; saldo que falta é contado, não vira zero. */
function balanceOf(item, facilities) {
  const own = item.operations.map((id) => facilities.get(id)).filter(Boolean), known = own.filter((o) => cents(o.outstanding) !== null);
  if (!known.length || new Set(own.map((o) => o.currency)).size > 1) return null;
  const total = known.reduce((sum, o) => sum + cents(o.outstanding), 0n), all = item.operations.length;
  return total > 0n ? { currency: own[0].currency, total, figure: { amount: centsText(total), currency: own[0].currency, plain: true, label: known.length < all ? `saldo de ${known.length} de ${all} operações` : all > 1 ? `saldo de ${all} operações` : 'saldo da operação' } } : null;
}

function byAmount(items, facilities) {
  const blocks = new Map();
  const put = (rank, key, label, row, total = 0n) => { if (!blocks.has(key)) blocks.set(key, { rank, key, label, rows: [] }); blocks.get(key).rows.push({ ...row, total }); };
  for (const item of items) {
    const [f] = item.figures, value = f && cents(f.amount), balance = balanceOf(item, facilities);
    if (value !== null && value !== undefined && !f.plain) put(0, `effect:${f.currency}:${f.horizon_months ?? ''}`, `Efeito calculado nas parcelas (${symbol(f.currency)})${f.horizon_months ? `, ${f.horizon_months} meses` : ''}`, { item }, value);
    else if (value !== null && value !== undefined && f.nature === 'request') put(1.5, `request:${f.currency}`, `Valor pedido nas solicitações (${symbol(f.currency)})`, { item }, value);
    else if (value !== null && value !== undefined) put(1, `offer:${f.currency}`, `Valor pedido para aprovação (${symbol(f.currency)})`, { item }, value);
    else if (item.value) put(2, 'fact', 'Fatos da carteira, cada um com a sua medida', { item });
    else if (balance) put(3, `balance:${balance.currency}`, `Saldo das operações envolvidas (${symbol(balance.currency)})`, { item, figure: balance.figure }, balance.total);
    else put(4, 'none', 'Sem valor para comparar', { item });
  }
  const order = (rows) => rows.map((row, i) => [row, i]).sort(([a, i], [b, j]) => (a.total === b.total ? i - j : a.total > b.total ? -1 : 1)).map(([{ total: _total, ...row }]) => row);
  return [...blocks.values()].sort((a, b) => a.rank - b.rank || Number(b.key.includes('BRL')) - Number(a.key.includes('BRL')) || a.key.localeCompare(b.key))
    .map(({ rank: _rank, ...block }) => ({ ...block, rows: order(block.rows), ...(block.key === 'none' ? { note: 'Falta de valor não indica valor baixo.' } : {}) }));
}

/** Blocos da fila na ordem pedida, sem os vazios. Na urgência, a ordem da própria fila, num bloco sem título. */
export function orderQueue(items, order, { facilities = new Map(), today } = {}) {
  const blocks = order === 'deadline' ? byDeadline(items, today) : order === 'amount' ? byAmount(items, facilities) : [{ key: 'urgency', label: null, rows: items.map((item) => ({ item })) }];
  return blocks.filter((block) => block.rows.length);
}

export const ORDER_NOTE = Object.freeze({ urgency: 'O que está parado ou vencendo vem primeiro.', deadline: 'Do prazo mais antigo ao mais distante.', amount: 'Do maior ao menor dentro de cada bloco. Blocos medem coisas diferentes e não se comparam.' });
