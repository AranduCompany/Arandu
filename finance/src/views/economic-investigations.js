// Investigações econômicas salvas (ARA-31): o registro persistente de uma análise da Central econômica.
// Cada etapa foi executada no servidor por uma ferramenta determinística e gravada com cobertura, lacunas,
// metodologias, fontes e resultado. Esta tela só lê, dispara etapas e transições e mostra o que foi gravado:
// não recalcula valor, não escolhe ferramenta por conta própria e não simula progresso assíncrono.
// Investigação não autoriza operação: decisão material continua humana, no fluxo de missões.

import { attrsForHref } from '../../../lib/finance/record-links.mjs';
import { el, icon, formatDate, formatDateTime, plural, textSpan, cutoffToday } from '../core.js';
import { card, button, linkButton, field, emptyState, errorState, loading, tag, confirmDialog, promptDialog, toast, toastError, mutedText, menu, tabs } from '../ui.js';
import { renderBlock, basisTag } from './economic-blocks.js';
import {
  OBJECTIVE_LABEL, ACTION_LABEL, VERIFY_LABEL, toolLabel, objectiveLabel, stateLabel, statusLabel, planArgs, journeyTitle, journeyIdentity, journeyById, actionsFor, canRunNext,
  freshnessText, uncheckedText, consolidationText, shortHash, needsReload, originLines, gapText
} from '../../../lib/finance/economic-investigation-copy.mjs';
import { investigationTrail } from '../../../lib/finance/resolution-trail.mjs';
import { trailNode } from './resolution-trail.js';
import { ownGaps } from '../../../lib/finance/group-level-debt.mjs';
import { investigationFollowUp, investigationsUnread, previousExecution } from '../../../lib/finance/investigation-followup.mjs';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { hasParamForm } from '../../../lib/finance/economic-investigation-params.mjs';
import { hasParamChoices, paramFields, readParamChoices } from './economic-param-form.js';
import { clauseDebtField } from './shared/registered-debt.js';
import { buildEvidenceIndex, BASIS_ORDER, BASIS_GROUP_LABEL, methodologyLabel, stepRefs, evidenceSummaryText } from '../../../lib/finance/economic-evidence-index.mjs';
import { eligibleToRun, runProgressText } from '../../../lib/finance/economic-investigation-run.mjs';
import { SCENARIO_TOOLS, reopenScenarioHref } from '../../../lib/finance/saved-scenarios-copy.mjs';
import { thresholdFromForm, proposeReasonText, MISSION_BOUNDARY } from '../../../lib/finance/economic-mission-copy.mjs';
import { canPropose, missionHref, missionStateLabel } from '../../../lib/finance/mission-state.mjs';
import { missionGapText, missionNeedsEvent, stepOriginatesMission } from '../../../lib/finance/mission-origins.mjs';

import { freshTitle, INVESTIGATION_GROUPS, sameInvestigation } from '../../../lib/finance/investigation-list.mjs';

const RESOURCE = 'economic-investigations';
// O título padrão já traz o corte: a data só acompanha o título que não a diz.
const named = (row) => (row.title.includes(String(row.as_of).split('-').reverse().join('/')) ? row.title : `${row.title}, corte em ${formatDate(row.as_of)}`);
const cap = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * @param ctx contexto do portal (api/send)
 * @param scope () => ({ organization_id, legal_entity_id, as_of }) lido dos controles da Central
 * @param onShow (investigação aberta | null) => página própria: guarda no endereço o que está à vista
 * @param declared () => premissas declaradas da conversa atual (mesmo formato de `declared` do agente); null fora da conversa
 */
