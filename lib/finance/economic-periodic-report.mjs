// Relatório executivo periódico (ARA-31): mudanças do período, posição, compromissos, cenários guardados, decisões e
// resultados. Montado só com o que os motores e os registros devolveram; nenhum modelo participa e nada é recalculado.
// Leitura que falhou vira limitação escrita, nunca zero nem "nenhum".
import { buildEconomicReport, TOOL_LABEL } from './economic-report.mjs';
import { materialEventSummary } from './material-event-summary.mjs';
import { missionResultSummary } from './economic-mission-copy.mjs';
import { operationGapText, operationReason } from './economic-operations-queue.mjs';
import { displayPeriod } from './display-period.mjs';
import { brl } from './economic-impact-copy.mjs';

export const PERIOD_DAYS = Object.freeze([30, 90, 180, 365]);
/** Ferramentas sem hipótese: posição e registros. Cenário entra só se alguém o guardou em uma investigação. */
export const REPORT_READS = Object.freeze(['get_company_context', 'get_capital_structure', 'get_debt_concentration', 'get_di_exposures', 'get_ipca_exposures', 'get_fx_exposures',
  'get_debt_service_profile', 'get_liquidity_commitments', 'get_covenants', 'get_financial_performance', 'get_payment_divergences']);
export const REPORT_THEMES = Object.freeze([
  ['Situação da dívida', ['get_company_context', 'get_capital_structure', 'get_debt_concentration']],
  ['Exposições', ['get_di_exposures', 'get_ipca_exposures', 'get_fx_exposures']],
  ['Calendário de compromissos', ['get_debt_service_profile', 'get_liquidity_commitments']],
  ['Covenants', ['get_covenants']],
  ['Custos e pagamentos', ['get_financial_performance', 'get_payment_divergences']]
]);

const day = (iso) => String(displayPeriod(String(iso ?? '').slice(0, 10)));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pct = (v) => `${v.replace(/(\.\d{2})\d*$/, '$1').replace('.', ',')}%`;

function eventLine(event) {
  const s = materialEventSummary(event.metadata);
  const parts = [`${day(event.happened_at)}: mudança material do CDI`];
  if (s?.rate) parts.push(`de ${pct(s.rate.before)} para ${pct(s.rate.after)} ao ano`);
  const top = s?.exposures?.[0];
  if (top) parts.push(`maior efeito em ${top.name}: ${top.delta.startsWith('-') ? '−' : '+'}${brl(top.delta.replace('-', ''))} nas parcelas${top.horizon_months ? ` em ${top.horizon_months} meses` : ''}`);
  if (s?.not_calculated) parts.push(`${plural(s.not_calculated, 'operação ficou', 'operações ficaram')} fora do cálculo`);
  return `${parts.join('; ')}.`;
}

/**
 * @param {{ label:string, from:string, asOf:string, generatedOn?:string|null, readings:{tool:string,result:object|null}[],
 *   events:object[]|null, eventsTruncated?:boolean, queue:object|null, results:object[]|null, resultsTruncated?:boolean,
 *   scenarios:object[]|null, scenariosTruncated?:boolean, monitorOn:boolean|null }} input  null = não consultado
 */
