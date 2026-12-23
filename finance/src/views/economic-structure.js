import { dependencyPanel } from './economic-neighborhood.js';
// Painéis da estrutura econômica no Digital Twin (ARA-58). Só desenham a resposta de economic-twin/structure:
// valores, participações e folgas chegam calculados do servidor. Seção não lida mostra o motivo, nunca zero.

import { recordAttrs } from '../../../lib/finance/record-links.mjs';
import { el, icon, formatDate, plural, textSpan, moneyIn } from '../core.js';
import { button, emptyState, linkButton, mutedText, tag } from '../ui.js';
import { dataStep } from '../../../lib/finance/resolution-queue.mjs';
import { openOperation } from './context-panel.js';
import { unavailableText } from '../../../lib/finance/economic-twin-copy.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amount = (value, currency, missing = 'Não informado') => moneyIn(value, currency) ?? missing;
const share = (bps) => (Number.isInteger(bps) ? `${(bps / 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : '—');
const decimal = (value) => (value === null || value === undefined ? null : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 }));
const facilityLink = (ctx, row) => (UUID.test(String(row.facility_id ?? '')) ? el('a', { href: ctx.href(`/finance/portfolio.html#facility-${row.facility_id}`), ...recordAttrs('operacao', row.facility_id), text: row.operation }) : textSpan(row.operation));
const completeLink = (ctx, gap, operation) => { if (!operation) return null; const step = dataStep(gap, operation); return linkButton(step.verb, ctx.href(step.href), { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `${step.verb}: ${operation.operation}` } }); };
const contractLink = (ctx, row) => (UUID.test(String(row.contract_id ?? ''))
  ? el('a', { href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${row.contract_id}`), ...recordAttrs('contrato', row.contract_id), 'aria-label': `Abrir o contrato de ${row.operation ?? row.title}`, text: row.contract_version ? `Versão ${row.contract_version}` : 'Abrir contrato' })
  : textSpan('Sem contrato'));

const notice = (text, tone = 'info') => el('p', { class: `callout callout-${tone} compact` }, [icon(tone === 'info' ? 'info' : 'alert', { size: 14 }), textSpan(text)]);
const unavailable = (title, section) => emptyState({ title, text: unavailableText(section?.reason), iconName: 'info', compact: true });
const stack = (children, props = {}) => el('div', { class: 'twin-section', ...props }, children.filter(Boolean));

/** Tabela única dos painéis: cabeçalho, rótulo por célula (celular) e alinhamento numérico. */
function table(label, columns, rows, { testid = null } = {}) {
  return el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': label, ...(testid ? { 'data-testid': testid } : {}) }, [
    el('thead', {}, el('tr', {}, columns.map((c) => el('th', { scope: 'col', class: c.num ? 'num' : '' }, [c.swatch ? el('span', { class: `eco-swatch ${c.swatch}`, 'aria-hidden': 'true' }) : null, textSpan(c.label)].filter(Boolean))))),
    el('tbody', {}, rows.map((row) => el('tr', {}, columns.map((c, index) => {
      const value = c.cell(row);
      return el('td', { class: [c.num ? 'num' : '', index === 0 ? 'cell-primary' : ''].filter(Boolean).join(' '), 'data-label': c.label }, value instanceof Node ? value : textSpan(value));
    }))))
  ]));
}

function noOperations(ctx) {
  return emptyState({ title: 'Nenhuma operação ativa registrada neste recorte', text: 'Sem registro não há estrutura a mostrar. Isso não é dívida zero.', compact: true,
    action: el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href('/finance/portfolio.html'), text: 'Registrar na carteira' }) });
}

const DIMENSIONS = [
  { id: 'entity', title: 'Por entidade', field: 'legal_entity_id' },
  { id: 'institution', title: 'Por instituição', field: 'institution_id' },
  { id: 'indexer', title: 'Por indexador', field: 'indexer' },
  { id: 'rate_class', title: 'Por tipo de taxa', field: 'rate_class' }
];

// ───────── Estrutura: participações e, ao escolher uma, as operações que a formam ─────────
export function structurePanel(ctx, data) {
  const s = data?.structure;
  if (s?.status !== 'available') return unavailable('Estrutura da dívida não lida', s);
  if (!s.operations_total) return noOperations(ctx);
  let filter = null;
  const operations = el('div', { class: 'twin-section', 'data-testid': 'twin-operations' });
  const choices = [];

  function renderOperations() {
    const rows = filter ? s.operations.filter((o) => o.currency === filter.currency && (o[filter.field] ?? 'unknown') === filter.key && o.outstanding !== null) : s.operations;
    for (const choice of choices) choice.node.setAttribute('aria-pressed', String(Boolean(filter) && choice.id === filter.id));
    const group = s.scope === 'group';
    operations.replaceChildren(
      el('div', { class: 'twin-section-head' }, [
        el('h2', { class: 'card-title', text: filter ? `Operações · ${filter.label}` : 'Operações' }),
        filter ? button('Ver todas as operações', { size: 'sm', variant: 'ghost', onClick: () => { filter = null; renderOperations(); } }) : null
      ].filter(Boolean)),
      el('p', { class: 'muted small', role: 'status', text: plural(rows.length, 'operação', 'operações') }),
      table('Operações', [
        { label: 'Operação', cell: (o) => el('button', { type: 'button', class: 'row-open', 'aria-haspopup': 'dialog', onclick: () => openOperation(ctx, o, data), text: o.operation }) },
        ...(group ? [{ label: 'Entidade', cell: (o) => o.entity }] : []),
        { label: 'Instituição', cell: (o) => o.institution },
        { label: 'Indexador', cell: (o) => o.indexer_label },
        { label: 'Saldo registrado', num: true, cell: (o) => (o.balance_state === 'conflict' ? 'Saldos em conflito' : o.outstanding === null ? 'Sem saldo'
          : el('span', { class: 'twin-balance' }, [textSpan(amount(o.outstanding, o.currency)), el('span', { class: 'muted small', text: `em ${formatDate(o.balance_as_of)}` })])) },
        { label: 'Próximo vencimento', cell: (o) => (o.next_due_on ? formatDate(o.next_due_on) : 'Não disponível') },
        { label: 'Contrato', cell: (o) => contractLink(ctx, o) }
      ], rows)
    );
  }

  const currencies = s.by_currency.map((c) => {
    const dims = DIMENSIONS.filter((d) => c.dimensions[d.id]?.length);
    return el('section', { class: 'twin-section', 'data-testid': 'twin-currency', 'aria-label': `Estrutura em ${c.currency}` }, [
      el('dl', { class: 'twin-facts' }, [
        ['Saldo registrado', amount(c.outstanding, c.currency, 'Sem saldo conhecido')],
        ['Operações ativas', c.operations_without_balance ? `${c.operations}, ${c.operations_without_balance} sem saldo` : String(c.operations)],
        ['Saldo com contrato vinculado', share(c.contract_share_bps)],
        ['Saldo mais antigo', c.oldest_balance_on ? formatDate(c.oldest_balance_on) : '—']
      ].map(([term, value]) => el('div', {}, [el('dt', { text: term }), el('dd', { class: 'num', text: value })]))),
      c.operations_without_balance ? notice(`${plural(c.operations_without_balance, 'operação fica', 'operações ficam')} fora das participações em ${c.currency}: sem saldo utilizável na data de corte.`, 'warning') : null,
      dims.length ? el('div', { class: 'twin-dimensions' }, dims.map((d) => el('section', {}, [
        el('h3', { text: d.title }),
        el('ul', { class: 'share-list', role: 'list' }, c.dimensions[d.id].map((item) => {
          const id = `${c.currency}|${d.id}|${item.key}`;
          const content = [
            el('span', { class: 'share-label', text: item.label }),
            el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(1, (item.share_bps ?? 0) / 100)}%` })),
            el('span', { class: 'share-value num', text: `${share(item.share_bps)} · ${amount(item.outstanding, c.currency)}` })
          ];
          if (item.key === 'others') return el('li', { class: 'share-row' }, content);
          const node = el('button', { type: 'button', class: 'share-row twin-share', 'aria-pressed': 'false' }, content);
          node.addEventListener('click', () => {
            filter = filter?.id === id ? null : { id, currency: c.currency, field: d.field, key: item.key, label: `${item.label} (${c.currency})` };
            renderOperations();
          });
          choices.push({ id, node });
          return el('li', {}, node);
        }))
      ]))) : null
    ].filter(Boolean));
  });
  renderOperations();
  return stack([
    mutedText('Escolha uma linha para ver as operações que a formam. Participações sobre o saldo registrado de cada moeda.'),
    dependencyPanel(ctx, s), ...currencies, operations,
    el('details', { class: 'eco-details' }, [el('summary', { text: 'Limites desta leitura' }), el('ul', { class: 'impact-list', role: 'list' }, s.limitations.map((text) => el('li', { text })))])
  ]);
}

