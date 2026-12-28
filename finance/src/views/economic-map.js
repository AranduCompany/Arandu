// Mapa de dependências do Digital Twin: escolher um indexador, uma moeda, um banco, uma entidade, um covenant, uma garantia ou uma operação acende
// tudo o que está ligado a ele. O desenho só liga registros já lidos; saldo e participação vêm prontos do servidor.

import { factorHref } from '../../../lib/finance/debt-links.mjs';
import { canSimulateClause, clauseScenarioHref } from '../../../lib/finance/covenant-scenario-link.mjs';
import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import { covenantLink, reachText } from '../../../lib/finance/covenant-reach.mjs';
import { dependencyMap, mapPath, mapPositions, mapReach, GROUP_LEVEL, MAP_KINDS, MAP_SIDES } from '../../../lib/finance/economic-dependency-map.mjs';
import { guaranteeNote, guaranteeSituation } from '../../../lib/finance/debt-guarantees.mjs';
import { LINEAR_INDEXERS, LINK_STATE, linkCounts, linkState, readEvidence, unsupportedCurrency, unsupportedIndexer } from '../../../lib/finance/link-evidence.mjs';
import { el, formatDate, moneyIn, plural, textSpan } from '../core.js';
import { button, linkButton, mutedText, tag } from '../ui.js';
import { openOperation } from './context-panel.js';
import { expectationBlock } from './market-expectations.js';

const LIMIT = 14;
const SVG = 'http://www.w3.org/2000/svg';
const ONE = Object.freeze({ entity: 'Entidade', institution: 'Instituição', indexer: 'Indexador', currency: 'Câmbio', covenant: 'Covenant', guarantee: 'Garantia', operation: 'Operação' });
const share = (bps) => `${(bps / 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`);
const balance = (row) => (row.balance_state === 'conflict' ? 'Saldos em conflito' : moneyIn(row.outstanding, row.currency) ?? (row.balance_state === 'not_started' ? 'Ainda não começou' : 'Sem saldo'));

