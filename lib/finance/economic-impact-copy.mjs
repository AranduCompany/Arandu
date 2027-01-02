// Textos e validação da tela Impacto econômico (ARA-44, Onda 1). Função pura, sem DOM:
// a tela só monta o que este módulo decide. Cada motivo da API tem texto próprio;
// nenhum estado ausente vira zero, e nenhum valor sai com UUID, enum ou data ISO.
//
// A leitura é uma estimativa sob premissas declaradas pela empresa. Não é valor
// contratual, não é realizado, não aprova ação e não recomenda instituição.

import { holidaysText, isCalendarDay } from './holidays-text.mjs';
import { startsText } from './operation-start.mjs';
export { holidaysText, isCalendarDay, mergeHolidays } from './holidays-text.mjs';

export const IMPACT_BOUNDARY = 'Estimativa sob premissas declaradas pela empresa, a partir do CDI observado e de um choque declarado. Não é valor contratual, não é realizado e não aprova nem recomenda nenhuma ação.';

export const CALCULATION_COPY = Object.freeze({
  calculated: { tone: 'info', title: 'Cálculo feito', text: 'Os totais abaixo valem para as exposições elegíveis, com as premissas declaradas.' },
  no_eligible_exposure: { tone: 'attention', title: 'Sem total a apresentar', text: 'Nenhuma exposição elegível tem premissas completas. Isto não é zero: falta dado para calcular.' },
  baseline_unavailable: { tone: 'attention', title: 'Linha de base indisponível', text: 'Não há CDI oficial coletado até a data de corte para a janela escolhida. Sem linha de base, não há total.' },
  alternative_out_of_range: { tone: 'attention', title: 'Choque fora da faixa', text: 'O CDI com o choque sai da faixa que o cálculo aceita. Reduza o choque.' }
});

const BASELINE_REASONS = Object.freeze({
  baseline_capture_incomplete: 'A série do CDI não tem captura coletada até a data de corte para todos os dias úteis da janela.',
  window_not_found: 'Não há dias úteis suficientes na janela escolhida.',
  capture_refused: 'A captura do CDI foi recusada por não ser confiável para este corte.'
});

export function baselineReasonText(reason) {
  return BASELINE_REASONS[reason] || 'Não foi possível obter a linha de base do CDI para esta data.';
}

const EXPOSURE_REASONS = Object.freeze({
  schedule_premises_missing: 'Falta declarar o cronograma: prazo, sistema e início.',
  balance_behind_schedule: 'O contrato traz o cronograma, mas o saldo registrado é anterior à última parcela vencida. Atualize o saldo para calcular.',
  premises_refused: 'As premissas declaradas foram recusadas pelo cálculo. Revise o formulário.',
  contract_terms_incomplete: 'O registro do contrato não tem todos os termos necessários.',
  indexer_unconfirmed: 'O indexador não está confirmado no contrato.',
  balance_unavailable: 'O saldo registrado não está disponível na data de corte.',
  evidence_conflict: 'Evidências do contrato e do registro se contradizem.',
  currency_outside_scope: 'Moeda diferente de real: fora desta leitura.',
  indexer_not_di: 'Indexador que não é CDI: fora desta leitura.',
  starts_after_cutoff: 'A operação ainda não começou na data de corte: não há saldo a calcular.',
  out_of_scope: 'Fora do escopo desta leitura.',
  unknown_classification: 'Classificação não reconhecida: fica de fora.'
});

export function exposureReasonText(reason) {
  if (EXPOSURE_REASONS[reason]) return EXPOSURE_REASONS[reason];
  if (typeof reason === 'string' && reason.startsWith('status_')) return 'A operação não estava ativa na data de corte: fora desta leitura.';
  return 'Motivo não detalhado pela leitura.';
}

const NOT_CDI = new Set(['indexer_not_di', 'currency_outside_scope']);

