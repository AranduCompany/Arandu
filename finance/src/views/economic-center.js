// Central econômica (ARA-31): conversa com o Economic Agent sobre a dívida e o CDI da empresa.
// O modelo interpreta e explica; os valores vêm dos motores determinísticos e chegam como blocos
// renderizados a partir do servidor. Nada aqui executa ação material: uma missão é apenas PREPARADA
// pelo agente e só nasce depois que a pessoa confirma, sob o próprio acesso.

import { el, icon, formatDateTime, todayIso, textSpan } from '../core.js';
import { card, button, field, emptyState, errorState, loading, tag, confirmDialog, toast, mutedText } from '../ui.js';
import { loadEntities, entityName } from './entities.js';
import { PREMISE_SYSTEMS, shockFromForm, holidaysText, premiseFromForm } from '../../../lib/finance/economic-impact-copy.mjs';

const BASIS = { observed: ['Observado', 'info'], declared: ['Declarado', 'neutral'], computed: ['Calculado', 'success'], simulated: ['Simulado', 'warning'], inferred: ['Inferido pelo modelo', 'neutral'] };
const STARTERS = [
  'Qual é a nossa exposição ao CDI?',
  'O que acontece se o CDI subir 1 ponto percentual?',
  'Compare o cenário base com +1 e -2 pontos.',
  'Onde a dívida está concentrada?',
  'Quais vencimentos temos à frente?'
];

const basisTag = (basis) => { const [label, tone] = BASIS[basis] || BASIS.inferred; return tag(label, tone); };

function metricsBlock(block) {
  return el('dl', { class: 'eco-metrics' }, (block.items || []).flatMap((item) => [
    el('dt', { text: item.label }),
    el('dd', {}, [textSpan(item.value), item.hint ? el('small', { class: 'muted', text: ` ${item.hint}` }) : null])
  ]));
}

function tableBlock(block) {
  const columns = block.columns || [];
  return el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': block.title || 'Tabela' }, [
    el('thead', {}, el('tr', {}, columns.map((c) => el('th', { scope: 'col', text: c.label, class: c.align === 'end' ? 'num' : '' })))),
    el('tbody', {}, (block.rows || []).map((row) => el('tr', {}, columns.map((c, index) => {
      const value = row[c.key] ?? '—';
      const cell = index === 0 && typeof row.href === 'string' && row.href.startsWith('/finance/') ? el('a', { href: row.href, text: String(value) }) : textSpan(String(value));
      return el('td', { class: c.align === 'end' ? 'num' : '' }, cell);
    }))))
  ]));
}

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag_, attrs = {}) => { const node = document.createElementNS(NS, tag_); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v)); return node; };
const compactBrl = (value) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(value);

function chartBlock(block) {
  const series = (block.series || []).filter((s) => s.points?.length);
  if (!series.length) return mutedText('Sem pontos para o gráfico.');
  const W = 560, H = 200, pad = { l: 52, r: 12, t: 12, b: 28 };
  const all = series.flatMap((s) => s.points.map((p) => p.y));
  const lo = Math.min(...all), hi = Math.max(...all);
  // Barras partem do zero; linhas ocupam a faixa dos dados, para que a diferença entre cenários apareça (o eixo mostra os valores).
  const span = hi - lo || Math.abs(hi) || 1;
  const min = block.kind === 'bar' ? Math.min(0, lo) : lo - span * 0.1, max = block.kind === 'bar' ? Math.max(hi, 1) : hi + span * 0.1;
  const xs = series[0].points.map((p) => p.x);
  const x = (i) => pad.l + (xs.length === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (xs.length - 1));
  const y = (v) => pad.t + (1 - (v - min) / (max - min || 1)) * (H - pad.t - pad.b);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'eco-chart-svg', role: 'img', 'aria-label': block.title || 'Gráfico' });
  for (const t of [0, 0.5, 1]) {
    const v = min + (max - min) * t;
    root.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: 'eco-grid' }));
    const label = svg('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'eco-axis' }); label.textContent = compactBrl(v); root.append(label);
  }
  const step = Math.max(1, Math.ceil(xs.length / 6));
  xs.forEach((value, i) => { if (i % step === 0) { const t = svg('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', class: 'eco-axis' }); t.textContent = String(value).slice(0, 10); root.append(t); } });
  if (block.kind === 'bar') {
    const bw = Math.max(6, Math.min(36, (W - pad.l - pad.r) / (xs.length * (series.length + 1))));
    series.forEach((s, si) => s.points.forEach((p, i) => root.append(svg('rect', { x: x(i) - (bw * series.length) / 2 + si * bw, y: y(Math.max(p.y, 0)), width: bw - 2, height: Math.abs(y(p.y) - y(0)), class: `eco-bar eco-s${si % 3}` }))));
  } else {
    series.forEach((s, si) => root.append(svg('polyline', { points: s.points.map((p, i) => `${x(i)},${y(p.y)}`).join(' '), class: `eco-line eco-s${si % 3}`, fill: 'none' })));
  }
  const legend = el('ul', { class: 'eco-legend', role: 'list' }, series.map((s, si) => el('li', {}, [el('span', { class: `eco-swatch eco-s${si % 3}`, 'aria-hidden': 'true' }), textSpan(s.label)])));
  return el('figure', { class: 'eco-chart' }, [root, legend, block.note ? el('figcaption', { class: 'muted small', text: block.note }) : null]);
}

