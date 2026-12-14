// Relatório de inteligência econômica (ARA-31). Artefato estruturado, montado SOMENTE a partir do que o servidor
// já renderizou e validou (blocos das ferramentas, resposta validada pela guarda numérica, fontes e traço).
// Não chama modelo, não recalcula e não inventa: se uma seção não tem conteúdo, diz que não há.

export const REPORT_VERSION = 'economic-report-v1';
export const REPORT_KINDS = Object.freeze({
  executive: 'Relatório econômico-financeiro',
  cfo: 'Relatório para o CFO',
  debt: 'Relatório de endividamento',
  risk: 'Relatório de riscos',
  sensitivity: 'Relatório de sensibilidade macroeconômica'
});
const BASIS = { observed: 'observado', declared: 'declarado', computed: 'calculado', simulated: 'simulado', inferred: 'inferido pelo modelo' };
const TOOL_LABEL = {
  list_authorized_entities: 'Entidades autorizadas', get_company_context: 'Contexto da empresa', get_facilities: 'Facilities', get_di_exposures: 'Exposições ao CDI',
  get_debt_concentration: 'Concentração da dívida', get_covenants: 'Covenants', get_market_observation: 'Observação de mercado (Banco Central)', calculate_cdi_impact: 'Impacto de choque no CDI',
  compare_cdi_scenarios: 'Comparação de cenários de CDI', compare_refinancing_alternative: 'Comparação de refinanciamento com condições informadas', plan_investigation: 'Plano de investigação',
  list_material_events: 'Eventos materiais', list_economic_missions: 'Missões', prepare_mission_proposal: 'Preparação de missão', read_financial: 'Registros financeiros', contract_terms: 'Termos do contrato', contracts_expiring: 'Contratos a vencer'
};
const cell = (v) => String(v ?? '—').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const uniq = (list) => [...new Set(list.filter(Boolean))];

/**
 * @param {{kind?: keyof typeof REPORT_KINDS, entity: string, asOf: string, turns: {question: string, result: object}[], generatedOn?: string}} input
 * @returns {{version: string, title: string, kind: string, entity: string, as_of: string, sections: object[], markdown: string}}
 */
export function buildEconomicReport({ kind = 'executive', entity, asOf, turns, generatedOn = null }) {
  const usable = (turns || []).filter((t) => t?.result && typeof t.question === 'string');
  const title = REPORT_KINDS[kind] ?? REPORT_KINDS.executive;
  const answers = usable.map((t) => t.result.answer).filter(Boolean);
  const blocks = usable.flatMap((t) => t.result.blocks || []);
  const sources = [...new Map(usable.flatMap((t) => t.result.sources || []).map((s) => [s.source_id, s])).values()];
  const traces = usable.flatMap((t) => t.result.trace || []);
  const sections = [];
  const add = (heading, body) => sections.push({ heading, ...body });

  add('Objetivo', { text: usable.length ? usable.map((t) => t.question.trim()).join(' → ') : 'Nenhuma análise foi realizada nesta conversa.' });
  add('Escopo e data de corte', { text: `Entidade: ${entity}. Posição em ${asOf}. Valores calculados pelos motores do Arandu com os registros e as premissas declaradas até essa data.` });
  add('Resumo executivo', answers.length ? { list: answers.map((a) => a.summary) } : { text: 'Sem resposta textual validada. Consulte os indicadores e as tabelas abaixo, que vêm diretamente dos motores.' });
  const metrics = blocks.filter((b) => b.type === 'metrics');
  add('Indicadores', metrics.length ? { metrics: metrics.map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, items: b.items })) } : { text: 'Nenhum indicador foi calculado.' });
  const findings = answers.flatMap((a) => a.findings || []);
  add('Achados', findings.length ? { findings: findings.map((f) => ({ text: f.text, bases: (f.bases || []).map((b) => BASIS[b] ?? b), sources: (f.source_ids || []).map((id) => sources.find((s) => s.source_id === id)?.label).filter(Boolean) })) } : { text: 'Nenhum achado com fonte foi registrado.' });
  const tables = blocks.filter((b) => b.type === 'table');
  add('Análise quantitativa', tables.length ? { tables: tables.map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, columns: b.columns, rows: b.rows })) } : { text: 'Nenhuma tabela foi produzida.' });
  const charts = blocks.filter((b) => b.type === 'chart');
  add('Cenários e séries', charts.length ? { charts: charts.map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, series: (b.series || []).map((s) => ({ label: s.label, points: s.points })), note: b.note ?? null })) } : { text: 'Nenhuma série foi produzida.' });
  add('Premissas', { list: uniq(answers.flatMap((a) => a.assumptions || [])).length ? uniq(answers.flatMap((a) => a.assumptions || [])) : ['Nenhuma premissa adicional registrada. Cenários são hipóteses declaradas, não previsões.'] });
  const tools = uniq(traces.filter((t) => ['ok', 'cached'].includes(t.status)).map((t) => TOOL_LABEL[t.tool] ?? 'Consulta'));
  add('Metodologia', { list: [...(tools.length ? [`Consultas executadas: ${tools.join('; ')}.`] : ['Nenhuma ferramenta foi executada.']), 'Valores monetários e taxas são calculados de forma determinística; o texto interpretativo é gerado por modelo e passou por verificação numérica.', 'Estimativas sob premissas declaradas não são valores contratuais nem previsão do Arandu.'] });
  add('Fontes', sources.length ? { list: sources.map((s) => `${s.label} (${BASIS[s.basis] ?? s.basis})`) } : { text: 'Nenhuma fonte registrada.' });
  const gaps = uniq([...answers.flatMap((a) => a.coverage_gaps || []), ...usable.filter((t) => t.result.state === 'degraded').map((t) => t.result.notice), ...traces.filter((t) => ['no_coverage', 'error', 'refused'].includes(t.status)).map((t) => `${TOOL_LABEL[t.tool] ?? 'Consulta'}: sem cobertura ou indisponível`)]);
  add('Limitações', { list: gaps.length ? gaps : ['Nenhuma limitação adicional registrada além das premissas acima.'] });
  const next = uniq(answers.flatMap((a) => a.follow_ups || []));
  add('Alternativas de investigação', next.length ? { list: next } : { text: 'Nenhuma sugestão registrada.' });
  const actions = usable.flatMap((t) => t.result.prepared_actions || []);
  if (actions.length) add('Missões preparadas', { list: actions.map((a) => `${a.summary} (aguarda revisão e aprovação humanas)`) });

  const markdown = renderMarkdown({ title, entity, asOf, sections, generatedOn });
  return { version: REPORT_VERSION, title, kind, entity, as_of: asOf, sections, markdown };
}

