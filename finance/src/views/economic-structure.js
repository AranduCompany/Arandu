// Painéis da estrutura econômica no Digital Twin (ARA-58). Só desenham a resposta de economic-twin/structure:
// valores, participações e folgas chegam calculados do servidor. Seção não lida mostra o motivo, nunca zero.

import { recordAttrs } from '../../../lib/finance/record-links.mjs';
import { el, icon, formatDate, plural, textSpan, moneyIn } from '../core.js';
import { button, emptyState, linkButton, mutedText, tag } from '../ui.js';
import { dataStep } from '../../../lib/finance/resolution-queue.mjs';
import { openOperation } from './context-panel.js';
import { outsideDebtNote } from './shared/group-level.js';
import { unavailableText } from '../../../lib/finance/economic-twin-copy.mjs';
import { leftKind, nextDue } from '../../../lib/finance/maturity-only.mjs';
import { covenantOverdue, covenantSituation, covenantValue } from '../../../lib/finance/covenant-panel-copy.mjs';
import { debtAfterMeasurement } from '../../../lib/finance/debt-since-measurement.mjs';
import { wholeMoney } from '../../../lib/finance/display-text.mjs';
import { operationActionHref, portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { repeatedDebts } from '../../../lib/finance/repeated-debt-copy.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amount = (value, currency, missing = 'Não informado') => moneyIn(value, currency) ?? missing;
const share = (bps) => (Number.isInteger(bps) ? `${(bps / 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : '—');
const facilityLink = (ctx, row) => (UUID.test(String(row.facility_id ?? '')) ? el('a', { href: ctx.href(`/finance/portfolio.html#facility-${row.facility_id}`), ...recordAttrs('operacao', row.facility_id), text: row.operation }) : textSpan(row.operation));
const completeLink = (ctx, gap, operation) => { if (!operation || !ctx.can('edit_profile')) return null; const step = dataStep(gap, operation); return linkButton(step.verb, ctx.href(step.href), { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `${step.verb}: ${operation.operation}` } }); };
/** Data da próxima parcela ou o que impede de dizê-la; quem completa o dado abre a operação. */
const dueCell = (o) => { const due = nextDue(o); return el('div', {}, [textSpan(due.on ? formatDate(due.on) : due.text), due.note ? el('span', { class: 'row-sub', text: due.note }) : null].filter(Boolean)); };
const contractLink = (ctx, row) => (UUID.test(String(row.contract_id ?? ''))
  ? el('a', { href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${row.contract_id}`), ...recordAttrs('contrato', row.contract_id), 'aria-label': `${row.contract_version ? `Versão ${row.contract_version} do` : 'Abrir'} contrato de ${row.operation ?? row.title}`, text: row.contract_version ? `Versão ${row.contract_version}` : 'Abrir contrato' })
  : textSpan('Sem contrato'));

const notice = (text, tone = 'info') => el('p', { class: `callout callout-${tone} compact` }, [icon(tone === 'info' ? 'info' : 'alert', { size: 14 }), textSpan(text)]);
const unavailable = (title, section) => emptyState({ title, text: unavailableText(section?.reason), iconName: 'info', compact: true });
const panel = (children, props = {}) => el('section', { class: 'card twin-card', ...props }, children.filter(Boolean));
const stack = (children, props = {}) => el('div', { class: 'twin-section', ...props }, children.filter(Boolean));

/** Tabela única dos painéis: cabeçalho, rótulo por célula (celular) e alinhamento numérico. */
export function table(label, columns, rows, { testid = null } = {}) {
  return el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': label, ...(testid ? { 'data-testid': testid } : {}) }, [
    el('thead', {}, el('tr', {}, columns.map((c) => el('th', { scope: 'col', class: c.num ? 'num' : '' }, [c.swatch ? el('span', { class: `eco-swatch ${c.swatch}`, 'aria-hidden': 'true' }) : null, textSpan(c.label)].filter(Boolean))))),
    el('tbody', {}, rows.map((row) => el('tr', {}, columns.map((c, index) => {
      const value = c.cell(row);
      return el('td', { class: [c.num ? 'num' : '', index === 0 ? 'cell-primary' : ''].filter(Boolean).join(' '), 'data-label': c.label }, value instanceof Node ? value : textSpan(value));
    }))))
  ]));
}

function noOperations(ctx, entity) {
  return emptyState({ title: 'Nenhuma operação ativa registrada neste recorte', text: 'Sem registro não há estrutura a mostrar. Isso não é dívida zero.', compact: true,
    action: el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href(portfolioHref(entity)), text: 'Registrar na carteira' }) });
}

const DIMENSIONS = [
  { id: 'entity', title: 'Por entidade', field: 'legal_entity_id' },
  { id: 'institution', title: 'Por instituição', field: 'institution_id' },
  { id: 'indexer', title: 'Por indexador', field: 'indexer' },
  { id: 'rate_class', title: 'Por tipo de taxa', field: 'rate_class' }
];

// ───────── Estrutura: participações e, ao escolher uma, as operações que a formam ─────────
export function structurePanel(ctx, data, entity = null) {
  const s = data?.structure;
  if (s?.status !== 'available') return unavailable('Estrutura da dívida não lida', s);
  const above = outsideDebtNote(ctx, s);
  if (!s.operations_total) return above ? stack([above, noOperations(ctx, entity)]) : noOperations(ctx, entity);
  let filter = null;
  const operations = el('section', { class: 'card twin-card', 'aria-label': 'Operações', 'data-testid': 'twin-operations' });
  const choices = [];
  const matches = (o) => o.currency === filter.currency && (filter.missing ? o.outstanding === null && o.balance_state !== 'not_started' : (o[filter.field] ?? 'unknown') === filter.key && o.outstanding !== null);

  function choose(next) {
    filter = filter?.id === next?.id ? null : next;
    renderOperations();
    // A lista fica abaixo dos blocos: quem escolheu precisa ver o resultado.
    if (filter && operations.getBoundingClientRect().top > innerHeight - 160) operations.scrollIntoView({ block: 'nearest' });
  }
  function choice(id, node, next) {
    node.setAttribute('aria-pressed', 'false');
    node.addEventListener('click', () => choose({ id, ...next }));
    choices.push({ id, node });
    return node;
  }
  function renderOperations() {
    const rows = filter ? s.operations.filter(matches) : s.operations;
    for (const { id, node } of choices) node.setAttribute('aria-pressed', String(Boolean(filter) && id === filter.id));
    const group = s.scope === 'group';
    operations.replaceChildren(
      el('div', { class: 'twin-section-head' }, [
        el('h2', { class: 'card-title', text: filter ? `Operações · ${filter.label}` : 'Operações' }),
        el('p', { class: 'muted small', role: 'status', text: plural(rows.length, 'operação', 'operações') }),
        filter ? button('Ver todas as operações', { size: 'sm', variant: 'ghost', onClick: () => choose(null) }) : null
      ].filter(Boolean)),
      table('Operações', [
        { label: 'Operação', cell: (o) => el('div', {}, [el('button', { type: 'button', class: 'row-open', 'aria-haspopup': 'dialog', onclick: () => openOperation(ctx, o, data), text: o.operation }), el('span', { class: 'row-sub', text: `${o.institution} · ${o.indexer_label}` })]) },
        ...(group ? [{ label: 'Entidade', cell: (o) => o.entity }] : []),
        { label: 'Saldo registrado', num: true, cell: (o) => (o.balance_state === 'conflict' ? 'Saldos em conflito' : o.balance_state === 'not_started' ? el('span', { class: 'twin-balance' }, [textSpan('Ainda não começou'), el('span', { class: 'row-sub', text: `saldo a partir de ${formatDate(o.starts_on)}` })]) : o.outstanding === null ? 'Sem saldo'
          : el('span', { class: 'twin-balance' }, [el('strong', { text: amount(o.outstanding, o.currency) }), el('span', { class: 'row-sub', text: `em ${formatDate(o.balance_as_of)}` })])) },
        { label: 'Próximo vencimento', cell: dueCell },
        { label: 'Contrato', cell: (o) => contractLink(ctx, o) }
      ], rows)
    );
  }

  const cell = (label, value, ...notes) => el('div', { class: 'position-cell' }, [el('dt', { text: label }), el('dd', {}, [el('strong', { class: 'num', text: value }), ...notes].filter(Boolean))]);
  const twins = repeatedDebts(s);
  /** O total pode contar a mesma dívida duas vezes: dito junto dele, com a comparação a um toque. */
  const doubled = (currency) => {
    const rows = twins.filter((row) => row.currency === currency), text = plural(rows.length, 'operação parece repetida', 'operações parecem repetidas');
    return !rows.length ? null : ctx.can('edit_profile') ? el('a', { class: 'link-button', 'data-testid': 'twin-repeated', href: ctx.href(operationActionHref('comparar-operacao', rows[0].facility_id)), text: `${text}: comparar` }) : mutedText(text, 'span');
  };
  const currencies = s.by_currency.map((c) => {
    const dims = DIMENSIONS.filter((d) => c.dimensions[d.id]?.length);
    const later = c.operations_not_started ?? 0, blind = c.operations_without_balance - later;
    // Uma fatia só não é distribuição: basta dizer com quem está o saldo inteiro.
    const single = dims.length > 0 && dims.every((d) => c.dimensions[d.id].length === 1);
    return el('section', { class: 'card twin-currency', 'data-testid': 'twin-currency', 'aria-label': `Estrutura em ${c.currency}` }, [
      el('div', { class: 'position-row' }, [
        el('div', { class: 'position-head' }, [el('h2', { text: c.currency }), mutedText(plural(c.operations, 'operação ativa', 'operações ativas'), 'span')]),
        el('dl', { class: 'position-cells' }, [
          cell('Saldo registrado', amount(c.outstanding, c.currency, 'Sem saldo conhecido'), doubled(c.currency), blind ? choice(`${c.currency}|missing`, el('button', { type: 'button', class: 'link-button', text: `${plural(blind, 'operação', 'operações')} sem saldo, fora das participações` }), { currency: c.currency, missing: true, label: `sem saldo (${c.currency})` }) : null, later ? mutedText(`${plural(later, 'operação ainda não começou', 'operações ainda não começaram')}`, 'span') : null),
          cell('Saldo com contrato vinculado', share(c.contract_share_bps)),
          cell('Saldo mais antigo', c.oldest_balance_on ? formatDate(c.oldest_balance_on) : '—')
        ])
      ]),
      dims.length ? el('div', { class: `twin-dimensions${single ? ' is-single' : ''}` }, dims.map((d) => el('section', {}, [
        el('h3', { text: d.title }),
        el('ul', { class: 'share-list', role: 'list' }, c.dimensions[d.id].map((item) => {
          const content = single ? [el('span', { class: 'share-label', text: item.label })] : [
            el('span', { class: 'share-label', text: item.label }), el('strong', { class: 'num', text: share(item.share_bps) }),
            el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(1, (item.share_bps ?? 0) / 100)}%` })),
            el('span', { class: 'share-value num', text: amount(item.outstanding, c.currency) })
          ];
          if (item.key === 'others' || single) return el('li', { class: 'share-row twin-share is-still' }, content);
          return el('li', {}, choice(`${c.currency}|${d.id}|${item.key}`, el('button', { type: 'button', class: 'share-row twin-share' }, content), { currency: c.currency, field: d.field, key: item.key, label: `${item.label} (${c.currency})` }));
        }))
      ]))) : null
    ].filter(Boolean));
  });
  renderOperations();
  return stack([above, ...currencies, operations,
    el('details', { class: 'eco-details' }, [el('summary', { text: 'Limites desta leitura' }), el('ul', { class: 'impact-list', role: 'list' }, ['Participações sobre o saldo registrado de cada moeda.', ...s.limitations].map((text) => el('li', { text })))])
  ]);
}

