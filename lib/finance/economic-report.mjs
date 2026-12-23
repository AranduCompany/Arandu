// Relatório de inteligência econômica (ARA-31). Artefato estruturado, montado SOMENTE a partir do que o servidor
// já renderizou e validou (blocos das ferramentas, resposta validada pela guarda numérica, fontes e traço).
// Não chama modelo, não recalcula e não inventa: se uma seção não tem conteúdo, diz que não há.

export const REPORT_VERSION = 'economic-report-v1';
export const REPORT_CSV_COLUMNS = Object.freeze(['secao', 'tipo', 'titulo', 'natureza', 'linha', 'coluna', 'valor']);
export const REPORT_KINDS = Object.freeze({
  executive: 'Relatório econômico-financeiro',
  cfo: 'Relatório para o CFO',
  debt: 'Relatório de endividamento',
  risk: 'Relatório de riscos',
  sensitivity: 'Relatório de sensibilidade macroeconômica',
  briefing: 'Briefing de decisão econômica',
  periodic: 'Relatório executivo periódico'
});
const BASIS = { observed: 'observado', declared: 'declarado', computed: 'calculado', simulated: 'simulado', inferred: 'inferido pelo modelo' };
export const TOOL_LABEL = {
  list_authorized_entities: 'Entidades autorizadas', get_company_context: 'Contexto da empresa', get_facilities: 'Operações de dívida', get_di_exposures: 'Exposições ao CDI',
  get_debt_concentration: 'Concentração da dívida', get_covenants: 'Covenants', get_market_observation: 'Observação de mercado (Banco Central)', calculate_cdi_impact: 'Impacto de choque no CDI',
  compare_cdi_scenarios: 'Comparação de cenários de CDI', compare_refinancing_alternative: 'Comparação de refinanciamento com condições informadas', compare_debt_alternatives: 'Alternativas de estrutura da operação', plan_investigation: 'Plano de investigação',
  list_material_events: 'Eventos materiais', list_economic_missions: 'Missões', prepare_mission_proposal: 'Preparação de missão', read_financial: 'Registros financeiros', contract_terms: 'Termos do contrato', contracts_expiring: 'Contratos a vencer',
  get_ipca_exposures: 'Exposições ao IPCA', compare_ipca_scenarios: 'Comparação de cenários de IPCA', compare_multifactor_scenarios: 'Cenários combinados de CDI e IPCA',
  get_debt_service_profile: 'Principal declarado a vencer', project_liquidity_position: 'Calendário de liquidez', get_financial_costs: 'Custos financeiros observados', get_realized_payments: 'Pagamentos realizados', get_financial_performance: 'Desempenho do custo pago', get_payment_divergences: 'Divergências de pagamento', get_liquidity_commitments: 'Compromissos futuros', compare_covenant_ebitda: 'Covenant sob choque de EBITDA', compare_composite_scenarios: 'Quadro composto de cenários', get_projected_debt_service: 'Serviço projetado da dívida', get_capital_structure: 'Estrutura de capital', get_fx_exposures: 'Exposição cambial', compare_fx_scenarios: 'Cenários de câmbio'
};
/**
 * Texto de motor que cita outra ferramenta pelo código sai com o nome de tela. A troca é só na apresentação: o texto
 * original faz parte do hash das etapas guardadas e não pode mudar na origem.
 */
export const readableText = (text) => (typeof text === 'string' ? text.replace(/\b(?:get|compare|calculate|list|plan|prepare|read)_[a-z_]+\b/g, (code) => (Object.hasOwn(TOOL_LABEL, code) ? `"${TOOL_LABEL[code]}"` : 'outra consulta')) : text);
const THEMES = Object.freeze([
  ['Situação da dívida', ['get_company_context', 'get_facilities', 'get_debt_concentration', 'get_capital_structure', 'get_debt_service_profile']],
  ['Custos realizados', ['get_financial_costs', 'get_realized_payments', 'get_financial_performance', 'get_payment_divergences']],
  ['Serviço futuro e liquidez', ['get_projected_debt_service', 'get_liquidity_commitments', 'project_liquidity_position']],
  ['Exposições e covenants', ['get_di_exposures', 'get_ipca_exposures', 'get_fx_exposures', 'get_covenants']],
  ['Cenários e alternativas', ['calculate_cdi_impact', 'compare_cdi_scenarios', 'compare_ipca_scenarios', 'compare_multifactor_scenarios', 'compare_fx_scenarios', 'compare_covenant_ebitda', 'compare_composite_scenarios', 'compare_refinancing_alternative', 'compare_debt_alternatives']]
]);
// Briefing de decisão (ARA-51): mesma montagem, seções na ordem da decisão executiva e sempre presentes. Seção sem
// resultado atestado diz que não há; nada é preenchido por modelo.
export const BRIEFING_THEMES = Object.freeze([
  ['Situação econômica da empresa', ['get_company_context', 'get_facilities', 'get_debt_concentration', 'get_capital_structure']],
  ['Exposições', ['get_di_exposures', 'get_ipca_exposures', 'get_fx_exposures']],
  ['Custos observados', ['get_financial_costs', 'get_realized_payments', 'get_financial_performance', 'get_payment_divergences']],
  ['Compromissos', ['get_debt_service_profile', 'get_projected_debt_service', 'get_liquidity_commitments', 'project_liquidity_position', 'get_covenants']],
  ['Cenários', ['compare_cdi_scenarios', 'compare_ipca_scenarios', 'compare_multifactor_scenarios', 'compare_fx_scenarios', 'compare_composite_scenarios']],
  ['Impactos', ['calculate_cdi_impact', 'compare_covenant_ebitda']],
  ['Alternativas', ['compare_refinancing_alternative', 'compare_debt_alternatives']]
]);
const cell = (v) => String(v ?? '—').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const uniq = (list) => [...new Set(list.filter(Boolean))];

