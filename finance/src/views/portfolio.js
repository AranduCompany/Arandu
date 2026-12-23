import { graphContextCard } from './graph-context.js';
// Financial Portfolio: dívida, facilities, limites e garantias.
//
// Visão de procurement e relacionamento, não ledger: saldo e uso de limite
// são fotografias datadas registradas pela empresa (com origem), e toda visão
// é por moeda — nada é somado entre moedas. Ausência de dado aparece como
// ausência. Nenhuma métrica é nota, risco ou recomendação.

import { el, icon, formatDate, percent, enumLabel, plural, textSpan, textStrong } from '../core.js';
import { card, button, linkButton, tag, field, drawer, toast, emptyState, errorState, loading, onSubmit, mutedText, toastError } from '../ui.js';
import { FACILITY_KINDS, GUARANTEE_KINDS } from '../../../lib/finance/portfolio.mjs';
import { INDEXERS, AMORTIZATION, CONTRACT_CATEGORIES } from '../../../lib/finance/contract-terms.mjs';
import { requestedAction, requestedOperationAction } from '../../../lib/finance/intent-actions.mjs';
import { SCHEDULE_COVERAGE } from '../../../lib/finance/schedule-import-fields.mjs';
import { entityTree } from '../../../lib/finance/entities.mjs';
import { loadEntities, entityName, entityContextSelect, inContext } from './entities.js';

const SOURCES = { declared: 'Declarado pela empresa', contract: 'Contrato', import: 'Importação', integration: 'Integração', statement: 'Extrato' };

function amount(value, currency, maximumFractionDigits = 0) {
  if (value === null || value === undefined || value === '') return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency, maximumFractionDigits }).format(Number(value));
}

function stat(label, value, hint) {
  return el('div', { class: 'portfolio-stat' }, [el('span', { class: 'portfolio-stat-label', text: label }), el('strong', { class: 'portfolio-stat-value', text: value }), hint ? mutedText(hint, 'span') : null]);
}