// ───────── Dependências: quem está ligado a quem ─────────
export async function dependenciesPanel(ctx, data, { onEntity, scope, entities }) {
  const entity = scope.legal_entity_id ?? null;
  const s = data?.structure;
  if (s?.status !== 'available') return unavailable('Dependências não lidas', s);
  if (!s.operations_total) return noOperations(ctx, entity);
  const [{ dependencyMapPanel }, { transmissionPanel }] = await Promise.all([import('./economic-map.js'), import('./economic-transmission.js')]);
  const map = dependencyMapPanel(ctx, data, { situation: covenantSituation, onEntity, scope });
  // O mapa aparece já; a comparação com os contratos chega depois e só vale para a data de hoje.
  if (data.covenants?.reason === 'historical_cutoff_not_provable') map.showEvidence(null, { past: true });
  else ctx.api(`record-agreement?${new URLSearchParams({ organization_id: scope.organization_id, ...(entity ? { legal_entity_id: entity } : {}) })}`).then(map.showEvidence, () => map.showEvidence(null));
  return stack([transmissionPanel(ctx, { scope, data, entities, onEntity, onPath: map.showPath }), map.node,
    mutedText(`Operações ativas em ${formatDate(s.as_of)}. A instituição reflete o cadastro atual. Moedas diferentes não são somadas.`)]);
}

