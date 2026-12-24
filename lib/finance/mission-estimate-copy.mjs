// Texto da verificação de uma missão: o mesmo na página da missão e na leitura do agente.
import { eventDate, eventMonth, eventValue, EVENT_NAME } from './economic-event-copy.mjs';

export const ESTIMATE_BOUNDARY = 'Compara a hipótese aprovada com o que foi publicado e registrado. A diferença não é resultado da missão nem economia.';

/** Tom só informa se a hipótese ficou para trás (atenção) ou se vale; nenhum veredito é bom ou ruim para a empresa. */
const VERDICT = Object.freeze({
  as_assumed: ['Hipótese dentro do suposto', 'success', 'A leitura publicada está na taxa suposta.'],
  at_start: ['Ainda não aconteceu', 'neutral', 'A leitura publicada continua no ponto de partida.'],
  partial: ['Aconteceu em parte', 'accent', 'A leitura andou para o lado suposto e ainda não chegou à taxa da conta.'],
  beyond: ['Passou do suposto', 'warning', 'A leitura foi além da taxa suposta.'],
  opposite: ['Foi para o outro lado', 'warning', 'A leitura andou no sentido contrário ao suposto.']
});
const WAITING = ['Sem leitura nova', 'neutral', 'O Banco Central ainda não publicou leitura depois da que a conta usou.'];
const NOT_READ = Object.freeze({ no_reading: 'A série deste indicador ainda não foi lida.', reading_failed: 'Não foi possível ler a série deste indicador agora.' });
/** O ponto de partida de um acontecimento é a taxa de antes: voltar a ele é diferente de nunca ter saído. */
const RETURNED = ['Voltou ao ponto de partida', 'warning', 'A leitura voltou à taxa de antes do acontecimento.'];

export function verdictText(check) {
  if (check.status === 'waiting') return WAITING;
  if (check.status !== 'compared' || !VERDICT[check.verdict]) return null;
  return check.verdict === 'at_start' && check.assumption.basis !== 'shock' ? RETURNED : VERDICT[check.verdict];
}

const rate = (indicator, value) => (indicator === 'ipca' ? `${eventValue('ipca', value)} em 12 meses` : eventValue(indicator, value));
export function assumptionText({ indicator, basis, from, to }) {
  const start = rate(indicator, from.value).replace(' ao ano', '').replace(' em 12 meses', '');
  return `${EVENT_NAME[indicator]} de ${start} para ${rate(indicator, to.value)}${basis === 'shock' ? ', cenário declarado' : basis === 'policy' ? ', mudança capturada' : ', mudança publicada'}`;
}
export function observedText({ indicator, observed }) {
  if (!observed) return 'Sem leitura';
  const when = indicator === 'ipca' ? `até ${eventMonth(observed.date)}` : `em ${eventDate(observed.date)}`;
  const count = observed.readings === 0 ? 'nenhuma leitura nova' : observed.readings === 1 ? '1 leitura nova' : `${observed.readings} leituras novas`;
  return `${rate(indicator, observed.value)} ${when}, ${count}${observed.stale ? '. A última leitura está desatualizada' : ''}`;
}

const NOT_AGAIN = Object.freeze({
  no_new_reading: 'Será refeita quando houver leitura nova.', no_reading: 'Falta a leitura do indicador.', records_unread: 'Os registros da dívida não foram lidos agora.',
  not_reproduced: 'A conta do plano não se repete com os registros de hoje: algum dado com data anterior ao corte mudou depois.', engine_refused: 'O cálculo não aceitou a leitura publicada.', plan_without_value: 'O plano aprovado não guardou um valor.'
});
export const estimateReason = (reason) => NOT_AGAIN[reason] ?? null;
export const estimateWhere = (estimate) => (estimate.measured_in === 'balance' ? 'no saldo em reais' : `nas parcelas${estimate.horizon_months ? ` em ${estimate.horizon_months} meses` : ''}`);

/** Frase única do que a verificação encontrou. `money` formata reais; `plan` nomeia a conta gravada. */
export function estimateHeadline(check, money, plan = 'aprovada') {
  if (check.status === 'not_applicable') return 'Esta missão não se apoia numa taxa: não há hipótese a verificar.';
  if (check.status === 'unavailable') return NOT_READ[check.reason] ?? NOT_READ.no_reading;
  const { estimate } = check, [, , text] = verdictText(check);
  if (check.status === 'waiting' || estimate.published === null) return text;
  return `${text} A mesma conta com a leitura de hoje dá ${money(estimate.published)} ${estimateWhere(estimate)}; a ${plan} foi ${money(estimate.approved)}.`;
}

export const DUE_STATUS = Object.freeze({ no_payment: 'Sem pagamento registrado', incomplete: 'Pagamento sem todos os valores' });
export function debtText(debt) {
  if (!debt?.items.length) return null;
  const total = debt.items.length;
  if (total === 1) return debt.changed ? 'Saldo ou situação diferente do corte' : 'Mesmo saldo do corte';
  return debt.changed ? `${debt.changed} de ${total} operações com saldo ou situação diferente do corte` : `Mesmo saldo nas ${total} operações da conta`;
}
