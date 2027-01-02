// Provider / Bank Relationship Management: memória institucional do provedor.
//
// Tudo aqui é fato do histórico da própria empresa (convites, propostas,
// contratos, facilities, issues) ou avaliação definida por ela. O Arandu não
// atribui nota nem recomenda instituição; o scorecard é do cliente, com
// critérios e pesos dele, e o resultado é rotulado assim.

import { debtClosed, endingsUnread, replacedBy } from '../../../lib/finance/settled-contracts.mjs';
import { unreadNote } from './shared/unread-note.js';
import { linkAttrs } from '../../../lib/finance/record-links.mjs';
import { el, icon, formatDate, moneyIn, percent, textSpan, textStrong, renewalStage, plural } from '../core.js';
import { button, tag, field, fieldsBlocked, drawer, toast, loading, errorState, moneyBlocked, onSubmit, mutedText, rateControl, toastError } from '../ui.js';
import { CONTRACT_CATEGORIES } from '../../../lib/finance/contract-terms.mjs';
import { relationshipContext, relationshipSummary, relationshipCoverageSection } from './relationship-context.js';
import { entityTree } from '../../../lib/finance/entities.mjs';
import { entitiesReady, loadEntities, entityName } from './entities.js';
import { groupContracts } from './contract-field.js';
import { crmWorkspace } from './crm-workspace.js';
import { relationshipTimeline } from './relationship-timeline.js';
import { canRenegotiate, renegotiationButton } from './shared/renegotiation.js';

const ISSUE_SEVERITY = { low: ['Baixa', 'neutral'], medium: ['Média', 'warning'], high: ['Alta', 'danger'] };
const ISSUE_STATUS = { open: 'Aberta', in_progress: 'Em andamento', resolved: 'Resolvida', cancelled: 'Cancelada' };
const ISSUE_CATEGORY = { service: 'Serviço', billing: 'Cobrança', implementation: 'Implantação', compliance: 'Compliance', documentation: 'Documentação', other: 'Outra' };
const REL_STATUS = { prospect: 'Prospecção', active: 'Ativo', inactive: 'Inativo' };

function metric(label, value, definition) {
  return el('div', { class: 'portfolio-stat' }, [el('span', { class: 'portfolio-stat-label', text: label }), el('strong', { class: 'portfolio-stat-value', text: value }), mutedText(definition, 'span')]);
}