const indexerLabel = (key) => (key === 'pre' ? 'Prefixado' : key.toUpperCase());
function shareList(rows, currency, labelOf = (row) => row.key) {
  if (!rows.length) return mutedText('Sem saldo conhecido.');
  return el('ul', { class: 'share-list', role: 'list' }, rows.map((row) => el('li', { class: 'share-row' }, [
    el('span', { class: 'share-label', text: labelOf(row) }),
    el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(2, Math.min(100, row.share_pct || 0))}%` })),
    el('span', { class: 'share-value', text: `${amount(row.amount, currency)} · ${percent(row.share_pct)}` })
  ])));
}

function currencyCard(view, definitions) {
  const wall = view.maturity_wall.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact maturity-table' }, [
    el('thead', {}, el('tr', {}, ['Ano', 'Cronograma declarado', 'Saldo no vencimento final'].map((label) => el('th', { scope: 'col', text: label })))),
    el('tbody', {}, view.maturity_wall.map((row) => el('tr', {}, [el('td', { 'data-label': 'Ano', text: row.year }), el('td', { 'data-label': 'Cronograma declarado', text: amount(row.scheduled, view.currency) }),
      el('td', { 'data-label': 'Saldo no vencimento final', text: amount(row.final_balance, view.currency) })])))
  ])) : mutedText('Sem vencimentos futuros com cronograma ou saldo conhecido.');
  return card({
    title: `Portfólio em ${view.currency}`, subtitle: `${plural(view.facilities, 'facility ativa', 'facilities ativas')}`, className: 'portfolio-currency',
    body: [
      el('div', { class: 'portfolio-stats' }, [
        stat('Limite aprovado', amount(view.approved_limit, view.currency), definitions.approved_limit),
        stat('Limite usado', amount(view.used_limit, view.currency), view.limit_without_usage ? `${plural(view.limit_without_usage, 'operação', 'operações')} sem uso registrado` : null),
        stat('Limite disponível', amount(view.available_limit, view.currency), definitions.available_limit),
        stat('Saldo devedor conhecido', amount(view.outstanding, view.currency), view.outstanding_unknown ? `${plural(view.outstanding_unknown, 'operação', 'operações')} sem saldo registrado` : null)
      ]),
      el('div', { class: 'portfolio-grid' }, [
        el('section', {}, [el('h3', { text: 'Vencimentos por ano' }), wall, mutedText(definitions.maturity_wall)]),
        el('section', {}, [el('h3', { text: 'Mix de indexadores' }), shareList(view.indexer_mix, view.currency, (row) => (row.key === 'nao_informado' ? 'Não informado' : indexerLabel(row.key))),
          mutedText(definitions.indexer_mix)]),
        el('section', {}, [el('h3', { text: 'Participação por provedor (saldo)' }), shareList(view.provider_concentration.outstanding, view.currency, (row) => row.provider),
          mutedText(definitions.provider_concentration)])
      ])
    ]
  });
}

const INDEX_LABEL = { cdi: 'CDI', selic: 'Selic', ipca: 'IPCA', sofr: 'SOFR', tr: 'TR', tjlp: 'TJLP', usd: 'Variação cambial (USD)' };
const pct = (value) => (value === null || value === undefined ? 'não informado' : `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value)}% a.a.`);

// Custo declarado e sensibilidade: estimativa linear com premissas na tela.
function debtCard(debt, shocks, reload) {
  const inputs = ['cdi', 'selic', 'ipca', 'sofr'].map((key) => {
    const input = el('input', { type: 'number', step: '0.25', min: '-50', max: '50', inputmode: 'decimal', 'aria-label': `Variação do ${INDEX_LABEL[key]} em pontos percentuais`, value: shocks[key] ?? '' });
    input.addEventListener('change', () => {
      const value = input.value === '' ? null : Number(input.value);
      if (value === null) delete shocks[key]; else if (Number.isFinite(value) && Math.abs(value) <= 50) shocks[key] = value; else return;
      reload();
    });
    return el('label', { class: 'shock-input' }, [textSpan(`${INDEX_LABEL[key]} (p.p.)`), input]);
  });
  return card({
    title: 'Custo declarado e sensibilidade a juros', subtitle: debt.definitions.sensitivity, className: 'portfolio-debt',
    body: [
      el('div', { class: 'shock-inputs' }, inputs),
      ...debt.currencies.map((view) => el('section', { class: 'debt-currency' }, [
        el('h3', { text: view.currency }),
        el('ul', { class: 'plain-list' }, [
          view.fixed_rate_avg ? el('li', {}, [textStrong('Prefixado: '), textSpan(`${pct(view.fixed_rate_avg.pct_year)} médio sobre ${amount(view.fixed_rate_avg.covered_outstanding, view.currency)}`),
            view.fixed_rate_avg.facilities_missing_rate ? mutedText(` · ${view.fixed_rate_avg.facilities_missing_rate} sem taxa declarada`, 'span') : null]) : null,
          ...view.spread_avg.map((row) => el('li', {}, [textStrong(`${INDEX_LABEL[row.indexer] || row.indexer}: `), textSpan(`spread médio ${row.pct_year === null ? 'não informado' : `+${pct(row.pct_year)}`}`),
            row.facilities_missing_spread ? mutedText(` · ${row.facilities_missing_spread} sem spread declarado`, 'span') : null]))
        ]),
        view.sensitivity.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact' }, [
          el('thead', {}, el('tr', {}, ['Indexador', 'Saldo exposto', 'Por 1 p.p. ao ano', 'Variação simulada', 'Efeito anual estimado'].map((label) => el('th', { scope: 'col', text: label })))),
          el('tbody', {}, view.sensitivity.map((row) => el('tr', {}, [
            el('td', { 'data-label': 'Indexador', text: INDEX_LABEL[row.indexer] || row.indexer }),
            el('td', { 'data-label': 'Saldo exposto', text: amount(row.exposed_outstanding, view.currency) }),
            el('td', { 'data-label': 'Por 1 p.p. ao ano', text: `≈ ${amount(row.per_1pp_estimate, view.currency)}` }),
            el('td', { 'data-label': 'Variação simulada', text: row.shock_pp === null ? '—' : `${row.shock_pp > 0 ? '+' : ''}${row.shock_pp} p.p.` }),
            el('td', { 'data-label': 'Efeito anual estimado', text: row.annual_impact_estimate === null ? '—' : `≈ ${amount(row.annual_impact_estimate, view.currency)}` })
          ])))
        ])) : mutedText('Sem saldo pós-fixado conhecido nesta moeda.'),
        view.facilities_without_balance || view.facilities_without_indexer ? mutedText(`Fora do cálculo: ${view.facilities_without_balance} sem saldo registrado, ${view.facilities_without_indexer} sem indexador.`) : null
      ])),
      mutedText(`${debt.definitions.fixed_rate_avg} ${debt.definitions.spread_avg}`)
    ]
  });
}

// Quem veio da Central para completar um dado volta a ela com um toque depois de gravar. O pedido sai do endereço ao abrir:
// recarregar a página não reabre o formulário.
let resolving = null;
function openedFrom(facilityId) {
  const url = new URL(location.href);
  resolving = url.searchParams.get('de') === 'central' ? facilityId : null;
  for (const key of ['acao', 'de']) url.searchParams.delete(key);
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}
function saved(ctx, text, facilityId = null) {
  const back = Boolean(facilityId) && facilityId === resolving;
  resolving = null;
  toast(text, 'success', back ? { action: linkButton('Voltar à Central', ctx.href('/finance/economic-center.html'), { size: 'sm' }) } : undefined);
}

export async function portfolio(ctx) {
  const entities = await loadEntities(ctx);
  const manage = ctx.can('edit_profile');
  const context = entityContextSelect(entities, { onChange: () => ctx.rerender() });
  const add = manage ? button('Registrar facility', { variant: 'primary', iconName: 'plus', attrs: { 'data-intent': 'registrar-facility' }, onClick: () => facilityForm(ctx, entities) }) : null;
  const importSheet = manage ? button('Importar planilha', { iconName: 'download', attrs: { 'data-intent': 'importar-dividas' }, onClick: () => import('./facility-import.js').then((m) => m.openFacilityImport(ctx, entities)) }) : null;
  const addGuarantee = manage ? button('Registrar garantia', { iconName: 'shield', onClick: () => guaranteeForm(ctx, entities, null) }) : null;
  ctx.header({ title: 'Dívida, limites e garantias', subtitle: 'Visão de procurement e relacionamento, por moeda. Dados registrados pela empresa, com origem e data.', actions: [context, linkButton('Analisar com IA', `/finance/economic-center.html?pergunta=${encodeURIComponent('Faça uma análise da composição do endividamento, da concentração e dos vencimentos desta carteira.')}`, { iconName: 'sparkles' }), addGuarantee, importSheet, add].filter(Boolean) });
  const root = el('div', { class: 'stack portfolio' }, loading('Carregando portfólio…'));
  let horizon = 12;
  const shocks = { cdi: 1 };
  // O cartão do calendário só existe depois da leitura, e o app.js procura o botão de `?acao=` antes disso.
  let openAfterLoad = requestedAction(location.search) === 'importar-cronogramas';
  let operationAction = requestedOperationAction(location.search, location.hash);
  if (operationAction) openedFrom(operationAction.facility_id);
  const load = async () => {
    try {
      const shockQuery = Object.entries(shocks).map(([key, value]) => `&shock_${key}=${encodeURIComponent(value)}`).join('');
      const result = await ctx.api(`portfolio?organization_id=${ctx.orgId}&horizon_months=${horizon}${shockQuery}`);
      root.replaceChildren(...render(result));
      if (openAfterLoad) { openAfterLoad = false; root.querySelector('[data-intent="importar-cronogramas"]')?.click(); }
      if (operationAction) {
        const { action, facility_id } = operationAction;
        operationAction = null;
        const facility = manage ? result.facilities.find((row) => row.id === facility_id) : null;
        if (facility) ({ 'registrar-saldo': () => balanceForm(ctx, facility), 'registrar-cronograma': () => scheduleForm(ctx, entities, result.facilities, facility), 'completar-operacao': () => facilityForm(ctx, entities, facility) })[action]();
      }
    } catch (error) {
      root.replaceChildren(error.status === 404 ? emptyState({ title: 'Portfólio indisponível neste ambiente', iconName: 'layers', text: 'A visão de dívida e limites não está disponível aqui.' }) : errorState({ error, onRetry: load }));
    }
  };

  function render(result) {
    const facilities = result.facilities.filter((row) => inContext(entities, row));
    const guarantees = result.guarantees.filter((row) => inContext(entities, row));
    if (!result.facilities.length && !result.guarantees.length) {
      return [emptyState({ title: 'Nenhuma facility registrada', iconName: 'layers', text: 'Registre empréstimos, linhas e limites atuais com a origem de cada dado. O Arandu organiza vencimentos, limites e concentração; não calcula juros nem substitui a contabilidade.', action: add ? [importSheet, add] : null })];
    }
    const filtered = facilities.length !== result.facilities.length;
    const out = [];
    if (filtered) out.push(el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan('Os totais por moeda consideram todo o seu escopo de acesso; a lista abaixo segue a entidade em foco.')]));
    out.push(...result.views.currencies.map((view) => currencyCard(view, result.views.definitions)));
    out.push(card({ title: 'Facilities', subtitle: 'Cada facility mostra a origem e a última confirmação do dado.', body: facilityTable(ctx, entities, facilities, result) }));

    const horizonSelect = el('select', { 'aria-label': 'Horizonte de refinanciamento' });
    for (const months of [3, 6, 12, 18, 24, 36]) horizonSelect.add(new Option(`${months} meses`, String(months)));
    horizonSelect.value = String(horizon);
    horizonSelect.addEventListener('change', () => { horizon = Number(horizonSelect.value); root.replaceChildren(loading()); load(); });
    out.push(card({
      title: 'Janelas de refinanciamento', subtitle: result.views.definitions.refinancing_window, actions: [horizonSelect],
      body: result.views.refinancing_windows.length ? el('ul', { class: 'mini-list', role: 'list' }, result.views.refinancing_windows.map((row) => el('li', { class: 'mini-row refinancing-row' }, [
        el('span', { class: 'mini-icon tone-warning' }, icon('calendar', { size: 14 })),
        el('div', { class: 'mini-main' }, [textStrong(row.name), el('span', { class: 'mini-meta', text: `${row.provider || 'Provedor'} · ${entityName(entities, row.legal_entity_id)} · saldo ${amount(row.outstanding, row.currency)}${row.as_of ? ` em ${formatDate(row.as_of)}` : ''}` })]),
        el('span', { class: 'mini-side warn', text: formatDate(row.maturity_on) }),
        ctx.can('create_rfq') ? el('a', { class: 'btn btn-sm btn-secondary', href: ctx.href(`/finance/new-rfq.html?refinance=${encodeURIComponent(row.id)}`), dataset: { intent: 'preparar-refinanciamento' }, text: 'Preparar refinanciamento' }) : null
      ]))) : el('p', { class: 'muted', text: 'Nenhum vencimento final no horizonte escolhido.' })
    }));

    if (facilities.some((row) => row.status === 'active')) out.push(scheduleCard(ctx, entities, facilities, result));

    if (result.debt?.currencies?.length) out.push(debtCard(result.debt, shocks, () => { root.replaceChildren(loading()); load(); }));
    out.push(card({
      title: 'Garantias comprometidas', subtitle: result.views.definitions.committed_guarantees,
      body: [
        ...result.views.guarantees.map((view) => el('div', { class: 'guarantee-summary' }, [textStrong(`${view.currency}: ${amount(view.committed, view.currency)} em ${plural(view.count, 'garantia ativa', 'garantias ativas')}`),
          view.unknown_amount ? mutedText(` · ${view.unknown_amount} sem valor registrado`, 'span') : null])),
        guarantees.length ? el('ul', { class: 'plain-list guarantee-list' }, guarantees.map((row) => el('li', {}, [
          textStrong(GUARANTEE_KINDS[row.kind] || row.kind), textSpan(` · ${row.description} · ${amount(row.committed_amount, row.currency)} · ${entityName(entities, row.legal_entity_id)}`),
          row.status !== 'active' ? tag(row.status === 'released' ? 'liberada' : 'expirada') : null,
          manage ? button('Editar', { size: 'sm', variant: 'ghost', onClick: () => guaranteeForm(ctx, entities, row, result) }) : null
        ]))) : el('p', { class: 'muted', text: 'Nenhuma garantia registrada.' })
      ]
    }));
    if (result.views.review_due.length) {
      out.push(el('p', { class: 'callout callout-warning' }, [icon('alert'), textSpan(`${plural(result.views.review_due.length, 'operação', 'operações')} com dado vencido para revisão: ${result.views.review_due.map((row) => row.name).join(', ')}. Confirme ou atualize.`)]));
    }
    out.push(mutedText(result.boundary));
    return out;
  }

  load();
  return root;
}

const importSchedules = (ctx, entities, facilities, facilityId = null) => import('./schedule-import.js').then((m) => m.openScheduleImport(ctx, entities, { facilities, facilityId }));
const CALENDAR_SHOWN = 12;

// Calendário de principal: parcelas futuras das operações com cobertura e, para as outras, o motivo da falta.
function scheduleCard(ctx, entities, facilities, result) {
  const byId = new Map(facilities.map((row) => [row.id, row]));
  const declared = (result.debt_schedule?.items || []).filter((item) => byId.has(item.facility_id));
  const payments = declared.flatMap((item) => (item.status === 'available' ? item.cashflows.map((flow) => ({ ...flow, facility: byId.get(item.facility_id), currency: item.currency, asOf: item.as_of })) : []))
    .sort((left, right) => left.due_on.localeCompare(right.due_on));
  // Uma linha por parcela; o mês só aparece quando muda.
  const table = (items) => el('table', { class: 'data-table compact schedule-calendar' }, [
    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Vencimento' }), el('th', { scope: 'col', text: 'Operação' }), el('th', { scope: 'col', text: 'Saldo de referência' }), el('th', { scope: 'col', class: 'num', text: 'Principal' })])),
    el('tbody', {}, items.map((item, index) => el('tr', { class: items[index - 1]?.due_on.slice(0, 7) === item.due_on.slice(0, 7) ? 'same-month' : '' }, [
      el('td', { 'data-label': 'Vencimento', text: formatDate(item.due_on) }), el('td', { 'data-label': 'Operação', class: 'cell-primary' }, textStrong(item.facility.name)),
      el('td', { 'data-label': 'Saldo de referência', class: 'muted', text: formatDate(item.asOf) }), el('td', { 'data-label': 'Principal', class: 'num', text: amount(item.principal, item.currency, 2) })])))]);
  const unavailable = declared.filter((item) => item.status !== 'available');
  const reason = (item) => (item.reasons ?? []).map((code) => SCHEDULE_COVERAGE[code]).filter(Boolean).join(' ') || 'Confira saldos e cronogramas registrados.';
  return card({
    title: 'Calendário de principal declarado',
    subtitle: 'Projeção a partir dos saldos e cronogramas registrados na carteira. Valores por moeda, sem juros e encargos.',
    actions: ctx.can('edit_profile') ? [button('Importar cronogramas', { size: 'sm', iconName: 'download', attrs: { 'data-intent': 'importar-cronogramas' }, onClick: () => importSchedules(ctx, entities, facilities) })] : [],
    body: [
      payments.length ? el('div', { class: 'table-scroll' }, table(payments.slice(0, CALENDAR_SHOWN))) : mutedText('Nenhuma amortização futura com cobertura suficiente.'),
      payments.length > CALENDAR_SHOWN ? el('details', { class: 'eco-details' }, [el('summary', { text: `Mais ${plural(payments.length - CALENDAR_SHOWN, 'parcela', 'parcelas')}` }), el('div', { class: 'table-scroll' }, table(payments.slice(CALENDAR_SHOWN)))]) : null,
      ...declared.filter((item) => item.outstanding === 0).map((item) => mutedText(`${byId.get(item.facility_id).name}: saldo registrado de ${amount(0, item.currency, 2)}.`)),
      unavailable.length ? el('details', { class: 'eco-details', open: unavailable.length <= 3 }, [el('summary', { text: `${plural(unavailable.length, 'operação fora do calendário', 'operações fora do calendário')}` }),
        el('ul', { class: 'plain-list small' }, unavailable.map((item) => el('li', { text: `${byId.get(item.facility_id).name}: projeção indisponível. ${reason(item)}` })))]) : null
    ].filter(Boolean)
  });
}

function facilityTable(ctx, entities, facilities, result) {
  if (!facilities.length) return el('p', { class: 'muted', text: 'Nenhuma facility nesta entidade.' });
  const manage = ctx.can('edit_profile');
  const latest = new Map();
  for (const row of result.balances) if (!latest.has(row.facility_id)) latest.set(row.facility_id, row);
  const table = el('table', { class: 'data-table facility-table' });
  table.append(el('thead', {}, el('tr', {}, ['Facility', 'Entidade', 'Limite / principal', 'Último saldo / uso', 'Vencimento', 'Origem'].map((label) => el('th', { scope: 'col', text: label })))));
  const body = el('tbody');
  const requested = location.hash.slice('#facility-'.length);
  if (location.hash.startsWith('#facility-') && facilities.some(row => row.id === requested)) queueMicrotask(() => { const target = document.getElementById(`facility-${requested}`); target?.scrollIntoView({ block: 'center' }); target?.focus({ preventScroll: true }); });
  // Ações da operação numa linha sob o nome: a tabela fica com a altura do dado, não com a de cinco botões empilhados.
  const tool = (text, onClick) => button(text, { size: 'sm', variant: 'ghost', onClick });
  const tools = (facility) => el('span', { class: 'row-tools' }, [...(manage ? [
    tool('Saldo', () => balanceForm(ctx, facility)), tool('Cronograma', () => scheduleForm(ctx, entities, facilities, facility)),
    tool('Confirmar', async () => { try { await ctx.send('facilities/confirm', { facility_id: facility.id }); toast('Dado confirmado como atual.'); ctx.reload(); } catch (error) { toastError(error); } }),
    tool('Editar', () => facilityForm(ctx, entities, facility))] : []),
  tool('Relações', () => drawer({ title: facility.name, body: graphContextCard(ctx, { type: 'facility', id: facility.id }) }))]);
  for (const facility of facilities) {
    const snapshot = latest.get(facility.id);
    body.append(el('tr', { id: `facility-${facility.id}`, tabindex: '-1', dataset: { entity: 'facility', id: facility.id } }, [
      el('td', { 'data-label': 'Facility', class: 'cell-primary' }, [textStrong(facility.name), el('span', { class: 'row-sub', text: `${FACILITY_KINDS[facility.kind]} · ${facility.provider_name}${facility.indexer ? ` · ${indexerLabel(facility.indexer)}${facility.spread_pct_year !== null && facility.spread_pct_year !== undefined ? ` + ${percent(facility.spread_pct_year)} a.a.` : ''}` : ''}` }), tools(facility)]),
      el('td', { 'data-label': 'Entidade', text: entityName(entities, facility.legal_entity_id) }),
      el('td', { 'data-label': 'Limite / principal', text: facility.approved_limit !== null && facility.approved_limit !== undefined ? amount(facility.approved_limit, facility.currency) : amount(facility.principal_amount, facility.currency) }),
      el('td', { 'data-label': 'Último saldo / uso', text: snapshot ? `${amount(snapshot.outstanding_amount ?? snapshot.used_limit_amount, facility.currency)} em ${formatDate(snapshot.as_of)} (${SOURCES[snapshot.source] || snapshot.source})` : 'Sem fotografia registrada' }),
      el('td', { 'data-label': 'Vencimento', text: facility.maturity_on ? formatDate(facility.maturity_on) : '—' }),
      el('td', { 'data-label': 'Origem', text: `${SOURCES[facility.source] || facility.source}${facility.verified_at ? ` · confirmado ${formatDate(facility.verified_at)}` : ''}` }),
    ]));
  }
  table.append(body);
  return el('div', { class: 'table-scroll' }, table);
}

function select(name, options, value = '') {
  const control = el('select', { name });
  for (const [optionValue, label] of options) control.add(new Option(label, optionValue));
  // Sem valor válido, fica a primeira opção (um select nunca fica sem seleção).
  if ([...control.options].some((option) => option.value === String(value ?? ''))) control.value = String(value ?? '');
  return control;
}
function entitySelect(entities, value) {
  const options = entities.scope === 'group' ? [['', 'Nível de grupo']] : [];
  for (const row of entityTree(entities.rows)) if (row.status === 'active') options.push([row.id, `${row.depth ? '— ' : ''}${row.short_name || row.legal_name}`]);
  return select('legal_entity_id', options, value || '');
}

function submitDrawer({ title, subtitle, form, onSubmit, label }) {
  const save = button(label, { variant: 'primary', type: 'submit', iconName: 'check', attrs: { form: form.id } });
  const dialog = drawer({ title, subtitle, body: form, footer: [button('Cancelar', { variant: 'ghost', onClick: () => dialog.close() }), save] });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    try { if (await onSubmit()) dialog.close(); } catch (error) { toastError(error); } finally { save.disabled = false; }
  });
  return dialog;
}

/** `draft` abre o cadastro com valores de outro registro (um contrato, por exemplo); a pessoa confere e grava. */
export function facilityForm(ctx, entities, facility = null, draft = null) {
  const providers = [...(ctx.data.providers || [])];
  if (facility?.provider_id && !providers.some(row => row.id === facility.provider_id)) providers.push({ id: facility.provider_id, name: facility.provider_name || 'Instituição desta operação' });
  if (!facility && !providers.length) {
    const canRegister = ctx.can('create_rfq');
    return drawer({ title: 'Instituição necessária', body: emptyState({
      title: 'Vincule a operação a uma instituição',
      text: canRegister ? 'Cadastre a instituição no fluxo existente e depois registre a facility ou limite. Não é necessário configurar todas as entidades do grupo.' : 'Nenhuma instituição está disponível no seu recorte. Uma pessoa administradora ou gestora financeira precisa cadastrar a instituição antes do registro desta operação.',
      action: canRegister ? el('a', { class: 'btn btn-primary', href: ctx.href('/finance/providers.html?acao=cadastrar-instituicao'), text: 'Cadastrar instituição' }) : null
    }) });
  }
  const value = (key) => (facility ?? draft)?.[key] ?? '';
  const form = el('form', { class: 'field-grid', id: 'facility-form', novalidate: true });
  const controls = {
    name: el('input', { name: 'name', maxlength: '200', value: value('name') }),
    kind: select('kind', draft ? [['', 'Escolha o tipo'], ...Object.entries(FACILITY_KINDS)] : Object.entries(FACILITY_KINDS), value('kind') || (draft ? '' : 'term_loan')),
    provider_id: select('provider_id', providers.map((row) => [row.id, row.name]), value('provider_id')),
    legal_entity_id: entitySelect(entities, value('legal_entity_id')),
    currency: el('input', { name: 'currency', maxlength: '3', class: 'input-short', value: value('currency') || 'BRL' }),
    approved_limit: el('input', { name: 'approved_limit', type: 'number', min: '0', step: 'any', value: value('approved_limit') }),
    principal_amount: el('input', { name: 'principal_amount', type: 'number', min: '0', step: 'any', value: value('principal_amount') }),
    indexer: select('indexer', [['', 'Não informado'], ...INDEXERS.map((item) => [item, item.toUpperCase()])], value('indexer')),
    spread_pct_year: el('input', { name: 'spread_pct_year', type: 'number', step: 'any', value: value('spread_pct_year') }),
    rate_pct_year: el('input', { name: 'rate_pct_year', type: 'number', min: '0', step: 'any', value: value('rate_pct_year') }),
    amortization: select('amortization', [['', 'Não informado'], ...AMORTIZATION.map((item) => [item, enumLabel(item)])], value('amortization')),
    contract_id: el('select', { name: 'contract_id' }),
    starts_on: el('input', { name: 'starts_on', type: 'date', value: value('starts_on') }),
    maturity_on: el('input', { name: 'maturity_on', type: 'date', value: value('maturity_on') }),
    source: select('source', [['declared', SOURCES.declared], ['contract', SOURCES.contract], ['import', SOURCES.import]], value('source') || 'declared'),
    source_reference: el('input', { name: 'source_reference', maxlength: '300', value: value('source_reference'), placeholder: 'Ex.: CCB 123, aditivo 2' }),
    review_after_days: el('input', { name: 'review_after_days', type: 'number', min: '7', max: '1825', value: value('review_after_days') || '90' })
  };
  // Só contratos da mesma entidade podem ser ligados (o servidor recusa os demais); os da mesma instituição vêm primeiro.
  const linked = value('contract_id');
  const contractName = (row) => row.title || CONTRACT_CATEGORIES[row.product] || 'Contrato';
  const contractOptions = () => {
    const chosen = controls.contract_id.options.length ? controls.contract_id.value : linked;
    const same = (row) => Number(row.provider_id === controls.provider_id.value);
    const rows = (ctx.data.contracts || []).filter((row) => (row.legal_entity_id ?? '') === controls.legal_entity_id.value).sort((a, b) => same(b) - same(a) || contractName(a).localeCompare(contractName(b), 'pt-BR'));
    controls.contract_id.replaceChildren(new Option('Sem contrato vinculado', ''), ...rows.map((row) => new Option(contractName(row), row.id)));
    if (linked && controls.legal_entity_id.value === (value('legal_entity_id') || '') && !rows.some((row) => row.id === linked)) controls.contract_id.add(new Option('Contrato já vinculado', linked));
    controls.contract_id.value = [...controls.contract_id.options].some((option) => option.value === chosen) ? chosen : '';
  };
  contractOptions();
  for (const key of ['legal_entity_id', 'provider_id']) controls[key].addEventListener('change', contractOptions);
  form.append(
    field({ label: 'Nome', control: controls.name, required: true }), field({ label: 'Tipo', control: controls.kind }),
    field({ label: 'Provedor', control: controls.provider_id, required: true }), ...(entities.rows.length ? [field({ label: 'Entidade devedora', control: controls.legal_entity_id })] : []),
    field({ label: 'Contrato', control: controls.contract_id, hint: 'Contratos da entidade escolhida.' }),
    field({ label: 'Moeda', control: controls.currency }), field({ label: 'Limite aprovado', control: controls.approved_limit, optionalLabel: true }),
    field({ label: 'Principal contratado', control: controls.principal_amount, optionalLabel: true, hint: 'Informe limite ou principal (ou os dois).' }),
    field({ label: 'Indexador', control: controls.indexer }), field({ label: 'Spread (% a.a.)', control: controls.spread_pct_year, optionalLabel: true }),
    field({ label: 'Taxa (% a.a.)', control: controls.rate_pct_year, optionalLabel: true, hint: 'Para operação prefixada.' }),
    field({ label: 'Amortização', control: controls.amortization }), field({ label: 'Início', control: controls.starts_on, optionalLabel: true }),
    field({ label: 'Vencimento final', control: controls.maturity_on, optionalLabel: true }), field({ label: 'Origem do dado', control: controls.source }),
    field({ label: 'Referência da origem', control: controls.source_reference, optionalLabel: true }), field({ label: 'Revisar a cada (dias)', control: controls.review_after_days })
  );
  const read = () => Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value.trim()]));
  const shown = read();
  return submitDrawer({ title: facility ? 'Editar facility' : 'Registrar facility', subtitle: draft?.contract_id ? `Ligada ao contrato ${draft.name ?? ''}`.trim() + '. Confira cada valor antes de gravar.' : 'Alterações ficam no histórico da facility.', form, label: facility ? 'Salvar' : 'Registrar', onSubmit: async () => {
    if (controls.name.value.trim().length < 2 || !controls.provider_id.value) { toast('Informe nome e provedor.', 'error'); return false; }
    if (!controls.kind.value) { toast('Escolha o tipo da operação.', 'error'); return false; }
    const typed = read();
    // Edição envia só o que a pessoa mudou (inclusive o que ela limpou): o servidor mantém o resto como estava.
    const body = facility ? Object.fromEntries(Object.entries(typed).filter(([key, item]) => item !== shown[key]))
      : Object.fromEntries(Object.entries(typed).filter(([, item]) => item !== ''));
    await ctx.send('facilities', { organization_id: ctx.organization.id, ...(facility ? { facility_id: facility.id } : {}), ...body });
    saved(ctx, facility ? 'Facility atualizada.' : 'Facility registrada.', facility?.id);
    ctx.reload();
    return true;
  } });
}

function balanceForm(ctx, facility) {
  const asOf = el('input', { type: 'date', name: 'as_of', required: true, value: new Date().toISOString().slice(0, 10) });
  const outstanding = el('input', { type: 'number', min: '0', step: 'any', name: 'outstanding_amount' });
  const used = el('input', { type: 'number', min: '0', step: 'any', name: 'used_limit_amount' });
  const source = select('source', [['declared', SOURCES.declared], ['statement', SOURCES.statement], ['import', SOURCES.import]], 'declared');
  const reference = el('input', { name: 'source_reference', maxlength: '300' });
  const form = el('form', { class: 'field-grid', id: 'balance-form', novalidate: true }, [
    field({ label: 'Data de referência', control: asOf, required: true }), field({ label: 'Saldo devedor', control: outstanding, optionalLabel: true }),
    field({ label: 'Uso do limite', control: used, optionalLabel: true }), field({ label: 'Origem', control: source }), field({ label: 'Referência', control: reference, optionalLabel: true }),
    el('p', { class: 'muted small span-2', text: 'Cada fotografia é guardada com data e origem; fotografias anteriores não são alteradas.' })]);
  return submitDrawer({ title: `Saldo de ${facility.name}`, form, label: 'Registrar fotografia', onSubmit: async () => {
    if (!outstanding.value && !used.value) { toast('Informe saldo devedor ou uso do limite.', 'error'); return false; }
    await ctx.send('facility-balances', { facility_id: facility.id, as_of: asOf.value, outstanding_amount: outstanding.value || null, used_limit_amount: used.value || null, source: source.value, source_reference: reference.value || null });
    saved(ctx, 'Fotografia de saldo registrada.', facility.id);
    ctx.reload();
    return true;
  } });
}

function scheduleForm(ctx, entities, facilities, facility) {
  const rows = el('div', { class: 'schedule-rows' });
  const addRow = () => {
    const due = el('input', { type: 'date', 'aria-label': 'Vencimento da parcela' });
    const principal = el('input', { type: 'number', min: '0', step: 'any', 'aria-label': 'Principal da parcela' });
    const row = el('div', { class: 'fee-row' }, [due, principal, button('Remover', { size: 'sm', variant: 'ghost', onClick: () => row.remove() })]);
    row.read = () => (due.value && principal.value !== '' ? { due_on: due.value, principal_amount: Number(principal.value) } : null);
    rows.append(row);
  };
  addRow();
  const form = el('form', { class: 'stack', id: 'schedule-form', novalidate: true }, [
    mutedText(`Cronograma declarado de amortização (versão atual: ${facility.schedule_version || 0}). Registrar substitui como nova versão; a anterior continua no histórico.`),
    rows, el('div', { class: 'row-actions' }, [button('Adicionar parcela', { size: 'sm', iconName: 'plus', onClick: addRow }),
      button('Importar de uma planilha', { size: 'sm', variant: 'ghost', iconName: 'download', onClick: () => { panel.close(); importSchedules(ctx, entities, facilities, facility.id); } })])]);
  const panel = submitDrawer({ title: `Cronograma de ${facility.name}`, form, label: 'Registrar cronograma', onSubmit: async () => {
    const items = [...rows.children].map((row) => row.read()).filter(Boolean);
    if (!items.length) { toast('Informe ao menos uma parcela com data e principal.', 'error'); return false; }
    await ctx.send('facility-schedule', { facility_id: facility.id, expected_version: facility.schedule_version || 0, items });
    saved(ctx, 'Cronograma registrado.', facility.id);
    ctx.reload();
    return true;
  } });
  return panel;
}

function guaranteeForm(ctx, entities, guarantee = null, result = null) {
  const value = (key) => guarantee?.[key] ?? '';
  const controls = {
    kind: select('kind', Object.entries(GUARANTEE_KINDS), value('kind') || 'receivables'),
    description: el('input', { name: 'description', maxlength: '500', value: value('description') }),
    legal_entity_id: entitySelect(entities, value('legal_entity_id')),
    currency: el('input', { name: 'currency', maxlength: '3', class: 'input-short', value: value('currency') || 'BRL' }),
    committed_amount: el('input', { name: 'committed_amount', type: 'number', min: '0', step: 'any', value: value('committed_amount') }),
    facility_id: select('facility_id', [['', 'Nenhuma'], ...((result?.facilities || []).map((row) => [row.id, row.name]))], value('facility_id')),
    starts_on: el('input', { name: 'starts_on', type: 'date', value: value('starts_on') }),
    ends_on: el('input', { name: 'ends_on', type: 'date', value: value('ends_on') }),
    status: select('status', [['active', 'Ativa'], ['released', 'Liberada'], ['expired', 'Expirada']], value('status') || 'active')
  };
  const form = el('form', { class: 'field-grid', id: 'guarantee-form', novalidate: true }, [
    field({ label: 'Tipo', control: controls.kind }), field({ label: 'Descrição', control: controls.description, required: true }),
    entities.rows.length ? field({ label: 'Entidade', control: controls.legal_entity_id }) : null, field({ label: 'Moeda', control: controls.currency }),
    field({ label: 'Valor comprometido', control: controls.committed_amount, optionalLabel: true }), field({ label: 'Facility vinculada', control: controls.facility_id }),
    field({ label: 'Início', control: controls.starts_on, optionalLabel: true }), field({ label: 'Fim', control: controls.ends_on, optionalLabel: true }), field({ label: 'Estado', control: controls.status })]);
  return submitDrawer({ title: guarantee ? 'Editar garantia' : 'Registrar garantia', form, label: 'Salvar', onSubmit: async () => {
    if (controls.description.value.trim().length < 3) { toast('Descreva a garantia.', 'error'); return false; }
    const body = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value.trim?.() ?? control.value]));
    for (const key of Object.keys(body)) if (body[key] === '') delete body[key];
    await ctx.send('guarantees', { organization_id: ctx.organization.id, ...(guarantee ? { guarantee_id: guarantee.id } : {}), ...body });
    toast('Garantia salva.');
    ctx.reload();
    return true;
  } });
}

