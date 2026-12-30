// Textos da visão do Digital Twin (ARA-44, ARA-58): traduzem os códigos do snapshot de exposições ao CDI
// (economic-twin.mjs) para a tela. Código desconhecido vira um texto genérico; o código cru nunca aparece.
// Nada aqui calcula valor: os números vêm do snapshot do servidor.
import { startsText } from './operation-start.mjs';

const CLASSIFICATION = Object.freeze({
  calculable_di_252: { label: 'Calculável', tone: 'success', text: 'Termos e saldo conhecidos na data de corte permitem calcular o efeito do CDI.' },
  candidate_incomplete: { label: 'Falta dado', tone: 'warning', text: 'Indexada ao CDI, mas faltam termos ou saldo para calcular.' },
  evidence_conflict: { label: 'Evidência em conflito', tone: 'danger', text: 'Registros discordam entre si. Nada é calculado até a conferência.' },
  // Operações em IPCA, pela cobertura de economic-twin-ipca.mjs (ver `withIpca`).
  calculable_ipca: { label: 'Calculável', tone: 'success', text: 'Termos, datas e saldo conhecidos na data de corte permitem calcular o efeito do IPCA.' },
  incomplete_ipca: { label: 'Falta dado', tone: 'warning', text: 'Corrigida pelo IPCA, mas faltam termos, datas ou saldo para calcular.' },
  unknown_indexer: { label: 'Indexador não confirmado', tone: 'warning', text: 'Não há registro que confirme a que índice a operação está ligada.' },
  outside_di: { label: 'Fora do CDI e do IPCA', tone: 'neutral', text: 'A operação não segue nenhum dos dois índices.' },
  out_of_scope: { label: 'Fora do recorte', tone: 'neutral', text: 'A operação não estava ativa na data de corte.' }
});
const CLASSIFICATION_UNKNOWN = Object.freeze({ label: 'Situação não reconhecida', tone: 'neutral', text: 'O servidor devolveu uma situação que esta tela não conhece. Nada foi presumido.' });

export function classificationView(code) {
  return CLASSIFICATION[code] ?? CLASSIFICATION_UNKNOWN;
}

const STALE_BALANCE = 'balance_older_than_last_due_date';
// Termos e saldo conhecidos, mas sem o que monta as parcelas: a operação não entra sozinha no cálculo, e a tela diz isso.
const WITHOUT_SCHEDULE = Object.freeze({
  balance: { label: 'Saldo antigo', tone: 'warning', text: 'O contrato tem os termos, mas o saldo é anterior à última parcela vencida. Sem um saldo mais novo, o efeito do CDI não é calculado.' },
  ended: { label: 'Vencimento passado', tone: 'warning', text: 'O vencimento registrado já passou na data de corte: não há parcela futura para o CDI mudar. Se a dívida foi quitada, encerre a operação; se foi estendida, atualize as datas.' },
  schedule: { label: 'Falta o cronograma', tone: 'warning', text: 'Termos e saldo conhecidos, mas o contrato não traz tudo o que a conta das parcelas pede. Em Cenários dá para declarar o cronograma e calcular mesmo assim.' },
  limit: { label: 'Parcelas não calculadas', tone: 'warning', text: 'Termos e saldo conhecidos, e nada a corrigir no registro: é a conta das parcelas que ainda não cobre este caso. Em Cenários dá para declarar as parcelas e calcular mesmo assim.' }
});
// Limites da conta: o registro está certo e não há o que corrigir nele.
const LIMITS = Object.freeze(['due_day_after_28', 'term_over_120_months', 'currency_brl']);
const scheduleGaps = (row) => (row?.classification === 'calculable_di_252' ? row.schedule_gaps ?? [] : []);
const onlyOldBalance = (row) => { const gaps = scheduleGaps(row); return gaps.length === 1 && gaps[0] === STALE_BALANCE; };
/** A situação da operação como a pessoa a lê: a classificação do servidor e, sem mudá-la, o que ainda impede o cálculo. */
/** Contratada que começa depois da data de corte: não é lacuna, é dívida que ainda não existe. */
const notStarted = (row) => ({ label: 'Ainda não começou', tone: 'info', text: `A operação ${startsText(row.begins_on)}. Entra na conta quando o valor for liberado e o saldo, registrado.` });
export function exposureView(row) {
  if (row?.begins_on) return notStarted(row);
  const gaps = scheduleGaps(row);
  if (!gaps.length) return classificationView(row?.classification);
  return onlyOldBalance(row) ? WITHOUT_SCHEDULE.balance : gaps.includes('maturity_passed') ? WITHOUT_SCHEDULE.ended : gaps.every((code) => LIMITS.includes(code)) ? WITHOUT_SCHEDULE.limit : WITHOUT_SCHEDULE.schedule;
}
/** Quantas operações classificadas como calculáveis ainda não entram na conta. */
export const withoutSchedule = (exposures) => (exposures ?? []).filter((row) => scheduleGaps(row).length).length;

