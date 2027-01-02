// Período de uma leitura quando ninguém escolheu datas: do começo do ano passado ao fim do próximo.
// Com o ano civil corrente, toda empresa abria janeiro com as telas vazias; e o registro que atravessa a virada
// (cobrança de dezembro a janeiro, contrato de 12 meses) não cabe em ano nenhum.
export const defaultPeriod = (year = new Date().getUTCFullYear()) => ({ start: `${year - 1}-01-01`, end: `${year + 1}-12-31` });
