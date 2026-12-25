// Textos da visão do Digital Twin (ARA-44, ARA-58): traduzem os códigos do snapshot de exposições ao CDI
// (economic-twin.mjs) para a tela. Código desconhecido vira um texto genérico; o código cru nunca aparece.
// Nada aqui calcula valor: os números vêm do snapshot do servidor.

const CLASSIFICATION = Object.freeze({
  calculable_di_252: { label: 'Calculável', tone: 'success', text: 'Termos e saldo conhecidos na data de corte permitem calcular o efeito do CDI.' },
  candidate_incomplete: { label: 'Falta dado', tone: 'warning', text: 'Indexada ao CDI, mas faltam termos ou saldo para calcular.' },
  evidence_conflict: { label: 'Evidência em conflito', tone: 'danger', text: 'Registros discordam entre si. Nada é calculado até a conferência.' },
  unknown_indexer: { label: 'Indexador não confirmado', tone: 'warning', text: 'Não há registro que confirme a que índice a operação está ligada.' },
  outside_di: { label: 'Outro índice', tone: 'neutral', text: 'A operação não é indexada ao CDI. Ela é lida pelos canais do índice dela.' },
  out_of_scope: { label: 'Fora do recorte', tone: 'neutral', text: 'A operação não estava ativa na data de corte.' }
});
const CLASSIFICATION_UNKNOWN = Object.freeze({ label: 'Situação não reconhecida', tone: 'neutral', text: 'O servidor devolveu uma situação que esta tela não conhece. Nada foi presumido.' });

export function classificationView(code) {
  return CLASSIFICATION[code] ?? CLASSIFICATION_UNKNOWN;
}

// Ordem de leitura: o que pede ação primeiro.
export const CLASSIFICATION_ORDER = Object.freeze(['evidence_conflict', 'candidate_incomplete', 'unknown_indexer', 'calculable_di_252', 'outside_di', 'out_of_scope']);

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
  balance_amount_unavailable: 'saldo registrado sem valor'
});

const CONFLICT = Object.freeze({
  facility_history_ambiguous: 'histórico da operação ambíguo na data de corte',
  balance_conflict_same_instant: 'dois saldos diferentes registrados no mesmo instante',
  contract_version_conflict: 'duas versões do contrato concorrentes na data de corte',
  indexer_mismatch: 'indexador do contrato diferente do da operação',
  spread_mismatch: 'spread do contrato diferente do da operação',
  shared_contract_split_not_declared: 'contrato compartilhado entre operações sem divisão declarada'
});

const REASON = Object.freeze({
  indexer_unconfirmed: 'indexador não confirmado',
  indexer_not_di: 'indexada a outro índice',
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
  covenant_not_evaluated: 'Covenants não são avaliados nesta análise.',
  cash_impact_not_calculated: 'O efeito no caixa não é calculado nesta análise.',
  selic_not_converted_to_cdi: 'A Selic não é convertida em CDI.'
});

const item = (dict, code, fallback) => dict[code] ?? fallback;
export const missingText = (code) => item(MISSING, code, 'dado necessário ausente');
export const conflictText = (code) => item(CONFLICT, code, 'registros em conflito');
export const reasonText = (code) => item(REASON, code, 'motivo não reconhecido');
export const limitationText = (code) => item(LIMITATION, code, 'Limitação adicional declarada pelo servidor.');

const INDEXER = Object.freeze({ pre: 'Prefixado', cdi: 'CDI', ipca: 'IPCA', selic: 'Selic', tr: 'TR', tjlp: 'TJLP', sofr: 'SOFR', usd: 'Dólar', other: 'Outro' });
export const indexerLabel = (code) => (code ? INDEXER[code] ?? 'Outro' : 'Não informado');

/** O que falta ou conflita numa exposição, em frases curtas. Lista vazia quando nada falta. */
export function exposureGaps(row) {
  return [
    ...(row?.conflicts ?? []).map(conflictText),
    ...(row?.missing_terms ?? []).map(missingText),
    ...(row?.reasons ?? []).map(reasonText)
  ];
}

/** Onde completar o que falta para calcular: chaves de `dataStep`, na ordem do trabalho. Conflito pede conferência, não um dado novo. */
export function exposureSteps(row) {
  const missing = row?.missing_terms ?? [];
  if (row?.classification === 'unknown_indexer') return ['indexer'];
  if (row?.classification !== 'candidate_incomplete') return [];
  return [missing.includes('contract') ? 'contract' : missing.some((code) => !code.startsWith('balance_')) ? 'terms' : null, missing.some((code) => code.startsWith('balance_')) ? 'balance' : null].filter(Boolean);
}

/**
 * Resumo do total consolidado. Sem exposição DI registrada não há total (ausência não é zero); com pendências,
 * não há total consolidado e o texto diz por quê. Valores por moeda vêm prontos do servidor, nunca somados aqui.
 */
export function consolidatedView(summary) {
  const c = summary?.consolidated_di_exposure;
  if (!c) return { status: 'unavailable', title: 'Total não disponível', text: 'O servidor não informou o total consolidado.', amounts: [] };
  if (c.status === 'no_di_exposure_registered') return { status: c.status, title: 'Sem exposição ao CDI registrada', text: 'Não há total: ausência de registro não é exposição zero.', amounts: [] };
  if (c.status === 'complete') return { status: c.status, title: 'Exposição ao CDI consolidada', text: 'Todas as operações em CDI ativas têm termos e saldo conhecidos na data de corte.',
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