// Ordem de leitura: o que pede ação primeiro.
export const CLASSIFICATION_ORDER = Object.freeze(['evidence_conflict', 'candidate_incomplete', 'incomplete_ipca', 'unknown_indexer', 'calculable_di_252', 'calculable_ipca', 'outside_di', 'out_of_scope']);
/** Posição na lista: o que ainda não entra na conta vem com o que tem dado faltando. */
export const exposureRank = (row) => CLASSIFICATION_ORDER.indexOf(row.begins_on ? 'calculable_ipca' : scheduleGaps(row).length ? 'candidate_incomplete' : row.classification);

const MISSING = Object.freeze({
  contract: 'operação sem contrato vinculado',
  contract_version_known_at_cutoff: 'nenhuma versão do contrato registrada até a data de corte',
  indexer_in_contract_terms: 'indexador ausente nos termos do contrato',
  spread_in_contract_terms: 'spread ausente nos termos do contrato',
  spread_precision_unsupported: 'spread com mais de quatro casas decimais',
  di_percentage: 'percentual do CDI ausente',
  di_percentage_invalid: 'percentual do CDI fora do intervalo aceito',
  di_convention: 'convenção de cálculo do CDI ausente',
  di_convention_supported: 'convenção de cálculo do CDI não suportada',
  di_calendar: 'calendário de feriados ausente',
  di_calendar_invalid: 'calendário de feriados inválido',
  balance_known_at_cutoff: 'nenhum saldo registrado até a data de corte',
  balance_amount_unavailable: 'saldo registrado sem valor',
  balance_older_than_last_due_date: 'saldo anterior ao último vencimento',
  ipca_convention: 'convenção de atualização pelo IPCA ausente',
  ipca_convention_supported: 'convenção de atualização pelo IPCA não suportada',
  ipca_lag_months: 'defasagem do IPCA ausente',
  ipca_lag_months_supported: 'defasagem do IPCA fora de 0 a 2 meses',
  ipca_negative_policy: 'regra para inflação negativa ausente',
  amortization_supported: 'sistema de amortização ausente ou não suportado',
  payment_schedule_monthly_period_end: 'pagamento mensal, sem carência e no fim do período, não declarado nos termos',
  currency_brl: 'operação em outra moeda: o efeito do IPCA é calculado em reais',
  term_dates: 'início e vencimento ausentes ou em dias diferentes do mês',
  // O que impede montar as parcelas (`schedule_gaps` no CDI, `missing_terms` no IPCA).
  maturity_passed: 'o vencimento já passou na data de corte',
  due_day_after_28: 'parcelas depois do dia 28 do mês, que a conta ainda não cobre',
  amortization_differs: 'amortização do contrato diferente da do cadastro',
  currency_differs: 'moeda do contrato diferente da da operação',
  term_over_120_months: 'prazo restante acima de 120 meses, que a conta ainda não cobre',
  // Até a v2 a tarifa impedia a conta: estes três só aparecem em leituras gravadas naquela época.
  fees_in_contract_terms: 'tarifas não informadas nos termos',
  fees_not_one_off: 'tarifa que não é cobrada uma única vez',
  one_off_fee_already_started: 'tarifa única numa operação já iniciada, sem registro de que foi cobrada'
});

const CONFLICT = Object.freeze({
  facility_history_ambiguous: 'histórico da operação ambíguo na data de corte',
  balance_conflict_same_instant: 'dois saldos diferentes registrados no mesmo instante',
  contract_version_conflict: 'duas versões do contrato concorrentes na data de corte',
  indexer_mismatch: 'indexador do contrato diferente do da operação',
  spread_mismatch: 'spread do contrato diferente do da operação',
  amortization_mismatch: 'amortização do contrato diferente da do cadastro',
  shared_contract_split_not_declared: 'contrato compartilhado entre operações sem divisão declarada'
});