export async function openProviderRelationship(ctx, provider, {initialDetail = null} = {}) {
  const entities = await loadEntities(ctx);
  const body = el('div', { class: 'stack contract-center' }, loading('Carregando relacionamento…'));
  const dialog = drawer({ title: provider.name, subtitle: 'Relacionamento da sua empresa com esta instituição: contratos, negociações, contatos e pendências.', body, className: 'drawer-wide', onClose: () => { const url = new URL(location.href); if (url.searchParams.get('provider_id') === provider.id) { url.searchParams.delete('provider_id'); history.replaceState(null, '', url.pathname + url.search + url.hash); } } });
  const write = ctx.can('edit_profile');
  import('./copilot.js').then((m) => { m.setCopilotContext({ type: 'provider', id: provider.id, label: provider.name }); dialog.addEventListener('close', () => m.clearCopilotContext(provider.id)); });
  let generation = 0;
  const endpoint = `provider-relationship?organization_id=${ctx.orgId}&provider_id=${encodeURIComponent(provider.id)}`;
  const load = async () => {
    const epoch = ++generation;
    body.replaceChildren(loading('Carregando relacionamento…'));
    try {
      const detail = initialDetail || await ctx.api(endpoint);
      initialDetail = null;
      if (epoch === generation && dialog.isConnected) body.replaceChildren(...render(detail, epoch));
    } catch (error) {
      if (epoch === generation && dialog.isConnected) body.replaceChildren(errorState({ error, onRetry: load }));
    }
  };
  const after = (message) => { toast(message); load(); };

  function render(detail, epoch) {
    const m = detail.metrics;
    const d = m.definitions;
    const header = el('div', { class: 'cc-head' });
    const startBox = el('div');
    const attention = el('div');
    const records = el('section', { class: 'cc-section', 'aria-labelledby': 'rel-records' });
    // Agenda comercial e tarifas no recorte da instituição: mesmas fontes da Central.
    const signals = __ARANDU_DEMO__ ? null : el('div');
    if (signals) import('./context-signals.js').then((m) => { if (signals.parentNode) signals.replaceWith(m.providerContextSection(ctx, provider)); }).catch(() => signals.remove());
    const sections = [header, startBox, attention, signals, records].filter(Boolean);
    const pending = new Set();
    const pageErrors = {};
    const controls = (section) => {
      const page = detail.pages?.[section];
      const label = section === 'tasks' ? 'tarefas abertas carregadas' : 'contratos carregados';
      const area = el('div', { class: `stack rel-${section}-pages` });
      if (!page) return area;
      area.append(el('p', { class: 'muted small', role: 'status', text: `${detail[section].length} ${label}${page.has_more ? ' · há mais nesta instituição' : ' · consulta concluída neste filtro'}. Atualize para rever alterações.` }));
      if (!page.has_more) return area;
      const more = button(`Carregar mais ${section === 'tasks' ? 'tarefas' : 'contratos'}`, { size: 'sm', onClick: async () => {
        if (pending.has(section)) return;
        pending.add(section);
        more.disabled = true;
        area.setAttribute('aria-busy', 'true');
        try {
          const next = await ctx.api(`${endpoint}&section=${section}&limit=50&cursor=${encodeURIComponent(page.next_cursor)}`);
          if (epoch !== generation || !dialog.isConnected) return;
          if (!Array.isArray(next.rows) || !next.rows.every(row => row && typeof row.id === 'string' && row.id) || !next.page || typeof next.page.has_more !== 'boolean'
            || !Number.isInteger(next.page.limit) || next.page.limit < 1 || next.page.limit > 200 || next.rows.length > next.page.limit
            || next.page.has_more && (typeof next.page.next_cursor !== 'string' || !next.page.next_cursor || next.page.next_cursor === page.next_cursor || !next.rows.length)
            || !next.page.has_more && next.page.next_cursor !== null) {
            throw new Error('Não conseguimos carregar a continuação do relacionamento. Tente novamente ou atualize a consulta.');
          }
          const rows = new Map(detail[section].map(row => [row.id, row]));
          for (const row of next.rows) rows.set(row.id, row);
          detail[section] = [...rows.values()].filter(row => section !== 'tasks' || row.status === 'open');
          detail.pages[section] = next.page;
          delete pageErrors[section];
        } catch (error) {
          if (epoch === generation && dialog.isConnected) pageErrors[section] = error;
        } finally {
          pending.delete(section);
          if (epoch === generation && dialog.isConnected) {
            redraw(section);
            const target = (section === 'tasks' ? attention : records).querySelector(`.rel-${section}-pages button, .rel-${section}-pages [role="status"]`);
            if (target) { if (!target.matches('button')) target.tabIndex = -1; target.focus({ preventScroll: true }); }
          }
        }
      } });
      more.disabled = pending.has(section);
      if (pageErrors[section]) area.append(el('div', { class: 'rel-page-error' }, errorState({ error: pageErrors[section], onRetry: () => more.click() })));
      area.append(more);
      return area;
    };
    const redraw = (section = null) => {
      const expanded = attention.querySelector('details')?.open;
      const summary = relationshipSummary(detail, { members: ctx.members ?? [], role: ctx.viewer?.role, viewerId: ctx.viewer?.id });
      header.replaceChildren(workspaceHead(summary, detail.timeline || []), el('div', { class: 'rel-head-actions' }, [
        // Caixa de trabalho já filtrada por esta instituição (prazos, tarefas e aprovações).
        el('a', { class: 'btn btn-sm btn-secondary', href: ctx.href(`/finance/tasks.html?provider_id=${encodeURIComponent(provider.id)}#deadline-radar`) }, [icon('calendar', { size: 14 }), textSpan(' Prazos desta instituição')]),
        // Carteira de contratos já recortada nesta instituição (pendências e filtros na URL).
        el('a', { class: 'btn btn-sm btn-secondary', href: ctx.href(`/finance/contracts.html?provider_id=${encodeURIComponent(provider.id)}`) }, [icon('briefcase', { size: 14 }), textSpan(' Contratos desta instituição')]),
        button('Atualizar relacionamento', { size: 'sm', iconName: 'refresh', onClick: load })]));
      const live = (detail.contracts || []).some(row => ['active', 'renewing'].includes(row.status));
      const start = !live && !detail.pages?.contracts?.has_more && ctx.can('create_rfq') ? el('div', { class: 'callout callout-info compact rel-start' }, [icon('briefcase', { size: 14 }),
        textSpan('Nenhum contrato vigente registrado com esta instituição. Registre o contrato que a empresa já tem para acompanhar condições, prazo e renovação, sem depender da adesão da instituição.'),
        button('Registrar contrato existente', { size: 'sm', variant: 'primary', iconName: 'plus', onClick: async () => { const { importContractButton } = await import('./contract-center/import-button.js'); importContractButton(ctx, entities, { providerId: provider.id })?.click(); } })]) : null;
      startBox.replaceChildren(...[start].filter(Boolean));
      const renewing = (detail.contracts || []).filter((row) => ['active', 'renewing'].includes(row.status) && !debtClosed(row) && !replacedBy(row) && ['window', 'past_notice'].includes(renewalStage(row).stage));
      const renewalLink = renewing.length ? el('p', { class: 'small rel-renewals' }, [textSpan(`${plural(renewing.length, 'contrato', 'contratos')} desta instituição na janela de aviso prévio. `),
        el('a', { href: ctx.href(`/finance/contracts.html?plano=renovacoes&plano_busca=${encodeURIComponent(provider.name || '')}`), text: 'Ver no plano de renovações' })]) : null;
      attention.replaceChildren(...[attentionSection(summary.attention, detail), unreadNote(endingsUnread(detail.contracts), 'endings-unread'), renewalLink, controls('tasks'), relationshipCoverageSection(detail)].filter(Boolean));
      if (expanded && attention.querySelector('details')) attention.querySelector('details').open = true;
      if (section !== 'tasks') records.replaceChildren(el('h3', { id: 'rel-records', text: 'Contratos, limites e negociações' }), relationshipContext(ctx, detail), controls('contracts'));
    };
    redraw();
    // Nível 4: indicadores, mapa, relação por entidade e avaliações — consulta, não trabalho.
    const advanced = [];
    advanced.push(el('p', { class: 'callout callout-info compact' }, [icon('shield', { size: 14 }), textSpan(detail.neutrality)]));
    advanced.push(el('section', { class: 'cc-section' }, [el('h3', { text: 'Indicadores do recorte inicial' }), el('div', { class: 'portfolio-stats' }, [
      metric('Convites', `${m.responded} de ${m.invited} respondidos`, d.response_rate),
      metric('Taxa de resposta', m.response_rate === null ? 'Sem convites' : percent(m.response_rate), d.responded),
      metric('Tempo de resposta (mediana)', m.median_response_days === null ? '—' : `${m.median_response_days} dias`, d.median_response_days),
      metric('Contratos ativos', String(m.active_contracts), d.active_contracts),
      metric('Issues abertas', String(m.open_issues), d.open_issues),
      metric('Resolução (mediana)', m.median_resolution_days === null ? '—' : `${m.median_resolution_days} dias`, d.median_resolution_days)
    ])]));

    // Mapa por entidade × categoria.
    advanced.push(el('section', { class: 'cc-section' }, [el('h3', { text: 'Mapa do recorte inicial' }),
      detail.map.length ? el('table', { class: 'data-table compact' }, [
        el('thead', {}, el('tr', {}, ['Entidade', 'Categoria', 'Contratos', 'Operações', 'Limites', 'Próximo vencimento'].map((label) => el('th', { scope: 'col', text: label })))),
        el('tbody', {}, detail.map.map((row) => el('tr', {}, [
          el('td', { 'data-label': 'Entidade', text: entityName(entities, row.legal_entity_id) }),
          el('td', { 'data-label': 'Categoria', text: CONTRACT_CATEGORIES[row.category] || row.category }),
          el('td', { 'data-label': 'Contratos', text: String(row.contracts) }), el('td', { 'data-label': 'Operações', text: String(row.facilities) }),
          el('td', { 'data-label': 'Limites', text: row.limits.map((limit) => `${moneyIn(limit.approved, limit.currency)}${limit.used === null ? ' (uso não registrado)' : ` · usado ${moneyIn(limit.used, limit.currency)}`}`).join('; ') || '—' }),
          el('td', { 'data-label': 'Próximo vencimento', text: row.next_end ? formatDate(row.next_end) : '—' })
        ])))
      ]) : el('p', { class: 'muted', text: 'Sem contratos ou operações com esta instituição no seu escopo.' })]));

    if (!__ARANDU_DEMO__) advanced.push(el('p', {}, el('a', {href:`/finance/performance.html?provider_id=${encodeURIComponent(provider.id)}`,text:'Performance: períodos, metas e fontes'})));
    if (!__ARANDU_DEMO__) advanced.push(el('p', {}, el('a', {href:`/finance/spend.html?provider_id=${encodeURIComponent(provider.id)}`,text:'Custos pagos a esta instituição, por moeda e fonte'})));
    // Relação por entidade.
    const relList = el('ul', { class: 'plain-list' }, detail.relationships.map((row) => el('li', {}, [textStrong(entityName(entities, row.legal_entity_id)),
      textSpan(` · ${REL_STATUS[row.status]}${row.categories.length ? ` · ${row.categories.map((item) => CONTRACT_CATEGORIES[item] || item).join(', ')}` : ''}${row.since_on ? ` · desde ${formatDate(row.since_on)}` : ''}`)])));
    advanced.push(el('section', { class: 'cc-section' }, [el('div', { class: 'cc-head' }, [el('h3', { text: 'Relação por entidade' }),
      write && entities.rows.length ? button('Definir relação', { size: 'sm', iconName: 'edit', onClick: () => relationshipForm() }) : null]),
      detail.relationships.length ? relList : el('p', { class: 'muted', text: entities.rows.length ? 'Nenhuma relação registrada por entidade.' : 'Cadastre entidades do grupo para registrar a relação por entidade.' })]));

    // Relacionamento comercial (CRM financial-crm-v1): contatos, atividades, agenda, processos e histórico.
    // Substitui a lista simples de contatos: mesma tabela canônica, agora com edição versionada e fonte.
    sections.push(crmWorkspace(ctx, { provider, contracts: detail.contracts || [], rfqs: detail.rfqs || [], entities }));

    // Issues.
    sections.push(el('section', { class: 'cc-section' }, [el('div', { class: 'cc-head' }, [el('h3', { text: 'Questões e follow-ups' }), write ? button('Registrar questão', { size: 'sm', iconName: 'plus', onClick: () => issueForm(detail) }) : null]),
      detail.issues.length ? el('ul', { class: 'milestone-list', role: 'list' }, detail.issues.map((row) => {
        const [severity, tone] = ISSUE_SEVERITY[row.severity];
        const open = ['open', 'in_progress'].includes(row.status);
        return el('li', { class: 'milestone-row' }, [
          el('div', { class: 'milestone-main' }, [textStrong(row.title), mutedText(`${ISSUE_CATEGORY[row.category]} · ${ISSUE_STATUS[row.status]} · aberta em ${formatDate(row.opened_on)}${row.due_on ? ` · prazo ${formatDate(row.due_on)}` : ''}${row.resolution ? ` · ${row.resolution}` : ''}`, 'span')]),
          tag(severity, tone),
          write && open ? button('Resolver', { size: 'sm', onClick: () => resolveIssue(row) }) : null
        ]);
      })) : el('p', { class: 'muted', text: 'Nenhuma questão registrada.' })]));

    // Scorecards da empresa.
    const reviews = detail.reviews.map((row) => {
      const template = detail.templates.find((item) => item.id === row.template_id);
      return el('li', {}, [textStrong(row.weighted_result === null ? '—' : `${Number(row.weighted_result).toLocaleString('pt-BR')} de 100`),
        textSpan(` · ${template?.name || 'Modelo de avaliação'} · ${formatDate(row.period_start)} → ${formatDate(row.period_end)} · cobertura ${percent(row.answered_weight)}${row.comment ? ` · ${row.comment}` : ''}`)]);
    });
    advanced.push(el('section', { class: 'cc-section' }, [el('div', { class: 'cc-head' }, [el('h3', { text: 'Avaliações definidas pela sua empresa' }),
      write && detail.templates.length ? button('Registrar avaliação', { size: 'sm', iconName: 'plus', onClick: () => reviewForm(detail) }) : null]),
      mutedText(m.definitions.review),
      reviews.length ? el('ul', { class: 'plain-list' }, reviews) : el('p', { class: 'muted', text: detail.templates.length ? 'Nenhuma avaliação registrada.' : 'Crie um modelo em Configurações → Modelos de avaliação para avaliar instituições com os critérios da sua empresa.' })]));

    // Memória: histórico sob demanda.
    sections.push(disclosure('rel-historico', `Histórico (${detail.timeline.length})`, [
      relationshipTimeline(ctx, detail.timeline, { limit: 60 })]));
    sections.push(disclosure('rel-indicadores', 'Indicadores, mapa e avaliações', advanced));
    return sections.filter(Boolean);
  }

  function workspaceHead(summary, timeline) {
    // Último evento registrado no Arandu (linha do tempo do servidor), com a origem; nunca inferido.
    const last = timeline.find((row) => row?.at && row.text);
    const fact = (label, value, missing) => el('div', {}, [el('dt', { text: label }), el('dd', { class: value ? '' : 'muted', text: value || missing })]);
    return el('section', { class: 'rel-head', 'aria-label': 'Resumo do relacionamento' }, el('dl', { class: 'rel-facts' }, [
      fact('Relação', summary.status, ''),
      fact('Contato principal', summary.contact, 'Não registrado'),
      fact('Produtos', summary.products.join(', '), 'Nenhum contrato ou limite no recorte'),
      fact('Próximo prazo no recorte', summary.next ? summary.next.title : null, 'Nenhum prazo futuro registrado'),
      fact('Último registro no Arandu', last ? `${formatDate(String(last.at).slice(0, 10))} · ${last.text}` : null, 'Nenhum evento registrado')
    ]));
  }

  // Cada pendência leva à tela canônica do registro ou à ação permitida aqui.
  function attentionSection(items, detail) {
    const KIND = { overdue: ['Vencido', 'danger'], soon: ['Próximo', 'warning'], open: ['Em andamento', 'accent'], missing: ['Não informado', 'neutral'] };
    const action = (item) => {
      if (item.target.type === 'contract') {
        const open = el('a', { class: 'btn btn-sm btn-secondary', ...linkAttrs(ctx, `/finance/contracts.html?abrir=contrato#contract-${item.target.id}`), text: 'Abrir contrato' });
        // Prazo de renovação no relacionamento: a renegociação começa aqui, sem perder o contexto.
        const contract = (detail.contracts || []).find((row) => row.id === item.target.id);
        const renegotiate = contract && ['overdue', 'soon'].includes(item.kind) && canRenegotiate(ctx, { contractId: contract.id, category: contract.product, contractStatus: contract.status })
          ? renegotiationButton(ctx, { contractId: contract.id, contractStatus: contract.status, providerName: provider.name, title: contract.title || provider.name, from: 'relacionamento' }) : null;
        return renegotiate ? el('div', { class: 'row-actions' }, [open, renegotiate]) : open;
      }
      if (item.target.type === 'rfq') return el('a', { class: 'btn btn-sm btn-secondary', href: ctx.href(`/finance/rfq.html?id=${item.target.id}`), text: 'Abrir negociação' });
      if (item.target.type === 'issue' && write) { const issue = detail.issues.find((row) => row.id === item.target.id); return button('Resolver', { size: 'sm', onClick: () => resolveIssue(issue) }); }
      if (item.target.type === 'task') return el('a', { class: 'btn btn-sm btn-secondary', href: ctx.href(item.target.href || `/finance/tasks.html#task-${item.target.id}`), text: item.target.label || 'Abrir tarefa' });
      if (item.target.type === 'contact' && write) return button('Adicionar contato', { size: 'sm', iconName: 'plus', onClick: () => contactForm() });
      return null;
    };
    const row = (item) => el('li', { class: 'milestone-row' }, [tag(...KIND[item.kind]), el('div', { class: 'milestone-main' }, [textStrong(item.title), mutedText(item.detail, 'span')]), action(item)]);
    return el('section', { class: 'cc-section rel-attention', 'aria-labelledby': 'rel-attention-title' }, [
      el('h3', { id: 'rel-attention-title', text: 'O que pede atenção' }),
      items.length ? el('ul', { class: 'milestone-list', role: 'list' }, items.slice(0, 6).map(row)) : el('p', { class: 'muted', text: 'Nenhum vencimento, questão aberta ou negociação em andamento no recorte carregado. Isso não substitui a revisão dos contratos.' }),
      items.length > 6 ? el('details', {}, [el('summary', { text: `Ver mais ${items.length - 6} pendências deste recorte` }), el('ul', { class: 'milestone-list' }, items.slice(6).map(row))]) : null
    ]);
  }

  function disclosure(id, title, children) {
    return el('details', { class: 'cc-section rel-more', id }, [el('summary', { text: title }), ...children]);
  }

  function entityOptions(control, { allowGroup = true } = {}) {
    if (allowGroup && entities.scope === 'group') control.add(new Option('Nível de grupo', ''));
    for (const row of entityTree(entities.rows)) if (row.status === 'active') control.add(new Option(`${row.depth ? '— ' : ''}${row.short_name || row.legal_name}`, row.id));
    return control;
  }

  function inline(title, form) {
    body.replaceChildren(el('h3', { text: title }), form, button('Voltar', { variant: 'ghost', onClick: load }));
  }

  function contactForm() {
    if (!entitiesReady(entities)) return;
    const name = el('input', { maxlength: '120' });
    const title = el('input', { maxlength: '120' });
    const email = el('input', { type: 'email', maxlength: '254' });
    const phone = el('input', { maxlength: '40' });
    const entity = entityOptions(el('select'));
    const primary = el('input', { type: 'checkbox' });
    const form = el('form', { class: 'field-grid', novalidate: true }, [field({ label: 'Nome', control: name, required: true }), field({ label: 'Cargo', control: title, optionalLabel: true }),
      field({ label: 'E-mail', control: email, optionalLabel: true }), field({ label: 'Telefone', control: phone, optionalLabel: true }),
      entities.rows.length ? field({ label: 'Entidade', control: entity }) : null, el('label', { class: 'check-row' }, [primary, textSpan('Contato principal')]),
      el('div', { class: 'form-actions span-2' }, button('Salvar contato', { variant: 'primary', type: 'submit', iconName: 'check' }))]);
    onSubmit(form, async (event) => {
      event.preventDefault();
      try {
        await ctx.send('provider-contacts', { organization_id: ctx.organization.id, provider_id: provider.id, name: name.value.trim(), title: title.value.trim() || null,
          email: email.value.trim() || null, phone: phone.value.trim() || null, legal_entity_id: entity.value || null, is_primary: primary.checked });
        after('Contato adicionado.');
      } catch (error) { toastError(error); }
    });
    inline('Adicionar contato', form);
  }

  function relationshipForm() {
    const entity = entityOptions(el('select'), { allowGroup: false });
    const status = el('select');
    for (const [value, label] of Object.entries(REL_STATUS)) status.add(new Option(label, value));
    const categories = el('fieldset', { class: 'scope-entities' }, [el('legend', { class: 'small', text: 'Categorias atendidas' }),
      ...Object.entries(CONTRACT_CATEGORIES).map(([value, label]) => el('label', { class: 'check-row' }, [el('input', { type: 'checkbox', value }), textSpan(label)]))]);
    const since = el('input', { type: 'date' });
    const form = el('form', { class: 'stack', novalidate: true }, [field({ label: 'Entidade', control: entity }), field({ label: 'Estado', control: status }), categories,
      field({ label: 'Relacionamento desde', control: since, optionalLabel: true }), el('div', { class: 'form-actions' }, button('Salvar relação', { variant: 'primary', type: 'submit', iconName: 'check' }))]);
    onSubmit(form, async (event) => {
      event.preventDefault();
      try {
        await ctx.send('provider-relationships', { organization_id: ctx.organization.id, provider_id: provider.id, legal_entity_id: entity.value,
          status: status.value, categories: [...categories.querySelectorAll('input:checked')].map((input) => input.value), since_on: since.value || null });
        after('Relação registrada.');
      } catch (error) { toastError(error); }
    });
    inline('Relação por entidade', form);
  }

  function issueForm(detail) {
    if (!entitiesReady(entities)) return;
    const title = el('input', { maxlength: '200' });
    const category = el('select');
    for (const [value, label] of Object.entries(ISSUE_CATEGORY)) category.add(new Option(label, value));
    const severity = el('select');
    for (const [value, [label]] of Object.entries(ISSUE_SEVERITY)) severity.add(new Option(label, value));
    severity.value = 'medium';
    const contract = el('select');
    contract.add(new Option('Sem contrato específico', ''));
    for (const row of detail.contracts) contract.add(new Option(row.title || CONTRACT_CATEGORIES[row.product] || 'Contrato', row.id));
    groupContracts(contract, { contracts: detail.contracts, entities });
    const entity = entityOptions(el('select'));
    const due = el('input', { type: 'date' });
    const description = el('textarea', { rows: '3', maxlength: '4000' });
    const form = el('form', { class: 'field-grid', novalidate: true }, [field({ label: 'Título', control: title, required: true }), field({ label: 'Categoria', control: category }),
      field({ label: 'Severidade', control: severity }), field({ label: 'Contrato', control: contract }), entities.rows.length ? field({ label: 'Entidade', control: entity, hint: 'Com contrato, vale a entidade do contrato.' }) : null,
      field({ label: 'Prazo', control: due, optionalLabel: true }), field({ label: 'Descrição', control: description, optionalLabel: true, className: 'span-2' }),
      el('div', { class: 'form-actions span-2' }, button('Registrar questão', { variant: 'primary', type: 'submit', iconName: 'check' }))]);
    onSubmit(form, async (event) => {
      event.preventDefault();
      if (fieldsBlocked([[title, title.value.trim().length < 3, 'Dê um título à questão.']])) return;
      try {
        await ctx.send('provider-issues', { organization_id: ctx.organization.id, provider_id: provider.id, title: title.value.trim(), category: category.value,
          severity: severity.value, contract_id: contract.value || null, legal_entity_id: contract.value ? null : entity.value || null, due_on: due.value || null, description: description.value.trim() || null });
        after('Questão registrada.');
      } catch (error) { toastError(error); }
    });
    inline('Registrar questão', form);
  }

  function resolveIssue(issue) {
    const resolution = el('textarea', { rows: '3', maxlength: '2000' });
    const form = el('form', { class: 'stack', novalidate: true }, [field({ label: 'Como foi resolvida', control: resolution, required: true }),
      el('div', { class: 'form-actions' }, button('Marcar como resolvida', { variant: 'primary', type: 'submit', iconName: 'check' }))]);
    onSubmit(form, async (event) => {
      event.preventDefault();
      try { await ctx.send('provider-issues', { issue_id: issue.id, status: 'resolved', resolution: resolution.value.trim() }, 'PATCH'); after('Questão resolvida.'); }
      catch (error) { toastError(error); }
    });
    inline(`Resolver: ${issue.title}`, form);
  }

  function reviewForm(detail) {
    const template = el('select');
    for (const row of detail.templates) template.add(new Option(`${row.name} (v${row.version})`, row.id));
    const scores = el('div', { class: 'field-grid' });
    const drawScores = () => {
      const current = detail.templates.find((row) => row.id === template.value);
      scores.replaceChildren(...current.criteria.map((criterion) => field({ label: `${criterion.label} (peso ${criterion.weight}, 0 a ${criterion.scale_max})`,
        control: rateControl({ max: criterion.scale_max, name: criterion.key }), optionalLabel: true })));
    };
    template.addEventListener('change', drawScores);
    drawScores();
    const start = el('input', { type: 'date' });
    const end = el('input', { type: 'date' });
    const comment = el('textarea', { rows: '2', maxlength: '2000' });
    const form = el('form', { class: 'stack', novalidate: true }, [field({ label: 'Modelo de avaliação', control: template }), scores,
      el('div', { class: 'field-grid' }, [field({ label: 'Início do período', control: start, required: true }), field({ label: 'Fim do período', control: end, required: true })]),
      field({ label: 'Comentário', control: comment, optionalLabel: true }),
      mutedText('O resultado é a média ponderada pelos pesos do modelo escolhido, só sobre os critérios respondidos, com a cobertura exibida. Avaliação registrada não é editada.'),
      el('div', { class: 'form-actions' }, button('Registrar avaliação', { variant: 'primary', type: 'submit', iconName: 'check' }))]);
    onSubmit(form, async (event) => {
      event.preventDefault();
      if (moneyBlocked(form)) return;
      const values = Object.fromEntries([...scores.querySelectorAll('input')].filter((input) => input.value !== '').map((input) => [input.name, Number(input.value)]));
      if (fieldsBlocked([[scores.querySelector('input'), !Object.keys(values).length, 'Informe ao menos uma nota.'], [start, !start.value, 'Informe o início do período.'], [end, !end.value, 'Informe o fim do período.']])) return;
      try {
        await ctx.send('provider-reviews', { organization_id: ctx.organization.id, provider_id: provider.id, template_id: template.value,
          period_start: start.value, period_end: end.value, scores: values, comment: comment.value.trim() || null });
        after('Avaliação registrada.');
      } catch (error) { toastError(error); }
    });
    inline('Registrar avaliação', form);
  }

  load();
  return dialog;
}

