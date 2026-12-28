// Textos da dívida que já devia ter saído da carteira (ARA-51, ARA-58), iguais na Central, na Carteira, no relatório e no agente.
// Módulo pequeno de propósito: a tela não carrega o motor. As linhas vêm prontas de operation-leftovers.mjs.
import { moneyText } from './display-text.mjs';
import { brDay } from './format.mjs';

export const LEFTOVER_UNREAD = 'Não foi possível verificar se há dívida vencida ou já substituída que continua ativa.';
/** O que acontece enquanto ninguém confirma. Sem saldo não há valor somando: ela só segue entre as ativas. */
export const leftoverEffect = (row) => (row.balance_state === 'missing' ? 'Até lá, ela continua entre as operações ativas.' : 'Até lá, ela continua somando na dívida, no calendário e nos cenários.');

const balanceText = (row) => (row.balance_state === 'unread' ? 'o saldo não pôde ser lido agora' : row.outstanding === null ? 'sem saldo registrado' : `com ${moneyText(row.outstanding, row.currency)} de saldo em ${brDay(row.balance_as_of)}`);

/** O que o registro mostra, sem concluir que foi paga nem que está em atraso. */
export const leftoverFact = (row) => (row.reason === 'replaced'
  ? row.shared ? `${row.successor.operation} começou em ${brDay(row.successor.starts_on)}, contratada a partir do contrato desta operação, que cobre outras também. Ela continua ativa, ${balanceText(row)}.`
    : `${row.successor.operation} começou em ${brDay(row.successor.starts_on)} no lugar dela, e esta operação continua ativa, ${balanceText(row)}.`
  : `O vencimento final passou em ${brDay(row.maturity_on)} e a operação continua ativa, ${balanceText(row)}.`);

/** O que a pessoa confirma. As duas saídas são ditas: a troca pode ter sido parcial, e o prazo pode ter sido prorrogado. */
export const leftoverStep = (row) => (row.reason === 'replaced' ? row.shared ? 'Se foi quitada, registre a quitação; se não, registre o saldo atual.' : 'Se foi quitada, registre a quitação; se foi só em parte, registre o saldo que ficou.' : 'Se foi quitada, registre a quitação; se foi prorrogada, corrija o vencimento.');

/** O contrato da dívida que também já terminou: é o passo seguinte ao da dívida, dito na mesma linha. */
export const leftoverContract = (row, endedOn) => `O contrato dela terminou em ${brDay(endedOn)} e continua aberto no registro: encerre-o depois da quitação${row.reason === 'replaced' ? '' : ', ou registre nele a prorrogação'}.`;

export const leftoverText = (row) => `${leftoverFact(row)} ${leftoverStep(row)} ${leftoverEffect(row)}`;
export const leftoverLabel = (row) => (row.reason === 'replaced' ? row.shared ? 'Conferir se foi substituída' : 'Substituída e ainda ativa' : 'Vencida e ainda ativa');
/** Nome da operação e o texto depois dos dois-pontos, com a primeira letra minúscula quando ela não é nome próprio. */
export const leftoverLine = (row, { where = '' } = {}) => `${row.operation}${where}: ${leftoverFact(row).replace(/^O /, 'o ')} ${leftoverStep(row)}`;
/** Uma frase, para quem lê o resumo e não vai registrar nada ali: o que houve, quanto pesa e o que falta confirmar. */
export function leftoverBrief(row, { where = '', contractEndedOn = null } = {}) {
  const what = row.reason !== 'replaced' ? `venceu em ${brDay(row.maturity_on)} e continua ativa` : row.shared ? `continua ativa depois de ${row.successor.operation} começar, em ${brDay(row.successor.starts_on)}` : `foi substituída por ${row.successor.operation} em ${brDay(row.successor.starts_on)} e continua ativa`;
  const contract = contractEndedOn ? `; o contrato, que terminou ${row.reason !== 'replaced' && contractEndedOn === row.maturity_on ? 'na mesma data' : `em ${brDay(contractEndedOn)}`}, continua aberto` : '';
  return `${row.operation}${where}: ${what}, ${balanceText(row)}. Falta confirmar se foi quitada${row.reason !== 'replaced' ? ' ou prorrogada' : row.shared ? '' : ' por inteiro'}${contract}.`;
}