function renderBlock(block) {
  if (block.type === 'callout') return el('p', { class: `callout callout-${block.tone === 'attention' ? 'warning' : 'info'} compact` }, [icon('info', { size: 14 }), textSpan(block.text)]);
  const body = block.type === 'metrics' ? metricsBlock(block) : block.type === 'table' ? tableBlock(block) : block.type === 'chart' ? chartBlock(block) : null;
  if (!body) return null;
  return el('section', { class: 'eco-block' }, [
    el('header', { class: 'eco-block-head' }, [el('h4', { text: block.title || '' }), block.basis ? basisTag(block.basis) : null]),
    body
  ]);
}

function sourceChips(ids, sources) {
  const byId = new Map(sources.map((s) => [s.source_id, s]));
  return ids.map((id) => byId.get(id)).filter(Boolean).map((s) => (s.href && s.href.startsWith('/finance/')
    ? el('a', { class: 'eco-source', href: s.href, text: s.label })
    : el('span', { class: 'eco-source', text: s.label })));
}

const TOOL_LABELS = {
  list_authorized_entities: 'Entidades autorizadas', get_company_context: 'Contexto da empresa', get_facilities: 'Facilities', get_di_exposures: 'Exposições ao CDI',
  get_debt_concentration: 'Concentração da dívida', get_covenants: 'Covenants', get_market_observation: 'Observação de mercado', calculate_cdi_impact: 'Impacto de um choque no CDI',
  compare_cdi_scenarios: 'Comparação de cenários', list_material_events: 'Eventos materiais', list_economic_missions: 'Missões', prepare_mission_proposal: 'Preparar missão',
  read_financial: 'Registros financeiros', contract_terms: 'Termos do contrato', contracts_expiring: 'Contratos a vencer'
};
const STATUS_LABELS = { ok: 'consultado', cached: 'reaproveitado', error: 'indisponível', refused: 'recusado', no_coverage: 'sem cobertura' };