/** Operações em que o que falta é o cronograma das parcelas: a pessoa pode declará-lo para calcular mesmo assim. */
export const SCHEDULE_REASONS = Object.freeze(['schedule_premises_missing', 'balance_behind_schedule']);
/** O motivo como ficou gravado antes de o saldo antigo ter nome próprio: a mesma pendência dita com mais precisão não é mudança. */
export const recordedReasonText = (text) => (text === EXPOSURE_REASONS.balance_behind_schedule ? EXPOSURE_REASONS.schedule_premises_missing : text);

/**
 * Por que a leitura de CDI não tem o que calcular, quando não é por falta de dado: entidade sem operação registrada, ou com
 * operações que não dependem do CDI em reais. Devolve null quando há o que calcular ou completar.
 */
export function nothingInCdi(result) {
  const e = result?.exposures;
  if (!e?.counts || result.coverage?.di_exposures !== 0 || e.counts.eligible || e.counts.incomplete) return null;
  const active = e.excluded.filter((row) => !String(row.reason).startsWith('status_') && row.reason !== 'out_of_scope');
  // Contratada que ainda não começou não é falta de registro: não há dívida hoje, e a tela diz isso.
  const later = active.filter((row) => row.reason === 'starts_after_cutoff'), now = active.filter((row) => !later.includes(row));
  const waiting = !later.length ? '' : later.length === 1 ? `Uma operação contratada ${later[0].begins_on ? startsText(later[0].begins_on) : 'ainda não começou'} e entra quando o saldo for registrado.` : `${later.length} operações contratadas ainda não começaram e entram quando o saldo for registrado.`;
  if (later.length && !now.length) return { kind: 'not_started', title: 'A dívida contratada ainda não começou', text: `Não há saldo em CDI para o choque mudar na data de corte. ${waiting}` };
  if (!active.length) return { kind: 'no_operation', title: 'Nenhuma operação ativa registrada até a data de corte', text: 'O choque no CDI não tem sobre o que calcular. Isto não é impacto zero: falta o registro da dívida.' };
  if (!now.every((row) => NOT_CDI.has(row.reason))) return null;
  return { kind: 'no_cdi', title: 'Nenhuma operação em CDI nesta entidade', text: `${now.length === 1 ? 'A operação registrada não depende' : `As ${now.length} operações registradas não dependem`} do CDI em reais. Câmbio, inflação e caixa têm leitura própria.${waiting ? ` ${waiting}` : ''}` };
}

/**
 * O mesmo aviso, antes do cálculo, pela contagem de operações que a tela já leu (`factors` de economic-scenarios). Aponta o
 * cenário dos índices que a entidade tem. Null quando há CDI, quando falta confirmar um indexador ou quando nada foi lido.
 */
export function noCdiNotice(factors) {
  if (factors?.cdi !== 0 || factors.unconfirmed) return null;
  const count = (n) => `${n} ${n === 1 ? 'operação' : 'operações'}`;
  const found = [factors.ipca > 0 && { kind: 'ipca', label: 'Simular a inflação', text: `${count(factors.ipca)} em IPCA` }, factors.usd > 0 && { kind: 'fx', label: 'Simular o dólar', text: `${count(factors.usd)} em dólar` }].filter(Boolean);
  return { text: `Nenhuma operação em CDI está registrada nesta entidade na data de corte: este choque não tem o que calcular.${found.length ? ` Há ${found.map((f) => f.text).join(' e ')}.` : ''}`,
    options: found.length ? found.map(({ kind, label }) => ({ kind, label })) : [{ kind: null, label: 'Ver outros fatores' }] };
}

const COVENANT_REASONS = Object.freeze({
  formula_premises_missing: 'Faltam as premissas da fórmula.',
  formula_unsupported: 'A fórmula não é suportada.',
  numerator_invalid: 'O numerador declarado é inválido.',
  numerator_source_missing: 'Falta a fonte do numerador.',
  other_amount_not_declared: 'Falta declarar os outros valores do denominador.',
  unit_not_ratio: 'O covenant não é um índice.',
  threshold_not_supported: 'O limite do covenant não é suportado.',
  covenant_outside_entity: 'O covenant pertence a outra entidade.',
  covenant_registered_after_cutoff: 'O covenant foi registrado depois da data de corte.',
  di_coverage_incomplete: 'A cobertura DI está incompleta: a margem não é calculada.',
  impact_reading_unavailable: 'A leitura de impacto não está disponível.',
  denominator_not_positive: 'O denominador não é positivo.',
  covenant_not_found: 'Covenant não encontrado.',
  covenant_not_active_financial: 'O covenant não está ativo como covenant financeiro.'
});

