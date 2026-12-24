// Relatório executivo do CFO a partir de uma investigação CONSOLIDADA (ARA-31, frente D).
// Usa só as etapas persistidas e atestadas pelo servidor (blocos, lacunas, fontes, hash). Não chama modelo,
// não recalcula e não inventa: etapa sem cobertura vira limitação, nunca zero.
import { BRIEFING_THEMES, buildEconomicReport } from './economic-report.mjs';
import { TOOL_LABEL } from './tool-labels.mjs';
import { gapText, sufficiencyText, originLines } from './economic-investigation-copy.mjs';
import { brl, ratePercent, coveragePercent } from './economic-impact-copy.mjs';

const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v));
const argsText = (args) => { const e = Object.entries(args ?? {}); return e.length ? e.map(([k, v]) => `${k} = ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('; ') : 'padrão'; };
const STATE_TEXT = { open: 'Aberta', paused: 'Interrompida', consolidated: 'Consolidada', cancelled: 'Cancelada' };
const premiseLines = (premises) => Object.entries(premises ?? {})
  .filter(([, v]) => v !== null && v !== undefined && v !== '')
  .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)} (declarado)`);

export function buildInvestigationReport({ investigation, steps, label, generatedOn = null, next = null, layout = null }) {
  if (investigation?.state !== 'consolidated') throw new Error('Só investigações consolidadas geram o relatório executivo.');
  const ordered = [...(steps ?? [])].sort((a, b) => a.seq - b.seq);
  const current = ordered.filter((s) => s.premises_version === investigation.premises_version);
  // Leitura executiva: só a ÚLTIMA execução de cada análise (ferramenta + parâmetros) da versão vigente; as anteriores vão
  // para o histórico, sem somar nem repetir valores. Parâmetros diferentes são análises diferentes (ex.: dois cenários).
  const key = (s) => `${s.tool}|${canonical(s.args ?? {})}`;
  const latest = new Map();
  for (const s of current) latest.set(key(s), s);
  const reading = current.filter((s) => latest.get(key(s)) === s);
  const repeated = current.filter((s) => latest.get(key(s)) !== s);
  // Mesma ferramenta com parâmetros diferentes: cada análise sai identificada, nunca misturada sob o mesmo título.
  const several = new Set(reading.map((s) => s.tool).filter((t, i, all) => all.indexOf(t) !== i));
  const turns = reading.map((s) => ({
    question: TOOL_LABEL[s.tool] ?? 'Consulta',
    result: {
      blocks: s.status === 'ok' ? (s.result?.blocks ?? []).map((b) => ({ ...b, tool: b.tool ?? s.tool, title: several.has(s.tool) ? `${b.title} (etapa ${s.seq}; parâmetros: ${argsText(s.args)})` : b.title })) : [],
      sources: s.sources ?? [],
      trace: [{ tool: s.tool, status: s.status }],
      answer: s.coverage_gaps?.length ? { coverage_gaps: s.coverage_gaps.map((g) => `${TOOL_LABEL[s.tool] ?? 'Consulta'}: ${gapText(g)}`) } : null,
      prepared_actions: s.result?.prepared_action ? [s.result.prepared_action] : []
    }
  }));
  const c = investigation.consolidation ?? {};
  const superseded = ordered.length - current.length;
  const preface = [{ heading: 'Estado da investigação e da decisão', body: { list: [
    `Investigação: ${STATE_TEXT[investigation.state]}; versão das premissas ${investigation.premises_version}.`,
    ...originLines(investigation),
    `${c.ok ?? 0} de ${c.steps ?? current.length} etapas com resultado; digest dos resultados ${c.results_digest ?? 'não registrado'}.`,
    ...(next?.planned ? [sufficiencyText(next)] : ['Sem plano de investigação registrado: a suficiência para o objetivo não foi avaliada.']),
    ...(repeated.length ? [`${repeated.length} execuç${repeated.length > 1 ? 'ões anteriores' : 'ão anterior'} da mesma análise ficaram só no histórico; a leitura usa a mais recente.`] : []),
    ...(superseded ? [`${superseded} etapas de versões anteriores das premissas ficaram fora deste relatório.`] : []),
    'Consolidar a investigação não aprova missão nem operação. Qualquer ação material exige revisão e aprovação humanas.'
  ] } }];
  if (repeated.length) preface.push({ heading: 'Histórico de execuções substituídas', body: { list: repeated.map((s) => {
    const last = latest.get(key(s));
    const same = s.result_hash && last.result_hash && s.result_hash === last.result_hash;
    return `Etapa ${s.seq} (${TOOL_LABEL[s.tool] ?? 'Consulta'}): substituída pela etapa ${last.seq}; ${same ? 'mesmo resultado' : s.result_hash && last.result_hash ? 'resultado diferente, valores fora da leitura executiva' : 'comparação de resultado indisponível'}.`;
  }) } });
  return buildEconomicReport({ kind: 'cfo', entity: label, asOf: investigation.as_of, turns, generatedOn, preface,
    premises: premiseLines(investigation.premises), objective: investigation.title, ...(layout ?? {}) });
}

const MISSION_STATE_TEXT = { proposed: 'aguarda decisão humana', approved: 'aprovada, aguarda execução', blocked: 'bloqueada' };

const signedBrl = (text) => (typeof text === 'string' && /^\d/.test(text) && Number(text) !== 0 ? `+${brl(text)}` : brl(text));
const shockText = (pp) => `${Number(pp) > 0 ? '+' : ''}${Number(pp).toLocaleString('pt-BR', { maximumFractionDigits: 4 })} p.p.`;
const dayText = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : 'data não registrada');

