// Cenários guardados (ARA-51): a lista da entidade, o quadro lado a lado e a volta das hipóteses ao formulário.
// Os valores vêm gravados do servidor. A tela não calcula diferença e avisa quando as bases não são as mesmas.
import { recordAttrs } from '../../../lib/finance/record-links.mjs';
import { el, icon, formatDate, plural, textSpan } from '../core.js';
import { button, emptyState, errorState, linkButton, loading, mutedText, tag } from '../ui.js';
import { basisTag } from './economic-blocks.js';
import { limitText, scenarioCell } from './economic-combined-scenario.js';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';
import { investigationHref } from '../../../lib/finance/mission-state.mjs';
import { SAVED_COMPARE_MAX, SAVED_COMPARE_MIN } from '../../../lib/finance/saved-scenarios-copy.mjs';

const BASE_STATUS = {
  different_cutoff: 'Datas de corte diferentes',
  different_records: 'Os registros mudaram entre os cálculos'
};

/**
 * @param {object} ctx
 * @param {{ entity: ()=>string, reopen: (saved:object)=>void, start: ()=>void }} options
 */
export function savedScenariosPanel(ctx, { entity, reopen, start }) {
  const list = el('div', { class: 'stack' });
  const out = el('div', { class: 'stack', 'aria-live': 'polite', 'data-testid': 'saved-comparison' });
  const chosen = new Set();
  const since = new Map();
  let turn = 0, comparing = 0, shown = null, rows = [], reading = null;

  const query = (extra = {}) => new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: entity(), ...extra });

  // Colunas com as mesmas hipóteses (um plano de caixa visto de vários modos) viram uma linha só, com o nome de cada uma.
  const hypotheses = (item) => {
    const groups = new Map();
    for (const column of item.columns) { const text = column.assumptions.join(', '); groups.set(text || column.label, [...(groups.get(text || column.label) ?? []), text ? column.label : null]); }
    return el('ul', { class: 'saved-hypotheses', role: 'list' }, [...groups].map(([text, labels]) => el('li', {}, [
      labels[0] ? el('strong', { text: `${labels.join(' · ')}: ` }) : null, textSpan(text)].filter(Boolean))));
  };

  function paint({ saved, truncated }) {
    rows = saved;
    since.clear();
    for (const item of saved) since.set(item.id, el('div', { class: 'saved-since', 'aria-live': 'polite' }));
    for (const id of [...chosen]) if (!saved.some((item) => item.id === id)) chosen.delete(id);
    if (!saved.length) {
      list.replaceChildren(emptyState({ title: 'Nenhum cenário guardado nesta entidade', iconName: 'layers', compact: true,
        text: 'Calcule em “Vários fatores” e guarde com um nome. Com dois guardados, a comparação lado a lado aparece aqui.', action: button('Montar um cenário', { size: 'sm', onClick: start }) }));
      return;
    }
    const note = el('p', { class: 'muted small', 'aria-live': 'polite' });
    const go = button('Comparar lado a lado', { variant: 'primary', onClick: () => compare() });
    const boxes = new Map();
    const sync = () => {
      const n = chosen.size;
      go.disabled = n < SAVED_COMPARE_MIN;
      note.textContent = saved.length < SAVED_COMPARE_MIN ? 'Guarde mais um cenário para comparar.'
        : n < SAVED_COMPARE_MIN ? `Escolha de ${SAVED_COMPARE_MIN} a ${SAVED_COMPARE_MAX}.` : plural(n, 'cenário escolhido', 'cenários escolhidos');
      for (const [id, box] of boxes) box.disabled = box.dataset.usable === 'false' || n >= SAVED_COMPARE_MAX && !chosen.has(id);
    };
    const items = saved.map((item) => {
      const box = el('input', { type: 'checkbox', id: `saved-${item.id}`, 'data-usable': String(item.comparable) });
      box.checked = chosen.has(item.id);
      box.addEventListener('change', () => { if (box.checked) chosen.add(item.id); else chosen.delete(item.id); sync(); });
      boxes.set(item.id, box);
      return el('li', { class: 'saved-item' }, [
        el('div', { class: 'saved-pick' }, box),
        el('div', { class: 'saved-main' }, [
          el('label', { class: 'saved-title', for: `saved-${item.id}`, text: item.title }),
          el('p', { class: 'muted small', text: [item.kind_label, `corte em ${formatDate(item.as_of)}`, item.saved_at ? `calculado em ${formatDate(item.saved_at)}` : null].filter(Boolean).join(' · ') }),
          hypotheses(item),
          item.not_calculated.length ? el('p', { class: 'muted small', text: `Sem resultado: ${item.not_calculated.join(', ')}.` }) : null,
          since.get(item.id)
        ].filter(Boolean)),
        el('div', { class: 'saved-actions' }, [
          item.form ? button('Reabrir', { size: 'sm', variant: 'secondary', attrs: { 'aria-label': `Reabrir ${item.title}` }, onClick: () => reopen(item) }) : null,
          linkButton('Investigação', investigationHref({ id: item.id, legal_entity_id: entity() }), { size: 'sm', variant: 'ghost', attrs: { ...recordAttrs('investigacao', item.id), 'aria-label': `Abrir a investigação ${item.title}` } })])
      ]);
    });
    list.replaceChildren(el('div', { class: 'saved-bar' }, [go, note]), el('ul', { class: 'saved-list', role: 'list' }, items),
      ...(truncated ? [mutedText('A lista mostra os mais recentes. Os anteriores estão em Investigações.')] : []));
    sync();
  }

  /** Os registros mudaram desde cada cálculo? Chega depois da lista, para não atrasá-la; sem resposta, a tela diz que não conferiu. */
  async function check(mine) {
    if (!rows.length) return;
    try {
      const { changes } = await ctx.api(`economic-scenarios/saved-changes?${query()}`);
      if (mine !== turn) return;
      const byId = new Map(changes.map((row) => [row.id, row]));
      for (const [id, slot] of since) slot.replaceChildren(...sinceNodes(ctx, byId.get(id) ?? null));
    } catch {
      if (mine === turn) for (const slot of since.values()) slot.replaceChildren(...sinceNodes(ctx, null));
    }
  }

  async function compare() {
    const mine = ++comparing;
    const ids = rows.map((item) => item.id).filter((id) => chosen.has(id));
    out.replaceChildren(loading('Lendo os cenários guardados…'));
    try {
      const { comparison } = await ctx.api(`economic-scenarios/saved?${query({ ids: ids.join(',') })}`);
      if (mine !== comparing) return;
      out.replaceChildren(comparisonBoard(comparison));
      out.firstElementChild?.focus({ preventScroll: true });
      out.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      if (mine === comparing) out.replaceChildren(errorState({ title: 'Não foi possível comparar', error, onRetry: compare }));
    }
  }

  /** Relê a lista da entidade; `force` depois de guardar um cenário novo. */
  function refresh(force = false) {
    const id = entity();
    if (!id) return Promise.resolve([]);
    if (force || shown !== id) reading = read(id);
    return reading;
  }

  async function read(id) {
    const mine = ++turn;
    if (shown !== id) { chosen.clear(); comparing += 1; out.replaceChildren(); list.replaceChildren(loading('Lendo os cenários guardados…')); }
    shown = id;
    try {
      const answer = await ctx.api(`economic-scenarios/saved?${query()}`);
      if (mine === turn) { paint(answer); check(mine); }
    } catch (error) {
      if (mine === turn) { rows = []; list.replaceChildren(errorState({ title: 'Não foi possível ler os cenários guardados', error, onRetry: () => refresh(true) })); }
    }
    return rows;
  }

  return { node: el('div', { class: 'stack scenario-pane' }, [mutedText('Cenários desta entidade com as hipóteses e os valores do dia em que foram calculados. Reabrir leva as hipóteses ao formulário para calcular com os registros de hoje. Cada um diz se operações, contratos, pagamentos ou covenants mudaram desde o cálculo. Taxas de mercado e propostas não entram nessa conferência.'), list, out]), refresh };
}

