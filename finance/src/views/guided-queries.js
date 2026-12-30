// Consultas guiadas: primeira camada do Copilot SEM modelo generativo.
// A dívida (saldo, vencimentos, covenants e lacunas) é lida do Digital Twin e escrita por economic-questions.mjs; o que mudou, os
// pagamentos contra o cronograma e as missões vêm das rotas que as páginas delas já usam.
// Cada resposta é uma consulta determinística sobre registros que a tela já
// carregou (ou sobre a API existente), com a fonte e o recorte declarados.
// Nenhum texto é gerado por IA e nenhuma ação é executada daqui.
import { cutoffToday, el, icon, formatDate, plural, RFQ_STATUS, todayIso } from '../core.js';
import { button, drawer, field, linkButton, mutedText } from '../ui.js';
import { negotiationNextStep, offersOf } from '../../../lib/finance/negotiation-next-step.mjs';
import { ECONOMIC_QUESTIONS, economicAnswer } from '../../../lib/finance/economic-questions.mjs';
import { PAYMENT_MONTHS } from '../../../lib/finance/economic-followup-questions.mjs';
import { lastMonthEnd } from '../../../lib/finance/twin-changes-copy.mjs';
import { entityName, loadEntities, selectedEntity } from './entities.js';
import { relationshipWorkItems, OVERVIEW_LIMITS } from './relationship-center.js';
import { CONTRACT_CATEGORIES } from '../../../lib/finance/contract-terms.mjs';

const LIVE = ['active', 'renewing'];
const limitNote = (rows, limit, noun) => rows.length >= limit ? ` O resumo lê até ${limit} ${noun}; pode haver mais fora do recorte.` : '';

/** Perguntas disponíveis; `run` devolve { rows:[{title, detail, href}], source, empty }. */
export function guidedQuestions(ctx, { providerId = null } = {}) {
  const contracts = (ctx.data.contracts || []).filter((row) => !providerId || row.provider_id === providerId);
  const rfqs = (ctx.data.rfqs || []).filter((row) => !providerId || (row.invites || []).some((inv) => inv.provider_id === providerId));
  return [
    { key: 'attention', label: 'Quais contratos precisam de atenção?', run: async () => {
      const items = relationshipWorkItems({ contracts, rfqs: [], tasks: [], members: ctx.members || [] }).filter((item) => item.role === 'contrato');
      return { rows: items.map((item) => ({ title: `${item.title} · ${item.providerName || 'instituição não informada'}`, detail: item.detail, href: item.href })),
        source: `Contratos vigentes carregados: término, aviso prévio registrado e status.${limitNote(ctx.data.contracts || [], OVERVIEW_LIMITS.contracts, 'contratos')}`,
        empty: 'Nenhum contrato vigente vencido, em janela de renovação ou sem término entre os registros carregados. Contratos não registrados não aparecem.' };
    } },
    { key: 'decision', label: 'Quais negociações aguardam decisão?', run: async () => {
      const rows = rfqs.filter((row) => row.status === 'comparing' || (['open', 'collecting'].includes(row.status) && (row.pending_approval || negotiationNextStep(row, todayIso()).code === 'decide')));
      return { rows: rows.map((row) => ({ title: row.title || 'Solicitação', detail: `${row.pending_approval ? 'Aprovação em andamento' : RFQ_STATUS[row.status]?.label} · ${plural((row.proposals || []).length, 'proposta enviada', 'propostas enviadas')} pelo portal${offersOf(row).recorded ? `, ${plural(offersOf(row).recorded, 'registrada', 'registradas')} pela empresa` : ''}.`, href: `/finance/rfq.html?id=${row.id}#${row.pending_approval ? 'aprovacoes' : 'comparacao'}` })),
        source: `Solicitações carregadas em avaliação, em aprovação ou só com propostas registradas pela empresa, sem decisão.${limitNote(ctx.data.rfqs || [], OVERVIEW_LIMITS.rfqs, 'solicitações')}`, empty: 'Nenhuma solicitação em avaliação entre as carregadas.' };
    } },
    { key: 'review', label: 'Quais sinais do Radar estão em revisão?', run: async () => {
      const page = await ctx.api(`opportunities?${new URLSearchParams({ organization_id: ctx.organization.id, status: 'under_review', limit: '25', ...(providerId ? { provider_id: providerId } : {}) })}`);
      return { rows: (page.rows || []).map((row) => ({ title: row.cells?.[0] || 'Sinal', detail: `${row.cells?.[1] || ''} Prazo: ${row.cells?.[2] || '—'}.`, href: `/finance/opportunities.html?id=${encodeURIComponent(row.id)}` })),
        source: `Oportunidades em revisão, pelas regras da sua empresa.${page.next ? ' Há mais na página Oportunidades.' : ''}`, empty: 'Nenhum sinal em revisão. Sem regra ativa nada dispara.' };
    } },
    { key: 'conditions', label: 'Quais contratos não têm os termos registrados?', run: async () => {
      const rows = contracts.filter((row) => LIVE.includes(row.status) && !row.current_version);
      return { rows: rows.map((row) => ({ title: `${row.title || CONTRACT_CATEGORIES[row.product] || 'Contrato'} · ${row.provider_name || 'instituição não informada'}`, detail: 'Termos não estruturados: taxas, tarifas e prazos não podem ser comparados nem monitorados.', href: `/finance/contracts.html?abrir=contrato#contract-${row.id}` })),
        source: 'Contratos vigentes carregados sem versão de termos registrada.', empty: 'Todos os contratos vigentes carregados têm os termos registrados.' };
    } },
    { key: 'institutions', label: 'Quais instituições têm negociações em andamento?', run: async () => {
      const map = new Map();
      for (const rfq of rfqs.filter((row) => ['open', 'collecting', 'comparing'].includes(row.status))) for (const inv of rfq.invites || []) {
        if (['revoked', 'expired'].includes(inv.status) || (providerId && inv.provider_id !== providerId)) continue;
        const entry = map.get(inv.provider_id) || { name: inv.provider_name || 'Instituição', titles: [] };
        entry.titles.push(rfq.title || 'Solicitação'); map.set(inv.provider_id, entry);
      }
      return { rows: [...map.entries()].map(([id, entry]) => ({ title: entry.name, detail: entry.titles.join(' · '), href: `/finance/providers.html?provider_id=${encodeURIComponent(id)}` })),
        source: 'Convites ativos de solicitações abertas, em coleta ou em avaliação.', empty: 'Nenhuma instituição convidada em negociação aberta.' };
    } }
  ];
}