/**
 * @param {{kind?: keyof typeof REPORT_KINDS, entity: string, asOf: string, turns: {question: string, result: object}[], generatedOn?: string}} input
 * @returns {{version: string, title: string, kind: string, entity: string, as_of: string, sections: object[], markdown: string}}
 */
export function buildEconomicReport({ kind = 'executive', entity, asOf, turns, generatedOn = null, preface = [], premises = null, objective = null, themes = THEMES, allThemes = false, appendix = [], deterministic = false }) {
  const usable = (turns || []).filter((t) => t?.result && typeof t.question === 'string');
  const title = REPORT_KINDS[kind] ?? REPORT_KINDS.executive;
  const answers = usable.map((t) => t.result.answer).filter(Boolean);
  const blocks = usable.flatMap((t) => t.result.blocks || []);
  const sources = [...new Map(usable.flatMap((t) => t.result.sources || []).map((s) => [s.source_id, s])).values()];
  const traces = usable.flatMap((t) => t.result.trace || []);
  const sections = [];
  const add = (heading, body) => sections.push({ heading, ...body });

  add('Objetivo', { text: objective ?? (usable.length ? usable.map((t) => t.question.trim()).join(' → ') : 'Nenhuma análise foi realizada nesta conversa.') });
  add('Escopo e data de corte', { text: `Entidade: ${entity}. Posição em ${asOf}. Valores calculados pelos motores do Arandu com os registros e as premissas declaradas até essa data.` });
  for (const p of preface) add(p.heading, p.body);
  const summaries = answers.map((a) => a.summary).filter(Boolean);
  add('Resumo executivo', summaries.length ? { list: summaries } : { text: 'Sem resposta textual validada. Consulte os indicadores e as tabelas abaixo, que vêm diretamente dos motores.' });
  // Seções temáticas: os blocos de cada motor entram sob o tema da competência; o que não tem tema fica nas seções gerais abaixo.
  const themed = new Set();
  let anyThemed = false;
  for (const [heading, tools] of themes) {
    const own = blocks.filter((b) => tools.includes(b.tool));
    if (!own.length) { if (allThemes) add(heading, { text: deterministic ? 'Sem registro suficiente para esta seção. O motivo está em Limitações.' : 'Sem resultado atestado nesta investigação.' }); continue; }
    own.forEach((b) => themed.add(b));
    anyThemed = true;
    const list = uniq(own.filter((b) => b.type === 'callout').map((b) => readableText(b.text)));
    add(heading, { ...(list.length ? { list } : {}),
      metrics: own.filter((b) => b.type === 'metrics').map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, items: b.items })),
      tables: own.filter((b) => b.type === 'table').map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, columns: b.columns, rows: b.rows })),
      charts: own.filter((b) => b.type === 'chart').map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, series: (b.series || []).map((x) => ({ label: x.label, points: x.points })), note: b.note ?? null })) });
  }
  for (const p of appendix) add(p.heading, p.body);
  const general = blocks.filter((b) => !themed.has(b));
  const none = (what) => (anyThemed ? `Nenhum ${what} fora das seções temáticas acima.` : `Nenhum ${what} foi ${what === 'indicador' ? 'calculado' : 'produzido'}.`);
  const metrics = general.filter((b) => b.type === 'metrics');
  add('Indicadores', metrics.length ? { metrics: metrics.map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, items: b.items })) } : { text: none('indicador') });
  const findings = answers.flatMap((a) => a.findings || []);
  add('Achados', findings.length ? { findings: findings.map((f) => ({ text: f.text, bases: (f.bases || []).map((b) => BASIS[b] ?? b), sources: (f.source_ids || []).map((id) => sources.find((s) => s.source_id === id)?.label).filter(Boolean) })) } : { text: 'Nenhum achado com fonte foi registrado.' });
  const tables = general.filter((b) => b.type === 'table');
  add('Análise quantitativa', tables.length ? { tables: tables.map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, columns: b.columns, rows: b.rows })) } : { text: none('tabela') });
  const charts = general.filter((b) => b.type === 'chart');
  add('Cenários e séries', charts.length ? { charts: charts.map((b) => ({ title: b.title, basis: BASIS[b.basis] ?? null, series: (b.series || []).map((s) => ({ label: s.label, points: s.points })), note: b.note ?? null })) } : { text: 'Nenhuma série foi produzida.' });
  add('Premissas', premises ? { list: premises.length ? premises : ['Nenhuma premissa declarada.'] } : { list: uniq(answers.flatMap((a) => a.assumptions || [])).length ? uniq(answers.flatMap((a) => a.assumptions || [])) : ['Nenhuma premissa adicional registrada. Cenários são hipóteses declaradas, não previsões.'] });
  const tools = uniq(traces.filter((t) => ['ok', 'cached'].includes(t.status)).map((t) => TOOL_LABEL[t.tool] ?? 'Consulta'));
  add('Metodologia', { list: [...(tools.length ? [`Consultas executadas: ${tools.join('; ')}.`] : ['Nenhuma ferramenta foi executada.']), deterministic ? 'Valores e textos são montados de forma determinística a partir dos registros; nenhum modelo de IA participa.' : 'Valores monetários e taxas são calculados de forma determinística; o texto interpretativo é gerado por modelo e passou por verificação numérica.', 'Estimativas sob premissas declaradas não são valores contratuais nem previsão do Arandu.'] });
  add('Fontes', sources.length ? { list: sources.map((s) => `${s.label} (${BASIS[s.basis] ?? s.basis})${s.first_known_at ? `; capturas coletadas entre ${String(s.first_known_at).slice(0, 10)} e ${String(s.last_known_at).slice(0, 10)}; a data de divulgação pelo emissor não é comprovada` : ''}`) } : { text: 'Nenhuma fonte registrada.' });
  const gaps = uniq([...answers.flatMap((a) => a.coverage_gaps || []), ...usable.filter((t) => t.result.state === 'degraded').map((t) => t.result.notice), ...traces.filter((t) => ['no_coverage', 'error', 'refused'].includes(t.status)).map((t) => `${TOOL_LABEL[t.tool] ?? 'Consulta'}: sem cobertura ou indisponível`)]);
  add('Limitações', { list: gaps.length ? gaps : ['Nenhuma limitação adicional registrada além das premissas acima.'] });
  const next = uniq(answers.flatMap((a) => a.follow_ups || []));
  add('Alternativas de investigação', next.length ? { list: next } : { text: 'Nenhuma sugestão registrada.' });
  const actions = usable.flatMap((t) => t.result.prepared_actions || []);
  if (actions.length) add('Missões preparadas', { list: actions.map((a) => `${a.summary} (aguarda revisão e aprovação humanas)`) });

  // Relatório sem modelo: as seções gerais existem para a conversa com o agente; vazias, só ocupariam espaço.
  if (deterministic) for (const heading of ['Resumo executivo', 'Indicadores', 'Achados', 'Análise quantitativa', 'Cenários e séries', 'Premissas', 'Alternativas de investigação']) {
    const i = sections.findIndex((s) => s.heading === heading && !s.metrics && !s.tables && !s.charts && !s.findings && !(heading === 'Premissas' && premises?.length));
    if (i >= 0) sections.splice(i, 1);
  }

  const markdown = renderMarkdown({ title, entity, asOf, sections, generatedOn });
  const csv = renderCsv({ entity, asOf, sections });
  return { version: REPORT_VERSION, title, kind, entity, as_of: asOf, sections, markdown, csv };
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

