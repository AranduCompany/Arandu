// Textos da operação que termina em 90 dias (ARA-51, ARA-58), iguais na Central e no relatório executivo. Módulo pequeno de
// propósito: a Central não carrega os motores de dívida. As linhas vêm prontas de operation-endings.mjs.
import { moneyText } from './display-text.mjs';
import { brDay } from './format.mjs';
import { expiredAsk } from './proposal-validity.mjs';
import { responseTimingText } from './refinancing-timeline.mjs';

// Estado da solicitação: em coluna ou etiqueta, e dentro da frase.
const PROGRESS = { contracted: ['já contratada', 'já foi contratada'], decided: ['com escolha registrada', 'já tem a escolha registrada'], comparing: ['em avaliação', 'está em avaliação'], collecting: ['em coleta de propostas', 'está em coleta de propostas'], open: ['aberta', 'está aberta'], draft: ['em rascunho', 'ainda está em rascunho'] };

/** Ainda há o que preparar: dívida a pagar, limite que acaba ou valor desconhecido, sem contratação já registrada no lugar. */
export const endingPending = (row) => !(row.state === 'request' && row.request.status === 'contracted') && !(row.balance_state === 'known' && Number(row.outstanding) === 0 && !Number(row.limit));

/**
 * O que impede a solicitação de terminar antes do vencimento, só pelo que está registrado. `kind` diz onde se resolve: no prazo de
 * resposta, nas propostas ou na escolha. Enquanto o prazo está aberto, outra instituição ainda pode responder: não há impedimento.
 * @returns {{kind:'response'|'offers'|'choice', label:string, note:string}|null}
 */
export function endingBlock(row) {
  if (row.state !== 'request') return null;
  const { status, response, offers } = row.request;
  // O prazo que a empresa deu às instituições vai até o vencimento ou passa dele: não sobra dia para contratar antes.
  if (response?.state === 'late') return { kind: 'response', label: 'Prazo de resposta não cabe antes do vencimento', note: 'o prazo de resposta não cabe antes do vencimento' };
  if (!offers) return null;
  if (offers.choice) return offers.choice.late ? { kind: 'choice', label: 'Escolhida só fica pronta depois do vencimento', note: 'a proposta escolhida só ficaria pronta depois do vencimento' }
    : offers.choice.expired_on ? { kind: 'choice', label: 'Validade da escolhida venceu', note: 'a validade da proposta escolhida venceu' } : null;
  if (offers.reviewing || !(status === 'comparing' || response?.state === 'passed')) return null;
  if (!offers.received) return { kind: 'response', label: 'Sem proposta para avaliar', note: 'nenhuma proposta recebida' };
  if (offers.late.length === offers.received) return { kind: 'offers', label: 'Nenhuma proposta fica pronta antes do vencimento', note: 'nenhuma proposta ficaria pronta antes do vencimento' };
  // Vencida não quer dizer retirada, mas só a instituição pode dizer que ainda vale: até lá, nada garante a troca.
  if (offers.expired === offers.received) return offers.received === 1 ? { kind: 'offers', label: 'Validade da proposta venceu', note: 'a validade da proposta venceu' } : { kind: 'offers', label: 'Validade das propostas venceu', note: 'a validade das propostas venceu' };
  return offers.standing === 0 ? { kind: 'offers', label: 'Nenhuma proposta válida cabe no prazo', note: 'nenhuma proposta válida ficaria pronta antes do vencimento' } : null;
}

/** Rascunho é preparo: nenhuma instituição o recebeu. Só conta como em andamento a que já saiu dele e pode terminar a tempo. */
export const endingUnderway = (row) => row.state === 'request' && row.request.status !== 'draft' && !endingBlock(row);

/** Quanto se deve e o que acaba na data. Valor que não se conhece é dito, nunca vira zero. */
export function endingAmountText(row) {
  const on = brDay(row.maturity_on), money = (value) => moneyText(value, row.currency);
  const line = Number(row.limit) ? money(row.limit) : null;
  const tail = line ? ` O limite de ${line} acaba na mesma data.` : '';
  if (row.balance_state === 'unread') return `Termina em ${on}. O saldo não pôde ser lido agora.${tail}`;
  if (row.balance_state === 'missing') return row.used === null || row.used === undefined ? `Termina em ${on}, sem saldo registrado.${tail}` : `Termina em ${on}, com ${money(row.used)} de limite usado no último registro.${tail}`;
  if (!Number(row.outstanding)) return `Termina em ${on}, com saldo zerado no último registro.${tail}`;
  if (row.last_principal === row.outstanding) return `O saldo inteiro, ${money(row.outstanding)}, vence em ${on}.${tail}`;
  return `Termina em ${on}, com ${money(row.outstanding)} de saldo a pagar até lá${Number(row.last_principal) ? `, ${money(row.last_principal)} no último dia` : ''}.${row.schedule_unread && row.last_principal === null ? ' O cronograma não pôde ser lido agora.' : ''}${tail}`;
}

