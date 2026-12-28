// Textos de saldo × pagamentos × cronograma (ARA-34), usados pela tela e pelo agente. A diferença é mostrada; a causa não é afirmada.
import { brDay } from './format.mjs';
import { moneyText } from './display-text.mjs';

const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const size = (value) => String(value).replace(/^-/, '');
const negative = (value) => String(value).startsWith('-');
const zero = (value) => /^-?0+(?:\.0+)?$/.test(String(value));
const MONTH = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthText = (month) => MONTH.format(new Date(`${month}-01T00:00:00Z`));

export const RECONCILIATION_STATE = Object.freeze({ open: ['Não fecha', 'warning'], timing: ['Fecha somando dois períodos', 'neutral'], conflict: ['Saldos em conflito', 'warning'], closed: ['Fecha', 'success'] });
export const RECONCILIATION_BOUNDARY = 'O Arandu mostra a conta, não a causa. Liberações, juros e correção incorporados ao saldo não são registrados aqui. Quem confere no extrato decide.';
const READING = {
  schedule: 'O saldo acompanha o cronograma, não os pagamentos lançados.',
  schedule_without_payment: 'O saldo caiu o que o cronograma previa, e não há pagamento lançado no período.',
  no_payment: 'Não há pagamento lançado no período.',
  unmoved: 'Há principal pago e o saldo informado continua igual. Confira se o saldo foi atualizado.',
  rose: 'O saldo subiu no período.',
  fell_less: 'O saldo caiu menos do que o principal lançado.',
  fell_more: 'O saldo caiu mais do que o principal lançado. Pode faltar um pagamento.'
};
const SETTLED = { bare: 'A operação foi encerrada, e o pagamento da quitação não está lançado.', short: 'A operação foi encerrada, e o principal lançado não chega ao saldo que havia. Pode faltar o pagamento da quitação.' };
const reading = (move) => (move.settles && negative(move.residual) ? SETTLED[move.paid.entries ? 'short' : 'bare'] : READING[move.reading]);
const OUTSIDE = {
  no_balance: ['Sem saldo registrado', 'sem saldo registrado'], single: ['Só um saldo registrado', 'só um saldo registrado; a conferência começa no segundo'],
  revolving: ['Linha rotativa', 'linha rotativa: uso e devolução não são lançados como pagamento de principal'],
  currency: ['Pagamento em outra moeda', 'há pagamento em moeda diferente da operação, e o Arandu não converte'], unread: ['Pagamentos não lidos', 'os pagamentos não puderam ser lidos agora']
};
/** Grupos na ordem em que a pessoa consegue resolver. */
export const OUTSIDE_ORDER = Object.freeze(['unread', 'currency', 'single', 'no_balance', 'revolving']);
export const outsideTitle = (reason) => OUTSIDE[reason]?.[0] ?? 'Não conferido';
export const outsideText = (row) => `${row.operation}: ${OUTSIDE[row.reason]?.[1] ?? 'não conferido'}.`;

export const periodText = (move) => `De ${brDay(move.from.as_of)} a ${brDay(move.to.as_of)}`;
const changeText = (move, currency) => (zero(move.change) ? 'o saldo não mudou' : `o saldo ${negative(move.change) ? 'caiu' : 'subiu'} ${moneyText(size(move.change), currency)}`);
/** A leitura já diz que não há pagamento lançado: a primeira frase não repete. */
const saysUnpaid = (move) => move.state === 'open' && !move.paid.entries && (['schedule_without_payment', 'no_payment'].includes(move.reading) || (move.settles && negative(move.residual)));
const paidText = (move, currency) => (!move.paid.entries ? 'Nenhum pagamento lançado no período.' : `Os pagamentos lançados somam ${moneyText(move.paid.principal, currency)} de principal.`);

/** A conta do período em frases, na ordem em que se confere. */
export function movementLines(move, currency) {
  if (move.state === 'conflict') return [`${periodText(move)}, há dois valores diferentes para o mesmo saldo. Registre o saldo correto para a data.`];
  const lines = [`${periodText(move)}, ${changeText(move, currency)}.${saysUnpaid(move) ? '' : ` ${paidText(move, currency)}`}`];
  if (move.state === 'open') lines.push(`Diferença de ${moneyText(size(move.residual), currency)}. ${reading(move)}`);
  if (move.state === 'timing') lines.push(`A diferença de ${moneyText(size(move.residual), currency)} se compensa no período ao lado.`);
  if (move.assumed_day) lines.push(`Fecha se o pagamento de ${brDay(move.assumed_day.on)} ainda não estava no saldo daquele dia.`);
  for (const m of move.months ?? []) lines.push(m.paid === null ? `Em ${monthText(m.month)}, a parcela de ${moneyText(m.scheduled, currency)} não tem pagamento lançado.`
    : m.scheduled === null ? `Em ${monthText(m.month)}, há ${moneyText(m.paid, currency)} lançados sem parcela no cronograma.`
      : `Em ${monthText(m.month)}, o lançamento foi de ${moneyText(m.paid, currency)} e a parcela, de ${moneyText(m.scheduled, currency)}.`);
  const notes = [move.paid.unverified ? `${count(move.paid.unverified, 'pagamento ainda não foi conferido', 'pagamentos ainda não foram conferidos')}` : null,
    move.paid.without_principal ? `${count(move.paid.without_principal, 'pagamento não informa o principal', 'pagamentos não informam o principal')}` : null].filter(Boolean);
  if (notes.length && move.state !== 'closed') lines.push(`${LIST.format(notes)}.`);
  return lines;
}
/** Uma operação numa lista: só a diferença, desde quando e se falta lançamento. A conta inteira fica na conferência. */
export const differenceLine = (operation) => { const move = pendingMovement(operation); return `${operation.operation}: diferença de ${moneyText(size(move.residual), operation.currency)}${move.paid.entries ? '' : ', sem pagamento lançado'}, no saldo de ${brDay(move.to.as_of)}.`; };
/** De qual registro ou planilha veio cada saldo. */
export function originText(move) {
  const side = ({ as_of: on, source_reference: from }) => (from ? `${brDay(on)}: ${from.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => brDay(day))}` : null);
  return [side(move.from), side(move.to)].filter(Boolean).join('; ') || null;
}
export function reconciliationHeadline(data) {
  const { compared, closed, open, conflict } = data.counts;
  if (!data.payments_read) return 'Os pagamentos não puderam ser lidos agora. Nenhum saldo foi conferido.';
  if (!compared) return 'Nenhuma operação tem dois saldos registrados. A conferência começa no segundo.';
  const base = count(compared, 'operação conferida', 'operações conferidas');
  if (closed === compared) return `${base}: ${compared === 1 ? 'o saldo fecha' : 'todos os saldos fecham'} com os pagamentos lançados.`;
  const parts = [open ? count(open, 'não fecha', 'não fecham') : null, conflict ? count(conflict, 'tem saldos em conflito', 'têm saldos em conflito') : null].filter(Boolean);
  return `${base}: ${LIST.format(parts)}.`;
}
/** O período que a tela mostra primeiro: o mais novo que pede conferência. */
export const pendingMovement = (operation) => operation.movements.find((m) => m.state === 'open') ?? operation.movements.find((m) => m.state === 'conflict') ?? null;
/** Título fixo: é por ele, com o contrato, que a tela reconhece que a conferência já tem tarefa aberta. Cabe no limite do banco. */
export const reconciliationTaskTitle = (operation) => `Conferir saldo de ${brDay(pendingMovement(operation).to.as_of)}: ${operation.operation}`.slice(0, 200);
