// Operação contratada cujo dinheiro ainda não entrou (ARA-51). O cadastro é feito quando o contrato é assinado, e o saldo só existe
// depois da liberação: até lá não falta registro nenhum. Módulo pequeno de propósito, lido por telas e por servidor.
import { displayPeriod } from './display-period.mjs';

/** Data de início quando ela está depois do corte e não há saldo registrado; null nos outros casos. Com saldo, vale o saldo. */
export const startsLater = (startsOn, asOf, hasBalance = false) => (!hasBalance && typeof startsOn === 'string' && /^\d{4}-\d{2}-\d{2}/.test(startsOn) && startsOn.slice(0, 10) > asOf ? startsOn.slice(0, 10) : null);
export const startsText = (on) => `começa em ${displayPeriod(on)}`;
/** No plano de caixa ela fica fora dos dois lados, e isso é dito. */
export const notStartedText = ({ operation, starts_on: on }) => `${operation} ${startsText(on)} e está fora desta conta: nem o crédito nem as parcelas entram`;
