// Texto dos acontecimentos econômicos: o mesmo na Central, no painel do acontecimento e no título da investigação.
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const NBSP = '\u00a0';
export const EVENT_NAME = Object.freeze({ ipca: 'IPCA', fx: 'Dólar', selic: 'Meta Selic', cdi: 'CDI' });
export const EVENT_OF = Object.freeze({ ipca: 'do IPCA', fx: 'do dólar', selic: 'da Meta Selic', cdi: 'do CDI' });
export const EVENT_OBJECTIVE = Object.freeze({ ipca: 'inflation', fx: 'scenario', selic: 'scenario', cdi: 'scenario' });
/** Fator da página Cenários que responde ao acontecimento. Selic não tem motor próprio. */
export const EVENT_SCENARIO = Object.freeze({ ipca: 'ipca', fx: 'fx', cdi: 'combined', selic: null });

/** Decimal em texto, arredondado para `places` casas com vírgula. Sem ponto flutuante: 13.8999 é 13,90, como o Banco Central publica. */
function comma(text, places) {
  const [whole, fraction = ''] = String(text).split('.');
  if (fraction.length <= places) return `${whole},${fraction.padEnd(places, '0')}`;
  const digits = String(BigInt(whole + fraction.slice(0, places)) + (fraction[places] >= '5' ? 1n : 0n)).padStart(places + 1, '0');
  return `${digits.slice(0, -places)},${digits.slice(-places)}`;
}
export const eventDate = (date) => { const [y, m, d] = String(date).split('-'); return `${d} de ${MONTHS[Number(m) - 1].slice(0, 3)} de ${y}`.replace(/ /g, NBSP); };
export const eventMonth = (date) => MONTHS[Number(String(date).slice(5, 7)) - 1];

export function eventValue(kind, value) {
  if (value === null || value === undefined) return null;
  if (kind === 'fx') return `R$${NBSP}${comma(value, 4)}`;
  if (kind === 'ipca') return `${comma(value, 2)}%`;
  return `${comma(value, 2)}% ao ano`;
}
export function eventChange(event) {
  if (!event.change?.value) return null;
  const negative = event.change.value.startsWith('-'), size = comma(event.change.value.replace('-', ''), 2);
  const sign = Number(event.change.value) === 0 ? '' : negative ? '−' : '+';
  return `${sign}${size}${event.change.unit === 'pct' ? '%' : `${NBSP}p.p.`}`;
}

