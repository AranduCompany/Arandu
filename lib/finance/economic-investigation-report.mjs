// Relatório executivo do CFO a partir de uma investigação CONSOLIDADA (ARA-31, frente D).
// Usa só as etapas persistidas e atestadas pelo servidor (blocos, lacunas, fontes, hash). Não chama modelo,
// não recalcula e não inventa: etapa sem cobertura vira limitação, nunca zero.
import { BRIEFING_THEMES, buildEconomicReport, TOOL_LABEL } from './economic-report.mjs';
import { sufficiencyText } from './economic-investigation-copy.mjs';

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
      answer: s.coverage_gaps?.length ? { coverage_gaps: s.coverage_gaps.map((g) => `${TOOL_LABEL[s.tool] ?? 'Consulta'}: ${g}`) } : null,
      prepared_actions: s.result?.prepared_action ? [s.result.prepared_action] : []
    }
  }));
  const c = investigation.consolidation ?? {};
  const superseded = ordered.length - current.length;
  const preface = [{ heading: 'Estado da investigação e da decisão', body: { list: [
    `Investigação: ${STATE_TEXT[investigation.state]}; versão das premissas ${investigation.premises_version}.`,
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

/**
 * Briefing de decisão econômica (ARA-51): a mesma leitura executiva da investigação consolidada (só etapas atestadas
 * da versão vigente), nas dez seções da decisão. `missions` vem SOMENTE de uma leitura autorizada (RLS do usuário);
 * null significa não consultado e o briefing diz isso, sem supor que não há decisão pendente.
 */
export function buildDecisionBriefing({ investigation, steps, label, generatedOn = null, next = null, missions = null }) {
  const pending = Array.isArray(missions) ? missions.filter((m) => MISSION_STATE_TEXT[m.state]) : null;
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
    appendix: [{ heading: 'Suficiência', body: { list: sufficiency } }, { heading: 'Decisões pendentes', body: decisions }]
  } });
}
