// Mapa de dependências do Digital Twin: escolher um indexador, um banco, uma entidade, um covenant ou uma operação acende
// tudo o que está ligado a ele. O desenho só liga registros já lidos; saldo e participação vêm prontos do servidor.

import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import { dependencyMap, mapPath, mapPositions, mapReach, GROUP_LEVEL, MAP_KINDS, MAP_SIDES } from '../../../lib/finance/economic-dependency-map.mjs';
import { el, moneyIn, plural, textSpan } from '../core.js';
import { button, linkButton, mutedText, tag } from '../ui.js';
import { openOperation } from './context-panel.js';

const LIMIT = 14;
const SVG = 'http://www.w3.org/2000/svg';
const ONE = Object.freeze({ entity: 'Entidade', institution: 'Instituição', indexer: 'Indexador', covenant: 'Covenant', operation: 'Operação' });
const share = (bps) => `${(bps / 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`);
const balance = (row) => (row.balance_state === 'conflict' ? 'Saldos em conflito' : moneyIn(row.outstanding, row.currency) ?? 'Sem saldo');

export function dependencyMapPanel(ctx, data, { situation, onEntity }) {
  const map = dependencyMap(data);
  // `path` são as operações de um acontecimento escolhido acima do mapa; escolher um item aqui passa na frente dele.
  let picked = null, path = null;
  const lit = () => (picked ? mapReach(map, picked) : path && mapPath(map, path));
  const buttons = new Map(), paths = [];
  const lines = document.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'map-lines'); lines.setAttribute('aria-hidden', 'true');
  const summary = el('div', { class: 'map-summary', role: 'status', 'data-testid': 'map-summary' });

  function nodeButton(node, sub, { tone = null } = {}) {
    const control = el('button', { type: 'button', class: `map-node${tone ? ` is-${tone}` : ''}`, 'aria-pressed': 'false', dataset: { key: node.key }, onclick: () => pick(picked === node.key ? null : node.key) },
      [el('span', { class: 'map-label', text: node.label }), sub ? el('span', { class: 'map-sub', text: sub }) : null]);
    buttons.set(node.key, control);
    return el('li', {}, control);
  }
  const groupOf = (kind) => {
    const rows = map.groups[kind];
    // Covenant não lido não é covenant inexistente.
    if (!rows.length) return kind === 'covenant' ? el('section', { class: 'map-group' }, [el('h3', { text: MAP_KINDS[kind] }), mutedText(map.covenants_read ? 'Nenhum covenant ligado a estas operações.' : 'Não lidos agora.')]) : null;
    return el('section', { class: 'map-group' }, [el('h3', { text: MAP_KINDS[kind] }), el('ul', { role: 'list' }, rows.map((node) => {
      const [text, tone] = kind === 'covenant' ? situation(node.row) : [plural(node.operations.length, 'operação', 'operações'), null];
      return nodeButton(node, text, { tone: tone === 'neutral' ? null : tone });
    }))]);
  };
  // Carteira grande: o meio mostra as primeiras, e ao escolher um item entram todas as dele.
  const center = el('ul', { role: 'list' });
  const rowOf = new Map(map.operations.map((operation) => [operation.key, nodeButton(operation, balance(operation.row))]));
  const shown = (reach) => (map.operations.length <= LIMIT ? map.operations : reach && reach.operations.length > 1 ? reach.operations : [...new Set([...(reach?.operations ?? []), ...map.operations.slice(0, LIMIT)])]);
  const more = mutedText('');
  const side = (name) => el('div', { class: `map-side map-${name}` }, MAP_SIDES[name].map(groupOf));
  const board = el('div', { class: 'map-board' }, [side('left'), el('div', { class: 'map-side map-center' }, el('section', { class: 'map-group' }, [el('h3', { text: 'Operações' }), center, more])), side('right')]);
  board.prepend(lines);

  function draw() {
    const frame = board.getBoundingClientRect();
    paths.length = 0;
    if (!frame.width || getComputedStyle(lines).display === 'none') { lines.replaceChildren(); return; }
    lines.setAttribute('viewBox', `0 0 ${frame.width} ${frame.height}`);
    for (const operation of map.operations) {
      const here = rowOf.get(operation.key);
      if (!here.isConnected) continue;
      const box = here.getBoundingClientRect();
      for (const key of operation.links) {
        const other = buttons.get(key).getBoundingClientRect(), left = other.left < box.left;
        const x1 = (left ? other.right : box.right) - frame.left, x2 = (left ? box.left : other.left) - frame.left;
        const a = left ? other : box, b = left ? box : other;
        const y1 = a.top + a.height / 2 - frame.top, y2 = b.top + b.height / 2 - frame.top, bend = (x2 - x1) / 2;
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`);
        paths.push({ path, operation: operation.key, key });
      }
    }
    lines.replaceChildren(...paths.map((row) => row.path));
    light();
  }
  function light() {
    const reach = lit();
    for (const row of paths) row.path.classList.toggle('is-on', Boolean(reach) && reach.keys.has(row.operation) && reach.keys.has(row.key));
    // O traço aceso fica por cima dos outros.
    lines.append(...paths.filter((row) => row.path.classList.contains('is-on')).map((row) => row.path));
  }

  const entityOnly = (id) => id !== GROUP_LEVEL;
  function actionsFor(focus) {
    if (focus.kind === 'operation') return [button('Abrir operação', { size: 'sm', onClick: () => openOperation(ctx, focus.row, data) }),
      focus.row.contract_id ? linkButton('Abrir contrato', ctx.href(recordPage('contrato', focus.row.contract_id)), { size: 'sm', attrs: recordAttrs('contrato', focus.row.contract_id) }) : null];
    if (focus.kind === 'entity') return [data.structure.scope === 'group' && entityOnly(focus.id) ? button('Ver só esta entidade', { size: 'sm', onClick: () => onEntity(focus.id) }) : null];
    if (focus.kind === 'institution') { const page = recordPage('instituicao', focus.id); return [page ? linkButton('Abrir instituição', ctx.href(page), { size: 'sm', attrs: recordAttrs('instituicao', focus.id) }) : null]; }
    if (focus.kind === 'covenant') return [linkButton('Abrir covenant', ctx.href(`/finance/covenants.html?${new URLSearchParams({ contract_id: focus.row.contract_id, contrato: focus.row.contract_id })}`), { size: 'sm', attrs: recordAttrs('obrigacao', focus.id) })];
    return [linkButton('Simular uma mudança', ctx.href('/finance/economic-impact.html#fatores'), { size: 'sm' })];
  }
  function describe(reach) {
    const { focus, operations, entities, institutions, indexers, covenants } = reach;
    if (focus.kind === 'operation') return [`${focus.row.entity} deve a ${focus.row.institution}${indexers.length ? `, com ${indexers[0].id === 'pre' ? 'taxa prefixada' : indexers[0].id === 'unknown' ? 'indexador não informado' : `indexador ${indexers[0].label}`}` : ''}.`,
      covenants.length ? `${plural(covenants.length, 'covenant', 'covenants')} no contrato: ${list(covenants.map((row) => row.label))}.` : focus.row.contract_id ? map.covenants_read ? 'Nenhum covenant financeiro ativo no contrato.' : 'Os covenants não puderam ser lidos agora.' : 'Sem contrato vinculado: não dá para saber que covenants a prendem.'];
    // O nível de grupo não é uma entidade jurídica: aparece pelo nome, fora da contagem.
    const legal = entities.filter((row) => entityOnly(row.id));
    const where = [focus.kind === 'entity' || !legal.length ? null : `em ${plural(legal.length, 'entidade', 'entidades')}`, legal.length < entities.length ? 'no nível de grupo' : null, focus.kind === 'institution' ? null : `em ${plural(institutions.length, 'instituição', 'instituições')}`].filter(Boolean);
    const blind = operations.filter((row) => row.row.outstanding === null).length;
    return [`${plural(operations.length, 'operação ligada', 'operações ligadas')}, ${list(where)}.`,
      covenants.length && focus.kind === 'covenant' ? `O mesmo contrato traz ${list(covenants.map((row) => row.label))}.` : covenants.length ? `Pelos contratos, ${covenants.length === 1 ? 'alcança o covenant' : 'alcança os covenants'} ${list(covenants.map((row) => row.label))}.` : null,
      blind ? `${plural(blind, 'operação sem saldo fica', 'operações sem saldo ficam')} fora do valor.` : null,
      focus.kind === 'indexer' && !['pre', 'unknown'].includes(focus.id) ? 'O mapa diz quem é afetado. Quanto, só um cenário responde, com taxa e prazo.' : null];
  }
  function pick(key, { quiet = false } = {}) {
    picked = key;
    const reach = lit();
    const rows = shown(reach);
    if (map.operations.length > LIMIT || !center.childElementCount) {
      const held = document.activeElement;
      center.replaceChildren(...rows.map((operation) => rowOf.get(operation.key)));
      if (held?.isConnected) held.focus({ preventScroll: true });
      more.textContent = rows.length < map.operations.length ? `Mostrando ${rows.length} de ${map.operations.length}. Escolha um item para ver todas as dele.` : '';
      more.hidden = !more.textContent;
    }
    board.classList.toggle('is-picked', Boolean(reach));
    for (const [id, control] of buttons) { control.setAttribute('aria-pressed', String(id === key)); control.classList.toggle('is-on', Boolean(reach?.keys.has(id))); }
    if (!key) summary.replaceChildren(el('p', { class: 'map-hint', text: reach ? `Aceso: o caminho do acontecimento, com ${plural(reach.operations.length, 'operação', 'operações')}. Escolha um item para ver só o que depende dele.` : 'Escolha um item para ver o que depende dele.' }));
    else {
      const { focus } = reach;
      const [state, tone] = focus.kind === 'covenant' ? situation(focus.row) : [];
      summary.replaceChildren(...[
        el('div', { class: 'map-summary-head' }, [el('span', { class: 'map-kind', text: ONE[focus.kind] }), el('h2', { class: 'card-title', text: focus.label }), state ? tag(state, tone) : null]),
        el('div', { class: 'map-summary-body' }, [
          ...mapPositions(data, focus).map((row) => el('p', { class: 'map-amount' }, [el('strong', { text: moneyIn(row.outstanding, row.currency) }), Number.isInteger(row.share_bps) ? textSpan(` ${share(row.share_bps)} do saldo em ${row.currency}`) : null])),
          focus.kind === 'operation' ? el('p', { class: 'map-amount' }, el('strong', { text: balance(focus.row) })) : null,
          el('p', { text: describe(reach).filter(Boolean).join(' ') })]),
        el('div', { class: 'form-actions' }, [...actionsFor(focus).filter(Boolean), button('Limpar seleção', { size: 'sm', variant: 'ghost', onClick: () => { const back = buttons.get(key); pick(null); back?.focus({ preventScroll: true }); } })])
      ].filter(Boolean));
    }
    // Com o meio redesenhado, os traços mudam de lugar; senão basta acender.
    if (map.operations.length > LIMIT) draw(); else light();
    if (!quiet && key && summary.getBoundingClientRect().top < 0) summary.scrollIntoView({ block: 'nearest' });
  }
  pick(null, { quiet: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(draw).observe(board);
  return { node: el('section', { class: 'card twin-map', 'aria-label': 'Mapa de dependências', 'data-testid': 'twin-map' }, [summary, board]), showPath(ids) { path = ids?.length ? ids : null; pick(null, { quiet: true }); } };
}
