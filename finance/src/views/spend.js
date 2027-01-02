// Custos financeiros (ARA-51): quanto foi pago por componente e contra o período anterior, o principal pago contra o cronograma,
// a divisão por operação e as tarifas observadas. Tudo vem de spend/history (lib/finance/payment-history.mjs); aqui nada é
// recalculado. A lista de lançamentos de gasto continua na última aba.
import { el, formatDate, icon, moneyIn, plural, textSpan } from '../core.js';
import { button, card, emptyState, errorState, field, linkButton, loading, mutedText, tabs, tag, toastError } from '../ui.js';
import { economicEntitySelect, loadEntities } from './entities.js';
import { renderBlock } from './economic-blocks.js';
import { ledgerPage } from './ledger.js';
import { indexerLabel } from './portfolio-shared.js';
import { outsidePaymentsNote } from './shared/group-level.js';
import { pluralText } from '../../../lib/finance/display-text.mjs';
import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import { startInvestigationHref } from '../../../lib/finance/economic-investigation-copy.mjs';
import { canPropose } from '../../../lib/finance/mission-state.mjs';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';

const GROUP = 'grupo';
const PERIODS = [[3, '3 meses'], [6, '6 meses'], [12, '12 meses']];
const PARTS = ['evolucao', 'cronograma', 'divisao', 'tarifas', 'registros'];
const LEDGER_PARAMS = ['id', 'provider_id', 'start', 'end'];
const CATEGORY = { confirmed_difference: ['Diferença confirmada', 'warning'], explainable_difference: ['Diferença explicável', 'neutral'], insufficient_data: ['Falta dado', 'info'] };
const CELL_MARK = { ok: 'check', late: 'clock', below: 'chevronDown', above: 'chevronUp', missing: 'alert', extra: 'plus', future: 'calendar' };
const SHORT = { interest: 'juros', monetary_correction: 'correção monetária', fees: 'tarifas', charges: 'encargos' };
const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const soft = (text) => mutedText(text, 'span');
const at = (month) => new Date(`${month}-01T12:00:00Z`);
const monthShort = (month) => at(month).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).replace('.', '').replace(' de ', '/');
const monthName = (month) => at(month).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const signed = (value, currency) => `${String(value).startsWith('-') ? '−' : '+'}${moneyIn(String(value).replace('-', ''), currency)}`;
// Com número diferente de meses lançados, o percentual pareceria queda ou alta: no lugar dele vai a contagem.
const amountOf = (row, currency) => `${signed(row.delta, currency)}${row.months_note ? '' : percentText(row.delta_pct)}`;
const change = (row, currency) => `${amountOf(row, currency)}${row.months_note ? `, com ${row.months_note}` : ''}`;
const changeNodes = (row, currency) => [el('span', { class: 'hist-delta', text: amountOf(row, currency) }), ...(row.months_note ? [el('p', { class: 'muted small', text: `${row.months_note.replace(/^./, (c) => c.toUpperCase())}.` })] : [])];
const percentText = (value) => (value === null ? '' : ` (${String(value).startsWith('-') ? '−' : '+'}${String(value).replace('-', '').replace('.', ',')}%)`);
const value = (amount, currency) => (amount === null ? 'Não informado' : moneyIn(amount, currency));

const canRecordPayments = (ctx) => ctx.can('edit_profile');