function renderMarkdown({ title, entity, asOf, sections, generatedOn }) {
  const out = [`# ${title}`, '', `**Entidade:** ${entity}  `, `**Data de corte:** ${asOf}  `, ...(generatedOn ? [`**Gerado em:** ${generatedOn}  `] : []), '', '_Análise de apoio à decisão. Estimativas sob premissas declaradas; a decisão é humana._', ''];
  for (const s of sections) {
    out.push(`## ${s.heading}`, '');
    if (s.text) out.push(s.text, '');
    if (s.list) out.push(...s.list.map((i) => `- ${i}`), '');
    for (const m of s.metrics || []) out.push(`**${m.title}**${m.basis ? ` (${m.basis})` : ''}`, '', ...(m.items || []).map((i) => `- ${i.label}: ${i.value}${i.hint ? ` — ${i.hint}` : ''}`), '');
    for (const f of s.findings || []) out.push(`- ${f.text} _[${f.bases.join(', ') || 'inferido pelo modelo'}${f.sources.length ? `; fontes: ${f.sources.join(', ')}` : ''}]_`);
    if (s.findings) out.push('');
    for (const t of s.tables || []) {
      const cols = t.columns || [];
      out.push(`**${t.title}**${t.basis ? ` (${t.basis})` : ''}`, '', `| ${cols.map((c) => cell(c.label)).join(' | ')} |`, `| ${cols.map((c) => (c.align === 'end' ? '---:' : '---')).join(' | ')} |`, ...(t.rows || []).map((r) => `| ${cols.map((c) => cell(r[c.key])).join(' | ')} |`), '');
    }
    for (const c of s.charts || []) {
      const xs = (c.series[0]?.points || []).map((p) => p.x);
      out.push(`**${c.title}**${c.basis ? ` (${c.basis})` : ''}`, '', `| Período | ${c.series.map((x) => cell(x.label)).join(' | ')} |`, `| --- | ${c.series.map(() => '---:').join(' | ')} |`,
        ...xs.map((x, i) => `| ${cell(x)} | ${c.series.map((x2) => cell(Number(x2.points[i]?.y ?? NaN).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))).join(' | ')} |`), ...(c.note ? ['', `_${c.note}_`] : []), '');
    }
  }
  return `${out.join('\n').trim()}\n`;
}