/** Critérios em linhas: o que se avalia, quanto pesa e até quanto vai a nota. A soma dos pesos fica à vista; quem define é a empresa. */
function criteriaEditor(initial) {
  const list = el('div', { class: 'criteria-list' });
  const total = el('p', { class: 'muted small', role: 'status' });
  const rows = [];
  const sum = () => { total.textContent = `Pesos somam ${rows.reduce((value, row) => value + (Number(row.weight.value) || 0), 0).toLocaleString('pt-BR')}. O resultado é proporcional ao peso dos critérios respondidos, então não precisa dar 100.`; };
  const add = ({ label = '', weight = '', scale_max: scale = 5 } = {}, focus = false) => {
    const row = {
      label: el('input', { type: 'text', required: true, minlength: '2', maxlength: '120', value: label }),
      weight: rateControl({ required: true, min: 0.01, max: 100, value: weight }),
      scale: el('select', {}, [5, 10, 100].map((value) => el('option', { value: String(value), text: `0 a ${value}`, selected: value === Number(scale) })))
    };
    row.weight.addEventListener('input', sum);
    row.node = el('div', { class: 'criteria-row', role: 'group', 'aria-label': label || 'Critério novo' }, [field({ label: 'Critério', control: row.label }), field({ label: 'Peso', control: row.weight }), field({ label: 'Nota', control: row.scale }),
      button('Remover', { size: 'sm', variant: 'ghost', onClick: () => { if (rows.length === 1) { toast('O modelo precisa de pelo menos um critério.', 'error'); return; } rows.splice(rows.indexOf(row), 1); row.node.remove(); sum(); rows.at(-1).label.focus(); } })]);
    row.label.addEventListener('input', () => row.node.setAttribute('aria-label', row.label.value || 'Critério novo'));
    rows.push(row); list.append(row.node); sum();
    if (focus) row.label.focus();
  };
  (initial?.length ? initial : [{ label: 'Atendimento', weight: 40 }, { label: 'Prazo de resposta', weight: 30 }, { label: 'Qualidade da implantação', weight: 30 }]).forEach((row) => add(row));
  const more = button('Adicionar critério', { size: 'sm', iconName: 'plus', onClick: () => { if (rows.length >= 20) { toast('Um modelo aceita até 20 critérios.', 'error'); return; } add({}, true); } });
  return { node: el('div', { class: 'stack' }, [list, el('div', { class: 'row-actions' }, [more]), total]), read: () => rows.map((row) => ({ label: row.label.value.trim(), weight: Number(row.weight.value), scale_max: Number(row.scale.value) })) };
}