/** O que mudou nos registros desde o cálculo. Não diz que o resultado muda: isso só se sabe calculando de novo. */
function sinceNodes(ctx, change) {
  if (!change) return [mutedText('Não foi possível conferir se os registros mudaram desde o cálculo.')];
  const named = [...change.operations.map((row) => ({ ...row, href: `/finance/portfolio.html#facility-${row.facility_id}`, attrs: recordAttrs('operacao', row.facility_id) })),
    ...change.covenants.map((row) => ({ ...row, href: row.period_id ? `/finance/covenants.html#period-${row.period_id}` : null, attrs: row.period_id ? recordAttrs('covenant', row.period_id) : {} }))];
  const unread = change.unread.length ? mutedText('Parte dos registros não pôde ser conferida agora.') : null;
  if (!named.length) return [unread ?? mutedText('Registros iguais aos do cálculo.')];
  const count = [change.operations.length ? plural(change.operations.length, 'operação', 'operações') : null, change.covenants.length ? plural(change.covenants.length, 'covenant', 'covenants') : null].filter(Boolean).join(' e ');
  return [el('details', { class: 'saved-changes' }, [
    el('summary', {}, [tag('Registros mudaram', 'warning'), textSpan(` ${count} desde o cálculo`)]),
    el('ul', { class: 'twin-changes-list', role: 'list' }, named.map((row) => el('li', {}, [
      row.href ? el('a', { class: 'row-open', href: ctx.href(row.href), ...row.attrs, text: row.name }) : textSpan(row.name),
      el('ul', { class: 'twin-changes-lines', role: 'list' }, row.lines.map((text) => el('li', { text })))]))),
    mutedText('O resultado pode ou não mudar. Reabra para calcular com os registros de hoje.')
  ]), unread].filter(Boolean);
}