export async function economicCenter(ctx) {
  const entities = await loadEntities(ctx);
  ctx.header({ title: 'Central econômica', subtitle: 'Pergunte sobre a dívida e o CDI. Os valores vêm dos motores de cálculo; o modelo explica e cita as fontes.' });
  const root = el('div', { class: 'eco-center' });
  if (!entities.available || !entities.rows.length) {
    root.append(emptyState({ title: 'Nenhuma entidade disponível', iconName: 'layers', text: 'A análise precisa de uma entidade jurídica. Cadastre ou libere uma entidade para a sua conta.' }));
    return root;
  }

  const org = ctx.organization.id;
  const entitySelect = el('select', { class: 'input', name: 'legal_entity_id' }, entities.rows.map((row) => el('option', { value: row.id, text: entityName(entities, row.id) })));
  const asOf = el('input', { class: 'input', type: 'date', name: 'as_of', max: todayIso(), value: todayIso() });
  // Premissas declaradas valem para a sessão e o recorte; trocar entidade ou data as descarta.
  let declared = {};
  let scopeKey = null;
  let history = [];
  let busy = null;
  let availability = null;

  const thread = el('div', { class: 'eco-thread', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversa' });
  const aside = el('aside', { class: 'eco-aside', 'aria-label': 'Resumo e decisões' });
  const status = el('div', { class: 'eco-status' });
  const input = el('textarea', { class: 'input eco-input', rows: '2', maxlength: '2000', placeholder: 'Ex.: E se o CDI subir 1 ponto? Quais contratos são mais sensíveis?', 'aria-label': 'Pergunta' });
  const send = button('Perguntar', { variant: 'primary', type: 'submit', iconName: 'send' });
  const stop = button('Cancelar', { variant: 'secondary', type: 'button', onClick: () => busy?.abort() });
  stop.hidden = true;

  const scopeNow = () => ({ organization_id: org, legal_entity_id: entitySelect.value, as_of: asOf.value });
  const syncScope = () => { const key = `${entitySelect.value}|${asOf.value}`; if (key !== scopeKey) { scopeKey = key; declared = {}; history = []; thread.replaceChildren(intro()); loadBriefing(); } };

  function intro() {
    return el('div', { class: 'eco-intro' }, [
      el('p', { text: 'Faça uma pergunta em linguagem natural. Cada resposta mostra as ferramentas consultadas, as fontes e o que ficou sem cobertura.' }),
      el('div', { class: 'eco-chips' }, STARTERS.map((text) => button(text, { size: 'sm', onClick: () => ask(text) })))
    ]);
  }

  // ───────── Premissas declaradas ─────────
  function premisesPanel() {
    const start = el('input', { class: 'input', type: 'date', name: 'start', value: todayIso() });
    const term = el('input', { class: 'input', type: 'number', name: 'term', min: '1', max: '360', value: '12' });
    const system = el('select', { class: 'input', name: 'system' }, PREMISE_SYSTEMS.map(({ value, label }) => el('option', { value, text: label })));
    const src = el('input', { class: 'input', type: 'text', name: 'source', maxlength: '200', placeholder: 'De onde vem esta premissa' });
    const holidays = el('input', { class: 'input', type: 'text', name: 'holidays', value: 'nenhum' });
    const threshold = el('input', { class: 'input', type: 'text', name: 'threshold', inputmode: 'decimal', placeholder: 'Ex.: 50000,00' });
    const thresholdSource = el('input', { class: 'input', type: 'text', name: 'threshold_source', maxlength: '200', placeholder: 'Política que define o limiar' });
    const message = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const form = el('form', { class: 'eco-premises', novalidate: 'novalidate' }, [
      mutedText('Premissas são declarações da empresa, não valores contratuais. Valem para esta conversa e são descartadas ao trocar a entidade ou a data.'),
      el('div', { class: 'impact-form-grid' }, [
        field({ label: 'Início do cronograma', control: start }), field({ label: 'Prazo (meses)', control: term }),
        field({ label: 'Sistema de amortização', control: system }), field({ label: 'Fonte da premissa', control: src }),
        field({ label: 'Feriados', control: holidays, hint: 'Feriado não declarado não é presumido.' }),
        field({ label: 'Limiar de materialidade (R$)', control: threshold, optionalLabel: true, hint: 'Necessário só para preparar uma missão.' }),
        field({ label: 'Fonte do limiar', control: thresholdSource, optionalLabel: true })
      ]),
      message,
      el('div', { class: 'form-actions' }, [button('Aplicar às exposições em CDI', { variant: 'primary', type: 'submit' }), button('Limpar', { onClick: () => { declared = {}; message.hidden = true; toast('Premissas removidas desta conversa.', 'info'); } })])
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const parsed = premiseFromForm({ startDate: start.value, termMonths: term.value, system: system.value, source: src.value, holidays: holidays.value });
      const errors = parsed.ok ? [] : [...parsed.errors];
      const amount = threshold.value.trim().replace(/\./g, '').replace(',', '.');
      if (amount && (!/^\d{1,15}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0)) errors.push('Limiar: valor positivo em reais.');
      if (amount && thresholdSource.value.trim().length < 3) errors.push('Fonte do limiar: descreva a política que o define.');
      if (errors.length) { message.textContent = errors.join(' '); message.hidden = false; return; }
      message.hidden = true;
      try {
        // As exposições que precisam de premissa vêm do próprio motor; nada é presumido pela tela.
        const query = new URLSearchParams(scopeNow());
        const probe = await ctx.send(`economic-twin/di-impact?${query}`, { shock_pp: '0' });
        const pending = (probe.exposures?.incomplete || []).filter((row) => row.reason === 'schedule_premises_missing').map((row) => row.facility_id);
        const premises = Object.fromEntries(pending.map((id) => [id, parsed.premise]));
        declared = { ...(Object.keys(premises).length ? { premises } : {}), ...(amount ? { threshold_amount: Number(amount).toFixed(2), threshold_source: thresholdSource.value.trim() } : {}) };
        toast(pending.length ? `Premissas aplicadas a ${pending.length} exposição(ões) em CDI.` : 'Nenhuma exposição precisa de premissa de cronograma.', 'success');
      } catch (error) { message.textContent = 'Não foi possível consultar as exposições. Nada foi aplicado.'; message.hidden = false; }
    });
    const details = el('details', { class: 'eco-details' }, [el('summary', { text: 'Premissas e limiar declarados' }), form]);
    return details;
  }

  // ───────── Resposta do agente ─────────
  function assistantMessage(result) {
    const nodes = [];
    if (result.state === 'degraded') nodes.push(el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(result.notice)]));
    if (result.answer) {
      nodes.push(el('p', { class: 'eco-summary', text: result.answer.summary }));
      if (result.answer.findings?.length) nodes.push(el('ul', { class: 'eco-findings', role: 'list' }, result.answer.findings.map((f) => el('li', {}, [
        el('p', { text: f.text }),
        el('div', { class: 'eco-meta' }, [...(f.bases || []).map(basisTag), ...sourceChips(f.source_ids || [], result.sources)])
      ]))));
      const list = (title, items) => (items?.length ? el('div', {}, [el('h4', { class: 'impact-subhead', text: title }), el('ul', { class: 'impact-list', role: 'list' }, items.map((t) => el('li', { text: t })))]) : null);
      nodes.push(list('Premissas desta resposta', result.answer.assumptions), list('Lacunas de cobertura', result.answer.coverage_gaps));
    }
    nodes.push(...result.blocks.map(renderBlock));
    for (const action of result.prepared_actions || []) nodes.push(actionCard(action));
    if (result.answer?.follow_ups?.length) nodes.push(el('div', { class: 'eco-chips' }, result.answer.follow_ups.map((text) => button(text, { size: 'sm', onClick: () => ask(text) }))));
    nodes.push(trace(result));
    return el('article', { class: 'eco-msg eco-assistant' }, [el('div', { class: 'eco-who', text: 'Arandu' }), ...nodes.filter(Boolean)]);
  }

  function trace(result) {
    const rows = result.trace || [];
    return el('details', { class: 'eco-details' }, [
      el('summary', { text: `Como foi feito: ${rows.length} consulta(s)${result.provider ? '' : ''}` }),
      el('ul', { class: 'impact-list', role: 'list' }, rows.map((t) => el('li', { text: `${TOOL_LABELS[t.tool] || 'Consulta'} — ${STATUS_LABELS[t.status] || t.status}` }))),
      el('p', { class: 'muted small', text: `Posição em ${result.as_of}. ${result.notice || ''}` })
    ]);
  }

  function actionCard(action) {
    const confirm = button('Revisar e propor missão', { variant: 'primary', onClick: async () => {
      const ok = await confirmDialog({
        title: 'Propor missão supervisionada?',
        description: `${action.summary} A proposta ainda precisará ser aprovada por outra pessoa. Efeito após aprovação: criar uma tarefa interna de revisão. Nenhum pagamento, contratação ou envio a terceiros.`,
        confirmLabel: 'Propor missão'
      });
      if (!ok) return;
      confirm.disabled = true;
      try {
        await ctx.send(String(action.endpoint).replace(/^\/api\/finance\//, ''), action.body);
        toast('Missão proposta. Ela aparece nas decisões pendentes.', 'success');
        loadBriefing();
      } catch (error) { confirm.disabled = false; toast(error.status === 403 ? 'Sua função não permite propor missões.' : 'Não foi possível propor a missão. Nada foi registrado.', 'error'); }
    } });
    return el('section', { class: 'eco-block eco-action' }, [
      el('header', { class: 'eco-block-head' }, [el('h4', { text: 'Missão preparada' }), tag('Aguardando sua revisão', 'warning')]),
      el('p', { text: action.summary }), mutedText(action.notice), confirm
    ]);
  }

  async function ask(text) {
    const question = String(text ?? input.value).trim();
    if (!question || busy) return;
    syncScope();
    input.value = '';
    thread.querySelector('.eco-intro')?.remove();
    thread.append(el('article', { class: 'eco-msg eco-user' }, [el('div', { class: 'eco-who', text: 'Você' }), el('p', { text: question })]));
    const pending = el('div', { class: 'eco-msg eco-assistant' }, loading('Consultando as ferramentas autorizadas…'));
    thread.append(pending);
    pending.scrollIntoView({ block: 'nearest' });
    busy = new AbortController(); send.disabled = true; stop.hidden = false;
    const messages = [...history, { role: 'user', content: question }];
    try {
      const result = await ctx.api('economic-agent/ask', { method: 'POST', body: JSON.stringify({ ...scopeNow(), messages, declared }), signal: busy.signal });
      history = [...messages, { role: 'assistant', content: result.answer?.summary || 'Sem resposta textual validada; veja os blocos.' }].slice(-12);
      pending.replaceWith(assistantMessage(result));
    } catch (error) {
      history = messages.slice(0, -1);
      const unavailable = error.code === 'agent_not_configured' || error.status === 503;
      pending.replaceWith(el('article', { class: 'eco-msg eco-assistant' }, [errorState({
        title: error.name === 'AbortError' ? 'Análise cancelada' : unavailable ? 'Análise com IA indisponível' : 'Não foi possível concluir a análise',
        error: error.name === 'AbortError' ? null : error, onRetry: error.name === 'AbortError' || unavailable ? null : () => ask(question)
      })]));
    } finally { busy = null; send.disabled = false; stop.hidden = true; }
  }

  // ───────── Resumo (sem modelo) ─────────
  let briefingSeq = 0;
  async function loadBriefing() {
    const seq = ++briefingSeq;
    aside.replaceChildren(card({ title: 'Resumo', body: [loading('Carregando o resumo…')] }));
    try {
      const query = new URLSearchParams(scopeNow());
      const b = await ctx.api(`economic-agent/briefing?${query}`);
      if (seq !== briefingSeq) return;
      const list = (items, empty) => (items.length ? el('ul', { class: 'impact-list', role: 'list' }, items) : mutedText(empty));
      aside.replaceChildren(
        card({ title: 'Decisões pendentes', subtitle: b.pending_decisions_total ? `${b.pending_decisions_total} aguardando` : null, body: [
          list(b.pending_decisions.map((m) => el('li', {}, [el('a', { href: '/finance/economic-impact.html', text: m.objective })])), 'Nenhuma proposta aguardando decisão.')
        ] }),
        card({ title: 'Em andamento', body: [list(b.in_flight.map((m) => el('li', { text: m.objective })), 'Nenhuma missão em andamento.')] }),
        card({ title: 'Eventos materiais do CDI', body: [
          b.monitor.note ? mutedText(b.monitor.note) : null,
          list(b.material_events.map((e) => el('li', { text: formatDateTime(e.happened_at) })), 'Nenhum evento material registrado.')
        ] }),
        card({ title: 'Resultados recentes', body: [list(b.recent_results.map((m) => el('li', { text: m.objective })), 'Nenhuma missão concluída ainda.')] }),
        el('p', { class: 'muted small', text: b.boundary })
      );
    } catch (error) {
      if (seq === briefingSeq) aside.replaceChildren(errorState({ title: 'Não foi possível carregar o resumo', error, onRetry: loadBriefing }));
    }
  }

  async function loadStatus() {
    try {
      availability = await ctx.api(`economic-agent/status?organization_id=${encodeURIComponent(org)}`);
      status.replaceChildren(availability.available
        ? el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan(availability.notice)])
        : el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(availability.notice)]));
      send.disabled = !availability.available;
    } catch { status.replaceChildren(el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan('Não foi possível verificar se a análise com IA está disponível.')])); }
  }

  const form = el('form', { class: 'eco-composer', novalidate: 'novalidate' }, [input, el('div', { class: 'form-actions' }, [send, stop])]);
  form.addEventListener('submit', (event) => { event.preventDefault(); ask(); });
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); ask(); } });
  entitySelect.addEventListener('change', syncScope); asOf.addEventListener('change', syncScope);

  root.append(
    el('div', { class: 'eco-main' }, [
      el('div', { class: 'eco-scope' }, [field({ label: 'Entidade', control: entitySelect }), field({ label: 'Data de corte', control: asOf, hint: 'A análise usa só o que se sabia nesta data.' })]),
      status, premisesPanel(), thread, form
    ]),
    aside
  );
  scopeKey = `${entitySelect.value}|${asOf.value}`;
  thread.append(intro());
  loadStatus(); loadBriefing();
  return root;
}
