// Texto da comparação do Digital Twin: o mesmo na tela e nas respostas do agente. Diz o que mudou e quando; nunca por quê.
import { indexerLabel } from './economic-twin-copy.mjs';

const NBSP = '\u00a0';
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

const SYMBOL = Object.freeze({ BRL: 'R$', USD: 'US$', EUR: '€' });
/** Valor em centavos exatos, sem passar por ponto flutuante. */
export function amountText(value, currency) {
  if (value === null || value === undefined) return 'não informado';
  const text = String(value), negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace('-', '').split('.');
  return `${negative ? '−' : ''}${SYMBOL[currency] ?? currency}${NBSP}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${fraction.padEnd(2, '0').slice(0, 2)}`;
}
export const signedAmount = (value, currency) => (value === null || value === undefined ? null : `${String(value).startsWith('-') || Number(value) === 0 ? '' : '+'}${amountText(value, currency)}`);
export const changeDay = (value) => { const [y, m, d] = String(value).slice(0, 10).split('-'); return `${d} de ${MONTHS[Number(m) - 1]} de ${y}`.replace(/ /g, NBSP); };
const percent = (value) => `${String(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '').replace('.', ',')}%${NBSP}ao${NBSP}ano`;

export const CHANGE_KIND = Object.freeze({
  added: ['Entrou no cadastro', 'accent'], moved_in: ['Veio de outra entidade', 'accent'], activated: ['Passou a ativa', 'accent'],
  closed: ['Saiu da dívida ativa', 'neutral'], moved_out: ['Foi para outra entidade', 'neutral'], status: ['Mudou de situação', 'neutral'], continued: [null, null]
});
const STATUS = Object.freeze({ active: 'ativa', matured: 'encerrada', cancelled: 'cancelada', prospective: 'em estudo' });
const AMORTIZATION = Object.freeze({ price: 'Price', sac: 'SAC', bullet: 'pagamento único no vencimento', customizada: 'personalizada' });
const FIELD = Object.freeze({
  name: ['Nome'], legal_entity_id: ['Entidade', null], contract_id: ['Contrato vinculado', null], provider_id: ['Instituição', null],
  currency: ['Moeda'], indexer: ['Indexador', (v) => indexerLabel(v)], spread_pct_year: ['Spread', percent], rate_pct_year: ['Taxa', percent],
  amortization: ['Amortização', (v) => AMORTIZATION[v] ?? 'personalizada'], starts_on: ['Início', changeDay], maturity_on: ['Vencimento final', changeDay],
  approved_limit: ['Limite aprovado', (v, currency) => amountText(v, currency)], principal_amount: ['Valor contratado', (v, currency) => amountText(v, currency)]
});

function fieldLine({ field, before, after }, currency) {
  const [label, format = String] = FIELD[field];
  const empty = (v) => v === null || v === undefined || v === '';
  // Referência a outro registro não tem valor legível aqui: a linha diz que mudou e a pessoa abre a operação.
  if (format === null) return empty(before) ? `${label}: informado agora.` : empty(after) ? `${label}: retirado.` : `${label}: trocado.`;
  if (empty(before)) return `${label} informado: ${format(after, currency)}.`;
  if (empty(after)) return `${label} retirado. Era ${format(before, currency)}.`;
  return `${label} de ${format(before, currency)} para ${format(after, currency)}.`;
}

function balanceLine({ state, before, after, delta }, currency) {
  const base = after.as_of ? ` Data-base: ${changeDay(after.as_of)}.` : '';
  if (state === 'lost') return 'Há dois saldos diferentes no mesmo instante. Nenhum foi escolhido.';
  if (state === 'first') return `Primeiro saldo conhecido: ${amountText(after.outstanding, currency)}.${base}`;
  if (state === 'reconfirmed') return `Saldo de ${amountText(after.outstanding, currency)} confirmado de novo.${base}`;
  return delta === null ? `Saldo de ${amountText(before.outstanding, currency)} para ${amountText(after.outstanding, currency)}.${base}`
    : `Saldo de ${amountText(before.outstanding, currency)} para ${amountText(after.outstanding, currency)} (${signedAmount(delta, currency)}).${base}`;
}