export function investigationsPanel({ ctx, scope, declared, onShow = () => {} }) {
  const root = el('section', { class: 'eco-investigations', 'aria-label': 'Investigações salvas' });
  let detail = null;
  let seq = 0;

  const params = (extra = {}) => new URLSearchParams({ organization_id: scope().organization_id, ...extra });

  // ───────── Lista ─────────
  async function showList() {
    detail = null;
    onShow(null);
    const mine = ++seq;
    root.replaceChildren(card({ title: 'Investigações salvas', body: [loading('Carregando as investigações…')] }));
    try {
      const s = scope();
      const result = await ctx.api(`${RESOURCE}?${params({ legal_entity_id: s.legal_entity_id, include: 'progress' })}`);
      if (mine !== seq) return;
      const rows = result.investigations || [];
      root.replaceChildren(canStart() ? newForm(result.objective_kinds || Object.keys(OBJECTIVE_LABEL), rows) : readerNote(), rows.length ? listCard(rows)
        : card({ title: 'Investigações desta entidade', body: [emptyState({ title: 'Nenhuma investigação salva', iconName: 'layers', compact: true, text: !canStart() ? 'Quando alguém da equipe abrir uma, ela aparece aqui com as análises, as fontes e as lacunas.' : 'Abra uma para guardar a análise etapa por etapa, com premissas, lacunas e fontes. Nada é decidido por ela.' })] }));
    } catch (error) {
      if (mine !== seq) return;
      root.replaceChildren(error?.status === 404
        ? emptyState({ title: 'Investigações salvas indisponíveis neste ambiente', iconName: 'layers', text: 'A conversa e os resultados da Central continuam disponíveis.' })
        : errorState({ title: 'Não foi possível carregar as investigações', error, onRetry: showList }));
    }
  }

  // O que pede alguém vem primeiro; o que já terminou fica recolhido. O passo é o mesmo da trilha da investigação aberta.
  function listCard(rows) {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const continued = new Map(rows.filter((row) => byId.has(row.supersedes_id)).map((row) => [row.supersedes_id, row]));
    const titles = new Map();
    for (const row of rows) titles.set(row.title, (titles.get(row.title) ?? 0) + 1);
    const groupOf = (row) => row.progress?.group ?? (['consolidated', 'cancelled'].includes(row.state) ? 'closed' : 'act');
    const listOf = (items, label) => el('ul', { class: 'eco-inv-list', role: 'list', 'aria-label': label }, items.map((row) => listRow(row, continued.get(row.id), titles.get(row.title) > 1)));
    const groups = INVESTIGATION_GROUPS.map((group) => ({ ...group, items: rows.filter((row) => groupOf(row) === group.key) })).filter((group) => group.items.length);
    const node = card({ title: 'Investigações desta entidade', subtitle: groups.map((group) => `${group.title.toLowerCase()}: ${group.items.length}`).join(' · ').replace(/^./, (c) => c.toUpperCase()), body: [...investigationsUnread(rows).map((text) => el('p', { class: 'callout callout-warning compact', 'data-testid': 'investigation-list-unread' }, [icon('alert', { size: 14 }), textSpan(text)])), ...groups.map((group) => (['closed', 'older'].includes(group.key) && groups.length > 1
      ? el('details', { class: 'inv-group' }, [el('summary', { text: `${group.title} (${group.items.length})` }), listOf(group.items, group.title)])
      : el('section', { class: 'inv-group' }, [groups.length > 1 ? el('h3', { class: 'impact-subhead', text: group.title }) : null, listOf(group.items, group.title)].filter(Boolean))))] });
    node.dataset.testid = 'investigation-list';
    return node;
  }

  function listRow(row, next, repeated) {
    const p = row.progress;
    // O título padrão já diz o objetivo e o corte. Títulos iguais se separam por quando cada uma foi aberta.
    const said = (text) => row.title.includes(text);
    const mission = p?.mission && p.group !== 'act' ? missionHref(p.mission) : null;
    const results = p?.planned ? `${p.results} de ${plural(p.planned, 'análise', 'análises')} com resultado` : null;
    return el('li', { class: 'eco-inv-item', 'data-state': row.state }, [
      el('div', { class: 'eco-inv-main' }, [
        button(row.title, { variant: 'ghost', onClick: () => openInvestigation(row.id) }),
        mutedText([said(objectiveLabel(row.objective_kind)) ? null : objectiveLabel(row.objective_kind), results, row.origin_event_id ? 'originada de evento do monitor' : null,
          said(String(row.as_of).split('-').reverse().join('/')) ? null : `corte em ${formatDate(row.as_of)}`, repeated && row.created_at ? `aberta em ${formatDateTime(row.created_at)}` : null, `atualizada em ${formatDateTime(row.updated_at)}`].filter(Boolean).join(' · '), 'span'),
        next ? mutedText(`Continuada em ${named(next)}.`, 'span') : null
      ].filter(Boolean)),
      el('div', { class: 'eco-inv-now' }, p ? [el('strong', { 'data-tone': p.tone, text: p.title }), mutedText(p.text, 'span')]
        : [tag(...stateLabel(row.state)), p === null ? mutedText('O passo atual não pôde ser lido agora.', 'span') : null].filter(Boolean)),
      mission ? linkButton('Abrir missão', ctx.href(mission), { size: 'sm', attrs: { ...attrsForHref(ctx.href(mission)), 'aria-label': `Abrir a missão de ${row.title}` } })
        : button(p?.group === 'act' && canStart() ? 'Continuar' : 'Abrir', { size: 'sm', attrs: { 'aria-label': `${p?.group === 'act' && canStart() ? 'Continuar' : 'Abrir'} ${row.title}` }, onClick: () => openInvestigation(row.id) })
    ]);
  }

  function newForm(kinds, rows = []) {
    // Uma chave por abertura do formulário: reenviar o mesmo envio não duplica a investigação.
    let requestKey = crypto.randomUUID();
    const objective = el('select', { class: 'input', name: 'objective_kind' }, kinds.map((kind) => el('option', { value: kind, text: objectiveLabel(kind) })));
    const title = el('input', { class: 'input', type: 'text', name: 'title', maxlength: '160', placeholder: 'Se vazio, usa o objetivo e a data' });
    const message = el('p', { class: 'field-error', role: 'alert', hidden: true });
    // Abrir outra igual espalha a mesma análise em dois registros: a que já está em curso é oferecida antes.
    const same = el('div', { class: 'inv-same', role: 'status', 'data-testid': 'investigation-same' });
    const offerSame = () => {
      const found = sameInvestigation(rows, { kind: objective.value, asOf: scope().as_of });
      same.hidden = !found.length;
      same.replaceChildren(...(found.length ? [mutedText(`${found.length === 1 ? 'Já há uma investigação em curso' : `Já há ${found.length} investigações em curso`} com este objetivo e este corte. ${found.length === 1 ? 'Ela foi atualizada' : 'A última foi atualizada'} em ${formatDateTime(found[0].updated_at)}.`, 'span'),
        button(found.length === 1 ? 'Continuar essa' : 'Continuar a última', { size: 'sm', attrs: { 'aria-label': `Continuar ${found[0].title}` }, onClick: () => openInvestigation(found[0].id) })] : []));
    };
    objective.addEventListener('change', offerSame);
    offerSame();
    const premises = declared?.() ?? {};
    const frozen = Object.keys(premises.premises || {}).length;
    const form = el('form', { class: 'inv-new', novalidate: 'novalidate' }, [
      field({ label: 'Objetivo', control: objective }), field({ label: 'Título', control: title, optionalLabel: true }),
      button('Abrir investigação', { variant: 'primary', type: 'submit' }),
      same, message
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const typed = title.value.trim();
      const name = typed || freshTitle(journeyTitle({ title: objectiveLabel(objective.value) }, scope().as_of), rows);
      if (name.length < 3 || /[<>]/.test(name)) { message.textContent = 'Título: de 3 a 160 caracteres, sem < ou >.'; message.hidden = false; return; }
      message.hidden = true;
      try {
        const s = scope();
        const result = await ctx.send(`${RESOURCE}/create`, { organization_id: s.organization_id, legal_entity_id: s.legal_entity_id, objective_kind: objective.value, title: name, as_of: s.as_of, premises: declared?.() ?? {}, request_key: requestKey });
        requestKey = crypto.randomUUID();
        toast(result.reused ? 'Esta investigação já estava aberta; ela foi reaproveitada.' : 'Investigação aberta.', 'success');
        await openInvestigation(result.investigation.id);
        await planIfNew(objective.value);
      } catch (error) { message.textContent = error.message; message.hidden = false; }
    });
    return card({ title: 'Nova investigação', body: [form, mutedText(`A investigação guarda a data de corte (${formatDate(scope().as_of)})${frozen ? ` e as premissas declaradas na conversa (${plural(frozen, 'operação', 'operações')} com cronograma)` : ''}. Mudar as premissas depois cria uma versão nova e avisa quais etapas ficaram para trás.`)] });
  }

  // ───────── Detalhe ─────────
  async function openInvestigation(id) {
    const mine = ++seq;
    // Releitura da mesma investigação (etapa gravada, dado completado): o que está à vista fica até a resposta chegar.
    if (detail?.investigation.id !== id) root.replaceChildren(card({ title: 'Investigação', body: [loading('Carregando a investigação…')] }));
    try {
      const result = await ctx.api(`${RESOURCE}?${params({ investigation_id: id })}`);
      if (mine !== seq) return;
      detail = result;
      renderDetail();
      onShow(result.investigation);
    } catch (error) {
      if (mine !== seq) return;
      root.replaceChildren(errorState({ title: 'Não foi possível carregar a investigação', error, onRetry: () => openInvestigation(id) }));
    }
  }

  // Link de outra tela (missão → investigação de origem): só abre investigação da entidade selecionada, lida sob a
  // permissão de quem acessa. Fora disso, mostra a lista da entidade com um aviso neutro (não diz se ela existe).
  async function openLinked(id, entity, { plan = false } = {}) {
    const mine = ++seq;
    root.replaceChildren(card({ title: 'Investigação', body: [loading('Carregando a investigação…')] }));
    let result = null;
    try { result = await ctx.api(`${RESOURCE}?${params({ investigation_id: id })}`); } catch (error) {
      if (mine === seq && ![400, 403, 404].includes(error.status)) { root.replaceChildren(errorState({ title: 'Não foi possível carregar a investigação', error, onRetry: () => openLinked(id, entity, { plan }) })); return; }
    }
    if (mine !== seq) return;
    if (result?.investigation?.legal_entity_id === entity) { detail = result; renderDetail(); onShow(result.investigation); if (plan && canStart()) await planIfNew(result.investigation.objective_kind); return; }
    await showList();
    root.prepend(el('p', { class: 'callout callout-warning compact', 'data-testid': 'investigation-link-unavailable' }, [icon('alert', { size: 14 }),
      textSpan('A investigação do link não está disponível para esta entidade na sua conta.')]));
  }

  const reload = () => openInvestigation(detail.investigation.id);

  /** Escrita com concorrência otimista: se outra pessoa mexeu antes, recarrega em vez de sobrescrever. */
  async function write(path, body, done) {
    try {
      const result = await ctx.send(`${RESOURCE}/${path}`, { organization_id: scope().organization_id, investigation_id: detail.investigation.id, ...body });
      if (done) toast(done, 'success');
      await reload();
      return result;
    } catch (error) {
      toastError(error);
      if (needsReload(error)) await reload();
      return null;
    }
  }

  const runTool = (tool, args = {}) => write('steps', { version: detail.investigation.version, tool, args }, 'Etapa registrada.');

  async function transition(action) {
    const info = detail.investigation;
    if (action === 'cancel') {
      const reason = await promptDialog({ title: 'Cancelar investigação', keep: `investigacao:${info.id}`, description: 'O registro continua guardado, mas ela deixa de aceitar etapas.', label: 'Motivo', minLength: 3, confirmLabel: 'Cancelar investigação', tone: 'danger' });
      if (!reason) return;
      await write('transition', { version: info.version, action, reason }, 'Investigação cancelada.');
      return;
    }
    if (action === 'consolidate') {
      const ok = await confirmDialog({ title: 'Consolidar a investigação', description: 'Fecha o registro: nenhuma etapa nova será aceita. O resumo conta só as etapas já gravadas; não é recomendação nem decisão.', confirmLabel: 'Consolidar' });
      if (!ok) return;
    }
    await write('transition', { version: info.version, action }, action === 'consolidate' ? 'Investigação consolidada.' : action === 'pause' ? 'Investigação interrompida.' : 'Investigação retomada.');
  }

  /** Abrir pede só o plano, uma vez por versão das premissas. Nenhuma análise nem hipótese roda sem a pessoa. */
  async function planIfNew(goal) {
    const open = detail?.investigation.state === 'open' && !detail.steps.some((step) => step.tool === 'plan_investigation' && step.premises_version === detail.investigation.premises_version);
    if (open) await runTool('plan_investigation', planArgs(goal));
  }

  // Abrir, executar, pausar e consolidar: os papéis que o banco aceita. Quem só lê vê a lista, as análises e as evidências.
  const canStart = () => ctx.can('edit_profile') || canPropose(ctx.viewer?.role);
  const readerNote = () => el('p', { class: 'muted', 'data-testid': 'investigation-reader', text: 'Abrir uma investigação cabe a quem analisa, gerencia ou administra as finanças do grupo. Você lê as que já existem.' });
  let continueKey = null;
  /** O banco só liga a continuação a uma investigação consolidada; por isso esta é fechada antes, com aviso. */
  async function continueToday() {
    const info = detail.investigation;
    const closing = info.state !== 'consolidated';
    const ok = await confirmDialog({ title: 'Continuar com corte de hoje', description: `${closing ? `Esta investigação é consolidada com o corte de ${formatDate(info.as_of)} e deixa de aceitar etapas. ` : ''}A continuação abre com o mesmo objetivo e as mesmas premissas, e lê o que está registrado hoje.`, confirmLabel: closing ? 'Consolidar e continuar' : 'Abrir continuação' });
    if (!ok) return;
    if (closing && !(await write('transition', { version: info.version, action: 'consolidate' }))) return;
    if (continueKey?.from !== info.id) continueKey = { from: info.id, key: crypto.randomUUID() };
    try {
      // Sem data: o corte é o dia do servidor, o mesmo que decide quais registros entram.
      const created = await ctx.send(`${RESOURCE}/create`, { organization_id: scope().organization_id, legal_entity_id: info.legal_entity_id, objective_kind: info.objective_kind,
        title: info.title, premises: info.premises ?? {}, supersedes_id: info.id, request_key: continueKey.key });
      await openInvestigation(created.investigation.id);
      if (detail?.investigation.id === created.investigation.id && !detail.steps.length && await runTool('plan_investigation', planArgs(info.objective_kind))) await runAvailable();
    } catch (error) { toastError(error); }
  }

  async function adoptPremises() {
    const ok = await confirmDialog({ title: 'Usar as premissas da conversa', description: 'Cria uma nova versão das premissas desta investigação. Etapas anteriores continuam gravadas e ficam marcadas como feitas sob premissas anteriores.', confirmLabel: 'Atualizar premissas' });
    if (!ok) return;
    const result = await write('premises', { version: detail.investigation.version, premises: declared() });
    if (result && result.changed === false) toast('As premissas da conversa são as mesmas desta investigação.', 'info');
  }

  async function verify(step, slot) {
    slot.replaceChildren(loading('Reexecutando a etapa…'));
    try {
      const result = await ctx.send(`${RESOURCE}/verify`, { organization_id: scope().organization_id, investigation_id: detail.investigation.id, seq: step.seq });
      const [label, tone] = VERIFY_LABEL[result.outcome] || ['Sem conclusão', 'neutral'];
      slot.replaceChildren(el('div', { class: `callout callout-${tone === 'warning' ? 'warning' : 'info'} compact`, role: 'status' }, [
        icon('info', { size: 14 }), el('span', {}, [tag(label, tone), ' ', textSpan(result.note || '')])
      ]));
      if (result.outcome === 'diverged' && result.current?.result?.blocks?.length) {
        slot.append(el('details', { class: 'eco-details' }, [el('summary', { text: 'Ver o resultado de agora (não foi gravado)' }), ...result.current.result.blocks.map(renderBlock).filter(Boolean)]));
      }
    } catch (error) { slot.replaceChildren(errorState({ title: 'Não foi possível verificar a etapa', error })); }
  }

  function exportLink() {
    const href = `/api/finance/${RESOURCE}?${params({ investigation_id: detail.investigation.id, format: 'markdown' })}`;
    return el('a', { class: 'btn btn-secondary', href, download: 'investigacao.md' }, [icon('download'), el('span', { class: 'btn-label', text: 'Baixar registro (.md)' })]);
  }

  // Relatório executivo do CFO: só de investigação consolidada, montado no servidor a partir das etapas gravadas.
  function cfoLinks(id) {
    return [['cfo-markdown', 'relatorio-cfo.md', 'Relatório do CFO (.md)'], ['cfo-csv', 'relatorio-cfo.csv', 'Relatório do CFO (.csv)'],
      ['briefing-markdown', 'briefing-decisao.md', 'Briefing de decisão (.md)'], ['briefing-csv', 'briefing-decisao.csv', 'Briefing de decisão (.csv)']].map(([format, file, label]) =>
      el('a', { class: 'btn btn-secondary', href: `/api/finance/${RESOURCE}?${params({ investigation_id: id, format })}`, download: file }, [icon('download'), el('span', { class: 'btn-label', text: label })]));
  }

  function comparisonCard(info, steps) {
    const eligible = (list) => list.filter((s) => ['get_financial_costs', 'get_debt_concentration', 'get_liquidity_commitments'].includes(s.tool));
    const options = (list) => eligible(list).map((s) => el('option', { value: String(s.seq), text: `Etapa ${s.seq} · ${toolLabel(s.tool)}` }));
    const reference = el('select', { class: 'input', 'aria-label': 'Etapa de referência' }, options(steps));
    const investigation = el('select', { class: 'input', 'aria-label': 'Investigação comparada' });
    const compared = el('select', { class: 'input', 'aria-label': 'Etapa comparada' });
    const result = el('div', { 'aria-live': 'polite' });
    let target = null;
    let targetRequest = 0;
    const load = async () => {
      result.replaceChildren(loading('Carregando investigações…'));
      try {
        const list = await ctx.api(`${RESOURCE}?${params({ legal_entity_id: info.legal_entity_id })}`);
        const rows = (list.investigations || []).filter((r) => r.id !== info.id && r.state !== 'cancelled');
        investigation.replaceChildren(...rows.map((r) => el('option', { value: r.id, text: `${r.title} · ${formatDate(r.as_of)}` })));
        if (!rows.length) { result.replaceChildren(mutedText('Não há outra investigação disponível nesta entidade.')); return; }
        if (detail?.continues && rows.some((r) => r.id === detail.continues.id)) investigation.value = detail.continues.id;
        await loadTarget();
      } catch (error) { result.replaceChildren(errorState({ title: 'Não foi possível carregar a comparação', error })); }
    };
    const loadTarget = async () => {
      const request = ++targetRequest;
      target = null;
      compared.replaceChildren();
      result.replaceChildren(loading('Carregando etapas…'));
      try {
        const loaded = await ctx.api(`${RESOURCE}?${params({ investigation_id: investigation.value })}`);
        if (request !== targetRequest) return;
        target = loaded;
        compared.replaceChildren(...options(target.steps || []));
        result.replaceChildren(mutedText(compared.options.length ? 'Escolha etapas equivalentes. O servidor confere as evidências e a compatibilidade.' : 'A investigação escolhida não tem etapa suportada.'));
      } catch (error) { if (request === targetRequest) result.replaceChildren(errorState({ title: 'Não foi possível carregar etapas', error })); }
    };
    investigation.addEventListener('change', loadTarget);
    const run = async () => {
      if (!target || !reference.value || !compared.value) { result.replaceChildren(mutedText('Selecione uma etapa em cada investigação.')); return; }
      result.replaceChildren(loading('Comparando evidências…'));
      try {
        const chosen = { reference_seq: Number(reference.value), compared_id: target.investigation.id, compared_version: target.investigation.version, compared_seq: Number(compared.value) };
        const { comparison: c } = await ctx.send(`${RESOURCE}/compare`, { organization_id: scope().organization_id, reference_id: info.id, reference_version: info.version, ...chosen });
        result.replaceChildren(
          el('p', { class: 'callout callout-info compact' }, [textSpan(c.comparable ? (c.classification === 'confirmed_same_declared_principal' ? 'Mesmo conjunto de parcelas de principal no corte e no horizonte selecionados.' : c.classification === 'same_cutoff_revision_possible' ? 'Mesmo corte: a diferença pode refletir alteração ou revisão dos registros.' : 'Cortes diferentes: diferença entre registros, sem atribuição de causa.') : 'Não comparável: não foi calculada diferença.')]),
          ...c.reasons.map((reason) => el('p', { class: 'muted', text: reason })),
          ...c.evidence.map((e) => el('p', { class: 'muted', text: `${e.title} · corte ${formatDate(e.as_of)} · premissas v${e.premises_version} · etapa ${e.seq} · evidência ${shortHash(e.result_hash)}` })),
          mutedText(`Metodologia: ${c.methodology || 'não informada'} · ${c.gaps.flat().length ? 'Há limitações registradas nas etapas.' : 'Sem lacunas registradas nas etapas.'}`),
          ...c.gaps.flat().map((gap) => mutedText(`Limitação: ${gap}`)),
          ...c.evidence.flatMap((e) => (e.sources || []).map((source) => mutedText(`Fonte de ${e.title}: ${source.label || 'Fonte registrada'}`))),
          ...(c.source_changed ? [mutedText('As referências de fonte registradas são diferentes; isso não comprova uma revisão.')] : []),
          ...c.metrics.map((m) => el('p', { text: `${m.label} (${m.currency}): referência ${m.reference} · comparada ${m.compared} · diferença ${m.difference}` })),
          mutedText(c.note),
          // O briefing refaz a comparação no servidor a partir dos mesmos identificadores; nenhum valor sai daqui.
          ...(info.state === 'consolidated' ? [el('a', { class: 'btn btn-secondary', 'data-testid': 'briefing-with-comparison', download: 'briefing-decisao-comparacao.md',
            href: `/api/finance/${RESOURCE}?${params({ investigation_id: info.id, format: 'briefing-markdown', ...Object.fromEntries(Object.entries(chosen).map(([k, v]) => [k, String(v)])) })}` },
          [icon('download'), el('span', { class: 'btn-label', text: 'Briefing de decisão com esta comparação (.md)' })])] : [])
        );
      } catch (error) { result.replaceChildren(errorState({ title: 'Não foi possível comparar', error })); }
    };
    const body = [mutedText('Compare resultados registrados nesta investigação com outra investigação da mesma entidade.'), field({ label: 'Etapa de referência', control: reference }), field({ label: 'Investigação comparada', control: investigation }), field({ label: 'Etapa comparada', control: compared }), button('Comparar investigações', { variant: 'secondary', onClick: run }), result];
    if (!eligible(steps).length) body.unshift(mutedText('Registre uma análise de custos observados ou concentração de dívida para comparar.'));
    else void load();
    return card({ title: 'Comparar investigações', body });
  }

  // Origem por evento: registrada pelo servidor na criação, imutável. Só aparece quando existe.
  function originBlock(info) {
    const lines = originLines(info);
    return lines.length ? [el('div', { class: 'callout callout-info compact', 'data-testid': 'investigation-origin' }, [icon('info', { size: 14 }),
      el('div', {}, lines.map((line) => el('p', { class: 'small', text: line })))])] : [];
  }

  // Continuação: a investigação anterior fica consolidada, com o corte dela; esta relê tudo com o corte novo.
  function chainBlock() {
    const line = (text, row) => el('p', { class: 'small inv-chain' }, [icon('layers', { size: 14 }), textSpan(text), button(named(row), { variant: 'ghost', size: 'sm', onClick: () => openInvestigation(row.id) })]);
    return [detail.continues ? line('Continua ', detail.continues) : null, detail.continued_by ? line('Continuada em ', detail.continued_by) : null].filter(Boolean);
  }

  /** Aberto pela pessoa e mantido enquanto ela registra; guarda a investigação para não reabrir em outra. */
  let filling = null;
  let gapsModule = null;
  function gapsSlot(info, steps) {
    const slot = el('div', {}, loading('Conferindo os registros…'));
    const gaps = [...new Set(steps.flatMap((step) => step.coverage_gaps ?? []))];
    (gapsModule ??= import('./investigation-gaps.js')).then(({ investigationGaps }) => { slot.replaceWith(investigationGaps(ctx, { info, gaps, onSaved: () => reload(), onClose: () => { filling = null; renderDetail(); } })); })
      .catch((error) => { gapsModule = null; slot.replaceChildren(errorState({ title: 'Não foi possível abrir os dados que faltam', error })); });
    return slot;
  }

  function renderDetail() {
    const { investigation: info, steps, freshness, next } = detail;
    const [stateText, stateTone] = stateLabel(info.state);
    const hasResult = steps.some((s) => s.status === 'ok');
    const staleOf = new Map((freshness?.steps || []).map((s) => [s.seq, s]));
    const unchecked = uncheckedText(freshness);

    const followUp = investigationFollowUp({ investigation: info, steps, next, freshness });
    const trail = investigationTrail({ investigation: info, steps, next, missions: detail.missions, viewer: ctx.viewer, followUp, newer: detail.newer, format: { money: brl, date: formatDate } });
    if (runner) trail.headline = { ...trail.headline, tone: 'accent', title: 'Executando as análises', text: runProgressText(runner), action: 'stop' };
    const writes = canStart();
    const allowed = writes ? actionsFor(info.state, { hasResult }) : [];
    const headline = trail.headline.action;
    const mission = steps.findLast((step) => missionEligible(step, info));
    const primary = { variant: 'primary' };
    const buttons = [
      headline === 'resume' ? button(ACTION_LABEL.resume, { ...primary, onClick: () => transition('resume') })
        : headline === 'plan' ? button(next?.planned ? 'Planejar de novo' : 'Planejar investigação', { ...primary, onClick: plan })
        : headline === 'run' ? button('Executar análises disponíveis', { ...primary, onClick: () => runAvailable() })
        : headline === 'stop' ? button('Parar depois desta', { onClick: (event) => { runner.stop = true; event.currentTarget.disabled = true; root.querySelector('.trail-now p').textContent = 'Parando depois da etapa em andamento…'; } })
        : headline === 'input' ? button('Informar valores', { ...primary, onClick: () => openAnalysis(trail.headline.tool, 'form') })
        : headline === 'redo' ? button(followUp.analyses.length === 1 ? 'Refazer a análise' : `Refazer ${followUp.analyses.length} análises`, { ...primary, iconName: 'refresh', onClick: () => runAvailable(followUp) })
        : headline === 'newer' ? button('Abrir a mais recente', { ...primary, iconName: 'arrowRight', onClick: () => openInvestigation(trail.headline.newer.id) })
        : headline === 'continue' ? button('Continuar com corte de hoje', { ...primary, iconName: 'arrowRight', onClick: continueToday })
        : headline === 'data' ? button(writes ? 'Completar dados' : 'Ver o que falta', { ...primary, attrs: { 'aria-expanded': String(filling === info.id) }, onClick: () => { filling = filling === info.id ? null : info.id; renderDetail(); root.querySelector('[data-testid="investigation-gaps"]')?.focus(); } })
        : headline === 'reopen' ? linkButton('Reabrir em Cenários', ctx.href(reopenScenarioHref(info)), { ...primary, iconName: 'arrowRight' })
        : headline === 'mission' ? linkButton('Abrir missão', ctx.href(missionHref(trail.headline.mission) ?? '/finance/missions.html'), primary) : null,
      writes && headline === 'reopen' && info.state === 'open' ? button('Planejar investigação', { variant: 'secondary', onClick: plan }) : null,
      mission && !trail.headline.mission ? button('Propor missão', { variant: headline === 'consolidate' ? 'primary' : 'secondary', iconName: 'flag', onClick: () => openAnalysis(mission.tool, 'mission', mission.seq) }) : null,
      !runner && allowed.includes('consolidate') ? button(ACTION_LABEL.consolidate, { variant: headline === 'consolidate' && !mission ? 'primary' : 'secondary', onClick: () => transition('consolidate') }) : null
    ];
    const premises = writes && info.state === 'open' && declared !== null;
    const more = [
      allowed.includes('pause') ? { label: ACTION_LABEL.pause, icon: 'clock', onClick: () => transition('pause') } : null,
      info.as_of < cutoffToday() && hasResult && ['open', 'paused', 'consolidated'].includes(info.state) && !detail.continued_by && writes ? { label: 'Continuar com corte de hoje', icon: 'arrowRight', onClick: continueToday } : null,
      premises ? { label: 'Usar premissas da conversa', icon: 'edit', onClick: adoptPremises } : null,
      allowed.includes('cancel') ? { label: ACTION_LABEL.cancel, icon: 'x', danger: true, onClick: () => transition('cancel') } : null
    ].filter(Boolean);
    const headCard = card({
      title: info.title,
      subtitle: `${objectiveLabel(info.objective_kind)} · ${detail.entity || 'Entidade'} · corte em ${formatDate(info.as_of)} · premissas, versão ${info.premises_version}`,
      actions: [tag(stateText, stateTone), more.length ? menu('Mais ações da investigação', more) : null].filter(Boolean),
      body: [
        trailNode(trail, { actions: buttons }),
        info.state === 'consolidated' && info.consolidation ? el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan(`Consolidada: ${consolidationText(info.consolidation)} Resumo do registro, não recomendação.`)]) : null,
        unchecked ? mutedText(unchecked) : null,
        ...originBlock(info),
        ...chainBlock(),
        el('div', { class: 'inv-links' }, [
          ...(info.state !== 'cancelled' && headline !== 'reopen' && steps.some((step) => SCENARIO_TOOLS.includes(step.tool)) ? [linkButton('Reabrir em Cenários', ctx.href(reopenScenarioHref(info)), { variant: 'secondary' })] : []),
          ...(hasResult && info.state !== 'cancelled' ? [linkButton('Ver o que mudou desde então', ctx.href(`/finance/twin.html?${new URLSearchParams({ entidade: info.legal_entity_id, desde: `investigacao:${info.id}` })}#mudancas`), { variant: 'secondary' })] : []),
          exportLink(), ...(info.state === 'consolidated' ? cfoLinks(info.id) : [])])
      ].filter(Boolean)
    });

    const evidence = buildEvidenceIndex({ investigation: info, steps });
    const compare = comparisonCard(info, steps);
    const items = [
      { id: 'analises', label: 'Análises', count: steps.length, render: () => analysesCard(info, steps, next, staleOf) },
      evidence.summary.steps ? { id: 'evidencias', label: 'Evidências', count: evidence.gaps.length || null, render: () => evidenceCard(info, steps) } : null,
      detail.missions !== undefined ? { id: 'missoes', label: 'Missões', count: detail.missions?.length ?? null, render: () => missionsCard(detail.missions) } : null,
      compare ? { id: 'comparar', label: 'Comparar', render: () => compare } : null
    ].filter(Boolean);
    // A aba e as análises abertas sobrevivem à releitura depois de cada etapa.
    pane = tabs(items, { label: 'Partes da investigação', initial: items.some((i) => i.id === tab) ? tab : 'analises', onChange: (id) => { tab = id; } });
    root.replaceChildren(
      el('div', { class: 'inv-back' }, [button('Voltar à lista', { variant: 'ghost', size: 'sm', iconName: 'chevronLeft', onClick: showList })]),
      headCard, ...(filling === info.id && info.state === 'open' ? [gapsSlot(info, steps)] : []), pane.node);
  }

  let pane = null;
  let tab = 'analises';
  /** Análises com o resultado à vista, por número da etapa. A mais recente abre sozinha; o resto fica como a pessoa deixou. */
  const opened = new Set();
  let known = null;
  let auto = null;
  const plan = () => runTool('plan_investigation', planArgs(detail.investigation.objective_kind));

  /** Leva à análise e abre o formulário pedido (valores da etapa ou proposta de missão). */
  function openAnalysis(tool, what, seqNo = null) {
    pane?.select('analises', { push: false });
    const item = root.querySelector(seqNo === null ? `[data-tool="${CSS.escape(tool)}"]` : `[data-seq="${seqNo}"]`);
    if (!item) return;
    const details = item.matches('details') ? item : item.querySelector('details');
    if (details) details.open = true;
    if (what === 'form' && !item.querySelector('.eco-params')) toggleForm(item, tool);
    if (what === 'mission') { const slot = item.querySelector('.eco-mission-slot'); if (slot && !slot.childElementCount) toggleMission(detail.steps.find((s) => s.seq === seqNo), slot); }
    item.scrollIntoView({ block: 'center' });
    item.querySelector('.eco-params input, .eco-params select, .eco-mission-slot input')?.focus({ preventScroll: true });
  }

  // Análises: o plano e o que já foi executado numa lista só. Cada linha diz a situação e abre o próprio resultado; o que
  // rodou fora do plano (outro cenário, versão anterior das premissas) vem depois, com o mesmo formato.
  function analysesCard(info, steps, next, staleOf) {
    const open = info.state === 'open' && canStart();
    if (known !== info.id) { opened.clear(); auto = null; known = info.id; }
    const last = steps.findLast((s) => s.status === 'ok' && s.tool !== 'plan_investigation')?.seq ?? null;
    if (last !== auto) { opened.delete(auto); if (last !== null) opened.add(last); auto = last; }
    const bySeq = new Map(steps.map((s) => [s.seq, s]));
    const planned = next?.planned ? next.steps : [];
    const inPlan = new Set(planned.map((p) => p.latest_seq).filter((n) => n !== null && n !== undefined));
    const others = steps.filter((s) => !inPlan.has(s.seq));
    if (!steps.length && !planned.length) return card({ title: 'Análises', body: [emptyState({ title: 'Nenhuma etapa ainda', iconName: 'layers', compact: true, text: 'O plano diz quais análises têm cobertura nos registros desta entidade e quais estão sem dado.' })] });
    return card({ title: 'Análises', subtitle: planned.length ? `O servidor decide a cobertura e calcula; aqui você ${canStart() ? 'dispara o que está pronto e ' : ''}abre cada resultado.` : 'Ainda não há plano para esta investigação.', body: [
      next?.plan_stale ? el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan('O plano foi feito sob premissas anteriores. Planeje de novo para conferir a cobertura atual.')]) : null,
      planned.length ? el('ol', { class: 'inv-list', role: 'list', 'aria-label': 'Análises do plano' }, planned.map((step) => nextItem(step, open, bySeq.get(step.latest_seq) ?? null, staleOf, info))) : null,
      // O caminho de um acontecimento não faz parte do plano: entra quando a pessoa quer ligar a investigação à economia, e dele pode nascer missão.
      open ? el('div', { class: 'inv-extra', 'data-tool': 'trace_economic_impact' }, [el('div', { class: 'form-actions' }, [
        button('Seguir um acontecimento até a dívida', { variant: 'secondary', size: 'sm', iconName: 'arrowRight', onClick: (event) => toggleForm(event.currentTarget.closest('.inv-extra'), 'trace_economic_impact') }),
        planned.length ? button('Planejar de novo', { variant: 'ghost', size: 'sm', onClick: plan }) : null].filter(Boolean))]) : null,
      others.length ? el('h3', { class: 'impact-subhead', text: planned.length ? 'Outras etapas registradas' : 'Etapas registradas' }) : null,
      others.length ? el('ol', { class: 'inv-list', role: 'list', 'aria-label': 'Outras etapas registradas' }, others.map((step) => el('li', { class: 'inv-row', 'data-seq': String(step.seq) }, [stepDetails(step, staleOf, info, { name: toolLabel(step.tool), end: tag(...statusLabel(step.status)) })]))) : null
    ].filter(Boolean) });
  }

  /** O primeiro número do resultado, para consultar sem abrir. Só repete o que o servidor formatou. */
  function firstFigure(step) {
    const item = (step.result?.blocks ?? []).find((b) => b.type === 'metrics')?.items?.[0];
    return item?.value ? `${item.label}: ${item.value}` : null;
  }
  function stepDetails(step, staleOf, info, { name, why = null, end }) {
    // Sem resultado, o motivo gravado diz mais do que o objetivo da etapa.
    const gap = step.status === 'ok' ? null : step.coverage_gaps?.[0];
    if (gap) why = gapText(gap).replace(/^./, (c) => c.toLocaleUpperCase('pt-BR'));
    const figure = firstFigure(step);
    const node = el('details', { class: 'inv-step', ...(opened.has(step.seq) ? { open: '' } : {}) }, [
      el('summary', {}, [el('span', { class: 'inv-name' }, [el('strong', { text: name }), why || figure ? el('span', { class: figure ? 'muted inv-figure' : 'muted', text: figure ?? why }) : null].filter(Boolean)), end])]);
    const fill = () => { if (node.childElementCount === 1) node.append(stepArticle(step, staleOf.get(step.seq), info)); };
    if (opened.has(step.seq)) fill();
    node.addEventListener('toggle', () => { if (node.open) { fill(); opened.add(step.seq); } else opened.delete(step.seq); });
    return node;
  }

  // Explorador de evidências: índice cruzado do que as etapas gravaram (fontes, metodologias, lacunas, premissas
  // anteriores). Só reorganiza o registro; não calcula valor, não decide suficiência e não completa o que falta.
  const SOURCE_LIST_CAP = 12;
  function evidenceCard(info, steps) {
    const index = buildEvidenceIndex({ investigation: info, steps });
    if (!index.summary.steps) return null;
    const notes = [];
    if (index.outdated.length) notes.push(el('p', { class: 'callout callout-warning compact' }, [icon('clock', { size: 14 }), textSpan(`${cap(stepRefs(index.outdated.map((o) => o.seq)))} ${index.outdated.length > 1 ? 'foram executadas' : 'foi executada'} sob premissas anteriores às vigentes: vale como histórico, não como o estado atual.`)]));
    if (index.without_result.length) notes.push(el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(`Sem resultado: ${index.without_result.map((o) => `${stepRefs([o.seq])} (${statusLabel(o.status)[0].toLowerCase()})`).join('; ')}. O que falta continua declarado como lacuna, nunca como zero.`)]));
    if (index.without_sources.length) notes.push(mutedText(`Sem fonte registrada em ${stepRefs(index.without_sources.map((o) => o.seq))}.`));

    const sourceGroups = BASIS_ORDER.map((basis) => {
      const items = index.sources.filter((source) => source.basis === basis);
      if (!items.length) return null;
      return el('div', {}, [
        el('h4', { class: 'impact-subhead', text: `${BASIS_GROUP_LABEL[basis]} (${items.length})` }),
        el('ul', { class: 'impact-list', role: 'list' }, [
          ...items.slice(0, SOURCE_LIST_CAP).map((source) => el('li', {}, [
            source.href && String(source.href).startsWith('/finance/') ? el('a', { href: source.href, text: source.label }) : el('span', { text: source.label }),
            mutedText(` · ${stepRefs(source.seqs)}${source.collected_at ? ` · coletada em ${formatDate(source.collected_at)}` : ''}${source.status === 'stale' ? ' · defasada' : ''}${source.seqs.length && !source.current_seqs.length ? ' · só em etapa de premissas anteriores' : ''}`, 'span')
          ])),
          items.length > SOURCE_LIST_CAP ? el('li', { class: 'muted', text: `e mais ${items.length - SOURCE_LIST_CAP}` }) : null
        ].filter(Boolean))
      ]);
    }).filter(Boolean);

    const sections = [
      el('details', { class: 'eco-details', 'data-evidence': 'sources' }, [el('summary', { text: `Fontes (${index.sources.length})` }),
        ...(sourceGroups.length ? sourceGroups : [mutedText('Nenhuma etapa registrou fonte. Sem fonte, o resultado não tem como ser conferido.')])]),
      el('details', { class: 'eco-details', 'data-evidence': 'methodologies' }, [el('summary', { text: `Metodologias (${index.methodologies.length})` }),
        index.methodologies.length
          ? el('ul', { class: 'impact-list', role: 'list' }, index.methodologies.map((m) => el('li', {}, [
            el('strong', { text: m.label }), mutedText(` (${m.id}) · ${stepRefs(m.seqs)}`, 'span'), m.note ? mutedText(m.note) : null
          ].filter(Boolean))))
          : mutedText('Nenhuma etapa declarou metodologia.')]),
      el('details', { class: 'eco-details', 'data-evidence': 'gaps', ...(index.gaps.length ? { open: '' } : {}) }, [el('summary', { text: `Lacunas (${index.gaps.length})` }),
        index.gaps.length
          ? el('ul', { class: 'impact-list', role: 'list' }, index.gaps.map((gap) => el('li', {}, [textSpan(gapText(gap.text)), mutedText(` · ${stepRefs(gap.seqs)}${gap.current_seqs.length ? '' : ' · só em etapa de premissas anteriores'}`, 'span')])))
          : mutedText('Nenhuma etapa registrou lacuna. Isso não prova que o dado está completo: veja a suficiência do plano.')])
    ];
    return card({ title: 'Explorador de evidências', subtitle: evidenceSummaryText(index), body: [...notes, ...sections] });
  }

  // Missões originadas desta investigação: só as que o servidor vinculou pela proveniência atestada
  // (origin.investigation), na mesma entidade. Proposta, aprovação, execução e resultado são coisas diferentes.
  function missionsCard(missions) {
    if (missions === undefined) return null;
    const body = missions === null
      ? [mutedText('Não foi possível consultar as missões desta investigação agora. Isso não significa que não existam.')]
      : missions.length
        ? [el('ul', { class: 'impact-list', role: 'list' }, missions.map((m) => {
          const href = missionHref(m);
          return el('li', { 'data-testid': 'investigation-mission' }, [
            href ? el('a', { href, ...attrsForHref(href), text: m.objective || 'Missão' }) : el('span', { text: m.objective || 'Missão' }), ' ',
            tag(missionStateLabel(m.state), 'neutral'),
            Number.isInteger(Number(m.step_seq)) && m.step_seq !== null ? mutedText(` A partir da etapa ${m.step_seq}.`) : null
          ].filter(Boolean));
        })), mutedText('Propor não aprova nada. A aprovação é humana, na missão; a execução só cria a tarefa interna de revisão.')]
        : [mutedText('Nenhuma missão foi proposta a partir desta investigação.'), mutedText(missionGapText({ steps: detail.steps, investigation: detail.investigation, role: ctx.viewer?.role })),
          missionNeedsEvent({ steps: detail.steps, investigation: detail.investigation, role: ctx.viewer?.role }) ? el('div', { class: 'form-actions' }, [button('Seguir um acontecimento até a dívida', { variant: 'secondary', size: 'sm', iconName: 'arrowRight', onClick: () => openAnalysis('trace_economic_impact', 'form') })]) : null].filter(Boolean);
    return card({ title: 'Missões originadas desta investigação', body });
  }

  // Execução coordenada: uma etapa por vez, pela mesma API atestada; recalcula o plano depois de cada uma.
  // Não executa etapa que precisa de valores, que já tem resultado nesta versão nem que aguarda dependência.
  // Interromper mantém o que já foi gravado; a retomada parte do que falta.
  let runner = null;
  // `followUp`: refaz primeiro o plano e as análises feitas antes de registros novos, com os parâmetros que cada uma já
  // tinha; depois segue para o que o plano novo liberou. O resultado anterior continua gravado.
  async function runAvailable(followUp = null) {
    if (runner) return;
    const id = detail.investigation.id;
    const redo = followUp ? [{ tool: 'plan_investigation', args: followUp.plan }, ...followUp.analyses] : [];
    runner = { stop: false, done: 0, failed: 0, attempted: new Set(), currentLabel: null };
    const limit = 12 + redo.length;
    filling = null;
    try {
      while (!runner.stop && runner.done < limit && detail?.investigation.id === id && detail.investigation.state === 'open') {
        const step = redo.shift() ?? eligibleToRun(detail.next).find((s) => !runner.attempted.has(s.tool));
        if (!step) break;
        runner.attempted.add(step.tool);
        runner.currentLabel = toolLabel(step.tool);
        renderDetail();
        const result = await write('steps', { version: detail.investigation.version, tool: step.tool, args: step.args ?? {} });
        if (result) { runner.done += 1; continue; }
        // Falha intermediária (sessão, limite de uso, rede, conflito): a gravação pode ter ocorrido antes da resposta
        // se perder. Reconcilia pelo servidor e para; repetir fica para a pessoa, depois de ver o estado real.
        runner.failed += 1;
        runner.failedLabel = toolLabel(step.tool);
        try { await reload(); } catch { /* o aviso do erro já foi mostrado */ }
        break;
      }
    } finally {
      const summary = runProgressText({ ...runner, currentLabel: null, finished: true });
      runner = null;
      if (detail?.investigation.id === id) renderDetail();
      toast(summary, 'info');
    }
  }

  function nextItem(step, open, result, staleOf, info) {
    const blocked = step.status === 'blocked_by_dependency';
    const uncovered = step.ready === false || step.status === 'no_coverage';
    let tail;
    const waiting = (step.waiting_on || []).length > 0;
    const another = step.needs_input && open && hasParamForm(step.tool) && step.done ? button('Outro cenário', { size: 'sm', variant: 'ghost', onClick: () => toggleForm(item, step.tool) }) : null;
    if (step.outcome === 'complete') tail = another ?? tag('Com resultado', 'success');
    else if (step.outcome === 'partial') tail = another ?? tag('Resultado parcial', 'warning');
    else if (uncovered) tail = tag('Sem cobertura', 'warning');
    else if (open && !detail.next?.plan_stale && step.args?.scenarios && !waiting && !blocked) tail = button('Executar cenário do plano', { size: 'sm', variant: 'secondary', onClick: () => runTool(step.tool, step.args) });
    // Valor que não serviu pede outro valor: repetir a etapa vazia não ajudaria.
    else if ((step.outcome === 'no_coverage' || step.outcome === 'error') && open && step.needs_input && hasParamForm(step.tool)) tail = button('Informar outros valores', { size: 'sm', variant: 'secondary', onClick: () => toggleForm(item, step.tool) });
    else if (step.outcome === 'no_coverage' || step.outcome === 'error') tail = open && canRunNext(step, detail.investigation.state) ? button('Executar de novo', { size: 'sm', variant: 'ghost', onClick: () => runTool(step.tool, step.args ?? {}) }) : tag(step.outcome === 'error' ? 'Não concluída' : 'Sem resultado', 'warning');
    else if (blocked) tail = tag('Aguarda outra etapa', 'warning');
    else if (step.needs_input && open && hasParamForm(step.tool)) tail = button('Informar parâmetros', { size: 'sm', variant: 'secondary', onClick: () => toggleForm(item, step.tool) });
    else if (step.needs_input) tail = tag(canStart() ? 'Precisa de valores seus' : 'Precisa de valores', 'neutral');
    else if (canRunNext(step, detail.investigation.state) && open) tail = button('Executar', { size: 'sm', onClick: () => runTool(step.tool, step.args ?? {}) });
    // Sem comando na linha (quem só lê, ou investigação encerrada), a situação é dita: a ausência de resultado não é um resultado.
    else tail = tag('Não executada', 'neutral');
    const note = uncovered ? step.note : blocked ? 'Depende de uma etapa do plano que está sem cobertura.' : waiting && !step.done ? `Depende de ${step.waiting_on.map(toolLabel).join(', ')}, ainda sem resultado nesta versão das premissas.`
      : step.outcome === 'no_coverage' ? 'A última execução não encontrou dado; consolidar não preenche esta lacuna.'
      : (step.partial_dependencies || []).length ? `Usa ${step.partial_dependencies.map(toolLabel).join(', ')}, que tem resultado parcial; esta leitura não passa de parcial.` : step.needs_input && !step.done ? (hasParamForm(step.tool) ? `${canStart() ? 'Exige valores seus' : 'Exige valores declarados por quem analisa'}. Eles entram como hipótese declarada desta etapa, com unidade, e o servidor calcula.` : 'Exige preparação na conversa; a investigação não prepara ação.') : null;
    const item = el('li', { class: 'inv-row', 'data-tool': step.tool, ...(result ? { 'data-seq': String(result.seq) } : {}) });
    const why = step.why || null;
    if (result) {
      const state = step.outcome === 'complete' ? tag('Com resultado', 'success') : step.outcome === 'partial' ? tag('Resultado parcial', 'warning') : tag(...statusLabel(result.status));
      item.append(stepDetails(result, staleOf, info, { name: toolLabel(step.tool), why, end: state }), ...(tail && !tail.classList.contains('tag') ? [el('div', { class: 'inv-extra' }, [tail])] : []), ...(note ? [mutedText(note)] : []));
    } else item.append(el('div', { class: 'inv-pending' }, [el('div', { class: 'inv-name' }, [el('strong', { text: toolLabel(step.tool) }), why ? mutedText(why, 'span') : null, note ? mutedText(gapText(note), 'span') : null].filter(Boolean)), tail ?? '']));
    return item;
  }

  // Formulário dos parâmetros da etapa: espelha o esquema da ferramenta; o servidor valida e calcula.
  async function toggleForm(item, tool) {
    const existing = item.querySelector('.eco-params');
    if (existing) { existing.remove(); return; }
    // Cláusula e operação entram pelo que está registrado hoje. Fechar ou trocar de investigação durante a leitura encerra o pedido.
    let choices = {};
    if (hasParamChoices(tool)) {
      const wait = el('div', { class: 'eco-params' }, [loading('Lendo o que está registrado…')]);
      item.append(wait);
      choices = await readParamChoices(ctx, tool, detail.investigation);
      if (!wait.isConnected) return;
      wait.remove();
    }
    const { nodes: grid, spec, read } = paramFields(tool, { ...choices, debtOf: (field) => clauseDebtField(ctx, { ...field, on: detail.investigation.as_of }) });
    const message = el('p', { class: 'callout callout-warning compact', role: 'alert', hidden: true });
    const form = el('form', { class: 'eco-params eco-premises', novalidate: 'novalidate' }, [
      mutedText(`${spec.title}. ${spec.intro ?? 'Valores declarados por você para esta etapa: são hipóteses, não observações, e ficam registrados com o resultado.'}`),
      el('div', { class: 'impact-form-grid' }, grid), message,
      el('div', { class: 'form-actions' }, [button(spec.submit ?? 'Executar com estes valores', { variant: 'primary', type: 'submit' }), button('Cancelar', { variant: 'ghost', onClick: () => form.remove() })])
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const built = read();
      if (built.errors) { message.textContent = built.errors.join(' '); message.hidden = false; return; }
      message.hidden = true;
      if (tool === 'compare_cdi_scenarios') {
        const { id, objective_kind } = detail.investigation;
        const planned = await runTool('plan_investigation', { ...planArgs(objective_kind), cdi_scenarios: built.args.scenarios });
        if (!planned || detail.investigation.id !== id || detail.investigation.version !== planned.version) return;
      }
      await runTool(tool, built.args);
    });
    item.append(form);
    form.querySelector('input, select:not(:disabled)')?.focus();
  }

  // Missão a partir da etapa (ARA-43/ARA-52): a regra é a de mission-origins.mjs. O servidor confere tudo de novo e reproduz a etapa;
  // aqui só se decide se o botão aparece.
  const missionEligible = (step, info) => stepOriginatesMission(step, info, ctx.viewer?.role);

  function toggleMission(step, slot) {
    if (slot.firstChild) { slot.replaceChildren(); return; }
    const amount = el('input', { class: 'input', name: 'threshold_amount', inputmode: 'decimal', placeholder: 'Ex.: 50000,00', autocomplete: 'off' });
    const source = el('input', { class: 'input', name: 'threshold_source', placeholder: 'Ex.: Política de tesouraria, item 3', maxlength: '300', autocomplete: 'off' });
    const message = el('p', { class: 'callout callout-warning compact', role: 'alert', hidden: true });
    const outcome = el('div', { 'aria-live': 'polite' });
    const form = el('form', { class: 'eco-params eco-premises', novalidate: 'novalidate', 'aria-label': 'Preparar proposta de missão' }, [
      mutedText(`A proposta usa esta etapa (${step.seq}) como origem: o servidor confere a investigação, reproduz o resultado com as mesmas premissas e recalcula a leitura. ${MISSION_BOUNDARY}`),
      el('div', { class: 'impact-form-grid' }, [
        field({ label: 'Limite de materialidade (R$)', control: amount, required: true, hint: step.tool === 'trace_economic_impact' ? 'Diferença estimada a partir da qual a empresa quer revisão. Vale nas parcelas; sem parcela no período, no saldo em reais.' : 'Diferença nas parcelas a partir da qual a empresa quer revisão.' }),
        field({ label: 'Fonte do limite', control: source, required: true, hint: 'De onde vem o limite: política, ata ou decisão.' })
      ]),
      message,
      el('div', { class: 'form-actions' }, [button('Confirmar e preparar proposta', { variant: 'primary', type: 'submit' }), button('Cancelar', { variant: 'ghost', onClick: () => slot.replaceChildren() })]),
      outcome
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const parsed = thresholdFromForm(amount.value);
      const errors = [parsed.ok ? null : parsed.error, source.value.trim().length < 3 ? 'Fonte do limite: informe de onde vem.' : null].filter(Boolean);
      if (errors.length) { message.textContent = errors.join(' '); message.hidden = false; return; }
      message.hidden = true;
      try {
        const response = await ctx.send('economic-investigations/propose-mission', { organization_id: scope().organization_id, investigation_id: detail.investigation.id,
          investigation_version: detail.investigation.version, seq: step.seq, threshold_amount: parsed.value, threshold_source: source.value.trim(), confirm: true });
        if (!response.ok) {
          outcome.replaceChildren(el('p', { class: 'callout callout-attention compact' }, [icon('info', { size: 14 }), textSpan(proposeReasonText(response.reason))]));
          return;
        }
        const text = response.investigation_linked === false ? response.link_note
          : response.reused ? 'Esta etapa já originou uma proposta aberta. Ela está em Missões, aguardando decisão.'
          : 'Proposta preparada com esta investigação como origem. Ela aguarda aprovação de outra pessoa em Missões; nada foi executado.';
        outcome.replaceChildren(el('p', { class: 'callout callout-info compact', role: 'status' }, [icon('check', { size: 14 }), textSpan(text)]));
      } catch (error) {
        if (error?.code === 'investigation_version_conflict') { toast('A investigação mudou. Recarregando.'); await openInvestigation(detail.investigation.id); return; }
        message.replaceChildren(textSpan(error?.message || 'Não foi possível preparar a proposta.'),
          ...(error?.code === 'mission_other_indicator_open' ? [' ', el('a', { href: ctx.href('/finance/missions.html'), text: 'Ver as missões em andamento' })] : [])); message.hidden = false;
      }
    });
    slot.replaceChildren(form);
  }

  /** Antes e depois de refazer: repete o primeiro número e as lacunas que cada execução gravou, sem calcular diferença. */
  function redoneNote(before, step) {
    const [was, is] = [firstFigure(before), firstFigure(step)];
    const gaps = (s) => { const own = ownGaps(s.coverage_gaps).length; return own ? plural(own, 'lacuna', 'lacunas') : 'sem lacuna'; };
    return el('dl', { class: 'inv-redone', 'data-testid': 'step-redone' }, [
      el('div', {}, [el('dt', { text: `Antes, na etapa ${before.seq}` }), el('dd', { text: [was, gaps(before)].filter(Boolean).join(' · ') })]),
      el('div', {}, [el('dt', { text: 'Agora' }), el('dd', { text: [is, gaps(step)].filter(Boolean).join(' · ') })])
    ]);
  }

  function stepArticle(step, signal, info) {
    const missionSlot = el('div', { class: 'eco-mission-slot' });
    const stale = freshnessText(signal);
    const slot = el('div', { class: 'eco-verify', 'aria-live': 'polite' });
    const blocks = (step.result?.blocks || []).map(renderBlock).filter(Boolean);
    const before = step.status === 'ok' && step.tool !== 'plan_investigation' ? previousExecution(detail.steps, step) : null;
    const evidence = el('details', { class: 'eco-details' }, [
      el('summary', { text: 'Evidência desta etapa' }),
      el('dl', { class: 'eco-metrics' }, [
        el('dt', { text: 'Executada em' }), el('dd', { text: formatDateTime(step.executed_at) }),
        el('dt', { text: 'Corte' }), el('dd', { text: formatDate(step.as_of || info.as_of) }),
        el('dt', { text: 'Premissas' }), el('dd', { text: `versão ${step.premises_version}${step.premises_version !== info.premises_version ? ' (anterior à atual)' : ''}` }),
        el('dt', { text: 'Metodologias' }), el('dd', { text: (step.methodologies || []).length ? step.methodologies.map((id) => `${methodologyLabel(id)} (${id})`).join('; ') : 'Não declaradas' }),
        el('dt', { text: 'Registro do resultado' }), el('dd', { text: shortHash(step.result_hash) })
      ]),
      (step.sources || []).length ? el('ul', { class: 'impact-list', role: 'list' }, step.sources.map((source) => el('li', {}, [source.basis ? basisTag(source.basis) : null, ' ', source.href && String(source.href).startsWith('/finance/') ? el('a', { href: source.href, text: source.label }) : textSpan(source.label || 'Fonte')]))) : mutedText('Sem fontes registradas nesta etapa.')
    ]);
    return el('article', { class: 'inv-result', 'aria-label': `Etapa ${step.seq}: ${toolLabel(step.tool)}` }, [
      mutedText(`Etapa ${step.seq}, executada em ${formatDateTime(step.executed_at)}.`),
      step.status === 'error' ? el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan('A etapa não foi concluída e não gerou resultado. Nada foi estimado no lugar.')]) : null,
      stale ? el('p', { class: 'callout callout-warning compact' }, [icon('clock', { size: 14 }), textSpan(stale)]) : null,
      before ? redoneNote(before, step) : null,
      ...(step.coverage_gaps || []).length ? [el('div', { class: 'eco-gaps' }, [el('strong', { text: 'Lacunas de cobertura' }), el('ul', { class: 'impact-list', role: 'list' }, step.coverage_gaps.map((gap) => el('li', { text: gapText(gap) })))])] : [],
      ...blocks,
      evidence,
      el('div', { class: 'form-actions' }, [button('Verificar etapa', { size: 'sm', onClick: () => verify(step, slot) }),
        missionEligible(step, info) ? button('Preparar proposta de missão', { size: 'sm', variant: 'secondary', iconName: 'flag', onClick: () => toggleMission(step, missionSlot) }) : null]),
      slot,
      missionSlot
    ]);
  }

  // Jornada vinda da conversa: abre (ou reaproveita) a investigação com o mesmo objetivo, entidade, corte e premissas
  // declaradas e pede o plano ao servidor. Nada da resposta da conversa é gravado.
  const journeyKeys = new Map();
  // `origin`: escopo e premissas da análise que gerou o botão, capturados quando a pergunta foi feita, não no clique.
  // Trocar entidade, data ou premissas depois da resposta não muda o que é salvo a partir dela.
  async function startJourney(journey, origin = { scope: scope(), premises: declared?.() ?? {} }) {
    const s = origin.scope;
    const premises = origin.premises ?? {};
    const identity = journeyIdentity(journey, s, premises);
    if (!journeyKeys.has(identity)) journeyKeys.set(identity, crypto.randomUUID());
    root.replaceChildren(card({ title: journey.title, body: [loading('Abrindo a investigação…')] }));
    const create = () => ctx.send(`${RESOURCE}/create`, { organization_id: s.organization_id, legal_entity_id: s.legal_entity_id, objective_kind: journey.kind,
      title: journeyTitle(journey, s.as_of), as_of: s.as_of, premises, request_key: journeyKeys.get(identity) });
    try {
      let result;
      try { result = await create(); } catch (error) {
        // A chave já foi usada com conteúdo diferente no servidor: nunca reaproveitar; abrir outra investigação.
        if (error.code !== 'investigation_conflict') throw error;
        journeyKeys.set(identity, crypto.randomUUID());
        result = await create();
      }
      await openInvestigation(result.investigation.id);
      // Investigação reaproveitada já consolidada ou cancelada: é recuperada como registro, sem etapa nova.
      await planIfNew(journey.kind);
    } catch (error) { root.replaceChildren(errorState({ title: 'Não foi possível abrir a investigação', error, onRetry: () => startJourney(journey, origin) })); }
  }

  // Evento material → investigação. O servidor resolve o evento sob o acesso da pessoa e garante uma investigação ativa
  // por evento: clique repetido, outra aba ou outra pessoa recuperam a mesma. Uma chave por evento nesta tela.
  // Abrir pede só o plano (objetivo "evento"); nenhuma etapa que dependa de hipótese é executada sem a pessoa.
  const eventKeys = new Map();
  async function startFromEvent(eventId, s = scope()) {
    if (!eventKeys.has(eventId)) eventKeys.set(eventId, crypto.randomUUID());
    root.replaceChildren(card({ title: 'Investigação do evento', body: [loading('Abrindo a investigação do evento…')] }));
    const open = () => ctx.send(`${RESOURCE}/from-event`, { organization_id: s.organization_id, legal_entity_id: s.legal_entity_id, event_id: eventId, request_key: eventKeys.get(eventId) });
    try {
      let result;
      try { result = await open(); } catch (error) {
        if (error.code !== 'investigation_conflict') throw error;
        eventKeys.set(eventId, crypto.randomUUID());
        result = await open();
      }
      toast(result.created ? 'Investigação do evento aberta.' : 'Este evento já tinha uma investigação; ela foi aberta.', 'success');
      await openInvestigation(result.investigation.id);
      if (detail?.investigation.id === result.investigation.id) await planIfNew('event');
    } catch (error) { root.replaceChildren(errorState({ title: 'Não foi possível abrir a investigação do evento', error, onRetry: () => startFromEvent(eventId, s) })); }
  }

  return { node: root, refresh: showList, showing: () => Boolean(detail), startJourney, openLinked, startFromEvent };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Área Investigações (/finance/investigations.html): o mesmo painel de investigações salvas da Central,
 * como objeto de trabalho próprio. Nada é recalculado aqui; o servidor executa cada etapa.
 * Aceita ?entidade=&investigacao= (os mesmos parâmetros da Central).
 */