// ───────── Escada de vencimentos ─────────
export function ladderPanel(ctx, data, entity = null) {
  const s = data?.structure;
  if (s?.status !== 'available') return unavailable('Vencimentos não lidos', s);
  if (!s.operations_total) return noOperations(ctx, entity);
  if (s.ladder_status !== 'available') return unavailable('Escada de vencimentos indisponível', { reason: s.ladder_status });
  const group = s.scope === 'group';
  const line = (e, currency, note) => el('li', {}, [facilityLink(ctx, e), textSpan(` · ${group ? `${e.entity} · ` : ''}${amount(e.amount, currency)} · ${note}`)]);
  const sections = s.by_currency.map((c) => {
    if (!c.ladder) return panel([el('h2', { class: 'card-title', text: `Principal a vencer em ${c.currency}` }), notice('Nenhuma operação desta moeda tem saldo conhecido. Não há escada a mostrar.', 'warning')]);
    const filled = c.ladder.buckets.filter((b) => b.entries_total);
    const widest = Math.max(1, ...c.ladder.buckets.map((b) => b.share_bps ?? 0));
    const segment = (bucket, value, cls) => (Number(value) > 0 ? el('span', { class: `twin-ladder-fill ${cls}`, style: `width:${(((bucket.share_bps ?? 0) * Number(value)) / Number(bucket.amount) / widest) * 100}%` }) : null);
    return panel([
      el('h2', { class: 'card-title', text: `Principal a vencer em ${c.currency}` }),
      // Faixa sem valor ao lado de saldo fora da escada não é "nada vence": a parte que falta é dita antes dos números.
      filled.length && c.ladder.unallocated.length ? notice(`Parte do saldo não está nestas faixas: ${amount(c.ladder.unallocated_total, c.currency)}, em ${plural(new Set(c.ladder.unallocated.map((u) => u.facility_id)).size, 'operação', 'operações')}. O motivo de cada uma está abaixo.`, 'warning') : null,
      // Sem nenhuma data conhecida, uma tabela de zeros diria que nada vence.
      !filled.length ? mutedText(c.ladder.unallocated.length ? 'Nenhuma parte deste saldo tem data de vencimento que se possa usar.' : 'Nada a vencer: o saldo registrado é zero.') : table(`Principal a vencer em ${c.currency}`, [
        { label: 'Prazo', cell: (b) => b.label },
        { label: 'Cronograma declarado', num: true, swatch: 'eco-s0', cell: (b) => amount(b.scheduled_principal, c.currency) },
        { label: 'No vencimento final', num: true, swatch: 'eco-s1', cell: (b) => amount(b.final_maturity_balance, c.currency) },
        { label: 'Parte do saldo', num: true, cell: (b) => share(b.share_bps) },
        { label: 'Distribuição', cell: (b) => el('span', { class: 'twin-ladder-bar', 'aria-hidden': 'true' }, [segment(b, b.scheduled_principal, 'eco-s0'), segment(b, b.final_maturity_balance, 'eco-s1')].filter(Boolean)) }
      ], c.ladder.buckets),
      filled.length ? el('div', { class: 'twin-folds' }, filled.map((b) => el('details', {}, [
        el('summary', { text: `${b.label}: ${plural(b.entries_total, 'vencimento', 'vencimentos')} em ${plural(b.operations, 'operação', 'operações')}` }),
        el('ul', { class: 'impact-list', role: 'list' }, b.entries.map((e) => line(e, c.currency, `${formatDate(e.due_on)}${e.basis === 'final_maturity' ? ' (saldo no vencimento final)' : ''}`))),
        b.entries_total > b.entries.length ? mutedText(`Mostrando os ${b.entries.length} primeiros. O total da faixa inclui todos.`) : null
      ].filter(Boolean)))) : null,
      c.ladder.unallocated.length ? el('div', { class: 'twin-unallocated', 'data-testid': 'twin-unallocated' }, [
        el('h3', { text: `Fora da escada: ${amount(c.ladder.unallocated_total, c.currency)}` }),
        el('ul', { class: 'impact-list', role: 'list' }, c.ladder.unallocated.map((u) => line(u, c.currency, u.reason)))
      ]) : null,
      c.operations_without_balance ? mutedText(`${plural(c.operations_without_balance, 'operação sem saldo utilizável não entra', 'operações sem saldo utilizável não entram')} na escada${c.operations_not_started ? `, ${c.operations_not_started === c.operations_without_balance ? 'porque ainda não começou' : `${c.operations_not_started} delas porque ainda não ${c.operations_not_started === 1 ? 'começou' : 'começaram'}`}` : ''}.`) : null
    ], { 'data-testid': 'twin-ladder', 'aria-label': `Escada de vencimentos em ${c.currency}` });
  });
  // Saldo anterior a uma parcela vencida pede o saldo de hoje; o resto pede cronograma.
  const left = s.by_currency.flatMap(({ ladder }) => ladder?.unallocated ?? []).map((u) => leftKind(u.reason)), stale = left.includes('stale');
  const guessed = s.by_currency.some(({ ladder }) => ladder && (left.some((kind) => kind !== 'stale') || ladder.buckets.some((b) => Number(b.final_maturity_balance) > 0)));
  return stack([mutedText('Só principal, sem juros nem correção. Onde não há cronograma declarado, o saldo inteiro aparece na data do vencimento final.'), ...sections,
    (stale || guessed) && ctx.can?.('edit_profile') ? el('div', { class: 'form-actions' }, [stale ? linkButton('Atualizar saldos', ctx.href(portfolioHref(entity, 'atualizar-saldos')), { size: 'sm' }) : null,
      ...(guessed ? [linkButton('Registrar cronogramas', ctx.href(portfolioHref(entity, 'registrar-cronogramas')), { size: 'sm' }), linkButton('Importar cronogramas', ctx.href(portfolioHref(entity, 'importar-cronogramas')), { size: 'sm' })] : [])].filter(Boolean)) : null]);
}