// ───────── Escada de vencimentos ─────────
export function ladderPanel(ctx, data) {
  const s = data?.structure;
  if (s?.status !== 'available') return unavailable('Vencimentos não lidos', s);
  if (!s.operations_total) return noOperations(ctx);
  if (s.ladder_status !== 'available') return unavailable('Escada de vencimentos indisponível', { reason: s.ladder_status });
  const group = s.scope === 'group';
  const line = (e, currency, note) => el('li', {}, [facilityLink(ctx, e), textSpan(` · ${group ? `${e.entity} · ` : ''}${amount(e.amount, currency)} · ${note}`)]);
  const sections = s.by_currency.map((c) => {
    if (!c.ladder) return el('section', { class: 'twin-section' }, [el('h2', { class: 'card-title', text: `Principal a vencer em ${c.currency}` }), notice('Nenhuma operação desta moeda tem saldo conhecido. Não há escada a mostrar.', 'warning')]);
    const filled = c.ladder.buckets.filter((b) => b.entries_total);
    const widest = Math.max(1, ...c.ladder.buckets.map((b) => b.share_bps ?? 0));
    const segment = (bucket, value, cls) => (Number(value) > 0 ? el('span', { class: `twin-ladder-fill ${cls}`, style: `width:${(((bucket.share_bps ?? 0) * Number(value)) / Number(bucket.amount) / widest) * 100}%` }) : null);
    return el('section', { class: 'twin-section', 'data-testid': 'twin-ladder', 'aria-label': `Escada de vencimentos em ${c.currency}` }, [
      el('h2', { class: 'card-title', text: `Principal a vencer em ${c.currency}` }),
      table(`Principal a vencer em ${c.currency}`, [
        { label: 'Prazo', cell: (b) => b.label },
        { label: 'Cronograma declarado', num: true, swatch: 'eco-s0', cell: (b) => amount(b.scheduled_principal, c.currency) },
        { label: 'No vencimento final', num: true, swatch: 'eco-s1', cell: (b) => amount(b.final_maturity_balance, c.currency) },
        { label: 'Parte do saldo', num: true, cell: (b) => share(b.share_bps) },
        { label: 'Distribuição', cell: (b) => el('span', { class: 'twin-ladder-bar', 'aria-hidden': 'true' }, [segment(b, b.scheduled_principal, 'eco-s0'), segment(b, b.final_maturity_balance, 'eco-s1')].filter(Boolean)) }
      ], c.ladder.buckets),
      ...filled.map((b) => el('details', { class: 'eco-details' }, [
        el('summary', { text: `${b.label}: ${plural(b.entries_total, 'vencimento', 'vencimentos')} em ${plural(b.operations, 'operação', 'operações')}` }),
        el('ul', { class: 'impact-list', role: 'list' }, b.entries.map((e) => line(e, c.currency, `${formatDate(e.due_on)}${e.basis === 'final_maturity' ? ' (saldo no vencimento final)' : ''}`))),
        b.entries_total > b.entries.length ? mutedText(`Mostrando os ${b.entries.length} primeiros. O total da faixa inclui todos.`) : null
      ].filter(Boolean))),
      c.ladder.unallocated.length ? el('div', { class: 'twin-unallocated', 'data-testid': 'twin-unallocated' }, [
        el('h3', { text: `Fora da escada: ${amount(c.ladder.unallocated_total, c.currency)}` }),
        el('ul', { class: 'impact-list', role: 'list' }, c.ladder.unallocated.map((u) => line(u, c.currency, u.reason)))
      ]) : null,
      c.operations_without_balance ? mutedText(`${plural(c.operations_without_balance, 'operação sem saldo utilizável não entra', 'operações sem saldo utilizável não entram')} na escada.`) : null
    ].filter(Boolean));
  });
  const guessed = s.by_currency.some(({ ladder }) => ladder && (ladder.unallocated.length || ladder.buckets.some((b) => Number(b.final_maturity_balance) > 0)));
  return stack([mutedText('Só principal, sem juros nem correção. Onde não há cronograma declarado, o saldo inteiro aparece na data do vencimento final.'), ...sections,
    guessed && ctx.can?.('edit_profile') ? el('div', { class: 'form-actions' }, [linkButton('Importar cronogramas', ctx.href('/finance/portfolio.html?acao=importar-cronogramas'), { size: 'sm' })]) : null]);
}