const REASON = Object.freeze({
  indexer_unconfirmed: 'indexador não confirmado',
  indexer_not_di: 'indexada a outro índice',
  starts_after_cutoff: 'operação que começa depois da data de corte',
  status_prospective: 'operação ainda em prospecção',
  status_matured: 'operação encerrada',
  status_cancelled: 'operação cancelada'
});

const LIMITATION = Object.freeze({
  impact_not_calculated_by_snapshot: 'Esta visão não calcula impacto. O efeito de um choque fica em Cenários.',
  daily_di_series_not_in_snapshot: 'A série diária do CDI não faz parte desta visão.',
  balances_are_registered_not_verified_by_arandu: 'Saldos são os registrados pela empresa; o Arandu não os verifica.',
  facility_history_coverage_before_trigger_unproven: 'Mudanças antigas nas operações podem não ter histórico completo.',
  entities_hidden_by_rls_not_observable: 'Entidades fora do seu acesso não aparecem e não entram em nenhum total.',
  full_schedule_not_canonical: 'O cronograma completo de pagamentos não é um registro canônico.',
  covenants_not_evaluated: 'Covenants não são avaliados aqui.',
  no_currency_conversion: 'Moedas diferentes não são convertidas nem somadas.',
  // Limites da leitura de impacto do CDI, gravados nas etapas das investigações.
  baseline_assumes_constant_cdi_over_horizon: 'A base supõe o CDI constante em todo o período.',
  shock_is_uniform_parallel_shift: 'O choque é o mesmo em todo o período.',
  balance_used_as_principal_premise_not_contract: 'O principal das parcelas parte do saldo registrado, não de um valor do contrato.',
  baseline_reference_precedes_as_of: 'O CDI mais recente publicado é anterior à data de corte.',
  remaining_schedule_excludes_pre_cutoff_accrual: 'Os juros corridos antes da data de corte ficam fora das parcelas.',
  contract_fees_outside_installments: 'Tarifas do contrato ficam fora das parcelas e dos juros. Elas não mudam com o CDI.',
  covenant_not_evaluated: 'Covenants não são avaliados nesta análise.',
  cash_impact_not_calculated: 'O efeito no caixa não é calculado nesta análise.',
  selic_not_converted_to_cdi: 'A Selic não é convertida em CDI.'
});

const item = (dict, code, fallback) => dict[code] ?? fallback;
export const missingText = (code) => item(MISSING, code, 'dado necessário ausente');
export const conflictText = (code) => item(CONFLICT, code, 'registros em conflito');
/** Nome do dado que falta ou conflita quando o texto inteiro é o código dele; null para qualquer outro texto. */
export const termText = (code) => MISSING[code] ?? CONFLICT[code] ?? null;
export const reasonText = (code) => item(REASON, code, 'motivo não reconhecido');
export const limitationText = (code) => item(LIMITATION, code, 'Limitação adicional declarada pelo servidor.');

const INDEXER = Object.freeze({ pre: 'Prefixado', cdi: 'CDI', ipca: 'IPCA', selic: 'Selic', tr: 'TR', tjlp: 'TJLP', sofr: 'SOFR', usd: 'Dólar', other: 'Outro' });
export const indexerLabel = (code) => (code ? INDEXER[code] ?? 'Outro' : 'Não informado');

/** O que falta ou conflita numa exposição, em frases curtas. Lista vazia quando nada falta. */
export function exposureGaps(row) {
  return [
    ...(row?.conflicts ?? []).map(conflictText),
    ...(row?.missing_terms ?? []).map(missingText),
    // O saldo antigo sozinho e o vencimento passado já são o texto da situação: não se repetem.
    ...([WITHOUT_SCHEDULE.schedule, WITHOUT_SCHEDULE.limit].includes(exposureView(row)) ? scheduleGaps(row) : []).map(missingText),
    // Ter outro índice ou começar depois não é lacuna: a situação já diz.
    ...(row?.reasons ?? []).filter((code) => !['indexer_not_di', 'starts_after_cutoff'].includes(code)).map(reasonText)
  ];
}

/**
 * Exposições do snapshot com a leitura de IPCA no lugar de "outro índice". Sem essa leitura (resposta antiga), a linha fica como veio.
 * @param {{exposures?:object[], ipca?:{exposures?:object[]}}} snapshot
 */