// ───────── Covenants ─────────
export function covenantsPanel(ctx, data, entity = null) {
  const c = data?.covenants;
  if (c?.status !== 'available') return unavailable('Covenants não lidos', c);
  const open = el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href('/finance/covenants.html'), text: 'Abrir covenants' });
  if (!c.items.length) return emptyState({ title: 'Nenhum covenant financeiro ativo neste recorte', text: 'Registre o covenant a partir da cláusula do contrato para acompanhar limite e medições.', compact: true, action: open });
  // Covenant do nível do grupo, de uma unidade ou da empresa da unidade aparece na entidade em foco, e a coluna diz de onde ele é.
  const group = data.scope === 'group' || c.items.some((i) => i.legal_entity_id !== entity);
  const unit = (i, value) => { const text = covenantValue(i, value); return text === null ? null : wholeMoney(text); };
  return panel([
    table('Covenants financeiros', [
      { label: 'Covenant', cell: (i) => (UUID.test(String(i.contract_id ?? '')) ? el('a', { href: ctx.href(`/finance/covenants.html?${new URLSearchParams({ contract_id: i.contract_id, contrato: i.contract_id })}`), ...recordAttrs('obrigacao', i.obligation_id), text: i.title }) : i.title) },
      ...(group ? [{ label: 'Entidade', cell: (i) => i.entity }] : []),
      { label: 'Limite', cell: (i) => (i.threshold === null ? 'Não informado' : el('div', {}, [textSpan(`${i.operator ?? ''} ${unit(i, i.threshold)}`.trim()), i.metric && !i.title.includes(i.metric) ? el('span', { class: 'row-sub', text: i.metric }) : null])) },
      { label: 'Última medição', num: true, cell: (i) => { const after = debtAfterMeasurement(i, data.structure?.operations).length; return i.last_measurement ? el('div', {}, [textSpan(unit(i, i.last_measurement.value)), el('span', { class: 'row-sub', text: `em ${formatDate(i.last_measurement.period_end)}` }), after ? el('span', { class: 'row-sub warn-text', text: `antes de ${plural(after, 'dívida nova', 'dívidas novas')}` }) : null].filter(Boolean)) : 'Sem medição'; } },
      { label: 'Folga até o limite', num: true, cell: (i) => unit(i, i.last_measurement?.headroom ?? null) ?? '—' },
      { label: 'Próximo prazo', cell: (i) => (i.next ? el('div', {}, [textSpan(formatDate(i.next.due_on)), el('span', { class: 'row-sub', text: i.next.state })]) : 'Nenhum período aberto') },
      { label: 'Situação', cell: (i) => { const late = covenantOverdue(i, formatDate); return late ? el('div', {}, [tag(...covenantSituation(i)), el('span', { class: 'row-sub', text: late })]) : tag(...covenantSituation(i)); } }
    ], c.items, { testid: 'twin-covenants' }),
    mutedText('A comparação com o limite é factual. Concluir conformidade exige revisão humana, e falta de medição não é conformidade.'),
    el('div', { class: 'form-actions' }, open)
  ]);
}