// ───────── Covenants ─────────
const ATTENTION = { outside_limit: ['Medição fora do limite', 'danger'], awaiting_data: ['Medição em atraso', 'warning'], not_measured: ['Sem medição', 'neutral'], due_soon: ['Prazo próximo', 'warning'], ok: ['Medição dentro do limite', 'neutral'] };
export function covenantsPanel(ctx, data) {
  const c = data?.covenants;
  if (c?.status !== 'available') return unavailable('Covenants não lidos', c);
  const open = el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href('/finance/covenants.html'), text: 'Abrir covenants' });
  if (!c.items.length) return emptyState({ title: 'Nenhum covenant financeiro ativo neste recorte', text: 'Registre o covenant a partir da cláusula do contrato para acompanhar limite e medições.', compact: true, action: open });
  const group = data.scope === 'group';
  const unit = (i, value) => (value === null ? null : i.currency ? moneyIn(value, i.currency) : `${decimal(value)}${i.unit ? ` ${i.unit}` : ''}`);
  return stack([
    table('Covenants financeiros', [
      { label: 'Covenant', cell: (i) => (UUID.test(String(i.contract_id ?? '')) ? el('a', { href: ctx.href(`/finance/covenants.html?${new URLSearchParams({ contract_id: i.contract_id, contrato: i.contract_id })}`), ...recordAttrs('obrigacao', i.obligation_id), text: i.title }) : i.title) },
      ...(group ? [{ label: 'Entidade', cell: (i) => i.entity }] : []),
      { label: 'Limite', cell: (i) => (i.threshold === null ? 'Não informado' : `${i.metric ? `${i.metric} ` : ''}${i.operator ?? ''} ${unit(i, i.threshold)}`) },
      { label: 'Última medição', num: true, cell: (i) => (i.last_measurement ? `${unit(i, i.last_measurement.value)} em ${formatDate(i.last_measurement.period_end)}` : 'Sem medição') },
      { label: 'Folga até o limite', num: true, cell: (i) => unit(i, i.last_measurement?.headroom ?? null) ?? '—' },
      { label: 'Próximo prazo', cell: (i) => `${formatDate(i.next.due_on)} · ${i.next.state}` },
      { label: 'Situação', cell: (i) => { const [text, tone] = ATTENTION[i.attention] ?? ['Situação não reconhecida', 'neutral']; return tag(i.last_measurement?.waived_until ? `${text}, com exceção vigente` : text, tone); } }
    ], c.items, { testid: 'twin-covenants' }),
    mutedText('A comparação com o limite é factual. Concluir conformidade exige revisão humana, e falta de medição não é conformidade.'),
    el('div', { class: 'form-actions' }, open)
  ]);
}