export async function economicInvestigationsPage(ctx) {
  const { economicEntitySelect, entitiesGate, entityName, loadEntities } = await import('./entities.js');
  const { keepReturnPoint } = await import('./return-point.js');
  const { cutoffHint, cutoffToday } = await import('../core.js');
  const entities = await loadEntities(ctx);
  ctx.header({ title: 'Investigações econômicas', subtitle: 'Cada uma guarda premissas, análises, fontes e lacunas. Nada é decidido por ela.' });
  const root = el('div', { class: 'stack' });
  if (!entities.available || !entities.rows.length) {
    root.append(entitiesGate(ctx, entities, { text: 'Uma investigação precisa de uma entidade jurídica. Cadastre ou libere uma entidade para a sua conta.' }));
    return root;
  }
  const entitySelect = economicEntitySelect(entities);
  const asOf = el('input', { class: 'input', type: 'date', name: 'as_of', max: cutoffToday(), value: cutoffToday() });
  const scope = () => ({ organization_id: ctx.organization.id, legal_entity_id: entitySelect.value, as_of: asOf.value });
  const filters = el('div', { class: 'eco-scope' }, [field({ label: 'Entidade', control: entitySelect }), field({ label: 'Data de corte', control: asOf, hint: cutoffHint('Novas investigações usam só o que se sabia nesta data.') })]);
  const hint = el('p', { class: 'muted' }, [textSpan('Para perguntar em linguagem natural, use a '), el('a', { href: ctx.href('/finance/economic-center.html'), text: 'Central econômica' }), textSpan('. Para simular choques, use '), el('a', { href: ctx.href('/finance/economic-impact.html'), text: 'Cenários' }), textSpan('.')]);
  // O endereço acompanha a investigação aberta: recarregar, voltar de outra tela ou enviar o link leva ao mesmo lugar.
  const onShow = (info) => {
    // Entidade e data são de quem começa uma investigação; a aberta tem as dela, no próprio cartão.
    for (const node of [filters, hint]) node.hidden = Boolean(info);
    const url = new URL(location.href);
    if (info) { url.searchParams.set('entidade', info.legal_entity_id); url.searchParams.set('investigacao', info.id); } else url.searchParams.delete('investigacao');
    if (url.href !== location.href) history.replaceState(null, '', url.pathname + url.search + url.hash);
  };
  const panel = investigationsPanel({ ctx, scope, declared: null, onShow });
  const entry = new URLSearchParams(location.search);
  const wantedEntity = entry.get('entidade');
  if (wantedEntity && [...entitySelect.options].some((o) => o.value === wantedEntity)) entitySelect.value = wantedEntity;
  const wantedDay = entry.get('corte');
  if (/^\d{4}-\d{2}-\d{2}$/.test(wantedDay ?? '') && wantedDay <= cutoffToday()) asOf.value = wantedDay;
  // Partida vinda do Twin, de um cenário ou de um sinal: só prepara. Criar é um clique, com entidade e data à vista.
  const journey = journeyById(entry.get('iniciar'));
  const starts = ctx.can('edit_profile') || canPropose(ctx.viewer?.role);
  const start = journey && starts ? card({ title: `Nova investigação: ${journey.title}`, subtitle: 'Confira a entidade e a data acima. O servidor monta o plano; as etapas ficam guardadas.', body: [
    el('div', { class: 'form-actions' }, [
      button('Abrir esta investigação', { variant: 'primary', iconName: 'arrowRight', onClick: () => { start.remove(); return panel.startJourney(journey, { scope: scope(), premises: {} }); } }),
      button('Dispensar', { variant: 'ghost', onClick: () => start.remove() })])] }) : null;
  if (start) start.dataset.testid = 'investigation-start';
  entitySelect.addEventListener('change', () => panel.refresh());
  asOf.addEventListener('change', () => { if (!panel.showing()) panel.refresh(); });
  root.append(filters, hint,
    ...(start ? [start] : []),
    panel.node
  );
  keepReturnPoint(ctx, root, () => ({ at: 'de Investigações', back: panel.showing() ? 'Voltar à investigação' : 'Voltar às investigações', entity: panel.showing() ? null : entityName(entities, entitySelect.value) }));
  const wanted = String(entry.get('investigacao') ?? '').toLowerCase();
  // `plano=1`: a investigação acabou de ser criada em outra tela; o plano dela é montado aqui, uma vez, como nas demais entradas.
  const plan = entry.get('plano') === '1';
  if (plan) { const url = new URL(location.href); url.searchParams.delete('plano'); history.replaceState(null, '', url.pathname + url.search + url.hash); }
  if (wanted && UUID.test(wanted) && entitySelect.value === wantedEntity) panel.openLinked(wanted, wantedEntity, { plan });
  else panel.refresh();
  return root;
}
