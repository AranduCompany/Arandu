// Central econômica (ARA-31, ARA-58): centro de comando econômico da empresa.
// Primeiro os blocos determinísticos, que funcionam sem modelo de IA: situação (o que mudou), o que pede atenção
// nos registros, investigações em curso, decisões e missões. Depois o agente: o modelo interpreta e explica; os
// valores vêm dos motores determinísticos e chegam como blocos renderizados a partir do servidor. Nada aqui executa
// ação material: uma missão é apenas PREPARADA pelo agente e só nasce depois que a pessoa confirma, sob o próprio acesso.

import { el, icon, formatDate, formatDateTime, todayIso, textSpan } from '../core.js';
import { card, button, field, emptyState, errorState, loading, tag, confirmDialog, linkButton, toast, mutedText } from '../ui.js';
import { loadEntities, entityName } from './entities.js';
import { PREMISE_SYSTEMS, premiseFromForm, mergeHolidays } from '../../../lib/finance/economic-impact-copy.mjs';
import { nationalBankHolidaysBetween } from '../../../lib/finance/brazil-bank-holidays.mjs';
import { SCENARIO_FIELDS, MAX_SCENARIOS, buildScenarioQuestion } from '../../../lib/finance/economic-scenario-question.mjs';
import { buildEconomicReport, REPORT_KINDS, TOOL_LABEL } from '../../../lib/finance/economic-report.mjs';
import { renderBlock, basisTag } from './economic-blocks.js';
import { investigationsPanel } from './economic-investigations.js';
import { JOURNEYS, journeyFor, journeyForFact } from '../../../lib/finance/economic-investigation-copy.mjs';
import { missionHref, investigationHref, missionResultSummary, missionReviewNote, missionStateTone } from '../../../lib/finance/economic-mission-copy.mjs';
import { attemptsNote } from '../../../lib/finance/economic-event-disposition.mjs';
import { describeLimitedAnswer } from '../../../lib/finance/economic-degraded-copy.mjs';
import { materialEventSummary } from '../../../lib/finance/material-event-summary.mjs';
import { operationsBody, isOperationsQueue } from './economic-operations.js';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { economicFirstSteps, economicFirstStepsProgress } from '../../../lib/finance/economic-first-steps.mjs';

// Trabalhos completos: o agente planeja (plan_investigation), executa as etapas com cobertura e declara as lacunas.
const JOBS = JOURNEYS.map((j) => j.text);
const STARTERS = [
  'Qual é a nossa exposição ao CDI?',
  'O que acontece se o CDI subir 1 ponto percentual?',
  'Compare o cenário base com +1 e -2 pontos.',
  'Quais contratos estão expostos à inflação?',
  'Onde a dívida está concentrada?',
  'Quais compromissos financeiros temos nos próximos 12 meses?',
  'Compare os juros pagos nos últimos 6 meses com o semestre anterior.',
  'Quais pagamentos divergem do cronograma declarado?'
];

function sourceChips(ids, sources) {
  const byId = new Map(sources.map((s) => [s.source_id, s]));
  return ids.map((id) => byId.get(id)).filter(Boolean).map((s) => (s.href && s.href.startsWith('/finance/')
    ? el('a', { class: 'eco-source', href: s.href, text: s.label })
    : el('span', { class: 'eco-source', text: s.label })));
}

const TOOL_LABELS = {
  ...TOOL_LABEL,
  compare_refinancing_alternative: 'Comparação de refinanciamento', plan_investigation: 'Plano de investigação',
  list_authorized_entities: 'Entidades autorizadas', get_company_context: 'Contexto da empresa', get_facilities: 'Facilities', get_di_exposures: 'Exposições ao CDI',
  get_debt_concentration: 'Concentração da dívida', get_covenants: 'Covenants', get_market_observation: 'Observação de mercado', calculate_cdi_impact: 'Impacto de um choque no CDI',
  compare_cdi_scenarios: 'Comparação de cenários', list_material_events: 'Eventos materiais', list_economic_missions: 'Missões', prepare_mission_proposal: 'Preparar missão',
  read_financial: 'Registros financeiros', contract_terms: 'Termos do contrato', contracts_expiring: 'Contratos a vencer'
};
const STEP_LABELS = {
  list_authorized_entities: 'Verificando entidades autorizadas', get_company_context: 'Consultando o contexto da empresa', get_facilities: 'Recuperando operações e contratos',
  get_di_exposures: 'Consultando exposições ao CDI', get_debt_concentration: 'Analisando a concentração da dívida', get_covenants: 'Consultando covenants',
  get_market_observation: 'Consultando o Banco Central', calculate_cdi_impact: 'Calculando o cenário econômico', compare_cdi_scenarios: 'Comparando cenários',
  compare_refinancing_alternative: 'Comparando as condições informadas', plan_investigation: 'Montando o plano de investigação', list_material_events: 'Consultando eventos materiais',
  list_economic_missions: 'Consultando missões e decisões', prepare_mission_proposal: 'Preparando a missão para revisão', read_financial: 'Consultando registros financeiros',
  contract_terms: 'Recuperando termos do contrato', contracts_expiring: 'Consultando vencimentos de contratos',
  get_financial_costs: 'Consultando custos financeiros observados', get_realized_payments: 'Consultando pagamentos realizados', get_financial_performance: 'Comparando o custo pago entre períodos',
  get_payment_divergences: 'Conferindo pagamentos contra o cronograma', get_liquidity_commitments: 'Consultando compromissos futuros', project_liquidity_position: 'Montando o calendário de liquidez', compare_covenant_ebitda: 'Calculando a sensibilidade do covenant ao EBITDA',
  get_fx_exposures: 'Consultando exposições em dólar', compare_fx_scenarios: 'Comparando cenários cambiais', get_capital_structure: 'Analisando a estrutura de capital',
  get_projected_debt_service: 'Projetando o serviço da dívida', get_debt_service_profile: 'Consultando o principal a vencer', get_ipca_exposures: 'Consultando exposições ao IPCA',
  compare_ipca_scenarios: 'Comparando cenários de IPCA', compare_multifactor_scenarios: 'Comparando cenários de CDI e IPCA', compare_composite_scenarios: 'Organizando cenários compostos por canal'
};
const STATUS_LABELS = { ok: 'consultado', cached: 'reaproveitado', error: 'indisponível', refused: 'recusado', no_coverage: 'sem cobertura' };