// ───────── Custos pagos ─────────
const COMPONENTS = [['interest', 'Juros'], ['monetary_correction', 'Correção monetária'], ['fees', 'Tarifas'], ['charges', 'Outros encargos'], ['principal', 'Principal (amortização, não é custo)']];
export function costsPanel(ctx, data) {
  const c = data?.costs;
  if (c?.status !== 'available') return unavailable('Pagamentos não lidos', c);
  const period = `${formatDate(c.window.from)} a ${formatDate(c.window.to)}`;
  if (!c.by_currency.length) return emptyState({ title: 'Nenhum pagamento lançado no período', text: `De ${period}. Ausência de lançamento não é custo zero.`, compact: true,
    action: el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href('/finance/portfolio.html'), text: 'Registrar pagamentos na carteira' }) });
  return stack([
    mutedText(`Pagamentos lançados de ${period}, por competência. Principal, juros, correção e tarifas ficam separados.`),
    ...c.by_currency.map((cur) => el('section', { class: 'twin-section', 'data-testid': 'twin-costs', 'aria-label': `Pagamentos em ${cur.currency}` }, [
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
    ].filter(Boolean)))
  ]);
}

// ───────── Cobertura: o que falta, em qual operação e onde completar ─────────
export function coveragePanel(ctx, data) {
  const s = data?.structure;
  if (s?.status !== 'available') return unavailable('Cobertura não lida', s);
  if (!s.operations_total) return noOperations(ctx);
  const group = s.scope === 'group';
  return stack([
    el('p', { class: 'muted' }, [textSpan('Quantas operações ativas têm cada dado. '), el('a', { href: ctx.href('/finance/data-quality.html'), text: 'Conferir e resolver em Qualidade dos dados' }), textSpan('.')]),
    el('ul', { class: 'twin-coverage', role: 'list', 'data-testid': 'twin-coverage' }, s.coverage.map((item) => {
      const head = [el('strong', { text: item.label }), tag(item.missing_total ? `${item.covered} de ${item.total}` : `Todas as ${item.total}`, item.missing_total ? 'warning' : 'neutral')];
      return el('li', { class: 'twin-coverage-item' }, item.missing_total ? el('details', {}, [
        el('summary', {}, head),
        el('ul', { class: 'impact-list', role: 'list' }, item.missing.map((m) => el('li', {}, [facilityLink(ctx, m), textSpan(` · ${group ? `${m.entity} · ` : ''}${m.reason} `), completeLink(ctx, item.id, s.operations.find((o) => o.facility_id === m.facility_id))].filter(Boolean)))),
        item.missing_total > item.missing.length ? mutedText(`Mostrando ${item.missing.length} de ${item.missing_total}.`) : null
      ].filter(Boolean)) : el('div', { class: 'twin-coverage-head' }, head));
    })),
    data.covenants?.status === 'available' && data.covenants.counts.not_measured ? notice(`${plural(data.covenants.counts.not_measured, 'covenant não tem', 'covenants não têm')} medição registrada.`) : null
  ]);
}