export function covenantReasonText(reason) {
  return COVENANT_REASONS[reason] || 'Margem não avaliada por este motivo.';
}

const SYSTEMS = Object.freeze({ price: 'Price', sac: 'SAC', bullet: 'Bullet' });
export const PREMISE_SYSTEMS = Object.freeze(Object.entries(SYSTEMS).map(([value, label]) => ({ value, label })));

/** Limites do motor de crédito indexado: a tela os diz antes, porque a recusa do cálculo não aponta o campo. */
export const PREMISE_LAST_DAY = 28;
export const PREMISE_MAX_MONTHS = 120;
export const PREMISE_START_HINT = `Entre os dias 1 e ${PREMISE_LAST_DAY}: as parcelas caem nesse dia todos os meses.`;
/** Data sugerida como início: hoje, ou o dia 28 deste mês quando hoje não existe em todos os meses. A pessoa vê e troca. */
export const suggestedPremiseStart = (today) => (Number(today.slice(8)) > PREMISE_LAST_DAY ? `${today.slice(0, 8)}${PREMISE_LAST_DAY}` : today);

/**
 * Valida o formulário de premissas de uma exposição. Premissa é declaração da empresa:
 * a tela deixa isso explícito e a API a recebe como premissa, nunca como valor contratual.
 * @returns {{ok:true, premise:object} | {ok:false, fields:Record<string,string>}} `fields`: o que corrigir, por campo do formulário
 */
export function premiseFromForm(form) {
  const fields = {};
  if (!isCalendarDay(form.startDate)) fields.startDate = 'Use uma data válida.';
  else if (Number(form.startDate.slice(8)) > PREMISE_LAST_DAY) fields.startDate = `Escolha um dia de 1 a ${PREMISE_LAST_DAY}: o cálculo não monta parcelas nos dias 29, 30 e 31. Se usar uma data aproximada, diga isso na fonte.`;
  const term = Number(form.termMonths);
  if (!Number.isInteger(term) || term < 1 || term > PREMISE_MAX_MONTHS) fields.termMonths = `Informe de 1 a ${PREMISE_MAX_MONTHS} meses.`;
  if (!SYSTEMS[form.system]) fields.system = 'Escolha Price, SAC ou Bullet.';
  const source = String(form.source ?? '').trim();
  if (source.length < 3 || source.length > 200) fields.source = 'Descreva de onde vem a premissa (3 a 200 caracteres).';
  const holidays = holidaysText(form.holidays);
  if (!holidays.ok) fields.holidays = holidays.error;
  if (Object.keys(fields).length) return { ok: false, fields };
  return { ok: true, premise: { startDate: form.startDate, termMonths: term, system: form.system, holidays: holidays.value, source } };
}

const SHOCK = /^-?\d{1,3}(\.\d{1,4})?$/;
export function shockFromForm(text) {
  const value = String(text ?? '').trim().replace(',', '.');
  if (value === '') return { ok: true, value: '0' };
  if (!SHOCK.test(value)) return { ok: false, error: 'Choque: número em pontos percentuais, com até 4 casas decimais (ex.: 1 ou 0,5).' };
  return { ok: true, value };
}