export function dependencyMapPanel(ctx, data, { situation, onEntity, scope }) {
  const map = dependencyMap(data);
  // Data de corte passada: o cadastro de hoje não prova o que valia lá.
  const past = (part) => data?.[part]?.reason === 'historical_cutoff_not_provable';
  // `path` são as operações de um acontecimento escolhido acima do mapa; escolher um item aqui passa na frente dele.
  let picked = null, path = null;
  const lit = () => (picked ? mapReach(map, picked) : path && mapPath(map, path));
  const buttons = new Map(), paths = [];
  // Situação de cada vínculo: `undefined` enquanto a comparação com o contrato não chega, `null` se não foi lida.
  let evidence, evidencePast = false;
  const kindOf = (key) => key.slice(0, key.indexOf(':'));
  const stateOf = (operation, key) => linkState(operation.row, kindOf(key), { evidence, row: map.nodes.get(key).row });
  const legend = el('p', { class: 'map-legend muted small', 'data-testid': 'map-legend', hidden: true });
  const lines = document.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'map-lines'); lines.setAttribute('aria-hidden', 'true');
  const summary = el('div', { class: 'map-summary', role: 'status', 'data-testid': 'map-summary' });

  function nodeButton(node, sub, { tone = null } = {}) {
    const control = el('button', { type: 'button', class: `map-node${tone ? ` is-${tone}` : ''}`, 'aria-pressed': 'false', dataset: { key: node.key }, onclick: () => pick(picked === node.key ? null : node.key) },
      [el('span', { class: 'map-label', text: node.label }), sub ? el('span', { class: 'map-sub', text: sub }) : null]);
    buttons.set(node.key, control);
    return el('li', {}, control);
  }
  // Garantia sem operação nem contrato não tem a que se ligar: o mapa diz quantas são e onde completar.
  const loose = data?.guarantees?.unlinked ?? 0;
  const looseNote = () => el('p', { class: 'muted small', 'data-testid': 'map-loose-guarantees' }, [textSpan(`${plural(loose, 'garantia sem operação nem contrato fica', 'garantias sem operação nem contrato ficam')} fora do mapa. `), el('a', { href: ctx.href('/finance/portfolio.html#garantias'), text: 'Indicar a dívida' })]);
  // Covenant fora do contrato e da conta destas operações existe, e a ausência dele no mapa não pode parecer ausência de covenant.
  const looseCovenants = () => el('p', { class: 'muted small', 'data-testid': 'map-loose-covenants' }, [textSpan(`${plural(map.covenants_loose, 'covenant fica fora do mapa: não está no contrato destas operações nem diz', 'covenants ficam fora do mapa: não estão no contrato destas operações nem dizem')} que a dívida delas entra na conta. `), el('a', { href: ctx.href('/finance/covenants.html'), text: 'Ver covenants' })]);
  const groupOf = (kind) => {
    const rows = map.groups[kind], extra = kind === 'guarantee' && loose ? [looseNote()] : kind === 'covenant' && map.covenants_loose ? [looseCovenants()] : [];
    // Covenant ou garantia não lidos não são inexistentes.
    const none = { covenant: map.covenants_read ? 'Nenhum covenant ligado a estas operações.' : past('covenants') ? 'Só existem na data de hoje.' : 'Não lidos agora.',
      guarantee: map.guarantees_read ? 'Nenhuma garantia ligada a estas operações.' : past('guarantees') ? 'Só existem na data de hoje.' : 'Não lidas agora.' }[kind];
    if (!rows.length) return none ? el('section', { class: 'map-group' }, [el('h3', { text: MAP_KINDS[kind] }), mutedText(none), ...extra]) : null;
    return el('section', { class: 'map-group' }, [el('h3', { text: MAP_KINDS[kind] }), el('ul', { role: 'list' }, rows.map((node) => {
      const [text, tone] = kind === 'covenant' ? situation(node.row) : kind === 'guarantee' ? guaranteeSituation(node.row, formatDate) : [plural(node.operations.length, 'operação', 'operações'), null];
      return nodeButton(node, text, { tone: tone === 'neutral' ? null : tone });
    })), ...extra]);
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
        if (evidence) path.classList.add(`is-${stateOf(operation, key).state}`);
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
  const agreementHref = (id) => ctx.href(`/finance/data-quality.html${id && entityOnly(id) ? `?entidade=${encodeURIComponent(id)}` : ''}#divergencias`);
  /** Os vínculos do item escolhido: um a um na operação, contados nos outros, com o nome de quem precisa de atenção. */
  function evidenceOf({ focus, operations }) {
    if (evidence === undefined) return null;
    if (evidence === null) return mutedText(evidencePast ? 'A comparação com o contrato usa os registros de hoje. Com data passada, os vínculos aparecem sem ela.' : 'A comparação com o contrato não pôde ser lida agora: os vínculos aparecem sem ela.');
    if (focus.kind === 'operation') {
      // A mesma situação pelo mesmo motivo é dita uma vez, com os vínculos a que se aplica.
      const rows = new Map();
      const add = (label, { state, text }) => {
        const row = rows.get(`${state}|${text}`);
        if (!row) rows.set(`${state}|${text}`, { labels: [label], state, text });
        else if (!row.labels.includes(label)) row.labels.push(label);
      };
      for (const key of focus.links) add(ONE[kindOf(key)], stateOf(focus, key));
      if (unsupportedIndexer(focus.row.indexer)) add('Cenário', { state: 'unsupported', text: noScenario(focus.row.indexer_label) });
      if (unsupportedCurrency(focus.row.currency)) add('Cenário', { state: 'unsupported', text: NO_FX });
      return el('ul', { class: 'map-evidence', role: 'list', 'aria-label': 'Situação dos vínculos', 'data-testid': 'map-evidence' }, [...rows.values()].map((row) => el('li', { dataset: { state: row.state } }, [el('strong', { text: list(row.labels.map((label, index) => (index ? label.toLowerCase() : label))) }), tag(...LINK_STATE[row.state]), textSpan(row.text)])));
    }
    const states = operations.map((operation) => ({ operation, ...stateOf(operation, focus.key) }));
    const named = (state) => states.filter((row) => row.state === state).map((row) => row.operation.label);
    return el('p', { class: 'map-evidence-count', 'data-testid': 'map-evidence', text: [linkCounts(states.map((row) => row.state)), named('conflict').length ? `Cadastro e contrato não concordam em ${list(named('conflict'))}.` : null,
      named('incomplete').length ? `Falta dado para conferir em ${list(named('incomplete'))}.` : null].filter(Boolean).join(' ') });
  }
  const NO_FX = 'O cenário de câmbio só cobre o dólar.';
  const noScenario = (label) => `O cenário parcela a parcela ainda não cobre ${label}.`;
  /** Cenários numa empresa que tem o fator escolhido: com várias, a primeira; a página mostra qual é e deixa trocar. */
  const simulate = (factor, { entities }) => linkButton('Simular uma mudança', ctx.href(factorHref(factor, entities.find((row) => entityOnly(row.id))?.id)), { size: 'sm' });
  /**
   * O que o mercado espera (Focus) para o fator escolhido, lido só quando a pessoa abre. O efeito é por empresa: com várias ligadas ao
   * fator, ela escolhe de qual quer ver, e nada é somado. CDI e Selic não têm efeito calculado, e por isso nada a escolher. O elemento
   * continua o mesmo quando o resumo é redesenhado, para não fechar nem reler a fonte.
   */
  const surveys = new Map();
  function expectationOf({ focus, entities }) {
    const kind = focus.kind === 'currency' ? (focus.id === 'USD' ? 'fx' : null) : focus.kind === 'indexer' && ['cdi', 'selic', 'ipca'].includes(focus.id) ? focus.id : null;
    const legal = entities.filter((row) => entityOnly(row.id));
    if (!kind || !legal.length) return null;
    if (!surveys.has(kind)) {
      const slot = el('div'), several = legal.length > 1 && ['fx', 'ipca'].includes(kind);
      const show = (row) => slot.replaceChildren(expectationBlock(ctx, { scope: { ...scope, legal_entity_id: row.id }, kind }));
      const choices = several ? legal.map((row) => el('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', text: row.label,
        onclick: () => { choices.forEach((control, i) => control.setAttribute('aria-pressed', String(legal[i] === row))); show(row); } })) : [];
      const node = el('details', { class: 'eco-details', 'data-testid': 'map-expectation' }, [el('summary', { text: 'O que o mercado espera' }),
        el('div', { class: 'stack' }, [several ? mutedText('O efeito nas parcelas é de uma entidade por vez. Escolha uma.') : null,
          several ? el('div', { class: 'chips', role: 'group', 'aria-label': 'Entidade do efeito' }, choices) : null, slot].filter(Boolean))]);
      if (!several) node.addEventListener('toggle', () => { if (node.open && !slot.childElementCount) show(legal[0]); });
      surveys.set(kind, node);
    }
    return surveys.get(kind);
  }
  function actionsFor(reach) {
    const { focus } = reach;
    if (focus.kind === 'operation') return [button('Abrir operação', { size: 'sm', onClick: () => openOperation(ctx, focus.row, data) }),
      evidence && focus.links.some((key) => stateOf(focus, key).state === 'conflict') ? linkButton('Comparar registros', agreementHref(focus.row.legal_entity_id), { size: 'sm' }) : null,
      focus.row.contract_id ? linkButton('Abrir contrato', ctx.href(recordPage('contrato', focus.row.contract_id)), { size: 'sm', attrs: recordAttrs('contrato', focus.row.contract_id) }) : null];
    if (focus.kind === 'entity') return [data.structure.scope === 'group' && entityOnly(focus.id) ? button('Ver só esta entidade', { size: 'sm', onClick: () => onEntity(focus.id) }) : null];
    if (focus.kind === 'institution') { const page = recordPage('instituicao', focus.id); return [page ? linkButton('Abrir instituição', ctx.href(page), { size: 'sm', attrs: recordAttrs('instituicao', focus.id) }) : null]; }
    if (focus.kind === 'covenant') return [linkButton('Abrir covenant', ctx.href(`/finance/covenants.html${focus.row.contract_id ? `?${new URLSearchParams({ contract_id: focus.row.contract_id, contrato: focus.row.contract_id })}` : ''}`), { size: 'sm', attrs: recordAttrs('obrigacao', focus.id) }),
      canSimulateClause({ ...focus.row, obligation_id: focus.id, kind: 'financial_covenant' }) ? linkButton('Simular', ctx.href(clauseScenarioHref({ obligation_id: focus.id, legal_entity_id: focus.row.legal_entity_id })), { size: 'sm' }) : null];
    if (focus.kind === 'guarantee') return [linkButton('Ver garantias', ctx.href('/finance/portfolio.html#garantias'), { size: 'sm' })];
    if (focus.kind === 'currency') return [unsupportedCurrency(focus.id) ? null : simulate('fx', reach)];
    if (unsupportedIndexer(focus.id)) return [LINEAR_INDEXERS.includes(focus.id) ? linkButton('Ver conta linear na Carteira', ctx.href('/finance/portfolio.html#exposicao'), { size: 'sm' }) : null];
    if (focus.id === 'pre') return [];
    if (['unknown', 'other'].includes(focus.id)) return [linkButton('Completar cadastro', ctx.href('/finance/data-quality.html?dado=rate'), { size: 'sm' })];
    return [simulate(focus.id, reach)];
  }
  function describe(reach) {
    const { focus, operations, entities, institutions, indexers, currencies, covenants, guarantees } = reach, labels = (rows) => list(rows.map((row) => row.label));
    // Vínculo pelo contrato e vínculo pela conta são ditos à parte: o segundo não diz nada sobre o contrato da operação.
    const own = covenants.filter((row) => operations.some((o) => covenantLink(row.row, o.row) === 'contract')), wide = covenants.filter((row) => !own.includes(row));
    if (focus.kind === 'operation') return [`${focus.row.entity} deve a ${focus.row.institution}${indexers.length ? `, com ${indexers[0].id === 'pre' ? 'taxa prefixada' : indexers[0].id === 'unknown' ? 'indexador não informado' : `indexador ${indexers[0].label}`}` : ''}${currencies.length ? `, em ${currencies[0].label.toLowerCase()}` : ''}.`,
      !map.covenants_read ? 'Os covenants não puderam ser lidos agora.' : own.length ? `${plural(own.length, 'covenant', 'covenants')} no contrato: ${labels(own)}.` : focus.row.contract_id ? 'Nenhum covenant financeiro ativo no contrato.' : 'Sem contrato vinculado: não dá para saber que covenants a prendem.',
      wide.length ? `${labels(wide)} ${wide.length === 1 ? 'inclui' : 'incluem'} esta dívida na conta.` : null,
      guarantees.length ? `Garantida por ${list(guarantees.map((row) => row.label))}.` : map.guarantees_read ? 'Nenhuma garantia registrada para ela.' : 'As garantias não puderam ser lidas agora.'];
    if (focus.kind === 'guarantee') {
      const later = operations.filter((row) => focus.row.ends_before.includes(row.id)).map((row) => [row.label, row.row.maturity_on]);
      return [`Cobre ${list(operations.map((row) => row.label))}, ${focus.row.basis === 'operation' ? 'pela operação indicada no cadastro' : 'pelo contrato vinculado'}.`,
        guaranteeNote(focus.row, { date: formatDate, maturities: later }), 'O mapa mostra o vínculo, não se a garantia é suficiente.'];
    }
    // O nível de grupo não é uma entidade jurídica: aparece pelo nome, fora da contagem.
    const legal = entities.filter((row) => entityOnly(row.id));
    const where = [focus.kind === 'entity' || !legal.length ? null : `em ${plural(legal.length, 'entidade', 'entidades')}`, legal.length < entities.length ? 'no nível de grupo' : null, focus.kind === 'institution' ? null : `em ${plural(institutions.length, 'instituição', 'instituições')}`].filter(Boolean);
    const blind = operations.filter((row) => row.row.outstanding === null).length;
    return [`${plural(operations.length, 'operação ligada', 'operações ligadas')}, ${list(where)}.`,
      focus.kind === 'covenant' && operations.some((o) => covenantLink(focus.row, o.row) === 'scope') ? `${reachText(focus.row)}, em qualquer contrato.` : null,
      focus.kind === 'covenant' ? covenants.length ? `Estas operações também estão ligadas a ${labels(covenants)}.` : null : own.length ? `Pelos contratos, ${own.length === 1 ? 'alcança o covenant' : 'alcança os covenants'} ${labels(own)}.` : null,
      wide.length && focus.kind !== 'covenant' ? `${labels(wide)} ${wide.length === 1 ? 'inclui' : 'incluem'} esta dívida na conta.` : null,
      guarantees.length ? `Garantias ligadas: ${list(guarantees.map((row) => row.label))}.` : null,
      blind ? `${plural(blind, 'operação sem saldo fica', 'operações sem saldo ficam')} fora do valor.` : null,
      focus.kind === 'currency' ? `Em reais, o valor destas operações muda com a cotação. ${unsupportedCurrency(focus.id) ? NO_FX : 'Quanto, só um cenário responde.'}` : null,
      focus.id === 'pre' ? 'A taxa contratada não muda com o mercado. Dentro de cada operação dá para comparar outras estruturas.' : null,
      focus.kind === 'indexer' && unsupportedIndexer(focus.id) ? `${noScenario(focus.label)}${LINEAR_INDEXERS.includes(focus.id) ? ' A Carteira traz uma conta linear da variação da taxa.' : ''}`
        : focus.kind === 'indexer' && !['pre', 'unknown', 'other'].includes(focus.id) ? 'O mapa diz quem é afetado. Quanto, só um cenário responde, com taxa e prazo.' : null];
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
      const [state, tone] = focus.kind === 'covenant' ? situation(focus.row) : focus.kind === 'guarantee' ? guaranteeSituation(focus.row, formatDate) : [];
      summary.replaceChildren(...[
        el('div', { class: 'map-summary-head' }, [el('span', { class: 'map-kind', text: ONE[focus.kind] }), el('h2', { class: 'card-title', text: focus.label }), state ? tag(state, tone) : null]),
        el('div', { class: 'map-summary-body' }, [
          ...mapPositions(data, focus).map((row) => el('p', { class: 'map-amount' }, [el('strong', { text: moneyIn(row.outstanding, row.currency) }), Number.isInteger(row.share_bps) ? textSpan(` ${share(row.share_bps)} do saldo em ${row.currency}`) : null])),
          focus.kind === 'operation' ? el('p', { class: 'map-amount' }, el('strong', { text: balance(focus.row) })) : null,
          focus.kind === 'guarantee' ? el('p', { class: 'map-amount' }, [el('strong', { text: moneyIn(focus.row.amount, focus.row.currency) ?? 'Valor não informado' }), textSpan(` ${focus.row.kind_label}`)]) : null,
          el('p', { text: describe(reach).filter(Boolean).join(' ') })]),
        evidenceOf(reach),
        expectationOf(reach),
        el('div', { class: 'form-actions' }, [...actionsFor(reach).filter(Boolean), button('Limpar seleção', { size: 'sm', variant: 'ghost', onClick: () => { const back = buttons.get(key); pick(null); back?.focus({ preventScroll: true }); } })])
      ].filter(Boolean));
    }
    // Com o meio redesenhado, os traços mudam de lugar; senão basta acender.
    if (map.operations.length > LIMIT) draw(); else light();
    if (!quiet && key) summary.scrollIntoView({ block: 'nearest' });
  }
  pick(null, { quiet: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(draw).observe(board);
  return { node: el('section', { class: 'card twin-map', 'aria-label': 'Mapa de dependências', 'data-testid': 'twin-map' }, [board, legend, summary]), showPath(ids) { path = ids?.length ? ids : null; pick(null, { quiet: true }); },
    /** Chega depois do mapa: marca os traços e completa o resumo do item já escolhido, sem mexer na seleção nem na rolagem. */
    showEvidence(agreement, { past: before = false } = {}) {
      evidence = readEvidence(agreement); evidencePast = before;
      const seen = evidence ? new Set(map.operations.flatMap((operation) => operation.links.map((key) => stateOf(operation, key).state))) : new Set();
      const parts = [seen.has('proven') ? 'Linha cheia: vínculo comprovado pelo contrato registrado.' : null, seen.has('declared') || seen.has('incomplete') ? 'Tracejada: só declarado no cadastro, ou falta dado para conferir.' : null, seen.has('conflict') ? 'Vermelha: cadastro e contrato não concordam.' : null].filter(Boolean);
      legend.textContent = parts.join(' '); legend.hidden = !parts.length;
      draw();
      if (picked) pick(picked, { quiet: true });
    } };
}