/** Perguntas sobre a dívida. Uma leitura por fonte e por empresa responde a todas que a usam; leitura que falha é refeita na próxima vez. */
function economicQuestions(ctx, { entity, entities, asOf }) {
  const reads = new Map(), today = cutoffToday(), org = ctx.organization.id;
  const path = {
    structure: (id) => `economic-twin/structure?${new URLSearchParams({ organization_id: org, ...(id ? { legal_entity_id: id } : {}), ...(asOf ? { as_of: asOf } : {}) })}`,
    changes: (id) => `economic-twin/changes?${new URLSearchParams({ organization_id: org, ...(id ? { legal_entity_id: id } : {}), as_of: asOf ?? today, since: lastMonthEnd(asOf ?? today) })}`,
    payments: (id) => `spend/history?${new URLSearchParams({ organization_id: org, months: String(PAYMENT_MONTHS), ...(id ? { legal_entity_id: id } : {}) })}`,
    missions: (id) => `economic-missions?${new URLSearchParams({ organization_id: org, queue: 'operations', ...(id ? { legal_entity_id: id } : {}) })}`
  };
  const read = (source, id) => {
    const key = `${source}|${id ?? ''}`;
    if (!reads.has(key)) reads.set(key, ctx.api(path[source](id)).catch((error) => { reads.delete(key); throw error; }));
    return reads.get(key);
  };
  const nameOf = (id) => (entities?.available && entities.rows.length > 1 ? entityName(entities, id) : null);
  return ECONOMIC_QUESTIONS.map((q) => ({ ...q, scoped: true, run: async () => {
    const id = entity(), source = q.read ?? 'structure';
    // A comparação de uma empresa não vê a dívida do nível do grupo: a estrutura, já lida ou lida agora, diz quanto ficou de fora.
    const [data, around] = await Promise.all([read(source, id), source === 'changes' && id ? read('structure', id).then((r) => r.structure ?? null, () => null) : undefined]);
    const out = economicAnswer(q.key, data, { entity: id, edits: ctx.can('edit_profile'), single: Boolean(entities?.available && entities.rows.length < 2), entityName: id ? undefined : nameOf, structure: around });
    // Pagamentos e missões só têm a situação de hoje: com uma data de corte anterior na tela, isso é dito.
    return asOf && asOf < today && ['payments', 'missions'].includes(source) ? { ...out, notes: [`Situação de hoje, ${formatDate(today)}. Esta leitura não volta à data de corte da página.`, ...out.notes] } : out;
  } }));
}

/** Empresa em foco só para as perguntas sobre a dívida: a escolha daqui não muda a página que está atrás. */
function entityScope(entities, start, onChange) {
  if (!entities.available || entities.rows.length < 2) return { node: null, value: () => null };
  const select = el('select', { class: 'input', name: 'entidade_consulta' }, [el('option', { value: '', text: 'Grupo: todas as empresas que você pode ler' }), ...entities.rows.map((row) => el('option', { value: row.id, text: entityName(entities, row.id) }))]);
  if ([...select.options].some((option) => option.value === start)) select.value = start;
  select.addEventListener('change', onChange);
  return { node: field({ label: 'Empresa', control: select }), value: () => select.value || null };
}