/**
 * Evidência estruturada dos cenários de CDI (contrato `result.data.evidence`, versão 1, ARA-31): só da etapa
 * atestada `compare_cdi_scenarios` da versão vigente das premissas, a última execução de cada conjunto de cenários.
 * Nada é recalculado: o incremento só aparece quando o servidor marcou a alternativa como comparável. É simulação,
 * não mudança observada. Sem etapa, devolve null; etapa anterior ao contrato é dita como tal, sem valor equivalente.
 */
export function cdiScenarioEvidenceLines({ investigation, steps, next = null }) {
  const planned = next?.steps?.find((s) => s.tool === 'compare_cdi_scenarios');
  const declaresHypothesis = planned?.hypothesis_pending || planned?.args?.scenarios;
  const latest = new Map();
  for (const s of [...(steps ?? [])].sort((a, b) => a.seq - b.seq)) {
    if (s.tool === 'compare_cdi_scenarios' && s.status === 'ok' && s.premises_version === investigation.premises_version) latest.set(canonical(s.args ?? {}), s);
  }
  if (!latest.size) return null;
  const lines = [];
  for (const s of latest.values()) {
    const evidence = s.result?.data?.evidence;
    if (declaresHypothesis && (next.plan_stale || s.seq !== planned.latest_seq)) {
      lines.push(`Etapa ${s.seq}: simulação registrada separadamente da hipótese do plano vigente.`);
    }
    const where = `Etapa ${s.seq} (resultado atestado ${String(s.result_hash ?? 'sem hash').slice(0, 12)}; premissas, versão ${s.premises_version})`;
    if (evidence?.version !== 1 || evidence.basis !== 'simulated' || !evidence.reference) {
      lines.push(`${where}: gravada sem a evidência estruturada dos cenários; execute a etapa de novo para obter a comparação verificável.`);
      continue;
    }
    const ref = evidence.reference;
    const ctx = ref.context;
    lines.push(ctx
      ? `${where}: simulação, não mudança observada. Referência "${ref.label}" (choque ${shockText(ref.shock_pp)}): CDI observado ${ratePercent(ctx.baseline?.annual_di_pct)} na janela de ${ctx.baseline?.window_business_days ?? '—'} dias úteis de ${dayText(ctx.baseline?.window_from)} a ${dayText(ctx.baseline?.window_to)}; parcelas de referência ${brl(ctx.baseline_installments)} em ${ctx.horizon_months} meses, até ${dayText(ctx.last_period_end)}; ${ctx.operations?.length ?? 0} operaç${ctx.operations?.length === 1 ? 'ão' : 'ões'} elegíve${ctx.operations?.length === 1 ? 'l' : 'is'}, cobrindo ${coveragePercent(ctx.coverage?.ratio_bps)} do saldo registrado em CDI.`
      : `${where}: simulação sem contexto de projeção na referência "${ref.label}"; nenhuma alternativa tem incremento comparável.`);
    for (const alt of evidence.alternatives ?? []) {
      const level = alt.annual_di_pct ? `, CDI ${ratePercent(alt.annual_di_pct)}` : '';
      lines.push(alt.comparable === true && typeof alt.incremental_installments_brl === 'string'
        ? `Cenário "${alt.label}" (choque ${shockText(alt.shock_pp)}${level}): ${signedBrl(alt.incremental_installments_brl)} nas parcelas frente à referência, com a mesma linha de base, cobertura, horizonte e operações. Simulado.`
        : `Cenário "${alt.label}" (choque ${shockText(alt.shock_pp)}${level}): sem incremento, porque o contexto de projeção é diferente da referência ou está ausente.`);
    }
  }
  lines.push('O incremento se limita às operações elegíveis descritas; não é o impacto total da carteira nem previsão do CDI.');
  return lines;
}