// ───────── Custos pagos ─────────
const COMPONENTS = [['interest', 'Juros'], ['monetary_correction', 'Correção monetária'], ['fees', 'Tarifas'], ['charges', 'Outros encargos'], ['principal', 'Principal (amortização, não é custo)']];
export function costsPanel(ctx, data, entity = null) {
  const c = data?.costs;
  if (c?.status !== 'available') return unavailable('Pagamentos não lidos', c);
  const period = `${formatDate(c.window.from)} a ${formatDate(c.window.to)}`;
  if (!c.by_currency.length) return emptyState({ title: 'Nenhum pagamento lançado no período', text: `De ${period}. Ausência de lançamento não é custo zero.`, compact: true,
    action: el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href(portfolioHref(entity)), text: 'Registrar pagamentos na carteira' }) });
  return stack([
    mutedText(`Pagamentos lançados de ${period}, por competência. Principal, juros, correção e tarifas ficam separados.`),
    ...c.by_currency.map((cur) => panel([
      el('h2', { class: 'card-title', text: `Pago em ${cur.currency}` }),
      table(`Componentes pagos em ${cur.currency}`, [
        { label: 'Componente', cell: ([, label]) => label },
        { label: 'Total pago', num: true, cell: ([key]) => amount(cur.components[key].total, cur.currency) },
        { label: 'Lançamentos com o dado', num: true, cell: ([key]) => String(cur.components[key].informed_entries) },
        { label: 'Lançamentos sem o dado', num: true, cell: ([key]) => String(cur.components[key].entries_without_component) }
      ], COMPONENTS),
      cur.cost_complete ? null : notice('Há lançamentos sem todos os componentes. Os totais somam só o que foi informado; o que falta não conta como zero.', 'warning'),
      cur.unverified_entries ? mutedText(`${plural(cur.unverified_entries, 'lançamento ainda não foi verificado', 'lançamentos ainda não foram verificados')} por outra pessoa.`) : null,
      table(`Custo pago por operação em ${cur.currency}`, [
        { label: 'Operação', cell: (o) => facilityLink(ctx, o) },
        { label: 'Custo informado', num: true, cell: (o) => amount(o.cost_informed_total, cur.currency) },
        { label: 'Principal pago', num: true, cell: (o) => amount(o.principal, cur.currency) },
        { label: 'Componentes', cell: (o) => (o.cost_complete ? 'Completos' : 'Parciais') }
      ], cur.by_operation),
      cur.operations_total > cur.by_operation.length ? mutedText(`Mostrando ${cur.by_operation.length} de ${cur.operations_total} operações. Os totais incluem todas.`) : null
    ], { 'data-testid': 'twin-costs', 'aria-label': `Pagamentos em ${cur.currency}` }))
  ]);
}

