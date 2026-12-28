// Relatório executivo (ARA-31, ARA-51): um documento só, com o recorte ao lado. O servidor monta tudo a partir dos registros,
// sem modelo de IA; aqui a pessoa escolhe o que entra, e o que está à vista é o que sai na impressão e nos arquivos.
import { el, icon, textSpan, cutoffHint, cutoffToday } from '../core.js';
import { button, emptyState, errorState, field, loading, menu, mutedText, tag, toast } from '../ui.js';
import { economicEntitySelect, entitiesGate, loadEntities } from './entities.js';
import { renderBlock } from './economic-blocks.js';
import { recordAttrs } from '../../../lib/finance/record-links.mjs';
import { wholeMoney } from '../../../lib/finance/display-text.mjs';
import { REPORT_MODELS, REPORT_SECTIONS, applyChoices, choicesFrom, modelOf, orderedSections, reportCsv, reportMarkdown, reportView } from '../../../lib/finance/executive-report-copy.mjs';

const GROUP = 'grupo';
const PERIODS = [[1, 'Este mês'], [3, '3 meses'], [6, '6 meses'], [12, '12 meses']];
const NOTE_MAX = 600;
const soft = (text) => mutedText(text, 'span');

function download(text, type, name) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = el('a', { href: url, download: name });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Nome do registro como link para o painel lateral, quando a linha tem um. */
function linked(ctx, row, text) {
  if (row.record) { const [kind, ...id] = row.record.split(':'); return el('a', { href: ctx.href(row.href ?? '#'), ...recordAttrs(kind, id.join(':')), text }); }
  return row.href ? el('a', { href: ctx.href(row.href), text }) : textSpan(text);
}