/** Uma frase por mudança da operação, da que mais pesa na leitura para a que menos pesa. */
export function operationLines(o) {
  const lines = [];
  if (['closed', 'activated', 'status'].includes(o.kind)) lines.push(`Situação de ${STATUS[o.status.before] ?? 'não informada'} para ${STATUS[o.status.after] ?? 'não informada'}.`);
  if (['added', 'moved_in', 'activated'].includes(o.kind)) lines.push(o.outstanding === null ? 'Sem saldo registrado: fica fora da dívida.' : `Saldo de ${amountText(o.outstanding, o.currency)}.`);
  if (['closed', 'moved_out'].includes(o.kind) && o.outstanding !== null) lines.push(`Último saldo conhecido: ${amountText(o.outstanding, o.currency)}.`);
  if (o.balance) lines.push(balanceLine(o.balance, o.currency));
  lines.push(...o.fields.map((row) => fieldLine(row, o.currency)));
  if (o.terms) {
    const what = o.terms.changes.map((c) => lower(c.label));
    lines.push(`${o.terms.from === null ? `Termos do contrato registrados (versão ${o.terms.to})` : `Termos do contrato da versão ${o.terms.from} para a ${o.terms.to}`}${what.length ? `: ${what.slice(0, 4).join(', ')}${what.length > 4 ? ` e mais ${what.length - 4}` : ''}` : ''}.`);
  }
  if (o.schedule) lines.push(o.schedule.first ? 'Cronograma de principal registrado.' : 'Cronograma de principal revisado.');
  if (o.payments) lines.push(`${[o.payments.recorded ? plural(o.payments.recorded, 'pagamento lançado', 'pagamentos lançados') : null, o.payments.reversed ? plural(o.payments.reversed, 'estorno', 'estornos') : null].filter(Boolean).join(' e ')}.`);
  return lines;
}

/** Total de um dos lados. Sem nenhum saldo conhecido não há total: dizer zero inventaria uma dívida quitada. */
export function debtSide(row, side) {
  if (row[`known_${side}`]) return amountText(row[side], row.currency);
  return row[`unknown_${side}`] ? 'Saldo desconhecido' : side === 'before' ? 'Nada registrado' : 'Nenhuma operação ativa';
}
/** Parcelas entre a dívida anterior e a atual, só as que existem. A soma delas é a diferença, ao centavo. */
export function debtParts(row) {
  const part = (key, label, value, note) => (row.counted[key] ? { key, label, value, count: row.counted[key], note } : null);
  const negative = (value) => (Number(value) === 0 ? value : `-${value}`);
  return [
    part('entered', 'Operações que entraram', row.entered, 'Registradas, ativadas ou vindas de outra entidade no período.'),
    part('left', 'Operações que saíram', negative(row.left), 'Encerradas, canceladas ou levadas para outra entidade.'),
    part('changed', 'Variação de saldo', row.changed, 'Operações com saldo conhecido nos dois momentos.'),
    part('learned', 'Saldos que faltavam', row.learned, 'O saldo passou a ser conhecido, ou deixou de ser por conflito. Não é dívida nova.')
  ].filter(Boolean);
}
export function debtGap(row) {
  if (!row.unknown_after && !row.unknown_before) return null;
  if (row.unknown_after === row.unknown_before) return `${plural(row.unknown_after, 'operação sem saldo conhecido fica', 'operações sem saldo conhecido ficam')} fora da conta nos dois momentos.`;
  return `Ficam fora da conta as operações sem saldo conhecido: ${row.unknown_before} antes e ${row.unknown_after} agora.`;
}