export function buildPeriodicReport({ label, from, asOf, generatedOn = null, readings, events, eventsTruncated = false, queue, results, resultsTruncated = false, scenarios, scenariosTruncated = false, monitorOn }) {
  const failed = readings.filter((r) => !r.result || r.result.error);
  const turns = readings.filter((r) => r.result && !r.result.error).map(({ tool, result }) => ({
    question: TOOL_LABEL[tool] ?? 'Consulta',
    result: { blocks: (result.blocks ?? []).map((b) => ({ ...b, tool })), sources: result.sources ?? [], trace: [{ tool, status: 'ok' }],
      answer: result.coverage_gaps?.length ? { coverage_gaps: result.coverage_gaps.map((g) => `${TOOL_LABEL[tool] ?? 'Consulta'}: ${g}`) } : null }
  }));
  const decide = queue?.groups?.decide ?? null;
  const act = queue ? [...queue.groups.act_now, ...queue.groups.reevaluate] : null;
  const count = (list, one, many, truncated = false) => (list === null ? 'não consultado' : `${truncated ? 'pelo menos ' : ''}${plural(list.length, one, many)}`);

  const summary = { heading: 'Resumo do período', body: { list: [
    `Período: ${day(from)} a ${day(asOf)}.`,
    `Mudanças materiais do CDI: ${count(events, 'evento', 'eventos', eventsTruncated)}.${monitorOn === false ? ' O monitor está pausado; mudanças podem não ter sido registradas.' : monitorOn === null ? ' A situação do monitor não foi consultada.' : ''}`,
    `Decisões pendentes hoje: ${count(decide, 'missão', 'missões', Boolean(queue?.gaps?.includes('open_truncated')))}.`,
    `Outras ações pendentes hoje: ${count(act, 'missão', 'missões', Boolean(queue?.gaps?.includes('open_truncated')))}.`,
    `Missões concluídas no período: ${count(results, 'missão', 'missões', resultsTruncated)}.`
  ] } };
  const changed = { heading: 'O que mudou no período', body: events === null ? { text: 'Os eventos do período não puderam ser lidos.' }
    : events.length ? { list: events.map(eventLine) } : { text: 'Nenhuma mudança material registrada no período. Isso vale só para o que o monitor acompanha.' } };

  const blocks = (scenarios ?? []).flatMap((s) => (s.blocks ?? []).filter((b) => b.type === 'table').map((b) => ({ title: `${b.title}. Investigação "${s.title}", corte em ${day(s.as_of)}, etapa ${s.seq}`, basis: 'simulado', columns: b.columns, rows: b.rows })));
  const saved = { heading: 'Cenários guardados no período', body: scenarios === null ? { text: 'Os cenários guardados não puderam ser lidos.' }
    : blocks.length ? { list: ['Cada cenário vale para o corte e as hipóteses da sua investigação. Não foi recalculado para este relatório.'], tables: blocks } : { text: 'Nenhum cenário com tabela foi guardado no período.' } };
  const decisions = { heading: 'Decisões pendentes', body: decide === null ? { text: 'As missões não puderam ser lidas; decisões pendentes não foram verificadas.' }
    : decide.length || act.length ? { list: [...decide, ...act].map((m) => `${operationReason(m.reason).label}: ${m.objective || 'Missão sem objetivo registrado'}. ${operationReason(m.reason).text}`) }
      : { text: 'Nenhuma missão aguarda decisão, execução ou reavaliação.' } };
  const outcomes = { heading: 'Missões concluídas e resultados', body: results === null ? { text: 'As missões concluídas não puderam ser lidas.' }
    : results.length ? { list: results.map((m) => `${day(m.closed_at)}: ${m.objective || 'Missão'}. ${missionResultSummary(m)}`) } : { text: 'Nenhuma missão concluída no período.' } };

  const gaps = [
    ...failed.map((r) => `${TOOL_LABEL[r.tool] ?? 'Consulta'}: ${r.result?.error ? 'sem dado suficiente para calcular' : 'não foi possível ler agora'}.`),
    ...(queue?.gaps ?? []).map(operationGapText),
    ...(eventsTruncated ? ['Só os eventos mais recentes do período aparecem.'] : []),
    ...(resultsTruncated ? ['Só as missões concluídas mais recentes do período aparecem.'] : []),
    ...(scenariosTruncated ? ['Só os cenários guardados mais recentes do período aparecem.'] : []),
    'Decisões, ações pendentes e resultados refletem o momento da geração, não a data de corte.'
  ];
  turns.push({ question: 'Registros de missões e eventos', result: { blocks: [], sources: [], trace: [], answer: { coverage_gaps: gaps } } });
  return buildEconomicReport({ kind: 'periodic', entity: label, asOf: day(asOf), generatedOn, turns, deterministic: true, allThemes: true, themes: REPORT_THEMES,
    objective: 'Mostrar o que mudou, a posição atual, o que está pendente e o que ainda falta saber.', preface: [summary, changed], premises: [], appendix: [saved, decisions, outcomes] });
}