/**
 * @param {{providerId?:string|null, providerName?:string|null, entity?:string|null, asOf?:string|null, noModel?:boolean}} options
 *   `noModel`: aberta no lugar do Copilot porque o servidor disse que não há modelo neste ambiente.
 */
export async function openGuidedQueries(ctx, { providerId = null, providerName = null, entity = null, asOf = null, noModel = false } = {}) {
  // A dívida é lida por empresa, não por instituição; o sandbox legado não tem essa leitura.
  const debt = !providerId && !(__ARANDU_DEMO__ && ctx.mode === 'demo');
  const entities = debt ? await loadEntities(ctx) : null;
  let current = null;
  const scope = debt ? entityScope(entities, entity ?? new URLSearchParams(location.search).get('entidade') ?? selectedEntity(), () => { if (current?.q.scoped) ask(current.q, current.target); }) : { node: null };
  const answer = el('div', { class: 'stack guided-answer', 'aria-live': 'polite' }, mutedText('Escolha uma pergunta. A resposta lista os registros e diz de onde vieram.'));
  let seq = 0;
  // No celular a resposta nasce abaixo das perguntas: quem escolheu precisa ver o resultado.
  const show = (...nodes) => { answer.replaceChildren(...nodes); if (answer.getBoundingClientRect().top > innerHeight - 160) answer.scrollIntoView({ block: 'start' }); };
  const ask = async (q, target) => {
    const mine = ++seq;
    current = { q, target };
    for (const node of choices) node.setAttribute('aria-pressed', String(node === target));
    answer.replaceChildren(el('p', { class: 'muted small', role: 'status', text: 'Consultando os registros…' }));
    try {
      const out = await q.run();
      if (mine !== seq) return;
      const { lead = [], notes = [], unread = null, more = null } = out;
      show(...[el('h3', { class: 'small', text: q.label }), ...lead.map((text) => el('p', { class: 'small', text })),
        unread ? el('p', { class: 'callout callout-warning compact', role: 'alert', text: unread })
          : out.rows.length ? el('ol', { class: 'plain-list guided-rows' }, out.rows.map((row) => el('li', {}, [row.href ? el('a', { href: ctx.href(row.href), text: row.title }) : el('strong', { class: 'small', text: row.title }), mutedText(row.detail),
            row.step ? linkButton(row.step.label, ctx.href(row.step.href), { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `${row.step.label}: ${row.title}` } }) : null].filter(Boolean))))
            : out.empty ? el('p', { class: 'small', text: out.empty }) : null,
        ...notes.map((text) => mutedText(text)),
        more ? el('div', { class: 'form-actions' }, linkButton(more.label, ctx.href(more.href), { size: 'sm' })) : null,
        out.source ? el('p', { class: 'muted small guided-source' }, [icon('file', { size: 12 }), ` Fonte: ${out.source}${out.rows.length && !q.scoped ? ` ${plural(out.rows.length, 'registro', 'registros')}.` : ''}`]) : null].filter(Boolean));
    } catch (error) {
      if (mine !== seq) return;
      show(el('p', { class: 'callout callout-danger compact', role: 'alert', text: `Não foi possível consultar agora${error.status === 403 ? ' (sem permissão para esta consulta)' : ''}. Nenhuma resposta foi inventada.` }));
    }
  };
  const choices = [], economic = debt ? economicQuestions(ctx, { entity: scope.value, entities, asOf }) : [];
  const group = (title, questions) => el('section', { class: 'stack-sm' }, [el('h3', { class: 'small', text: title }), el('div', { class: 'guided-questions', role: 'group', 'aria-label': title }, questions.map((q) => {
    const node = button(q.label, { size: 'sm', variant: 'secondary', attrs: { 'aria-pressed': 'false', 'data-question': q.key }, onClick: () => ask(q, node) });
    choices.push(node);
    return node;
  }))]);
  const dialog = drawer({ title: 'Consultas do Arandu', subtitle: providerName ? `Contexto: ${providerName}` : `Contexto: ${ctx.organization.legal_name}${asOf ? `, posição em ${formatDate(asOf)}` : ''}`, className: 'guided-drawer',
    body: el('div', { class: 'stack' }, [
      el('p', { class: 'callout callout-info compact', role: 'note', text: noModel ? 'Não há modelo de IA generativa configurado neste ambiente. Estas consultas respondem direto dos seus registros: nenhum texto é gerado, nada é decidido nem enviado daqui.'
        : 'Consultas determinísticas sobre os seus registros, sem modelo de IA: nenhum texto é gerado, nada é decidido nem enviado daqui.' }),
      scope.node, ...[['debt', 'Dívida e vencimentos'], ['follow', 'Pagamentos, covenants e missões']].map(([key, title]) => {
        const own = economic.filter((q) => q.group === key);
        return own.length ? group(title, own) : null;
      }),
      group('Contratos e negociações', guidedQuestions(ctx, { providerId })), answer].filter(Boolean)) });
  queueMicrotask(() => choices[0]?.focus());
  return dialog;
}