/** Configurações → Modelos de avaliação: critérios e pesos da empresa, versionados. */
export function scorecardSettings(ctx) {
  const box = el('div', { class: 'stack' }, loading());
  const load = () => ctx.api(`scorecard-templates?organization_id=${ctx.orgId}`).then((result) => {
    const active = result.rows.filter((row) => row.status === 'active');
    const list = active.length ? el('ul', { class: 'plain-list' }, active.map((row) => el('li', {}, [textStrong(`${row.name} (v${row.version})`),
      textSpan(` · ${row.criteria.map((item) => `${item.label} ${item.weight}`).join(' · ')}`)]))) : el('p', { class: 'muted', text: 'Nenhum modelo criado.' });
    const parts = [mutedText(result.notice), list];
    if (ctx.can('create_rfq')) {
      const name = el('input', { minlength: '2', maxlength: '120', value: active[0]?.name || 'Relacionamento bancário' });
      const criteria = criteriaEditor(active[0]?.criteria);
      const form = el('form', { class: 'stack' }, [field({ label: 'Nome do modelo', control: name, required: true, hint: 'Salvar com o mesmo nome cria uma nova versão; avaliações antigas mantêm a versão delas.' }), criteria.node,
        el('div', { class: 'form-actions' }, button('Salvar modelo', { type: 'submit', iconName: 'check' }))]);
      onSubmit(form, async (event) => {
        event.preventDefault();
        const slug = (text) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^([0-9])/, 'c_$1').slice(0, 40);
        const items = criteria.read().map((row) => ({ key: slug(row.label), ...row }));
        const repeated = items.find((row, index) => items.findIndex((other) => other.key === row.key) !== index);
        if (repeated) { toast(`O critério "${repeated.label}" aparece mais de uma vez.`, 'error'); return; }
        try {
          await ctx.send('scorecard-templates', { organization_id: ctx.organization.id, template_key: slug(name.value) || 'scorecard', name: name.value.trim(), criteria: items });
          toast('Modelo salvo.');
          box.replaceChildren(loading());
          load();
        } catch (error) { toastError(error); }
      });
      parts.push(el('details', { class: 'criteria-form' }, [el('summary', { text: active.length ? 'Nova versão ou outro modelo' : 'Criar um modelo' }), form]));
    }
    box.replaceChildren(...parts);
  }).catch((error) => box.replaceChildren(errorState({ error })));
  load();
  return box;
}
