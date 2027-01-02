// Textos da dívida que parece registrada duas vezes (ARA-58, ARA-51), iguais em quem usa o total: Central, Twin, relatório, medição de
// covenant e agente. Quem reconhece o par é repeated-records.mjs; aqui ninguém afirma que é a mesma dívida nem corrige a soma.
// Módulo pequeno de propósito: a tela não carrega o motor.
import { moneyText } from './display-text.mjs';

const known = (row) => row.outstanding !== null && row.outstanding !== undefined;
/** Os pares da leitura da estrutura com o nome, a moeda e o saldo do registro mais recente. Corte passado não traz pares. */
export function repeatedDebts(structure) {
  const operations = new Map((structure?.operations ?? []).map((row) => [row.facility_id, row]));
  return (structure?.repeated ?? []).filter((row) => operations.has(row.facility_id)).map((row) => ({ ...operations.get(row.facility_id), first: row.first }));
}
const consequence = (row, total) => (!known(row) ? 'ela vai contar duas vezes quando tiver saldo' : Number(row.outstanding) ? `${moneyText(row.outstanding, row.currency)} contam duas vezes ${total}` : 'ela aparece duas vezes na carteira');

/** Embaixo do nome da operação, para quem vai comparar os dois registros. */
export const repeatedFact = (row) => `${row.operation === row.first.operation ? 'Dois registros' : `“${row.operation}” e “${row.first.operation}”`} têm a mesma instituição, moeda e valor. Se for a mesma dívida, ${consequence(row, 'no total')}.`;
/** Uma frase com o nome, para quem lê um total. `total`: de que soma se fala. */
export const repeatedBrief = (row, total = 'no total') => `${row.operation} parece registrada duas vezes${row.operation === row.first.operation ? '' : `, a outra como “${row.first.operation}”`}. Se for a mesma dívida, ${consequence(row, total)}.`;