const REVIEW = Object.freeze({ compliant: 'Revisado como cumprido.', non_compliant: 'Revisado como não cumprido.', not_applicable: 'Revisado como não aplicável.', under_review: 'Revisão em andamento.' });
/** Medição ou limite de covenant na unidade registrada. Valor sem moeda declarada fica sem moeda. */
export function measureText(value, { unit, currency } = {}) {
  const text = String(value).replace('.', ',');
  if (unit === 'amount') return currency ? amountText(value, currency) : `${text} (moeda não informada)`;
  return `${text}${unit === 'percent' ? '%' : unit === 'ratio' ? 'x' : ''}`;
}
const OPERATOR = Object.freeze({ le: 'até', lt: 'menor que', ge: 'pelo menos', gt: 'maior que', eq: 'igual a' });
export function covenantLines(row) {
  const lines = [];
  if (row.measured) lines.push(`${row.previous ? `Medido de ${measureText(row.previous.value, row)} para ${measureText(row.measured.value, row)}` : `Primeira medição: ${measureText(row.measured.value, row)}`}${row.threshold !== null && row.operator ? `. Limite: ${OPERATOR[row.operator] ?? ''} ${measureText(row.threshold, row)}`.replace(/ +/g, ' ') : ''}.`);
  if (row.review) lines.push(REVIEW[row.review.status] ?? 'Período revisado.');
  return lines;
}