const NATURE_TEXT = { declared_principal: 'principal declarado', observed_fee: 'tarifas e encargos observados', stock: 'saldo registrado (estoque)' };
const CLASSIFICATION_TEXT = {
  confirmed_same_declared_principal: 'Mesmo conjunto de parcelas de principal no corte e horizonte selecionados.',
  same_cutoff_revision_possible: 'Mesma data de corte: a diferença pode refletir revisão de registros, sem que isso esteja comprovado.',
  registered_difference: 'Datas de corte diferentes: diferença entre registros de cada corte.'
};

/**
 * Comparação autorizada (contrato `evidence_version: 1`, ARA-31): recalculada no servidor a partir das duas etapas
 * atestadas. Aqui só é escrita. Sem a versão do contrato, nenhum valor entra; não comparável traz os motivos.
 */
export function comparisonLines(comparison) {
  if (!comparison) return null;
  if (comparison.evidence_version !== 1 || !Array.isArray(comparison.evidence) || comparison.evidence.length !== 2) {
    return ['Comparação sem evidência versionada: nenhum valor foi incluído.'];
  }
  const side = (e, role) => `${role}: "${e.title}", corte em ${dayText(e.as_of)}, etapa ${e.seq} (resultado atestado ${String(e.result_hash ?? 'sem hash').slice(0, 12)}; premissas, versão ${e.premises_version})`;
  const lines = [`${comparison.label ?? 'Análise'}. ${side(comparison.evidence[0], 'Referência (esta investigação)')}. ${side(comparison.evidence[1], 'Comparada')}.`];
  if (comparison.comparable !== true) {
    lines.push(`Não comparável: ${(comparison.reasons ?? []).join(' ') || 'motivo não registrado.'} Nenhuma diferença foi calculada.`);
    return lines;
  }
  for (const m of comparison.metrics ?? []) {
    const money = (v) => (m.currency === 'BRL' ? brl(v) : `${m.currency} ${v}`);
    const diff = typeof m.difference === 'string' && /^\d/.test(m.difference) && Number(m.difference) !== 0 ? `+${money(m.difference)}` : money(m.difference);
    lines.push(`${m.label} (${m.currency}; ${NATURE_TEXT[m.nature] ?? 'natureza registrada'}): referência ${money(m.reference)}; comparada ${money(m.compared)}; diferença registrada ${diff}.`);
  }
  if (CLASSIFICATION_TEXT[comparison.classification]) lines.push(CLASSIFICATION_TEXT[comparison.classification]);
  if (comparison.source_changed) lines.push('As fontes registradas mudaram entre as duas etapas.');
  lines.push(comparison.note ?? 'Diferença entre registros, sem atribuição de causa.');
  return lines;
}

/**
 * Briefing de decisão econômica (ARA-51): a mesma leitura executiva da investigação consolidada (só etapas atestadas
 * da versão vigente), nas dez seções da decisão. `missions` vem SOMENTE de uma leitura autorizada (RLS do usuário);
 * null significa não consultado e o briefing diz isso, sem supor que não há decisão pendente.
 */
export function buildDecisionBriefing({ investigation, steps, label, generatedOn = null, next = null, missions = null, comparison = null }) {
  const pending = Array.isArray(missions) ? missions.filter((m) => MISSION_STATE_TEXT[m.state]) : null;
  const cdi = cdiScenarioEvidenceLines({ investigation, steps, next });
  const compared = comparisonLines(comparison);
  const sufficiency = next?.planned ? [sufficiencyText(next)] : ['Sem plano de investigação registrado: a suficiência para o objetivo não foi avaliada.'];
  // Vínculo só pela proveniência persistida (linked === true). As demais são decisões da entidade, não desta
  // investigação; as desta investigação vêm primeiro. A seção mantém o mesmo nome no briefing, no Markdown e no CSV.
  const line = (m) => `${m.linked === true ? 'Desta investigação' : 'Da entidade, outra origem'} — ${typeof m.objective === 'string' && m.objective ? m.objective : 'Missão'}: ${MISSION_STATE_TEXT[m.state]}.`;
  const ordered = pending ? [...pending.filter((m) => m.linked === true), ...pending.filter((m) => m.linked !== true)] : null;
  const decisions = ordered === null
    ? { text: 'Missões não consultadas para este briefing; decisões pendentes não foram verificadas.' }
    : ordered.length
      ? { list: ordered.map(line) }
      : { text: 'Nenhuma missão aguardando decisão ou execução na leitura autorizada.' };
  return buildInvestigationReport({ investigation, steps, label, generatedOn, next, layout: {
    kind: 'briefing', themes: BRIEFING_THEMES, allThemes: true,
    appendix: [{ heading: 'Suficiência', body: { list: sufficiency } },
      ...(cdi ? [{ heading: 'Cenários de CDI — evidência estruturada (simulação)', body: { list: cdi } }] : []),
      ...(compared ? [{ heading: 'Comparação entre investigações', body: { list: compared } }] : []),
      { heading: 'Decisões pendentes', body: decisions }]
  } });
}