/** Quadro lado a lado: efeitos nas linhas, alternativas de cada cenário guardado nas colunas. */
export function comparisonBoard({ scenarios, rows }) {
  const heads = scenarios.flatMap((scenario) => scenario.columns.map((column) => ({ scenario, column })));
  const changed = rows.filter((row) => BASE_STATUS[row.base_status]);
  const baseCell = (row) => {
    const known = row.bases.map((base, i) => ({ base, scenario: scenarios[i] })).filter(({ base }) => base && base.value !== null && base.value !== undefined);
    if (!known.length) return textSpan('Sem base única');
    if (!BASE_STATUS[row.base_status]) return scenarioCell(known[0].base);
    return el('ul', { class: 'saved-bases', role: 'list' }, known.map(({ base, scenario }) => el('li', {}, [el('small', { class: 'muted', text: `${scenario.title}: ` }), scenarioCell(base)])));
  };
  const nature = (row) => [row.nature, row.months ? ` (${displayPeriod(row.months.from)} a ${displayPeriod(row.months.through)})` : '', row.threshold ? `. ${limitText(row)}` : ''].join('');
  return el('section', { class: 'eco-block', tabindex: '-1', 'aria-label': 'Cenários lado a lado' }, [
    el('header', { class: 'eco-block-head' }, [el('h3', { text: 'Cenários lado a lado' }), basisTag('simulated')]),
    changed.length ? el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }),
      textSpan(`${changed.length === rows.length ? 'Estes cenários partem' : 'Em parte das linhas, os cenários partem'} de bases diferentes. Não compare as variações entre si nessas linhas: reabra o mais antigo e calcule com os registros de hoje.`)]) : null,
    rows.length ? el('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': 'Quadro de cenários' }, el('table', { class: 'data-table compact saved-table', 'aria-label': 'Cenários lado a lado' }, [
      el('thead', {}, [
        el('tr', {}, [el('th', { scope: 'col', rowspan: '2', text: 'Efeito' }), el('th', { scope: 'col', rowspan: '2', class: 'num', text: 'Base' }),
          ...scenarios.filter((scenario) => scenario.columns.length).map((scenario) => el('th', { scope: 'colgroup', colspan: String(scenario.columns.length), class: 'num saved-group' }, [textSpan(scenario.title), el('small', { class: 'muted', text: `corte em ${formatDate(scenario.as_of)}` })]))]),
        el('tr', {}, heads.map(({ column }) => el('th', { scope: 'col', class: 'num' }, [textSpan(column.label), column.assumptions.length ? el('small', { class: 'muted', text: column.assumptions.join(', ') }) : null].filter(Boolean))))
      ]),
      el('tbody', {}, rows.map((row) => el('tr', {}, [
        el('td', { class: 'cell-primary' }, [el('strong', { text: row.label }), el('br'), el('small', { class: 'muted', text: nature(row) }),
          BASE_STATUS[row.base_status] ? el('span', { class: 'saved-flag' }, tag(BASE_STATUS[row.base_status], 'warning')) : null].filter(Boolean)),
        el('td', { class: 'num', 'data-label': 'Base' }, baseCell(row)),
        ...row.cells.flat().map((cell, i) => el('td', { class: 'num', 'data-label': `${heads[i].scenario.title}: ${heads[i].column.label}` }, cell ? scenarioCell(cell) : el('span', { class: 'muted', text: 'Não faz parte' })))
      ])))
    ])) : mutedText('Nenhum dos cenários escolhidos tem valor registrado para mostrar.'),
    mutedText('Valores como foram gravados. Cada linha é de uma natureza e as linhas não se somam. Cenário é hipótese, não previsão nem recomendação.', 'p')
  ].filter(Boolean));
}
