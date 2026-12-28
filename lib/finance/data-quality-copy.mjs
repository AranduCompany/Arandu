// Contagem de operações completas em palavras: tela, relatório e agente dizem o mesmo (ARA-58).
// Operação sem falta conhecida, mas com um dado que não pôde ser lido, não é completa nem incompleta.

/** @param {{operations_ready:number, operations_total:number, operations_unsure?:number}} quality */
export const readyText = (quality) => (quality.operations_unsure && !quality.operations_ready ? 'Não conferido' : `${quality.operations_ready} de ${quality.operations_total}`);
export const unsureText = (count) => (count ? `${count} ${count === 1 ? 'operação não pôde ser conferida' : 'operações não puderam ser conferidas'} por inteiro agora` : null);