// CSV "longo" (uma célula por linha): cabe em planilha sem perder a ordem das tabelas e das séries.
// Campos entre aspas (RFC 4180), CRLF, UTF-8. Células que a planilha interpretaria como fórmula
// (=, +, -, @, tab, CR) recebem apóstrofo, exceto números puros. Só reaproveita o que o relatório já validou.
const csvCell = (value) => {
  let text = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(?:[.,]\d+)?$/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};
function renderCsv({ entity, asOf, sections }) {
  const rows = [REPORT_CSV_COLUMNS];
  const push = (...cols) => rows.push(cols);
  for (const s of sections) {
    const h = s.heading;
    if (s.text) push(h, 'texto', '', '', '', '', s.text);
    (s.list || []).forEach((item, i) => push(h, 'item', '', '', i + 1, '', item));
    for (const m of s.metrics || []) for (const it of m.items || []) push(h, 'indicador', m.title, m.basis ?? '', it.label, 'valor', `${it.value}${it.hint ? ` (${it.hint})` : ''}`);
    (s.findings || []).forEach((f, i) => push(h, 'achado', '', (f.bases || []).join('; '), i + 1, 'texto', f.text));
    for (const t of s.tables || []) (t.rows || []).forEach((r, i) => { for (const c of t.columns || []) push(h, 'tabela', t.title, t.basis ?? '', i + 1, c.label, r[c.key]); });
    for (const c of s.charts || []) for (const series of c.series || []) (series.points || []).forEach((p) => push(h, 'serie', c.title, c.basis ?? '', p.x, series.label, p.y));
  }
  rows.splice(1, 0, ['cabecalho', 'meta', 'entidade', '', '', '', entity], ['cabecalho', 'meta', 'data_de_corte', '', '', '', asOf]);
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