export function withIpca(snapshot) {
  const read = new Map((snapshot?.ipca?.exposures ?? []).map((row) => [row.facility_id, row]));
  return (snapshot?.exposures ?? []).map((row) => {
    const ipca = read.get(row.facility_id);
    return ipca ? { ...row, ...ipca, classification: ipca.classification === 'candidate_incomplete' ? 'incomplete_ipca' : ipca.classification, reasons: [] } : row;
  });
}

/** Total em IPCA, à parte do CDI: null quando não há operação em IPCA. Total só com todas calculáveis. */
export function ipcaView(snapshot) {
  const c = snapshot?.ipca?.coverage;
  if (!c?.total) return null;
  return c.status === 'complete'
    ? { status: c.status, title: 'Exposição ao IPCA consolidada', text: 'Todas as operações em IPCA ativas têm termos, datas e saldo para calcular.', amount: c.calculable_outstanding_brl }
    : { status: c.status, title: 'IPCA: total não consolidado', text: `${c.calculable} de ${c.total} ${c.total === 1 ? 'operação tem' : 'operações têm'} termos, datas e saldo para calcular.`, amount: null };
}

const DATES = Object.freeze(['term_dates', 'maturity_passed']);
const CADASTRO = Object.freeze([...DATES, ...LIMITS]);
/** Onde completar o que falta para calcular: chaves de `dataStep`, na ordem do trabalho. Conflito pede conferência, não um dado novo. */
export function exposureSteps(row) {
  const missing = [...(row?.missing_terms ?? []), ...scheduleGaps(row)];
  if (row?.classification === 'unknown_indexer') return ['indexer'];
  if (!['candidate_incomplete', 'incomplete_ipca'].includes(row?.classification) && !scheduleGaps(row).length) return [];
  const balance = (code) => code.startsWith('balance_');
  return [missing.includes('contract') ? 'contract' : missing.some((code) => !balance(code) && !CADASTRO.includes(code)) ? 'terms' : null, missing.some((code) => DATES.includes(code)) ? 'dates' : null, missing.some(balance) ? 'balance' : null].filter(Boolean);
}

/**
 * Resumo do total consolidado. Sem exposição DI registrada não há total (ausência não é zero); com pendências,
 * não há total consolidado e o texto diz por quê. Valores por moeda vêm prontos do servidor, nunca somados aqui.
 */
export function consolidatedView(summary, exposures = []) {
  const view = totalView(summary, exposures), later = exposures.filter((row) => row.begins_on && row.classification === 'out_of_scope').length;
  return later && summary?.consolidated_di_exposure ? { ...view, text: `${view.text} ${later === 1 ? '1 operação contratada ainda não começou e entra' : `${later} operações contratadas ainda não começaram e entram`} quando o saldo for registrado.` } : view;
}
function totalView(summary, exposures) {
  const c = summary?.consolidated_di_exposure, old = exposures.filter((row) => scheduleGaps(row).includes(STALE_BALANCE)).length;
  if (!c) return { status: 'unavailable', title: 'Total não disponível', text: 'O servidor não informou o total consolidado.', amounts: [] };
  if (c.status === 'no_di_exposure_registered') return { status: c.status, title: 'Sem exposição ao CDI registrada', text: 'Não há total: ausência de registro não é exposição zero.', amounts: [] };
  if (c.status === 'complete') return { status: c.status, title: 'Exposição ao CDI consolidada',
    text: old ? `Soma dos saldos registrados. Em ${old === 1 ? '1 operação o saldo é anterior' : `${old} operações o saldo é anterior`} à última parcela vencida: o total pode não ser a dívida de hoje.` : 'Todas as operações em CDI ativas têm termos e saldo conhecidos na data de corte.',
    amounts: Object.entries(c.by_currency ?? {}).map(([currency, amount]) => ({ currency, amount })) };
  return { status: 'partial', title: 'Total não consolidado', text: 'Há operações em CDI com dado faltando, evidência em conflito ou indexador não confirmado. Somar só as completas daria um número enganoso.', amounts: [] };
}

const UNAVAILABLE = Object.freeze({
  historical_cutoff_not_provable: 'Não há como provar esta leitura para uma data passada: os registros usados são os de hoje. Volte a data de corte para hoje.',
  volume_above_limit: 'Há mais registros do que esta leitura comporta. Escolha uma entidade para reduzir o recorte.',
  source_unavailable: 'A fonte não respondeu. Nada foi presumido; tente de novo.'
});
/** Por que uma seção da estrutura não pôde ser lida. */
export const unavailableText = (code) => item(UNAVAILABLE, code, UNAVAILABLE.source_unavailable);