/** Lê o NDJSON do agente: progresso real por ferramenta; o resultado (e seus valores) só existe no evento final validado. */
async function streamAsk(body, signal, onProgress) {
  const response = await fetch('/api/finance/economic-agent/ask', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: JSON.stringify(body), signal });
  if (!response.ok) {
    let payload = {};
    try { payload = await response.json(); } catch { payload = {}; }
    throw Object.assign(new Error(payload.error || `Falha ${response.status}.`), { status: response.status, code: payload.code });
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', result = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      const event = JSON.parse(line);
      if (event.type === 'progress') onProgress(event);
      else if (event.type === 'result') result = event;
      else if (event.type === 'error') throw Object.assign(new Error(event.message), { status: 503, code: event.code });
    }
  }
  if (!result) throw Object.assign(new Error('A conexão foi interrompida antes do resultado final. Nenhum valor foi apresentado.'), { status: 0, code: 'stream_interrupted' });
  return result;
}

const contextNote = (result) => {
  const parts = (result.trace || []).filter((t) => ['ok', 'cached'].includes(t.status) && t.args && Object.keys(t.args).length).slice(0, 4)
    .map((t) => `${TOOL_LABELS[t.tool] || 'Consulta'}: ${JSON.stringify(t.args).slice(0, 160)}`);
  return parts.length ? `\n[Parâmetros da análise anterior, sem valor probatório; os dados são revalidados: ${parts.join('; ')}]` : '';
};

const PAGE_TITLE = 'Central econômica';
const PAGE_SUBTITLE = 'O que mudou, o que pede atenção, o que está sendo investigado e o que espera decisão. Os valores vêm dos motores de cálculo; cada análise cita as fontes.';