export async function spend(ctx) {
  const entities = await loadEntities(ctx);
  const params = new URLSearchParams(location.search);
  const scope = economicEntitySelect(entities, { name: 'entidade', group: { value: GROUP, label: 'Todas as entidades' } });
  const period = el('select', { class: 'input', name: 'meses' }, PERIODS.map(([months, label]) => el('option', { value: String(months), text: label })));
  if (PERIODS.some(([months]) => String(months) === params.get('meses'))) period.value = params.get('meses');
  const institution = el('select', { class: 'input', name: 'provider_id' }, [['', 'Todas as instituições'], ...(ctx.data.providers || []).map((row) => [row.id, row.name])].map(([id, text]) => el('option', { value: id, text })));
  const linked = params.get('provider_id')?.toLowerCase();
  // Instituição do link fora da lista carregada continua à vista: nunca vira "Todas" em silêncio.
  if (linked && ![...institution.options].some((option) => option.value === linked)) institution.add(new Option('Instituição do link', linked));
  if (linked) institution.value = linked;
  const newPayment = canRecordPayments(ctx) ? button('Registrar pagamento', { variant: 'primary', iconName: 'plus', onClick: () => register(data.operations) }) : null;
  if (newPayment) newPayment.disabled = true;
  ctx.header({ title: 'Custos financeiros', subtitle: 'O que foi pago por componente, contra o cronograma e contra o período anterior.', actions: [newPayment && linkButton('Importar pagamentos', ctx.href('/finance/portfolio.html?acao=importar-pagamentos'), { iconName: 'download' }), newPayment].filter(Boolean) });
  const body = el('div', { class: 'stack' }, loading('Lendo os pagamentos…'));
  let data = null;
  let seq = 0;
  let part = LEDGER_PARAMS.some((key) => params.has(key)) ? 'registros' : PARTS[0];
  let set = null;

  const operationLink = (row) => (recordPage('operacao', row.facility_id)
    ? el('a', { href: ctx.href(recordPage('operacao', row.facility_id)), ...recordAttrs('operacao', row.facility_id), text: row.operation }) : textSpan(row.operation));
  // Na leitura do grupo a linha diz de que entidade é a operação.
  const whose = (row) => [row.institution, data.scope === 'group' ? data.entities[row.facility_id] : null].filter(Boolean).join(' · ');
  const register = (operations, installment = null) => import('./portfolio-payments.js').then((m) => m.paymentForm(ctx, { operations, installment, onSaved: load })).catch(toastError);
  const canRecord = canRecordPayments(ctx);
  const reviewHref = () => ctx.href(portfolioHref(scope.value === GROUP ? null : scope.value, 'conferir-pagamentos'));
  const periodText = () => `${formatDate(data.window.from)} a ${formatDate(data.window.to)}`;

  // --------------------------------------------------------------- posição
  function position(view) {
    const cellOf = (label, strong, notes) => el('div', { class: 'position-cell' }, [el('dt', { text: label }), el('dd', {}, [el('strong', { text: strong }), ...notes.filter(Boolean)])]);
    const comparable = view.components.filter((row) => row.comparable).sort((a, b) => Math.abs(Number(b.delta)) - Math.abs(Number(a.delta)));
    const missing = view.components.filter((row) => row.current === null).map((row) => SHORT[row.key] ?? row.label.toLowerCase());
    const [first] = comparable;
    // Sem total comparável, a operação que tem o componente nas duas janelas ainda diz algo.
    const partial = first ? null : view.components.map((row) => ({ row, own: row.by_operation[0] })).find((x) => x.own);
    return el('section', { class: 'position-row', 'aria-label': `Pagamentos em ${view.currency}`, 'data-testid': `history-${view.currency}` }, [
      el('div', { class: 'position-head' }, [el('h2', { text: view.currency }), soft([plural(view.entries, 'lançamento', 'lançamentos'), view.unverified_entries && !ctx.can('create_rfq') ? `${view.unverified_entries} sem conferência` : null].filter(Boolean).join(' · ')),
        view.unverified_entries && ctx.can('create_rfq') ? el('a', { class: 'small', href: reviewHref(), text: `${view.unverified_entries} sem conferência` }) : null].filter(Boolean)),
      el('dl', { class: 'position-cells' }, [
        cellOf('Custo pago informado', value(view.cost_total, view.currency), [soft(view.cost_complete ? 'Todos os componentes foram informados.' : missing.length ? `${LIST.format(missing).replace(/^./, (c) => c.toUpperCase())}: sem lançamento, o que não é zero.` : 'Há lançamentos sem algum componente.')]),
        cellOf('Contra o período anterior', first ? amountOf(first, view.currency) : 'Não comparável',
          [soft(first ? `${first.label}${first.months_note ? `, com ${first.months_note}` : ''}.${comparable.length > 1 ? ` Mais ${plural(comparable.length - 1, 'componente comparável', 'componentes comparáveis')} abaixo.` : ''}` : partial ? `Nem toda operação informa ${SHORT[partial.row.key]}. ${partial.own.operation}: ${change(partial.own, view.currency)}.` : 'Falta lançamento do mesmo componente nas duas janelas.')]),
        cellOf('Principal pago', value(view.principal_paid, view.currency), [soft('Reduz o saldo. Não é custo.')])
      ])
    ]);
  }

  // -------------------------------------------------------------- evolução
  function evolution() {
    if (!data.currencies.length) return [nothing()];
    return data.currencies.map((view) => {
      const labels = Object.fromEntries(view.components.map((row) => [row.key, row.label]));
      const series = Object.entries(view.months).filter(([, points]) => points.some((p) => p.total !== null))
        .map(([key, points]) => ({ label: labels[key] ?? key, slot: Object.keys(view.months).indexOf(key), points: points.map((p) => ({ x: p.month, y: p.total === null ? null : Number(p.total) })) }));
      return card({ title: `Custo pago por mês em ${view.currency}`, subtitle: 'Por competência, só o que foi lançado. Mês sem barra não tem lançamento.', body: [
        series.length ? renderBlock({ type: 'chart', bare: true, title: `Custo pago por mês em ${view.currency}`, kind: 'bar', stacked: true, unit: view.currency, split: { at: data.split_at, before: 'Período anterior', after: 'Período atual' }, series })
          : mutedText('Os pagamentos do período só têm principal. Nenhum componente de custo foi informado.'),
        comparison(view)
      ] });
    });
  }
  // O mês do corte ainda recebe lançamentos: dito só quando é por isso que as duas janelas não têm o mesmo número de meses.
  const openMonthText = (rows) => (data.open_month && rows.some((row) => row.months_note || row.by_operation.some((x) => x.months_note))
    ? ` ${monthName(data.open_month).replace(/^./, (c) => c.toUpperCase())} entra só até ${formatDate(data.window.to)}.` : '');
  function comparison(view) {
    const rows = view.components.filter((row) => row.current !== null || row.previous !== null);
    if (!rows.length) return null;
    return el('div', { class: 'hist-compare' }, [
      el('h3', { text: `Últimos ${data.months} meses contra os ${data.months} anteriores` }),
      el('ul', { class: 'hist-rows', role: 'list' }, rows.map((row) => {
        const head = [el('strong', { text: row.label }), el('span', { class: 'hist-values' }, [soft(`${value(row.previous, view.currency)} →`), el('b', { text: value(row.current, view.currency) })]),
          ...(row.comparable ? changeNodes(row, view.currency) : [tag('Não comparável')])];
        const operations = row.by_operation.filter((x) => Number(x.delta) !== 0);
        if (!row.comparable) head.push(el('p', { class: 'muted small', text: `${row.reason.charAt(0).toUpperCase()}${row.reason.slice(1).replace(/\.$/, '')}.${operations.length ? ' Abra para ver as operações comparáveis.' : ''}` }));
        if (!operations.length) return el('li', { class: 'hist-row' }, head);
        return el('li', {}, el('details', { class: 'hist-open' }, [el('summary', { class: 'hist-row' }, head),
          el('ul', { class: 'hist-parts', role: 'list', 'aria-label': `${row.label}: variação por operação` }, operations.map((x) => el('li', {}, [operationLink(x), soft([whose(x), x.months_note].filter(Boolean).join(' · ')), el('span', { class: 'hist-delta', text: amountOf(x, view.currency) })])))]));
      })),
      mutedText(`A variação é aritmética. Ela não diz a causa.${openMonthText(rows)}`)
    ]);
  }

  // ------------------------------------------------------ pago × cronograma
  function schedule() {
    const plan = data.plan;
    if (!plan) return [errorState({ title: 'O cronograma não pôde ser lido agora', error: new Error('Os pagamentos foram lidos, mas não há com o que comparar.'), onRetry: load })];
    if (!plan.operations.length) return [card({ body: [emptyState({ title: 'Nada a comparar no período', iconName: 'calendar', compact: true, text: 'Nenhuma parcela de principal vencida nem pagamento de principal nestes meses.' })] })];
    const open = plan.items.length, here = scope.value === GROUP ? null : scope.value;
    // Duas ou mais parcelas sem lançamento: marcar todas numa tela em vez de um formulário por parcela.
    const unpaid = canRecord ? plan.items.filter((item) => item.status === 'no_payment_record').length : 0;
    return [
      card({ title: 'Principal pago contra a parcela declarada', subtitle: `${periodText()}. Juros não entram: não há projeção de períodos passados.`, body: [
        el('div', { class: 'table-scroll' }, el('table', { class: 'plan-grid', 'aria-label': 'Principal pago contra o cronograma, por operação e mês' }, [
          el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Operação' }), ...plan.months.map((month) => el('th', { scope: 'col', text: monthShort(month) }))])),
          el('tbody', {}, plan.operations.map((row) => el('tr', {}, [el('th', { scope: 'row' }, [operationLink(row), soft(whose(row))]), ...row.cells.map((cell) => planCell(cell, row))])))])),
        el('ul', { class: 'plan-legend', role: 'list', 'aria-label': 'Legenda' }, [...new Map(plan.operations.flatMap((row) => row.cells).filter((cell) => cell.state !== 'none').map((cell) => [cell.state, cell])).values()]
          .map((cell) => el('li', { 'data-state': cell.state }, [el('span', { class: 'plan-mark' }, icon(CELL_MARK[cell.state], { size: 12 })), textSpan(cell.state === 'missing' ? 'Falta lançamento ou dado (valor da parcela)' : cell.label)])))
      ] }),
      open ? card({ title: 'O que conferir', subtitle: plural(open, 'mês com diferença ou sem dado', 'meses com diferença ou sem dado'), actions: [unpaid > 1 ? linkButton('Registrar várias parcelas', ctx.href(portfolioHref(here, 'registrar-pagamentos')), { size: 'sm' }) : null,
        canPropose(ctx.viewer?.role) ? linkButton('Investigar custos', ctx.href(startInvestigationHref({ journey: 'costs', entity: here })), { size: 'sm' }) : null].filter(Boolean),
        body: [el('ul', { class: 'plan-items', role: 'list' }, plan.items.map(planItem))] }) : null
    ].filter(Boolean);
  }
  function planCell(cell, row) {
    if (cell.state === 'none') return el('td', { class: 'plan-cell', 'data-state': 'none' }, el('span', { class: 'muted', 'aria-label': cell.label, text: '·' }));
    const amount = cell.paid ?? cell.scheduled;
    const text = [cell.label, cell.scheduled === null ? null : `parcela de ${moneyIn(cell.scheduled, row.currency)}`, cell.paid === null ? null : `pago ${moneyIn(cell.paid, row.currency)}`,
      cell.difference === null ? null : `diferença de ${signed(cell.difference, row.currency)}`, cell.days_late ? plural(cell.days_late, 'dia depois', 'dias depois') : null].filter(Boolean).join(', ');
    return el('td', { class: 'plan-cell', 'data-state': cell.state, title: `${monthName(cell.month)}: ${text}` }, [
      el('span', { class: 'plan-mark', 'aria-hidden': 'true' }, icon(CELL_MARK[cell.state], { size: 12 })),
      el('span', { class: 'plan-amount', 'aria-hidden': 'true', text: new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumSignificantDigits: 3 }).format(Number(amount)) }),
      el('span', { class: 'sr-only', text })]);
  }
  function planItem(item) {
    const [label, tone] = CATEGORY[item.category] ?? ['A conferir', 'neutral'];
    return el('li', { class: 'plan-item', 'data-category': item.category }, [
      el('div', { class: 'plan-item-head' }, [operationLink(item), soft(`${monthName(item.month)} · ${whose(item)}`), tag(label, tone)]),
      el('p', { text: pluralText(item.note ?? item.explanation ?? item.reason ?? '') }),
      el('dl', { class: 'plan-item-values' }, [['Parcela declarada', item.scheduled_principal], ['Principal pago', item.realized_principal], ...(item.difference ? [['Diferença', item.difference]] : [])]
        .map(([name, amount]) => el('div', {}, [el('dt', { text: name }), el('dd', { text: amount === null || amount === undefined ? 'Sem registro' : name === 'Diferença' ? signed(amount, item.currency) : moneyIn(amount, item.currency) })]))),
      item.status === 'no_payment_record' && canRecord ? el('div', {}, button('Registrar pagamento', { size: 'sm', attrs: { 'aria-label': `Registrar pagamento de ${item.operation}, ${monthName(item.month)}` },
        onClick: () => register([{ facility_id: item.facility_id, operation: item.operation, currency: item.currency }], { month: item.month, principal: item.scheduled_principal }) })) : null,
      item.awaiting_review && ctx.can('create_rfq') ? el('div', {}, linkButton('Conferir pagamentos', reviewHref(), { size: 'sm', attrs: { 'aria-label': `Conferir pagamentos de ${item.operation}, ${monthName(item.month)}` } })) : null,
      item.evidence_needed?.length ? soft(`Para concluir: ${item.evidence_needed.join(', ')}.`) : null
    ].filter(Boolean));
  }

  // --------------------------------------------------------------- divisão
  const VIEWS = [['by_operation', 'Operação', (row) => row.operation], ['by_institution', 'Instituição', (row) => row.institution], ['by_indexer', 'Indexador', (row) => indexerLabel(row.indexer === 'não informado' ? null : row.indexer)]];
  let grouping = 'by_operation';
  function division() {
    if (!data.currencies.length) return [nothing()];
    const list = el('div', { class: 'stack' });
    const paint = () => {
      const [key, , nameOf] = VIEWS.find(([id]) => id === grouping);
      list.replaceChildren(...data.currencies.map((view) => {
        const rows = [...view[key]].sort((a, b) => Number(b.cost_total ?? -1) - Number(a.cost_total ?? -1));
        const top = Math.max(...rows.map((row) => Number(row.cost_total ?? 0)), 0);
        return el('section', { class: 'hist-split', 'aria-label': `Custo pago em ${view.currency}` }, [el('h3', { text: view.currency }), el('ul', { class: 'share-list', role: 'list' }, rows.map((row) => el('li', { class: 'share-row' }, [
          key === 'by_operation' ? operationLink(row) : textSpan(nameOf(row)),
          el('span', { class: 'share-value', text: row.cost_total === null ? 'Custo não informado' : moneyIn(row.cost_total, view.currency) }),
          el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${top && row.cost_total !== null ? Math.max(1, (Number(row.cost_total) / top) * 100) : 0}%` })),
          el('span', { class: 'hist-note', text: [`${plural(row.entries, 'lançamento', 'lançamentos')}`, row.principal === null ? null : `principal de ${moneyIn(row.principal, view.currency)}`, row.cost_complete || row.cost_total === null ? null : 'custo parcial'].filter(Boolean).join(' · ') })
        ])))]);
      }));
    };
    const chips = VIEWS.map(([id, label]) => el('button', { type: 'button', class: 'chip', 'aria-pressed': String(id === grouping), text: label, onclick: (event) => {
      grouping = id; for (const chip of event.currentTarget.parentElement.children) chip.setAttribute('aria-pressed', String(chip === event.currentTarget)); paint(); } }));
    paint();
    const { without_payments: without, operations, with_payments: withPayments } = data.coverage;
    return [card({ title: 'Custo pago', subtitle: `${periodText()}. A barra compara dentro da mesma moeda.`, actions: [el('div', { class: 'chips', role: 'group', 'aria-label': 'Dividir por' }, chips)], body: [list] }),
      without.length ? card({ title: 'Sem pagamento lançado no período', subtitle: `${withPayments} de ${plural(operations, 'operação tem', 'operações têm')} pagamento registrado. Ausência de registro não prova que nada foi pago.`,
        body: [el('ul', { class: 'hist-parts', role: 'list' }, without.map((row) => el('li', {}, operationLink(row))))] }) : null].filter(Boolean);
  }

  // --------------------------------------------------------------- tarifas
  function observedFees() {
    const actions = [linkButton('Abrir tarifas', ctx.href('/finance/fees.html'), { size: 'sm' })];
    if (!data.fees) return [errorState({ title: 'As tarifas não puderam ser lidas agora', error: new Error('O restante da página continua válido.'), onRetry: load })];
    if (!data.fees.by_currency.length) return [card({ title: 'Tarifas observadas', actions, body: [emptyState({ title: 'Nenhuma tarifa lançada no período', iconName: 'scale', compact: true, text: 'Ausência de registro não é custo zero.' })] })];
    return data.fees.by_currency.map((view) => card({ title: `Tarifas observadas em ${view.currency}`, subtitle: 'Outra natureza de registro: não se soma ao que foi pago nas operações.', actions, body: [
      el('dl', { class: 'plan-item-values' }, [['Total lançado', view.total], ['Conferido', view.verified_total], ['Sem conferência', view.unverified_total]].map(([name, amount]) => el('div', {}, [el('dt', { text: name }), el('dd', { text: moneyIn(amount, view.currency) })]))),
      el('div', { class: 'portfolio-grid' }, [['Por serviço', view.by_service, 'service'], ['Por instituição', view.by_institution, 'institution']].map(([title, rows, key]) => el('section', {}, [el('h3', { text: title }), el('ul', { class: 'share-list', role: 'list' }, rows.map((row) => el('li', { class: 'share-row' }, [
        textSpan(row[key]), el('span', { class: 'share-value', text: `${moneyIn(row.total, view.currency)} · ${(row.share_bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` }),
        el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(1, row.share_bps / 100)}%` }))])))])))
    ] }));
  }

  // A empresa e a instituição do topo valem também para os registros: um filtro só, em um lugar só.
  const chosen = () => Object.fromEntries([['provider_id', institution.value], ['legal_entity_id', scope.value === GROUP ? '' : scope.value]].filter(([, id]) => id));
  const nothing = () => card({ body: [emptyState({ title: institution.value ? 'Nenhum pagamento a esta instituição no período' : 'Nenhum pagamento lançado no período', iconName: 'layers', compact: true, text: `${canRecord && data.operations.length ? 'Registre o que saiu para ver a evolução.' : 'Os custos aparecem quando a equipe lança os pagamentos das operações.'} Ausência de registro não é custo zero.`, action: linkButton('Abrir a carteira', ctx.href(portfolioHref(scope.value && scope.value !== GROUP ? scope.value : null))) })] });
  const pane = (build) => () => el('div', { class: 'stack' }, build());
  // Os registros têm leitura e filtros próprios: abrem sem esperar o histórico e continuam úteis se ele falhar.
  const records = () => { const slot = el('div', {}, loading('Lendo os registros…')); ledgerPage(ctx, { embedded: true, resource: 'spend', filters: [['start', 'Início', 'start'], ['end', 'Fim', 'end']], fixed: chosen() })
    .then((node) => slot.replaceChildren(node)).catch((error) => slot.replaceChildren(errorState({ error }))); return slot; };

  function draw(failure = null) {
    const failed = () => errorState({ title: 'Não foi possível ler os pagamentos', error: failure, onRetry: load });
    const show = (build) => (failure ? failed : pane(build));
    set = tabs([
      { id: 'evolucao', label: 'Evolução', render: show(evolution) },
      { id: 'cronograma', label: 'Pago × cronograma', count: failure ? null : data.plan?.items.length || null, render: show(schedule) },
      { id: 'divisao', label: 'Divisão', render: show(division) },
      { id: 'tarifas', label: 'Tarifas', render: show(observedFees) },
      { id: 'registros', label: 'Registros', render: records }
    ], { label: 'Partes dos custos financeiros', initial: part, onChange: (id) => { part = id; } });
    const notes = failure ? [] : [data.names_read ? null : 'Os nomes das instituições não puderam ser lidos agora.', ...data.notes.map((text) => `${pluralText(text)}.`)].filter(Boolean);
    body.replaceChildren(...[
      failure || !data.currencies.length ? null : el('div', { class: 'card position' }, data.currencies.map(position)),
      notes.length ? el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan(notes.join(' '))]) : null,
      failure ? null : outsidePaymentsNote(ctx, data, `/finance/spend.html?entidade=${GROUP}&meses=${data.months}${institution.value ? `&provider_id=${institution.value}` : ''}`),
      set.node, failure ? null : mutedText(data.boundary)
    ].filter(Boolean));
  }

  async function load() {
    const mine = ++seq;
    if (data) body.setAttribute('aria-busy', 'true');
    const query = new URLSearchParams({ organization_id: ctx.organization.id, months: period.value });
    if (scope.value && scope.value !== GROUP) query.set('legal_entity_id', scope.value);
    if (institution.value) query.set('provider_id', institution.value);
    try {
      const next = await ctx.api(`spend/history?${query}`);
      if (mine === seq) { data = next; if (newPayment) newPayment.disabled = !data.operations.length; draw(); }
    } catch (error) { if (mine === seq) { data = null; draw(error); } }
    finally { if (mine === seq) body.removeAttribute('aria-busy'); }
  }
  scope.addEventListener('change', load);
  // O endereço acompanha a escolha. O registro aberto pelo link sai: a releitura não o abre de novo.
  for (const [key, control] of [['meses', period], ['provider_id', institution]]) control.addEventListener('change', () => {
    const url = new URL(location.href);
    control.value ? url.searchParams.set(key, control.value) : url.searchParams.delete(key);
    url.searchParams.delete('id');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    load();
  });
  load();
  return el('div', { class: 'stack' }, [el('div', { class: 'cal-filters' }, [field({ label: 'Entidade', control: scope }), field({ label: 'Período', control: period }), field({ label: 'Instituição', control: institution })]), body]);
}