// ───────── Cobertura: o que falta, em qual operação e onde completar ─────────
export function coveragePanel(ctx, data, entity = null) {
  const s = data?.structure;
  if (s?.status !== 'available') return unavailable('Cobertura não lida', s);
  if (!s.operations_total) return noOperations(ctx, entity);
  const group = s.scope === 'group';
  return stack([
    el('p', { class: 'muted' }, [textSpan('Quantas operações ativas têm cada dado. '), el('a', { href: ctx.href('/finance/data-quality.html'), text: 'Conferir e resolver em Qualidade dos dados' }), textSpan('.')]),
    el('ul', { class: 'twin-coverage', role: 'list', 'data-testid': 'twin-coverage' }, s.coverage.map((item) => {
      const head = [el('strong', { text: item.label }), tag(item.missing_total ? `${item.covered} de ${item.total}` : `Todas as ${item.total}`, item.missing_total ? 'warning' : 'neutral')];
      return el('li', { class: 'twin-coverage-item' }, item.missing_total ? el('details', {}, [
        el('summary', {}, head),
        el('ul', { class: 'impact-list', role: 'list' }, item.missing.map((m) => el('li', {}, [facilityLink(ctx, m), textSpan(` · ${group ? `${m.entity} · ` : ''}${m.reason} `), completeLink(ctx, m.fix ?? item.id, s.operations.find((o) => o.facility_id === m.facility_id))].filter(Boolean)))),
        item.missing_total > item.missing.length ? mutedText(`Mostrando ${item.missing.length} de ${item.missing_total}.`) : null
      ].filter(Boolean)) : el('div', { class: 'twin-coverage-head' }, head));
    })),
    data.covenants?.status === 'available' && data.covenants.counts.not_measured ? notice(`${plural(data.covenants.counts.not_measured, 'covenant não tem', 'covenants não têm')} medição registrada.`) : null
  ]);
}