/** Saldo e valor do último dia em coluna: o que não se sabe é dito. */
export const endingAmounts = (row) => {
  const stated = (value) => (value === null ? 'Não informado' : moneyText(value, row.currency));
  return { owed: row.balance_state === 'unread' ? 'Não foi possível ler' : stated(row.outstanding), last: row.last_principal === null && (row.schedule_unread || row.balance_state === 'unread') ? 'Não foi possível ler' : stated(row.last_principal) };
};

/** O que já chegou das instituições e se dá tempo de contratar antes do vencimento, pelo prazo que elas informaram. */
function offersText(offers) {
  if (offers === undefined) return '';
  if (offers === null) return ' As propostas recebidas não puderam ser lidas agora.';
  const { received, reviewing, late, unknown, expired, choice } = offers;
  if (choice) return ` A proposta escolhida, de ${choice.provider}, ${choice.available_on ? `ficaria pronta em ${brDay(choice.available_on)}, ${choice.late ? 'depois do vencimento' : 'até o vencimento'}` : 'não informa o prazo para contratar'}.${choice.expired_on ? ` A validade dela venceu em ${brDay(choice.expired_on)}: confirme com a instituição se as condições continuam valendo antes de assinar.` : ''}`;
  const names = late.map((row) => `${row.provider} em ${brDay(row.available_on)}`), ready = names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0];
  const time = !late.length ? '' : late.length < received ? `, ${late.length} com contratação só depois do vencimento (escolhida hoje: ${ready})`
    : `, ${received === 1 ? 'que não ficaria pronta' : 'e nenhuma ficaria pronta'} antes do vencimento (escolhida hoje: ${ready})`;
  return ` ${received === 0 ? 'Nenhuma proposta recebida' : received === 1 ? 'Uma proposta recebida' : `${received} propostas recebidas`}${time}${unknown ? `; ${unknown} sem prazo para contratar informado` : ''}.${expired ? ` ${expiredAsk(expired, received)} se as condições continuam valendo.` : ''}${reviewing ? ` ${reviewing === 1 ? 'Uma proposta registrada pela empresa ainda não entrou' : `${reviewing} propostas registradas pela empresa ainda não entraram`} na comparação.` : ''}`;
}

/** Em que pé está a substituição, só pelo que está registrado. `renewal`: a linha já diz se a renovação do contrato começou. */
export function replacementText(row, { renewal = false } = {}) {
  if (row.state === 'request') return `A solicitação "${row.request.title}", criada a partir do contrato, ${PROGRESS[row.request.status][1]}.${row.request.response ? ` ${responseTimingText(row.request.response, row.request.response.deadline)}` : ''}${offersText(row.request.offers)}`;
  if (renewal && ['renewing', 'none'].includes(row.state)) return 'Nenhuma solicitação registrada a partir do contrato.';
  return { renewing: 'Renovação do contrato iniciada, sem solicitação registrada a partir dele.', none: 'Nenhuma renovação nem solicitação registrada a partir do contrato.',
    no_contract: 'Sem contrato vinculado, não dá para saber se a substituição já começou.', unread: 'Não foi possível ler se há solicitação a partir do contrato.' }[row.state];
}

/** O que esta leitura não diz: sai junto da resposta do agente. */
export const ENDING_BOUNDARY = 'Quitar com o próprio caixa não aparece aqui: o registro só mostra renovação e solicitação feitas a partir do contrato.';

/** O mesmo estado em poucas palavras, para coluna e etiqueta. */
export const replacementLabel = (row) => (row.state === 'request' ? `Solicitação ${PROGRESS[row.request.status][0]}${endingBlock(row) ? `; ${endingBlock(row).note}` : ''}` : { renewing: 'Renovação iniciada', none: 'Nada registrado', no_contract: 'Sem contrato vinculado', unread: 'Não foi possível ler' }[row.state]);

/** Nome da operação e o texto depois dos dois-pontos, com a primeira letra minúscula. */
export const endingLine = (row, { where = '', renewal = false } = {}) => `${row.operation}${where}: ${endingAmountText(row).replace(/^[OT]/, (first) => first.toLowerCase())} ${replacementText(row, { renewal })}`;
/** Uma frase, para o resumo do relatório: em que pé está, quantas propostas chegaram e o que impede. Os detalhes ficam na Central. */
export function replacementBrief(row) {
  if (row.state !== 'request') return replacementText(row);
  const { offers, status } = row.request, received = !endingBlock(row) && ['open', 'collecting', 'comparing'].includes(status) && offers?.received;
  return `${replacementLabel(row)}${received ? `, com ${received === 1 ? 'uma proposta recebida' : `${received} propostas recebidas`}` : ''}.${offers === null ? ' As propostas recebidas não puderam ser lidas agora.' : ''}`;
}
