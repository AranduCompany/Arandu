// Textos da operação que termina em 90 dias (ARA-51, ARA-58), iguais na Central e no relatório executivo. Módulo pequeno de
// propósito: a Central não carrega os motores de dívida. As linhas vêm prontas de operation-endings.mjs.
import { moneyText } from './display-text.mjs';
import { brDay } from './format.mjs';
import { responseTimingText } from './refinancing-timeline.mjs';

// Estado da solicitação: em coluna ou etiqueta, e dentro da frase.
const PROGRESS = { contracted: ['já contratada', 'já foi contratada'], decided: ['com escolha registrada', 'já tem a escolha registrada'], comparing: ['em avaliação', 'está em avaliação'], collecting: ['em coleta de propostas', 'está em coleta de propostas'], open: ['aberta', 'está aberta'], draft: ['em rascunho', 'ainda está em rascunho'] };

/** Ainda há o que preparar: dívida a pagar, limite que acaba ou valor desconhecido, sem contratação já registrada no lugar. */
export const endingPending = (row) => !(row.state === 'request' && row.request.status === 'contracted') && !(row.balance_state === 'known' && Number(row.outstanding) === 0 && !Number(row.limit));

/** O prazo que a empresa deu às instituições vai até o vencimento ou passa dele: não sobra dia para contratar antes. */
export const endingResponseLate = (row) => row.state === 'request' && row.request.response?.state === 'late';
export const RESPONSE_LATE = 'Prazo de resposta não cabe antes do vencimento';

/** Rascunho é preparo: nenhuma instituição o recebeu. Só conta como em andamento a que já saiu dele e pode terminar a tempo. */
export const endingUnderway = (row) => row.state === 'request' && row.request.status !== 'draft' && !endingResponseLate(row);

/** Quanto se deve e o que acaba na data. Valor que não se conhece é dito, nunca vira zero. */
export function endingAmountText(row) {
  const on = brDay(row.maturity_on), money = (value) => moneyText(value, row.currency);
  const line = Number(row.limit) ? money(row.limit) : null;
  const tail = line ? ` O limite de ${line} acaba na mesma data.` : '';
  if (row.balance_state === 'unread') return `Termina em ${on}. O saldo não pôde ser lido agora.${tail}`;
  if (row.balance_state === 'missing') return row.used === null || row.used === undefined ? `Termina em ${on}, sem saldo registrado.${tail}` : `Termina em ${on}, com ${money(row.used)} de limite usado no último registro.${tail}`;
  if (!Number(row.outstanding)) return `Termina em ${on}, com saldo zerado no último registro.${tail}`;
  if (row.last_principal === row.outstanding) return `O saldo inteiro, ${money(row.outstanding)}, vence em ${on}.${tail}`;
  return `Termina em ${on}, com ${money(row.outstanding)} de saldo a pagar até lá${Number(row.last_principal) ? `, ${money(row.last_principal)} no último dia` : ''}.${tail}`;
}

/** Saldo e valor do último dia em coluna: o que não se sabe é dito. */
export const endingAmounts = (row) => {
  const stated = (value) => (value === null ? 'Não informado' : moneyText(value, row.currency));
  return { owed: row.balance_state === 'unread' ? 'Não foi possível ler' : stated(row.outstanding), last: stated(row.last_principal) };
};

/** Em que pé está a substituição, só pelo que está registrado. `renewal`: a linha já diz se a renovação do contrato começou. */
export function replacementText(row, { renewal = false } = {}) {
  if (row.state === 'request') return `A solicitação "${row.request.title}", criada a partir do contrato, ${PROGRESS[row.request.status][1]}.${row.request.response ? ` ${responseTimingText(row.request.response, row.request.response.deadline)}` : ''}`;
  if (renewal && ['renewing', 'none'].includes(row.state)) return 'Nenhuma solicitação registrada a partir do contrato.';
  return { renewing: 'Renovação do contrato iniciada, sem solicitação registrada a partir dele.', none: 'Nenhuma renovação nem solicitação registrada a partir do contrato.',
    no_contract: 'Sem contrato vinculado, não dá para saber se a substituição já começou.', unread: 'Não foi possível ler se há solicitação a partir do contrato.' }[row.state];
}

/** O que esta leitura não diz: sai junto da resposta do agente. */
export const ENDING_BOUNDARY = 'Quitar com o próprio caixa não aparece aqui: o registro só mostra renovação e solicitação feitas a partir do contrato.';

/** O mesmo estado em poucas palavras, para coluna e etiqueta. */
export const replacementLabel = (row) => (row.state === 'request' ? `Solicitação ${PROGRESS[row.request.status][0]}${endingResponseLate(row) ? '; o prazo de resposta não cabe antes do vencimento' : ''}` : { renewing: 'Renovação iniciada', none: 'Nada registrado', no_contract: 'Sem contrato vinculado', unread: 'Não foi possível ler' }[row.state]);

/** Nome da operação e o texto depois dos dois-pontos, com a primeira letra minúscula. */
export const endingLine = (row, { where = '', renewal = false } = {}) => `${row.operation}${where}: ${endingAmountText(row).replace(/^[OT]/, (first) => first.toLowerCase())} ${replacementText(row, { renewal })}`;