export async function economicCenter(ctx) {
  const entities = await loadEntities(ctx);
  ctx.header({ title: PAGE_TITLE, subtitle: PAGE_SUBTITLE });
  const root = el('div', { class: 'eco-center' });
  if (!entities.available || !entities.rows.length) {
    root.append(emptyState({ title: 'Nenhuma entidade disponível', iconName: 'layers', text: 'A análise precisa de uma entidade jurídica. Cadastre ou libere uma entidade para a sua conta.',
      action: el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href('/finance/dashboard.html'), text: 'Ir para o Painel' }) }));
    return root;
  }

  const org = ctx.organization.id;
  const entitySelect = el('select', { class: 'input', name: 'legal_entity_id' }, entities.rows.map((row) => el('option', { value: row.id, text: entityName(entities, row.id) })));
  const asOf = el('input', { class: 'input', type: 'date', name: 'as_of', max: todayIso(), value: todayIso() });
  // Relatório periódico da mesma entidade: página própria, sem ocupar mais um item do menu.
  const reportLink = linkButton('Relatório executivo', '/finance/executive-report.html', { iconName: 'file' });
  const syncReportLink = () => { reportLink.href = ctx.href(`/finance/executive-report.html?entidade=${encodeURIComponent(entitySelect.value)}`); };
  syncReportLink();
  entitySelect.addEventListener('change', syncReportLink);
  ctx.header({ title: PAGE_TITLE, subtitle: PAGE_SUBTITLE, actions: [reportLink] });
  // Premissas declaradas valem para a sessão e o recorte; trocar entidade ou data as descarta.
  let declared = {};
  let scopeKey = null;
  let history = [];
  let turns = [];
  let busy = null;
  let availability = null;

  const thread = el('div', { class: 'eco-thread', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversa' });
  const blocks = el('div', { class: 'eco-blocks' });
  const suggestions = el('div', { class: 'eco-suggestions' });
  const status = el('div', { class: 'eco-status' });
  const input = el('textarea', { class: 'input eco-input', rows: '2', maxlength: '2000', placeholder: 'Ex.: E se o CDI subir 1 ponto? Quais contratos são mais sensíveis?', 'aria-label': 'Pergunta' });
  const send = button('Perguntar', { variant: 'primary', type: 'submit', iconName: 'send' });
  const stop = button('Cancelar', { variant: 'secondary', type: 'button', onClick: () => busy?.abort() });
  stop.hidden = true;

  const scopeNow = () => ({ organization_id: org, legal_entity_id: entitySelect.value, as_of: asOf.value });
  const syncScope = () => { const key = `${entitySelect.value}|${asOf.value}`; if (key !== scopeKey) { scopeKey = key; declared = {}; history = []; turns = []; thread.replaceChildren(intro()); loadBriefing(); if (mode === 'saved') saved.refresh(); } };
  // Perguntas e investigações disparadas pelos blocos acontecem na seção do agente: leva a pessoa até lá.
  const toAgent = () => agentSection.scrollIntoView({ block: 'start' });

  // Jornada como investigação salva: não usa o modelo. Premissas e escopo são os declarados agora.
  function startSaved(journey) {
    setMode('saved');
    saved.startJourney(journey, { scope: scopeNow(), premises: structuredClone(declared) });
  }
  // Com IA indisponível, o trabalho completo vira investigação determinística em vez de uma conversa que falharia.
  function job(text) {
    const journey = journeyFor(text);
    if (availability && !availability.available && journey) return startSaved(journey);
    return ask(text);
  }

  function intro() {
    return el('div', { class: 'eco-intro' }, [
      el('p', { text: 'Faça uma pergunta em linguagem natural. Cada resposta mostra as ferramentas consultadas, as fontes e o que ficou sem cobertura.' }),
      el('h4', { class: 'impact-subhead', text: 'Trabalhos completos' }),
      el('div', { class: 'eco-chips' }, JOBS.map((text) => button(text, { size: 'sm', variant: 'primary', onClick: () => job(text) }))),
      // Sem modelo de IA: as mesmas jornadas como investigação salva, planejada e executada pelo catálogo determinístico.
      el('h4', { class: 'impact-subhead', text: 'Investigações sem IA' }),
      mutedText('Abrem uma investigação salva com plano determinístico. As etapas rodam pelo catálogo de ferramentas, sem modelo de IA; a interpretação em texto é que depende dele.'),
      el('div', { class: 'eco-chips' }, JOURNEYS.map((journey) => button(`Iniciar: ${journey.title}`, { size: 'sm', onClick: () => startSaved(journey) }))),
      el('h4', { class: 'impact-subhead', text: 'Perguntas rápidas' }),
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
        field({ label: 'Feriados', control: holidays, hint: 'Valem para o cronograma e para a janela do CDI. Feriado não declarado não é presumido.' }),
        field({ label: 'Limiar de materialidade (R$)', control: threshold, optionalLabel: true, hint: 'Necessário só para preparar uma missão.' }),
        field({ label: 'Fonte do limiar', control: thresholdSource, optionalLabel: true })
      ]),
      el('div', { class: 'impact-holiday-help' }, [button('Usar feriados bancários nacionais', { variant: 'ghost', iconName: 'calendar', onClick: () => {
        // Declaração explícita, visível e editável: feriados bancários nacionais do último ano até o corte.
        const cut = scopeNow().as_of || todayIso();
        holidays.value = mergeHolidays(holidays.value, nationalBankHolidaysBetween(new Date(Date.parse(`${cut}T00:00:00Z`) - 400 * 86400000).toISOString().slice(0, 10), cut));
        holidays.focus();
      } })]),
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
        // O calendário declarado também vale para a janela do CDI: sem ele, um feriado na janela deixa a linha de base incompleta.
        const calendar = parsed.premise?.holidays && parsed.premise.holidays !== 'nenhum' ? { holidays: parsed.premise.holidays } : {};
        declared = { ...(Object.keys(premises).length ? { premises } : {}), ...calendar, ...(amount ? { threshold_amount: Number(amount).toFixed(2), threshold_source: thresholdSource.value.trim() } : {}) };
        toast(pending.length ? `Premissas aplicadas a ${pending.length} exposição(ões) em CDI.` : 'Nenhuma exposição precisa de premissa de cronograma.', 'success');
      } catch (error) { message.textContent = 'Não foi possível consultar as exposições. Nada foi aplicado.'; message.hidden = false; }
    });
    const details = el('details', { class: 'eco-details' }, [el('summary', { text: 'Premissas e limiar declarados' }), form]);
    return details;
  }

  // ───────── Cenários declarados ─────────
  // Os campos só montam uma pergunta visível na conversa; os motores respondem no servidor e nada é recalculado aqui.
  function scenarioPanel() {
    const rows = Array.from({ length: MAX_SCENARIOS }, (_, index) => {
      const label = el('input', { class: 'input', type: 'text', maxlength: '40', placeholder: index === 0 ? 'Referência' : `Cenário ${index + 1}`, 'aria-label': `Nome do cenário ${index + 1}` });
      const inputs = Object.fromEntries(SCENARIO_FIELDS.map((f) => [f.key, el('input', { class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': `${f.label}, cenário ${index + 1}` })]));
      return { label, inputs };
    });
    const ebitda = el('input', { class: 'input', type: 'text', inputmode: 'decimal', placeholder: 'Ex.: 3.000.000,00' });
    const denominator = el('input', { class: 'input', type: 'text', inputmode: 'decimal', placeholder: 'Ex.: 1.600.000,00' });
    const covenant = el('input', { class: 'input', type: 'text', maxlength: '120', placeholder: 'Título do covenant registrado' });
    const message = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const groups = rows.map((r, index) => el('fieldset', { class: 'eco-scenario' }, [
      el('legend', { text: index === 0 ? 'Cenário de referência' : `Cenário alternativo ${index}` }),
      el('div', { class: 'impact-form-grid' }, [
        field({ label: 'Nome', control: r.label }),
        ...SCENARIO_FIELDS.map((f) => field({ label: f.label, control: r.inputs[f.key] }))
      ])
    ]));
    const form = el('form', { class: 'eco-premises', novalidate: 'novalidate' }, [
      mutedText('Valores escritos por você, como se estivessem na conversa. Campo vazio não entra no cenário. O primeiro cenário é a referência; cada fator é calculado pelo seu motor, sem total único entre canais.'),
      ...groups,
      el('div', { class: 'impact-form-grid' }, [
        field({ label: 'EBITDA (R$)', control: ebitda, optionalLabel: true, hint: 'Só se algum cenário variar o EBITDA.' }),
        field({ label: 'Denominador do índice (R$)', control: denominator, optionalLabel: true, hint: 'Juros, serviço da dívida ou dívida líquida.' }),
        field({ label: 'Covenant', control: covenant, optionalLabel: true })
      ]),
      message,
      el('div', { class: 'form-actions' }, [button('Comparar cenários', { variant: 'primary', type: 'submit', iconName: 'send' }),
        button('Seguir o roteiro guiado de um cenário', { variant: 'ghost', onClick: () => location.assign(`/finance/economic-impact.html?entidade=${encodeURIComponent(entitySelect.value)}`) })])
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const built = buildScenarioQuestion({ scenarios: rows.map((r) => ({ label: r.label.value, ...Object.fromEntries(SCENARIO_FIELDS.map((f) => [f.key, r.inputs[f.key].value])) })),
        ebitda_brl: ebitda.value, denominator_brl: denominator.value, covenant_title: covenant.value });
      if (!built.ok) { message.textContent = built.errors.join(' '); message.hidden = false; return; }
      message.hidden = true;
      ask(built.text);
    });
    return el('details', { class: 'eco-details' }, [el('summary', { text: 'Comparar cenários declarados' }), form]);
  }

  // ───────── Resposta do agente ─────────
  function assistantMessage(result) {
    const nodes = [];
    if (result.state === 'degraded') nodes.push(el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(result.notice)]));
    nodes.push(limitedAnswer(result));
    const partial = result.model_view?.truncated_lists?.length || 0;
    if (partial) nodes.push(el('p', { class: 'callout callout-info compact', 'data-eco-partial-read': '' }, [icon('info', { size: 14 }), textSpan(`A leitura do assistente tem detalhes limitados em ${partial === 1 ? 'uma lista longa' : `${partial} listas longas`}. Consulte as tabelas e as indicações de cobertura para avaliar itens específicos.`)]));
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

  // Resposta degradada por limite ou por consulta que não completou: o que foi e o que não foi analisado,
  // o que continua válido e a próxima ação possível. Sem isso a pessoa só vê um aviso genérico.
  function limitedAnswer(result) {
    const info = describeLimitedAnswer(result, (tool) => TOOL_LABELS[tool] || 'Consulta');
    if (!info) return null;
    const list = (title, items) => (items.length ? el('div', {}, [el('h4', { class: 'impact-subhead', text: title }), el('ul', { class: 'impact-list', role: 'list' }, items.map((t) => el('li', { text: t })))]) : null);
    return el('section', { class: 'eco-limits', 'data-eco-limits': '' }, [
      info.stopped ? el('p', { text: info.stopped }) : null,
      list('Analisado', info.analyzed),
      list('Não analisado', info.not_analyzed.map((item) => `${item.label}: ${item.reason}.`)),
      mutedText(info.valid),
      el('p', { class: 'small', text: info.next })
    ].filter(Boolean));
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

  function liveSteps() {
    const list = el('ul', { class: 'eco-steps', role: 'list' });
    const rows = new Map();
    const node = el('div', { class: 'eco-msg eco-assistant', 'aria-live': 'polite' }, [el('div', { class: 'eco-who', text: 'Arandu' }), el('p', { class: 'muted small', text: 'Trabalhando na análise. Cada etapa abaixo é uma consulta real.' }), list]);
    return { node, event(e) {
      if (e.phase === 'tool_start') { const li = el('li', { class: 'eco-step is-running', text: `${STEP_LABELS[e.tool] || 'Consultando'}…` }); rows.set(e.seq, li); list.append(li); }
      if (e.phase === 'tool_end') { const li = rows.get(e.seq); if (li) { li.className = `eco-step ${e.status === 'ok' || e.status === 'cached' ? 'is-done' : 'is-failed'}`; li.textContent = `${STEP_LABELS[e.tool] || 'Consulta'} — ${STATUS_LABELS[e.status] || e.status}`; } }
      if (e.phase === 'stage' && e.stage === 'verifying') { const li = el('li', { class: 'eco-step is-running', text: 'Verificando os valores da resposta…' }); rows.set('verify', li); list.append(li); }
    } };
  }

  async function ask(text) {
    const question = String(text ?? input.value).trim();
    if (!question || busy) return;
    syncScope();
    input.value = '';
    thread.querySelector('.eco-intro')?.remove();
    thread.append(el('article', { class: 'eco-msg eco-user' }, [el('div', { class: 'eco-who', text: 'Você' }), el('p', { text: question })]));
    const live = liveSteps();
    thread.append(live.node);
    live.node.scrollIntoView({ block: 'nearest' });
    busy = new AbortController(); send.disabled = true; stop.hidden = false;
    const messages = [...history, { role: 'user', content: question }];
    try {
      const origin = { scope: scopeNow(), premises: structuredClone(declared) };
      const result = await streamAsk({ ...origin.scope, messages, declared: origin.premises }, busy.signal, live.event);
      history = [...messages, { role: 'assistant', content: `${result.answer?.summary || 'Sem resposta textual validada; veja os blocos.'}${contextNote(result)}`.slice(0, 1900) }].slice(-12);
      turns = [...turns, { question, result }].slice(-12);
      const answerNode = assistantMessage(result);
      const journey = journeyFor(question);
      // Continuidade: a conversa não é guardada; a investigação salva refaz o plano e as etapas no servidor.
      if (journey) answerNode.append(el('div', { class: 'eco-continue' }, [
        mutedText('Para guardar esta análise com fontes, premissas e versões, abra uma investigação. O servidor executa as etapas de novo; esta resposta não é copiada.'),
        button('Continuar como investigação salva', { variant: 'secondary', size: 'sm', onClick: () => { setMode('saved'); saved.startJourney(journey, origin); } })
      ]));
      live.node.replaceWith(answerNode);
      reportBar.hidden = false;
    } catch (error) {
      history = messages.slice(0, -1);
      const aborted = error.name === 'AbortError';
      const unavailable = error.code === 'agent_not_configured' || error.status === 503;
      live.node.replaceWith(el('article', { class: 'eco-msg eco-assistant' }, [errorState({
        title: aborted ? 'Análise cancelada' : unavailable ? 'Análise com IA indisponível' : 'Não foi possível concluir a análise',
        error: aborted ? null : error, onRetry: aborted || unavailable ? null : () => ask(question)
      })]));
    } finally { busy = null; send.disabled = availability ? !availability.available : false; stop.hidden = true; }
  }

  // ───────── Relatório ─────────
  const reportKind = el('select', { class: 'input', 'aria-label': 'Tipo de relatório' }, Object.entries(REPORT_KINDS).map(([value, label]) => el('option', { value, text: label })));
  const reportBar = el('div', { class: 'eco-report-bar', hidden: true }, [
    reportKind,
    button('Gerar relatório da conversa', { iconName: 'file', onClick: () => showReport() })
  ]);
  function showReport() {
    const report = buildEconomicReport({ kind: reportKind.value, entity: entityName(entities, entitySelect.value), asOf: asOf.value, turns, generatedOn: new Date().toLocaleDateString('pt-BR') });
    const pre = el('pre', { class: 'eco-report', tabindex: '0', text: report.markdown });
    const copy = button('Copiar', { onClick: async () => { try { await navigator.clipboard.writeText(report.markdown); toast('Relatório copiado.', 'success'); } catch { toast('Não foi possível copiar. Selecione o texto e copie.', 'error'); } } });
    const download = button('Baixar (.md)', { iconName: 'download', onClick: () => {
      const url = URL.createObjectURL(new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' }));
      const a = el('a', { href: url, download: `relatorio-economico-${asOf.value}.md` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } });
    const downloadCsv = button('Baixar (.csv)', { iconName: 'download', onClick: () => {
      const url = URL.createObjectURL(new Blob([report.csv], { type: 'text/csv;charset=utf-8' }));
      const a = el('a', { href: url, download: `relatorio-economico-${asOf.value}.csv` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } });
    const node = card({ title: report.title, subtitle: 'Montado apenas com os resultados já validados desta conversa. Nada foi recalculado.', body: [pre, el('div', { class: 'form-actions' }, [copy, download, downloadCsv])] });
    thread.append(node);
    node.scrollIntoView({ block: 'nearest' });
  }

  // Sem modelo, o que já é determinístico não passa pela IA: o fato abre a investigação salva correspondente e a
  // decisão pendente abre a própria missão, que mostra origem, materialidade, premissas e alternativas registradas.
  const modelOff = () => Boolean(availability && !availability.available);
  function investigateFact(f) {
    const journey = modelOff() ? journeyForFact(f.kind) : null;
    return journey ? startSaved(journey) : ask(f.investigate);
  }
  function explainDecision(m) {
    const href = modelOff() ? missionHref(m) : null;
    if (href) { location.assign(href); return; }
    toAgent();
    ask(`Explique a decisão pendente "${m.objective}": origem, materialidade, premissas e alternativas.`);
  }
  // Link para a missão com a entidade dela; sem identificadores válidos, só o texto.
  const missionLink = (m) => { const href = missionHref(m); return href ? el('a', { href, text: m.objective }) : el('span', { text: m.objective }); };

  // Reavaliação econômica da missão concluída: só o sinal do cálculo, com o texto dele. Não reclassifica o resultado.
  function reviewNote(m) {
    const note = missionReviewNote(m);
    return el('div', { class: 'eco-result-review', 'data-testid': 'center-result-review', 'data-review': note.status ?? 'unavailable' }, [tag(note.label, note.tone), ' ', mutedText(note.text)]);
  }

  // O que o motor fez com o evento: tag, explicação, tentativas, próxima tentativa e missão ligada (só relação gravada).
  // Texto e rótulos vêm de economic-event-disposition.mjs; aqui só se monta o DOM.
  function eventDispositionNote(d) {
    if (!d) return null;
    const retry = ['failed', 'deferred'].includes(d.outcome) && d.next_attempt_at ? `Próxima tentativa automática: ${formatDateTime(d.next_attempt_at)}.` : null;
    const attempts = attemptsNote(d);
    const m = d.mission;
    return el('div', { class: 'eco-event-disposition', 'data-testid': 'center-event-disposition', 'data-disposition': d.status }, [
      tag(d.label, d.tone), ' ', mutedText(d.text),
      attempts || retry ? mutedText(` ${[attempts, retry].filter(Boolean).join(' ')}`) : null,
      m ? el('div', {}, [m.objective ? missionLink(m) : textSpan('Missão ligada'), ' ', tag(m.state_label, m.state ? missionStateTone(m.state) : 'neutral')]) : null
    ].filter(Boolean));
  }

  // Investigação do evento (vínculo persistido no servidor): estado, texto e a ação legítima. Com investigação, abre a
  // mesma (só se for desta entidade, conferido pelo painel); sem, oferece abrir; leitura que falhou não oferece nada.
  function eventInvestigationNote(e) {
    const inv = e.investigation;
    if (!inv) return null;
    const entity = entitySelect.value;
    const action = inv.status === 'linked' && inv.investigation?.id
      ? button('Ver investigação', { size: 'sm', variant: 'secondary', onClick: () => { setMode('saved'); toAgent(); saved.openLinked(inv.investigation.id, entity); } })
      : inv.status === 'none' ? button('Abrir investigação', { size: 'sm', variant: 'secondary', onClick: () => { setMode('saved'); toAgent(); saved.startFromEvent(e.id, scopeNow()); } }) : null;
    return el('div', { class: 'eco-event-investigation', 'data-testid': 'center-event-investigation', 'data-investigation': inv.status }, [
      tag(inv.label, inv.tone), ' ', mutedText(inv.text), action ? el('div', { class: 'form-actions' }, [action]) : null
    ].filter(Boolean));
  }

  // ───────── Blocos do centro de comando (sem modelo) ─────────
  // Tudo aqui vem do briefing determinístico e da lista de investigações: eventos, fatos e missões já registrados.
  // Bloco sem registro diz que não há registro; leitura que falhou diz que falhou. Nada é preenchido para enfeitar.
  const block = (key, title, subtitle, body, action = null) => card({ title, subtitle, headingLevel: 2, className: `eco-command eco-command-${key}`,
    actions: action ? [action] : null, body });
  const areaLink = (href, text) => el('a', { class: 'btn btn-ghost btn-sm', href: ctx.href(href) }, el('span', { class: 'btn-label', text }));
  const listOf = (items, empty) => (items.length ? el('ul', { class: 'impact-list', role: 'list' }, items) : mutedText(empty));
  const subhead = (text) => el('h3', { class: 'impact-subhead', text });

  let briefingSeq = 0;
  async function loadBriefing() {
    const seq = ++briefingSeq;
    blocks.replaceChildren(card({ title: 'Situação', headingLevel: 2, body: [loading('Carregando a situação da entidade…')] }));
    const scope = scopeNow();
    const query = new URLSearchParams(scope);
    const [briefing, investigations, twin, operations, structure] = await Promise.allSettled([
      ctx.api(`economic-agent/briefing?${query}`),
      ctx.api(`economic-investigations?${new URLSearchParams({ organization_id: scope.organization_id, legal_entity_id: scope.legal_entity_id })}`),
      ctx.api(`economic-twin/di-exposures?${query}`),
      ctx.api(`economic-missions?${new URLSearchParams({ organization_id: scope.organization_id, queue: 'operations' })}`),
      ctx.api(`economic-twin/structure?${query}`)
    ]);
    if (seq !== briefingSeq) return;
    if (briefing.status === 'rejected') {
      blocks.replaceChildren(errorState({ title: 'Não foi possível carregar a situação', error: briefing.reason, onRetry: loadBriefing }));
      return;
    }
    const b = briefing.value;
    paintSuggestions(b);
    const value = (result) => (result.status === 'fulfilled' ? result.value : null);
    blocks.replaceChildren(...[
      firstStepsBlock(scope.legal_entity_id, { twin: value(twin), investigations: value(investigations)?.investigations ?? null, briefing: b }),
      operationsBlock(value(operations)),
      situationBlock(b),
      attentionBlock(b),
      investigationsBlock(investigations, scope.legal_entity_id),
      unknownsBlock(scope.legal_entity_id, b, value(structure), value(investigations)),
      decisionsBlock(b, isOperationsQueue(value(operations))),
      el('p', { class: 'muted small eco-boundary', text: b.boundary })
    ].filter(Boolean));
  }

  // 0. Primeiros passos: só enquanto falta algo para a Central responder sobre a dívida desta entidade. Cada passo é
  // comprovado pelo que o servidor devolveu agora; leitura que falhou fica "não verificado". Some quando tudo está feito.
  const STEP_STATE = { done: ['Feito', 'success'], todo: ['A fazer', 'warning'], unknown: ['Não verificado', 'neutral'] };
  function firstStepsBlock(entity, facts) {
    const steps = economicFirstSteps({ entity, ...facts });
    const progress = economicFirstStepsProgress(steps);
    if (progress.complete) return null;
    const status = progress.unknown
      ? `${progress.done} de ${progress.total} passos comprovados; ${progress.unknown} não puderam ser verificados agora.`
      : `${progress.done} de ${progress.total} passos comprovados pelo que está registrado.`;
    return block('first-steps', 'Primeiros passos', status, [
      el('ol', { class: 'eco-first-steps', role: 'list' }, steps.map((step) => {
        const [label, tone] = STEP_STATE[step.state];
        return el('li', { 'data-testid': 'center-first-step', 'data-step': step.key, 'data-state': step.state }, [
          el('div', { class: 'eco-first-step-head' }, [step.state === 'done' ? el('strong', { text: step.title }) : el('a', { href: ctx.href(step.path), text: step.title }), tag(label, tone)]),
          mutedText(step.detail)
        ]);
      }))
    ]);
  }

  // 1. Situação: o que mudou na economia (eventos materiais do CDI detectados pelo monitor) para esta entidade.
  function situationBlock(b) {
    return block('situation', 'Situação', 'O que mudou no CDI e como o monitor tratou cada mudança', [
      b.monitor.note ? el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(b.monitor.note)]) : mutedText('Monitor do CDI ativo para esta entidade.'),
      subhead('Eventos materiais do CDI'),
      listOf(b.material_events.map((e) => el('li', { 'data-testid': 'center-material-event' }, [textSpan(formatDateTime(e.happened_at)), ' ',
        button('Investigar', { size: 'sm', onClick: () => { toAgent(); ask(`Investigue o evento material do CDI detectado em ${formatDateTime(e.happened_at)}: o que mudou, quais exposições foram afetadas e qual a materialidade.`); } }),
        eventImpactNote(e), eventDispositionNote(e.disposition), eventInvestigationNote(e)].filter(Boolean))), 'Nenhum evento material registrado.')
    ], areaLink(`/finance/economic-impact.html?entidade=${encodeURIComponent(entitySelect.value)}`, 'Simular um cenário'));
  }

  // Precisa de ação: missões do grupo inteiro em que alguém precisa retomar, executar, reavaliar ou concluir a revisão.
  function operationsBlock(queue) {
    return block('operations', 'Precisa de ação', 'Execuções, aprovações e reavaliações em todas as entidades que você pode ler', isOperationsQueue(queue)
      ? operationsBody(ctx, queue, { entityLabel: (id) => entityName(entities, id) })
      : [mutedText('Não foi possível verificar execuções e reavaliações agora. Isso não indica que não existam.')], areaLink('/finance/missions.html', 'Abrir Missões'));
  }

  // O que mudou e onde pesa: taxa antes e depois e operações atingidas, como o monitor gravou.
  function eventImpactNote(e) {
    const s = materialEventSummary(e.metadata);
    if (!s) return null;
    const pct = (v) => `${v.replace(/(\.\d{2})\d*$/, '$1').replace('.', ',')}%`;
    const line = (x) => el('li', {}, [textSpan(`${x.name}: `), el('strong', { text: `${x.delta.startsWith('-') ? '−' : '+'}${brl(x.delta.replace('-', ''))}` }), mutedText(` nas parcelas${x.horizon_months ? ` em ${x.horizon_months} meses` : ''}${x.material ? '' : ', abaixo do limite da empresa'}`)]);
    return el('div', { class: 'eco-event-impact', 'data-testid': 'center-event-impact' }, [
      s.rate ? el('p', { class: 'small', text: `CDI anualizado: ${pct(s.rate.before)} → ${pct(s.rate.after)}.` }) : null,
      s.exposures.length ? el('ul', { class: 'impact-list', role: 'list', 'aria-label': 'Operações atingidas' }, s.exposures.slice(0, 3).map(line)) : null,
      s.exposures.length > 3 ? mutedText(`Mais ${s.exposures.length - 3} no cálculo deste evento.`) : null,
      s.not_calculated ? mutedText(s.not_calculated === 1 ? '1 operação ficou fora do cálculo por falta de dado.' : `${s.not_calculated} operações ficaram fora do cálculo por falta de dado.`) : null
    ].filter(Boolean));
  }

  // O que ainda não sabemos: lacunas que o servidor declarou. Nada é estimado para preencher.
  function unknownsBlock(entity, b, structure, investigations) {
    const items = [];
    const twin = (tab, text) => el('a', { href: ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(entity)}#${tab}`), text });
    if (structure?.structure?.status === 'available') {
      for (const c of structure.structure.coverage ?? []) if (c.missing_total) items.push([el('strong', { text: `${c.label}: ` }), textSpan(`${c.missing_total === 1 ? 'falta em 1 operação' : `falta em ${c.missing_total} operações`} de ${c.total}. `), twin('cobertura', 'Ver quais')]);
    } else items.push([textSpan('A cobertura dos dados da dívida não pôde ser lida agora.')]);
    const covenants = structure?.covenants;
    if (covenants?.status === 'available' && covenants.counts?.not_measured) items.push([el('strong', { text: 'Covenants: ' }), textSpan(`${covenants.counts.not_measured} sem medição registrada. `), twin('covenants', 'Ver covenants')]);
    if (!b.monitor.enabled) items.push([el('strong', { text: 'Mudanças do CDI: ' }), textSpan('o monitor está pausado, então mudanças recentes podem não aparecer aqui.')]);
    if (!investigations) items.push([textSpan('A lista de investigações não pôde ser lida agora.')]);
    return block('unknowns', 'O que ainda não sabemos', 'Dados que faltam para responder com segurança', [
      listOf(items.map((nodes) => el('li', { 'data-testid': 'center-unknown' }, nodes)), 'Nenhuma lacuna nos dados verificados desta entidade. Caixa e entradas não são acompanhados aqui.')
    ], areaLink(`/finance/twin.html?entidade=${encodeURIComponent(entity)}#cobertura`, 'Ver cobertura'));
  }

  // 2. Pede atenção: fatos dos registros da empresa, com a natureza de cada valor (observado ou declarado).
  function attentionBlock(b) {
    const facts = b.facts ?? [];
    return block('attention', 'Pede atenção', 'Fatos dos registros, com a natureza de cada valor. Não é alerta nem recomendação', [
      listOf(facts.map((f) => el('li', { 'data-testid': 'center-fact' }, [el('strong', { text: `${f.title}: ${f.value}` }), ' ', mutedText(`${f.basis === 'observed' ? 'Observado' : 'Declarado'}. ${f.detail}`), ' ',
        button('Investigar', { size: 'sm', onClick: () => { toAgent(); investigateFact(f); } })])),
      'Nenhum fato dos registros a destacar nesta data. Isso não significa que não haja exposição: significa que nada lançado atingiu os critérios destes fatos.')
    ], areaLink(`/finance/twin.html?entidade=${encodeURIComponent(entitySelect.value)}`, 'Abrir o Twin'));
  }

  // 3. Investigações desta entidade: as mais recentes, cada uma levando à própria investigação na área Investigações.
  function investigationsBlock(result, entity) {
    const action = areaLink(`/finance/investigations.html?entidade=${encodeURIComponent(entity)}`, 'Ver todas');
    if (result.status === 'rejected') return block('investigations', 'Investigações', null, [mutedText('Não foi possível consultar as investigações desta entidade. Isso não indica que não existam.')], action);
    const rows = (result.value?.investigations || []).slice(0, 4);
    return block('investigations', 'Investigações', 'Perguntas da equipe guardadas com etapas, fontes e lacunas', [
      listOf(rows.map((row) => {
        const href = investigationHref({ id: row.id, legal_entity_id: entity });
        return el('li', { 'data-testid': 'center-investigation' }, [href ? el('a', { href, text: row.title }) : textSpan(row.title), ' ',
          mutedText(`· corte em ${formatDate(row.as_of)} · atualizada em ${formatDateTime(row.updated_at)}`)]);
      }), 'Nenhuma investigação registrada para esta entidade.')
    ], action);
  }

  // 4. Decisões e missões: o que espera decisão humana, o que está em andamento e o que já foi concluído.
  function decisionsBlock(b, hasOperations) {
    return block('decisions', 'Decisões e missões', b.pending_decisions_total ? `${b.pending_decisions_total} aguardando no grupo; ${b.pending_decisions_entity ?? 0} desta entidade` : 'Propostas, missões em andamento e resultados', [
      subhead('Decisões pendentes'),
      listOf(b.pending_decisions.map((m) => el('li', { 'data-testid': 'center-pending-decision' }, [
        missionLink(m), ' ',
        m.entity_scope === 'other_entity' ? tag('Outra entidade', 'neutral') : m.entity_scope === 'entity' ? tag('Esta entidade', 'accent') : null, ' ',
        m.origin_label ? tag(m.origin_label, 'neutral') : null,
        m.investigation_title ? mutedText(` Da investigação "${m.investigation_title}".`) : null, ' ',
        button('Explicar', { size: 'sm', onClick: () => explainDecision(m) })
      ].filter(Boolean))), 'Nenhuma proposta aguardando decisão.'),
      b.pending_decisions_total ? mutedText('Aprovar é uma decisão humana, feita na missão por quem tem permissão. Propor não aprova nada.') : null,
      // Com a fila lida, o andamento já está em "Precisa de ação"; repetir aqui só duplicaria a mesma missão.
      ...(hasOperations ? [] : [subhead('Em andamento'), listOf(b.in_flight.map((m) => el('li', { 'data-testid': 'center-in-flight' }, [missionLink(m), ' ', tag(m.state_label ?? 'Em andamento', 'accent'),
        m.investigation_title ? mutedText(` Da investigação "${m.investigation_title}".`) : null].filter(Boolean))), 'Nenhuma missão em andamento.')]),
      subhead('Missões concluídas'),
      mutedText('Tarefa, resultado observado e benefício atribuível são coisas diferentes.'),
      listOf(b.recent_results.map((m) => el('li', { 'data-testid': 'center-recent-result' }, [
        missionLink(m), ' ', m.investigation_title ? mutedText(`Da investigação "${m.investigation_title}". `) : null, mutedText(missionResultSummary(m)),
        reviewNote(m)
      ].filter(Boolean))), 'Nenhuma missão concluída ainda.')
    ].filter(Boolean), areaLink(`/finance/missions.html?entidade=${encodeURIComponent(entitySelect.value)}`, 'Abrir Missões'));
  }

  // Sugestões de pergunta do briefing ficam com o agente: dependem do modelo para virar resposta.
  function paintSuggestions(b) {
    const items = b?.suggestions ?? [];
    suggestions.replaceChildren(...(items.length ? [subhead('Para investigar'), el('div', { class: 'eco-chips' }, items.map((t) => button(t, { size: 'sm', onClick: () => ask(t) })))] : []));
  }

  async function loadStatus() {
    try {
      availability = await ctx.api(`economic-agent/status?organization_id=${encodeURIComponent(org)}`);
      status.replaceChildren(availability.available
        ? el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan(availability.notice)])
        : el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(availability.notice)]),
        el('p', { class: 'muted small', role: 'note', text: availability.available
          ? 'Investigações determinísticas: disponíveis. Interpretação assistida por IA: disponível.'
          : 'Investigações determinísticas: disponíveis, sem IA (os trabalhos completos abrem como investigação salva). Interpretação assistida por IA: indisponível.' }));
      send.disabled = !availability.available;
    } catch { status.replaceChildren(el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan('Não foi possível verificar se a análise com IA está disponível.')])); }
  }

  const form = el('form', { class: 'eco-composer', novalidate: 'novalidate' }, [input, el('div', { class: 'form-actions' }, [send, stop])]);
  form.addEventListener('submit', (event) => { event.preventDefault(); ask(); });
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); ask(); } });
  entitySelect.addEventListener('change', syncScope); asOf.addEventListener('change', syncScope);

  // Duas visões da mesma análise: a conversa (nada é guardado) e as investigações salvas (cada etapa é gravada no servidor).
  const chat = el('div', { class: 'eco-chat' }, [status, premisesPanel(), scenarioPanel(), thread, reportBar, form]);
  const saved = investigationsPanel({ ctx, scope: scopeNow, declared: () => declared });
  saved.node.hidden = true;
  const modeButtons = {
    chat: button('Conversa', { variant: 'secondary', size: 'sm', attrs: { 'aria-pressed': 'true' }, onClick: () => setMode('chat') }),
    saved: button('Investigações salvas', { variant: 'secondary', size: 'sm', attrs: { 'aria-pressed': 'false' }, onClick: () => setMode('saved') })
  };
  const modeBar = el('div', { class: 'eco-mode', role: 'group', 'aria-label': 'Visão da Central' }, [modeButtons.chat, modeButtons.saved]);
  let mode = 'chat';
  function setMode(next) {
    mode = next;
    chat.hidden = next !== 'chat';
    saved.node.hidden = next !== 'saved';
    for (const [key, node] of Object.entries(modeButtons)) node.setAttribute('aria-pressed', String(key === next));
    if (next === 'saved') saved.refresh();
  }
  // 5. Agente: conversa (nada é guardado) ou investigações salvas. Sem modelo, os blocos acima continuam completos.
  const agentSection = el('section', { class: 'eco-agent', 'aria-labelledby': 'eco-agent-title' }, [
    el('div', { class: 'eco-agent-head' }, [
      el('h2', { class: 'card-title', id: 'eco-agent-title', text: 'Agente econômico' }),
      mutedText('Pergunte em linguagem natural ou abra uma investigação salva. O modelo explica; os valores vêm dos motores de cálculo.')
    ]),
    modeBar,
    suggestions,
    chat,
    saved.node
  ]);
  root.append(
    el('div', { class: 'eco-scope' }, [field({ label: 'Entidade', control: entitySelect }), field({ label: 'Data de corte', control: asOf, hint: 'A análise usa só o que se sabia nesta data.' })]),
    el('section', { class: 'eco-command-grid', 'aria-label': 'Centro de comando' }, [blocks]),
    agentSection
  );
  scopeKey = `${entitySelect.value}|${asOf.value}`;
  thread.append(intro());
  // Entrada contextual: outras telas abrem a Central com a entidade e a pergunta já preenchidas (a pessoa ainda precisa enviar).
  const entry = new URLSearchParams(location.search);
  const wantedEntity = entry.get('entidade');
  if (wantedEntity && [...entitySelect.options].some((o) => o.value === wantedEntity)) { entitySelect.value = wantedEntity; syncReportLink(); scopeKey = `${entitySelect.value}|${asOf.value}`; }
  if (entry.get('pergunta')) input.value = entry.get('pergunta').slice(0, 2000);
  // Vindo de uma missão originada de investigação: abre exatamente essa investigação, se for da entidade do link.
  const wantedInvestigation = String(entry.get('investigacao') ?? '').toLowerCase();
  if (wantedInvestigation && entitySelect.value === wantedEntity) {
    setMode('saved');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(wantedInvestigation)) saved.openLinked(wantedInvestigation, wantedEntity);
  }
  loadStatus(); loadBriefing();
  return root;
}