// Comparação de choques (ARA-58): até três choques, separados por ponto e vírgula ou linha (a vírgula é decimal).
// Cada choque vira uma leitura completa do servidor; aqui só se valida e normaliza o texto.
export const MAX_COMPARED_SHOCKS = 3;
export function shockListFromForm(text) {
  const parts = String(text ?? '').split(/[;\n]/).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Comparação: informe de um a três choques, separados por ponto e vírgula (ex.: -2; 1; 2).' };
  if (parts.length > MAX_COMPARED_SHOCKS) return { ok: false, error: `Comparação: no máximo ${MAX_COMPARED_SHOCKS} choques por vez.` };
  const values = [];
  for (const part of parts) {
    const parsed = shockFromForm(part);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    if (values.some((value) => Number(value) === Number(parsed.value))) return { ok: false, error: 'Comparação: cada choque aparece uma vez.' };
    values.push(parsed.value);
  }
  return { ok: true, values };
}

export function windowFromForm(value) {
  const number = Number(String(value ?? '').trim());
  if (!Number.isInteger(number) || number < 5 || number > 252) return { ok: false, error: 'Janela: de 5 a 252 dias úteis.' };
  return { ok: true, value: number };
}

const moneyFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
/** Valor decimal em texto (sem ponto flutuante na origem) para exibição em reais. */
export function brl(text) {
  if (text === null || text === undefined || text === '') return 'Não informado';
  return moneyFormat.format(Number(text));
}

/** Taxa anual em texto ("14.1500") para exibição: "14,15% a.a.". */
export function ratePercent(text) {
  if (text === null || text === undefined || text === '') return 'Não informado';
  return `${Number(text).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}% a.a.`;
}

/** Cobertura em pontos-base (10000 = 100%). */
export function coveragePercent(bps) {
  if (bps === null || bps === undefined) return 'Não calculada';
  return `${(bps / 100).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}%`;
}

/** Choque em p.p. ("1.0000", "-0.5000") para exibição: "1", "−0,5". */
export function ppText(text) {
  const value = Number(text);
  if (text === null || text === undefined || text === '' || !Number.isFinite(value)) return 'Não informado';
  return value.toLocaleString('pt-BR', { maximumFractionDigits: 4 }).replace('-', '−');
}

// ------------------------------------------------------------------ replay histórico (historical-cdi-replay-v1)
const brDayText = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : 'data não informada');
const signedPp = (text) => `${Number(text) > 0 ? '+' : ''}${ppText(text)} p.p.`;

/** Valor do campo "Choque no CDI" para a variação do replay, no formato que a pessoa digitaria (vírgula decimal). */
export const replayShockField = (event) => String(event?.shock_pp ?? '').replace('.', ',');

/**
 * As quatro camadas do replay, nesta ordem e sem misturar: o que foi observado no passado, o que a pessoa declara ao
 * aplicar, o que o motor simula e o que foi realizado (nada). Sem evento válido, nenhuma linha.
 */
export function replayLayers(event) {
  if (!event?.ok) return [];
  const { start, end } = event;
  return [
    ['Evento observado (histórico)', `CDI de ${ratePercent(start.annual_di_pct)} em ${brDayText(start.date)} para ${ratePercent(end.annual_di_pct)} em ${brDayText(end.date)}: variação de ${signedPp(event.shock_pp)} no período. Cada taxa compõe as 21 datas publicadas até o dia e anualiza a 252 dias úteis, a mesma regra da linha de base. Fonte: ${event.source}, consultada agora; nada foi gravado.`],
    ['Cenário declarado', `Somar ${signedPp(event.shock_pp)} ao CDI observado hoje, na dívida registrada hoje. É uma hipótese sua, não uma previsão.`],
    ['Resultado simulado', 'Calculado pelo mesmo motor de impacto dos Cenários, na seção Resultado abaixo, depois que você aplicar.'],
    ['Resultado realizado', 'Nenhum. Um replay não gera pagamento, juro pago nem benefício, e não cria evento do monitor nem missão.']
  ];
}

/** Aviso no topo do resultado quando o choque calculado é o do replay aplicado. */
export function replayBanner(event) {
  if (!event?.ok) return null;
  return `Simulação a partir de um evento histórico: ${event.episode.title} (${brDayText(event.start.date)} a ${brDayText(event.end.date)}), aplicado à dívida registrada hoje. O choque de ${signedPp(event.shock_pp)} é declarado; o resultado abaixo é simulado e não foi realizado.`;
}