function shareTable(table) {
  return el('section', { class: 'rep-share' }, [el('h4', { text: table.title }), el('ul', { class: 'share-list', role: 'list' }, table.rows.map((row) => el('li', { class: 'share-row' }, [
    el('span', { class: 'share-label', text: row.label }), el('span', { class: 'share-value' }, [el('strong', { text: row.value }), ` ${row.share}`]),
    el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(1, row.share_bps / 100)}%` }))])))]);
}

const ABSENT = /^(Sem |Não |Nenhum)/;
const cell = (column, row) => ({ class: [column.align === 'end' ? 'num' : '', column.narrow === undefined ? '' : 'rep-wide', ABSENT.test(row[column.key] ?? '') ? 'is-absent' : ''].filter(Boolean).join(' '), 'data-label': column.label });

function table(ctx, { title, columns, rows, note, basis }) {
  const main = columns.find((column) => column.main) ?? columns[0];
  const shown = columns.filter((column) => column.fold === undefined);
  // Embaixo do nome: o que o qualifica e, no celular, também as colunas que não cabem ao lado.
  const under = (row) => columns.filter((column) => (column.fold ?? column.narrow) !== undefined && row[column.key]).map((column) => el('span', { class: column.fold === undefined ? 'rep-narrow' : '', text: [column.fold ?? column.narrow, row[column.key]].filter(Boolean).join(' ') }));
  // Três valores ou mais, ou um valor em frase, não cabem ao lado do nome no celular: lá eles descem, cada um com o rótulo.
  const drops = shown.length > 3 || shown.some((column) => column.long);
  return el('section', { class: `rep-table${drops ? ' rep-drops' : ''}`, 'data-values': String(shown.length - 1) }, [
    el('h4', {}, [textSpan(title), basis === 'simulado' ? tag('Simulado', 'warning') : null].filter(Boolean)),
    el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact keep', 'aria-label': title }, [
      el('thead', {}, el('tr', {}, shown.map((column) => el('th', { scope: 'col', class: [column.align === 'end' ? 'num' : '', column.narrow === undefined ? '' : 'rep-wide', column === main ? 'rep-head' : ''].filter(Boolean).join(' '), text: column.label })))),
      el('tbody', {}, rows.map((row) => el('tr', { class: row.tone === 'danger' ? 'is-outside' : '' }, shown.map((column) => (column === main
        ? el('td', { class: 'rep-main', 'data-label': column.label }, [linked(ctx, row, String(row[column.key])), el('span', { class: 'rep-sub' }, under(row))])
        : el('td', { ...cell(column, row), text: String(row[column.key] ?? 'Não informado') }))))))
    ])), note ? soft(note) : null].filter(Boolean));
}

function sectionNode(ctx, section) {
  const shares = (section.tables ?? []).filter((item) => item.visual === 'shares'), tables = (section.tables ?? []).filter((item) => item.visual !== 'shares');
  const figures = (section.metrics ?? []).flatMap((group) => group.items);
  return el('section', { class: 'rep-section', 'data-section': section.key, 'data-state': section.state ?? 'ready' }, [
    el('h3', { text: section.heading }),
    section.text ? el('p', { class: section.state === 'unread' ? 'rep-unread' : '', text: section.text }) : null,
    figures.length ? el('dl', { class: 'rep-figures' }, figures.map((item) => el('div', {}, [el('dt', { text: item.label }), el('dd', {}, [el('strong', { text: item.value }), item.hint ? soft(item.hint) : null].filter(Boolean))]))) : null,
    shares.length ? el('div', { class: 'rep-shares' }, shares.map(shareTable)) : null,
    ...(section.charts ?? []).map((chart) => el('section', { class: 'rep-chart' }, [el('h4', { text: chart.title }), renderBlock({ ...chart, type: 'chart', kind: 'bar', bare: true })])),
    ...tables.map((item) => table(ctx, item)),
    section.list ? el('ul', { class: 'rep-notes', role: 'list' }, section.list.map((text) => el('li', { text }))) : null
  ].filter(Boolean));
}

const TONES = { danger: ['alert', 'Fora do limite'], warning: ['clock', 'Prazo ou exceção'], info: ['info', 'Para acompanhar'] };

/** Vale para tabela, frase e quadro: na tela estreita e no papel, "R$" fica junto do número. */
function keepMoney(node) {
  const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) { const item = texts.currentNode, text = wholeMoney(item.data); if (text !== item.data) item.data = text; }
  return node;
}

/** O documento. Recebe só o que foi escolhido; quem chama guarda o relatório inteiro. */
function paper(ctx, report, { sections, note }) {
  const view = reportView(report, sections), organization = ctx.organization.legal_name ?? ctx.organization.name ?? '';
  return keepMoney(el('article', { class: 'rep-paper', 'data-testid': 'periodic-report', 'aria-label': `Relatório executivo, ${report.scope_label}` }, [
    el('header', { class: 'rep-cover' }, [
      // Organização de uma empresa só: o nome dela já é o título.
      organization && organization !== report.scope_label ? el('p', { class: 'rep-org', text: organization }) : null,
      el('h2', { text: report.scope_label }),
      el('p', { class: 'rep-period', text: report.period_label }),
      soft(`Gerado em ${report.generated_at}`)
    ]),
    note ? el('blockquote', { class: 'rep-note' }, [soft('Nota de quem preparou'), el('p', { text: note })]) : null,
    view.headline.length ? el('dl', { class: 'rep-headline', 'data-count': String(view.headline.length) }, view.headline.map((item) => el('div', { 'data-tone': item.tone ?? 'neutral' }, [el('dt', { text: item.label }), el('dd', {}, [el('strong', { text: item.value }), item.hint ? soft(item.hint) : null].filter(Boolean))]))) : null,
    view.attention.length ? el('section', { class: 'rep-attention' }, [el('h3', { text: 'O que pede atenção' }), el('ul', { role: 'list' }, view.attention.map((item) => {
      const [name, label] = TONES[item.tone] ?? TONES.info;
      return el('li', { 'data-tone': item.tone }, [icon(name, { size: 16 }), el('span', { class: 'sr-only', text: `${label}: ` }), linked(ctx, item, item.text)]);
    }))]) : null,
    ...view.sections.map((section) => sectionNode(ctx, section)),
    view.sections.length ? null : emptyState({ title: 'Nenhuma seção escolhida', iconName: 'file', text: 'Marque ao menos uma seção ou escolha um modelo.' }),
    el('footer', { class: 'rep-method' }, [el('h3', { text: report.method.heading }), el('ul', { role: 'list' }, report.method.list.map((text) => el('li', { text }))), soft('Apoio à decisão. O relatório não recomenda operação nem instituição e não executa nada.')])
  ].filter(Boolean)));
}

export async function economicReportPage(ctx) {
  ctx.header({ title: 'Relatório executivo', subtitle: 'A dívida, os limites, os custos e o que está pendente num documento só. Você escolhe o que entra.' });
  const entities = await loadEntities(ctx);
  const root = el('div', { class: 'report-view' });
  if (!entities.available || !entities.rows.length) {
    root.append(entitiesGate(ctx, entities, { text: 'O relatório reúne a dívida das empresas do grupo.' }));
    return root;
  }
  const today = cutoffToday();
  const choice = { ...choicesFrom(new URLSearchParams(location.search), today), note: '' };
  let report = null, turn = 0;

  const entity = economicEntitySelect(entities, { name: 'entidade', group: { value: GROUP, label: 'Todas as entidades' } });
  const asOf = el('input', { class: 'input', type: 'date', name: 'as_of', max: today, value: choice.asOf });
  const periods = el('div', { class: 'segmented rep-periods', role: 'group', 'aria-label': 'Período' }, PERIODS.map(([value, label]) => el('button', { type: 'button', class: 'segment', 'aria-pressed': String(choice.months === value), 'data-months': String(value), text: label, onclick: () => { choice.months = value; sync(); read(); } })));
  const models = el('div', { class: 'segmented rep-models', role: 'group', 'aria-label': 'Modelo' }, REPORT_MODELS.map((model) => el('button', { type: 'button', class: 'segment', 'aria-pressed': 'false', 'data-model': model.key, text: model.label, onclick: () => { choice.sections = [...model.sections]; sync(); draw(); } })));
  const modelText = mutedText('');
  const boxes = REPORT_SECTIONS.map((section) => {
    const box = el('input', { type: 'checkbox', name: 'secao', value: section.key, onchange: () => { choice.sections = orderedSections(boxes.filter((item) => item.input.checked).map((item) => item.input.value)); sync(); draw(); } });
    return { input: box, node: el('label', { class: 'rep-option', title: section.hint }, [box, textSpan(section.label)]) };
  });
  const note = el('textarea', { class: 'input', name: 'nota', rows: '3', maxlength: String(NOTE_MAX), placeholder: 'Ex.: contexto da reunião ou decisão esperada' });
  const out = el('div', { class: 'rep-out' });
  // Leitor de tela ouve só que o documento mudou, não o documento inteiro a cada ajuste.
  const status = el('p', { class: 'sr-only', role: 'status' });
  const summary = soft('');

  /** Controles e endereço acompanham a escolha; nada é lido aqui. */
  function sync() {
    for (const item of periods.children) item.setAttribute('aria-pressed', String(Number(item.dataset.months) === choice.months));
    const model = modelOf(choice.sections);
    for (const item of models.children) item.setAttribute('aria-pressed', String(item.dataset.model === model?.key));
    modelText.textContent = model?.text ?? 'Seções escolhidas por você.';
    for (const { input } of boxes) input.checked = choice.sections.includes(input.value);
    summary.textContent = [entity.selectedOptions[0]?.text, PERIODS.find(([value]) => value === choice.months)[1].toLowerCase(), model?.label ?? `${choice.sections.length} de ${REPORT_SECTIONS.length} seções`].join(' · ');
    const url = new URL(location.href);
    applyChoices(url.searchParams, choice, today);
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }

  const files = () => `relatorio-executivo-${report.period.to}`;
  const actions = el('div', { class: 'rep-actions' });
  function draw() {
    if (!report) return;
    out.replaceChildren(paper(ctx, report, choice));
    ready(choice.sections.length > 0);
    status.textContent = `Relatório atualizado: ${choice.sections.length} de ${REPORT_SECTIONS.length} seções.`;
  }

  async function read() {
    const mine = ++turn;
    if (report) out.setAttribute('aria-busy', 'true'); else out.replaceChildren(el('div', { class: 'rep-paper rep-waiting' }, loading('Lendo os registros e montando o relatório…')));
    try {
      const all = entity.value === GROUP || entities.rows.length === 1;
      const answer = await ctx.api(`economic-report?${new URLSearchParams({ organization_id: ctx.organization.id, ...(all ? {} : { legal_entity_id: entity.value }), as_of: choice.asOf, months: String(choice.months) })}`);
      if (mine !== turn) return;
      report = answer; draw();
    } catch (error) {
      if (mine !== turn) return;
      // O relatório do recorte anterior não pode ficar à vista com os controles do novo.
      report = null; ready(false);
      out.replaceChildren(errorState({ title: 'Não foi possível montar o relatório', error, onRetry: read }));
    } finally { if (mine === turn) out.removeAttribute('aria-busy'); }
  }

  /** O navegador usa o título da página como nome do PDF. */
  function print() {
    const before = document.title;
    document.title = `Relatório executivo - ${report.scope_label} - ${report.period.to}`.replace(/[:/\\]/g, '');
    addEventListener('afterprint', () => { document.title = before; }, { once: true });
    window.print();
  }
  actions.append(
    button('Imprimir ou salvar PDF', { variant: 'primary', iconName: 'file', onClick: print }),
    menu('Baixar o relatório', [
      { label: 'Texto (Markdown)', onClick: () => download(reportMarkdown(report, choice.sections, choice.note), 'text/markdown', `${files()}.md`) },
      { label: 'Planilha (CSV)', onClick: () => download(`\uFEFF${reportCsv(report, choice.sections, choice.note)}`, 'text/csv', `${files()}.csv`) }
    ], { visibleLabel: 'Baixar' }),
    button('Copiar link', { variant: 'secondary', onClick: async () => { try { await navigator.clipboard.writeText(location.href); toast('Link copiado. Quem abrir vê só o que a própria conta permite.'); } catch { toast('Copie o endereço da página.', 'warning'); } } })
  );
  // Os botões ficam no lugar desde o início, desligados: o documento não pula quando a leitura termina.
  const ready = (value) => { for (const item of actions.querySelectorAll('button')) item.disabled = !value; };
  ready(false);

  entity.addEventListener('change', () => { sync(); read(); });
  asOf.addEventListener('change', () => { if (!asOf.value || !asOf.checkValidity()) { asOf.reportValidity(); return; } choice.asOf = asOf.value; sync(); read(); });
  note.addEventListener('input', () => { choice.note = note.value.trim(); draw(); });

  const wide = matchMedia('(min-width:1100px)');
  const settings = el('details', { class: 'rep-settings', ...(wide.matches ? { open: 'open' } : {}) }, [
    el('summary', {}, [el('strong', { text: 'Ajustar o relatório' }), icon('chevronDown', { size: 16 }), summary]),
    el('form', { class: 'rep-form', 'aria-label': 'Recorte do relatório', onsubmit: (event) => event.preventDefault() }, [
      field({ label: 'Entidade', control: entity }),
      el('fieldset', {}, [el('legend', { text: 'Período' }), periods]),
      el('fieldset', {}, [el('legend', { text: 'Modelo' }), models, modelText]),
      el('fieldset', {}, [el('legend', { text: 'Seções' }), el('div', { class: 'rep-options' }, boxes.map((item) => item.node))]),
      field({ label: 'Nota de abertura', control: note, hint: 'Opcional. Sai no documento e nos arquivos; não fica guardada no Arandu.' }),
      field({ label: 'Data de corte', control: asOf, hint: cutoffHint('Numa data passada ficam só saldos, pagamentos, eventos e cenários.') })
    ])
  ]);
  root.append(el('div', { class: 'rep-side' }, [actions, settings, status]), out);
  sync();
  read();
  return root;
}