const listed = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : items[0] ?? '');
// Duas casas nos três valores: a diferença mostrada é exatamente a dos dois percentuais lidos.
const decimals = (bps) => (bps / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const shareSide = (side, unknown, currency) => (side ? `${decimals(side.share_bps)}% · ${amountText(side.outstanding, currency)}` : unknown ? 'Saldo desconhecido' : 'Nenhuma operação');
/** Diferença de participação em pontos percentuais. Sem um dos lados não há diferença. */
function pointsText(bps) {
  if (bps === null) return 'Não comparável';
  if (bps === 0) return 'Igual';
  return `${bps > 0 ? '+' : '−'}${decimals(Math.abs(bps))}${NBSP}p.p.`;
}
export const COMPOSITION_NOTE = 'Parte do saldo conhecido em cada momento. O prazo final é contado de cada data e também muda com a passagem do tempo.';
/** Linhas legíveis de uma dimensão da composição: antes, agora e diferença. */
export const compositionRows = (dimension, currency) => dimension.rows.map((row) => ({ key: row.key, group: row.label, before: shareSide(row.before, row.unknown.before, currency), after: shareSide(row.after, row.unknown.after, currency), change: pointsText(row.delta_bps) }));
export function compositionStill(dimensions) {
  const still = dimensions.filter((d) => !d.changed).map((d) => lower(d.label));
  return still.length ? `Mesma divisão por ${listed(still)}.` : null;
}
/** Operação sem saldo conhecido fica fora das participações, e isso muda a leitura quando a quantidade muda. */
export function compositionGap({ without_balance: { before, after } }) {
  if (before === after) return null;
  return `Operações sem saldo conhecido, fora das participações: ${before} antes e ${after} agora. Parte da diferença pode ser saldo que passou a ser conhecido ou deixou de ser.`;
}

export const INSTALLMENT_NOTE = 'Principal do cronograma que valia em cada momento. Os prazos contam da data de corte nos dois lados, então a passagem do tempo não aparece como mudança.';
const scheduleSide = (value, currency, row, side) => (value === null ? (row.without_schedule[side] ? 'Sem cronograma' : 'Nenhuma operação') : amountText(value, currency));
const differenceText = (value, currency) => (value === null ? 'Não comparável' : Number(value) === 0 ? 'Igual' : signedAmount(value, currency));
/** Linhas legíveis das parcelas a vencer: um prazo por linha e o total. */
export const installmentRows = (row) => [...row.rows, { key: 'total', label: 'Total a vencer', ...row.total }].map((line) => ({ key: line.key, period: line.label,
  before: scheduleSide(line.before, row.currency, row, 'before'), after: scheduleSide(line.after, row.currency, row, 'after'), change: differenceText(line.delta, row.currency) }));
const INSTALLMENT_KIND = Object.freeze({ entered: 'operação que entrou', left: 'operação que saiu', first: 'passou a ter cronograma, não é dívida nova', revised: 'cronograma revisado' });
/** De qual operação vem cada diferença, da maior para a menor. */
export function installmentLines(row) {
  const label = new Map(row.rows.map((line) => [line.key, lower(line.label)]));
  const lines = row.operations.slice(0, 6).map((o) => ({ facility_id: o.facility_id, operation: o.operation, text: `${INSTALLMENT_KIND[o.kind]}. ${listed(o.moves.map((move) => `${signedAmount(move.delta, row.currency)} ${label.get(move.key) ?? 'em prazo que ficou sem parcela'}`))}.` }));
  return { lines, more: row.operations.length > 6 ? `E mais ${plural(row.operations.length - 6, 'operação', 'operações')}.` : null };
}
/** O que a comparação das parcelas não cobre, dito junto dela. */
export function installmentNotes(row) {
  const { before, after } = row.without_schedule;
  return [
    row.changed || row.total.after === null ? null : `As parcelas a vencer são as mesmas: ${amountText(row.total.after, row.currency)}.`,
    row.expired !== null && Number(row.expired) > 0 ? `${amountText(row.expired, row.currency)} de principal previsto venceu entre os dois momentos e saiu da conta. O cronograma não diz se foi pago.` : null,
    !before && !after ? null : before === after ? `${plural(after, 'operação sem cronograma fica', 'operações sem cronograma ficam')} fora nos dois momentos.` : `Operações sem cronograma, fora da conta: ${before} antes e ${after} agora.`,
    row.over_balance ? `Em ${plural(row.over_balance, 'operação', 'operações')}, as parcelas a vencer somam mais que o saldo conhecido. O cronograma ou o saldo precisa de revisão.` : null
  ].filter(Boolean);
}

const names = (rows) => `${listed(rows.slice(0, 4).map((row) => row.operation))}${rows.length > 4 ? ` e mais ${rows.length - 4}` : ''}`;
/** Dados que passaram a existir ou a faltar entre os dois momentos. Item sem mudança não vira linha. */
export function coverageChanges(coverage) {
  return coverage.filter((item) => item.resolved.length || item.opened.length).map((item) => {
    const fresh = item.opened.filter((row) => row.entered), lost = item.opened.filter((row) => !row.entered);
    return { id: item.id, label: item.label, counts: `${item.before.covered} de ${item.before.total} antes, ${item.after.covered} de ${item.after.total} agora`, complete: item.after.covered === item.after.total,
      lines: [item.resolved.length ? `Passou a ter: ${names(item.resolved)}.` : null, lost.length ? `Deixou de ter: ${names(lost)}.` : null, fresh.length ? `Entrou sem o dado: ${names(fresh)}.` : null].filter(Boolean) };
  });
}

/** Último dia do mês anterior: o ponto de partida mais comum de quem fecha o mês. */
export const lastMonthEnd = (day) => new Date(Date.parse(`${day.slice(0, 7)}-01T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
/** No momento anterior não havia dívida registrada: tudo entrou depois, e não há composição, parcela nem cobertura a comparar. */
export const startsEmpty = ({ debt, operations, unchanged }) => !unchanged && operations.length > 0 && operations.every((row) => !row.status.before) && debt.every((row) => !row.known_before && !row.unknown_before);
/** Frase de abertura da comparação. */
export function changesHeadline(comparison) {
  const { operations, covenants, unchanged } = comparison;
  if (startsEmpty(comparison)) return `${operations.length === 1 ? 'A operação foi registrada' : `As ${operations.length} operações foram registradas`} depois da data escolhida.`;
  if (!operations.length && !covenants.length) return unchanged ? 'Nada mudou nas operações nem nos covenants.' : 'Nenhuma operação registrada nos dois momentos.';
  return [operations.length ? plural(operations.length, 'operação mudou', 'operações mudaram') : null, covenants.length ? plural(covenants.length, 'covenant teve medição ou revisão', 'covenants tiveram medição ou revisão') : null].filter(Boolean).join(' e ') + '.';
}
export const UNREAD = Object.freeze({ payments: 'os pagamentos', covenants: 'os covenants', installments: 'as parcelas a vencer' });
export function unreadText(keys) {
  const what = listed(keys.map((key) => UNREAD[key]));
  return `${what.charAt(0).toUpperCase()}${what.slice(1)} não puderam ser ${keys.every((key) => key === 'installments') ? 'lidas' : 'lidos'} agora. A comparação não diz se mudaram.`;
}