/** Séries que o Arandu ainda não leu, numa frase só. Uma ou nenhuma: null, a linha própria já diz. */
export function unreadSeries(events) {
  const names = events.filter((event) => event.state === 'unavailable').map((event) => EVENT_NAME[event.kind]);
  return names.length < 2 ? null : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}: ainda não lidos`;
}

/** Uma linha com o que aconteceu. Nunca diz por que, nem o que vem depois. */
export function eventHeadline(event) {
  const name = EVENT_NAME[event.kind];
  if (event.state === 'unavailable') return `${name}: ainda não lido`;
  if (event.state === 'unreadable') return `${name}: leituras em conflito`;
  const now = eventValue(event.kind, event.after.value);
  if (event.kind === 'ipca') return `IPCA de ${eventMonth(event.after.date)}: ${now}`;
  if (event.kind === 'fx') return event.before && event.state !== 'steady' ? `Dólar de ${eventValue('fx', event.before.value)} para ${now}` : `Dólar em ${now}`;
  return event.before && event.state === 'changed' ? `${name} de ${eventValue(event.kind, event.before.value).replace(' ao ano', '')} para ${now}` : `${name} em ${now}`;
}
/** A mesma manchete sem o nome do indicador, para o botão que já o traz em cima. */
export function eventFigure(event) {
  if (!event.after || event.state === 'unreadable') return event.state === 'unreadable' ? 'Leituras em conflito' : 'Ainda não lido';
  const now = eventValue(event.kind, event.after.value);
  if (event.kind === 'ipca') return `${now} em ${eventMonth(event.after.date)}`;
  return event.before && event.state === 'changed' ? `${eventValue(event.kind, event.before.value).replace(' ao ano', '')} → ${now}` : now;
}
/** De quando para quando, na régua de cada série. */
export function eventPeriod(event) {
  if (!event.after) return null;
  if (event.kind === 'ipca') return [event.before ? `${eventValue('ipca', event.before.value)} em ${eventMonth(event.before.date)}` : null, event.trailing?.after ? `${eventValue('ipca', event.trailing.after.value)} em 12 meses` : null].filter(Boolean).join(' · ') || null;
  if (event.kind === 'fx') return event.before ? `Entre ${eventDate(event.before.date)} e ${eventDate(event.after.date)}` : `Em ${eventDate(event.after.date)}. Falta uma leitura de 30 dias antes para comparar.`;
  if (!event.before) return `Sem mudança desde ${eventDate(event.known_from)}, a leitura mais antiga`;
  return event.state === 'changed' ? `Desde ${eventDate(event.since)}` : `Sem mudança desde ${eventDate(event.since)}`;
}

export const EVENT_STATE = Object.freeze({ changed: null, steady: 'Sem mudança recente', stale: 'Leitura desatualizada', unavailable: 'Sem leitura', unreadable: 'Leituras em conflito' });
export const EVENT_RULE = Object.freeze({
  ipca: 'Compara a competência publicada com a do mês anterior. O acumulado compõe os 12 últimos meses publicados.',
  fx: 'Compara a última cotação de venda com a de 30 dias antes.',
  selic: 'Mostra o dia em que a meta mudou. A mudança deixa de ser recente depois de 45 dias.',
  cdi: 'Mostra o dia em que a taxa diária mudou, com a taxa anualizada em 252 dias úteis. A mudança deixa de ser recente depois de 45 dias.'
});
export const HYPOTHESIS = Object.freeze({
  fx_constant: 'Converte o saldo e o principal registrados em dólar às duas cotações. As parcelas supõem a cotação atual até o pagamento. Juros em dólar e proteção cambial não entram.',
  ipca_trailing: 'Supõe que o acumulado de 12 meses se mantém até o fim de cada operação. Meses com índice publicado usam o índice publicado.',
  cdi_constant: 'Compara as parcelas à taxa de antes e à de agora, supondo que cada uma se mantém até o fim.'
});
const REASON = Object.freeze({
  no_reading: 'Sem leitura da série, não há o que calcular.',
  selic_not_cdi: 'O Arandu não converte a Meta Selic em CDI nem em custo. O efeito nas operações em CDI aparece quando o CDI observado muda.',
  selic_without_engine: 'O Arandu ainda não calcula parcelas indexadas à Selic. As operações ligadas a ela aparecem sem número.',
  no_exposure: 'Nenhuma operação ativa desta entidade depende deste indicador.',
  stale_reading: 'A última leitura está velha demais para comparar.',
  no_change: 'O indicador não mudou no período: não há diferença a calcular.',
  engine_refused: 'O cálculo não aceitou as duas leituras.',
  previous_trailing_missing: 'Falta o acumulado de 12 meses até o mês anterior para comparar. Compare cenários de IPCA para medir o peso na dívida.',
  baseline_unavailable: 'Falta o CDI de algum dia útil da janela de referência. Compare cenários de juros com o calendário de feriados declarado.',
  no_operation_calculated: 'As operações ligadas a este indicador não têm todos os dados para o cálculo.'
});
export const impactReason = (code) => REASON[code] ?? 'O efeito não foi calculado com os dados atuais.';
const OPERATION_REASON = Object.freeze({
  balance_missing: 'saldo não informado', schedule_unavailable: 'cronograma de principal incompleto', no_principal_in_horizon: 'sem principal a vencer em 12 meses',
  terms_missing: 'faltam termos do contrato para o cálculo', observation_missing: 'falta IPCA publicado de um dos meses', schedule_premises_missing: 'falta o cronograma de amortização', balance_behind_schedule: 'saldo anterior à última parcela vencida'
});
export const operationReason = (code) => (code ? OPERATION_REASON[code] ?? 'faltam dados para o cálculo' : null);
export const EVIDENCE = Object.freeze({ contract: ['No contrato', 'success'], registry: ['Só no cadastro', 'warning'], conflict: ['Contrato e cadastro divergem', 'danger'] });

export function investigationTitle(event) {
  const when = event.kind === 'ipca' ? `${eventMonth(event.after.date)} de ${event.after.date.slice(0, 4)}` : eventDate(event.kind === 'fx' ? event.after.date : event.since);
  return `${eventHeadline(event)}${event.kind === 'ipca' ? ` (${event.after.date.slice(0, 4)})` : ` (${when})`}`.replace(/\u00a0/g, ' ').slice(0, 160);
}
