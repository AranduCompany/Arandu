import { el, icon, plural, productLabel, formatDate, formatDateTime, textSpan, textStrong, textItem } from '../core.js';
import { card, button, field, drawer, loading, errorState, emptyState, toast, formDrawer, toastError, tag } from '../ui.js';
import { CONTRACT_CATEGORIES } from '../../../lib/finance/contract-terms.mjs';
import { attrsForHref } from '../../../lib/finance/record-links.mjs';
import { entityName, loadEntities, outsideEntityText, selectedEntity } from './entities.js';
import { withContractField } from './contract-field.js';

// Renderer genérico de registros factuais compostos no servidor (server
// aggregation): o servidor escreve rótulos, linhas e formulários com a
// linguagem do domínio; aqui só se desenha, filtra, pagina e envia. Assim a
// regra de linguagem segura vive (e é testada) num lugar só, e cada módulo
// novo custa uma configuração, não uma tela inteira no pacote.
//
// Página: { cards:[{title, metrics:[{label, value, note, tone}], items:[{title, meta, tag, details}], more:{label, items}, lines, note, href, link, actions, after}],
//   (item do cartão aceita ação própria: form, no formato abaixo, ou link:{label, href})
//   columns, numeric:[índices], quiet:[índices fora da lista], rows:[{id, cells, tones:{índice: tom}, contract_id, owner_id, action:{label, href}}], next, empty, options, forms }
// O nome da linha abre o detalhe; `action` leva ao registro onde aquilo se resolve.
// O resumo vem antes da tabela; o que explica ou configura a tela (after) vem depois: a pessoa chega primeiro nos registros.
// Detalhe: { title, facts, lines, links:[{href, text}], sections:[{title, items, lead, fold}], graph:{type,id,kind,title}, actions:[form] }
// Item de seção é texto ou { id, title, value, meta, tag, details }. A ação com `item` igual ao id aparece no próprio item; as outras, no rodapé.
// Formulário: { label, primary, title, intro, fields:[[chave, rótulo, tipo|opções, atributos]], post, fixed }

const post = (ctx, path, body) => ctx.send(path, body);
// Rede de proteção da apresentação: textos compostos no servidor ainda podem
// trazer identificador interno ou instante ISO (ex.: origem do plano de
// implantação). Aqui viram o que a pessoa reconhece — contrato pelo nome,
// membro pelo nome, data legível — ou um rótulo neutro. O contrato da API não muda.
const ID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_RE = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;
// O servidor escreve datas como dd/mm/aaaa e instantes em UTC; na tela valem o formato e o fuso do resto do produto.
const DAY = String.raw`(\d{2})\/(\d{2})\/(\d{4})`;
const RANGE_RE = new RegExp(`\\b${DAY} (a|–) ${DAY}\\b`, 'g');
const DAY_RE = new RegExp(`\\b${DAY}(?: (\\d{2}:\\d{2}) UTC)?\\b`, 'g');
// Texto digitado com uma data que não existe fica como a pessoa escreveu.
const real = (d, m, y) => { const date = new Date(Date.UTC(+y, m - 1, +d)); return date.getUTCMonth() === m - 1 && date.getUTCDate() === +d; };
export const spokenDates = (text) => text
  .replace(RANGE_RE, (all, d1, m1, y1, to, d2, m2, y2) => (real(d1, m1, y1) && real(d2, m2, y2)
    ? `${formatDate(`${y1}-${m1}-${d1}`, { withYear: y1 !== y2 })} ${to} ${formatDate(`${y2}-${m2}-${d2}`)}` : all))
  .replace(DAY_RE, (all, d, m, y, time) => (!real(d, m, y) ? all : time ? formatDateTime(`${y}-${m}-${d}T${time}:00Z`) : formatDate(`${y}-${m}-${d}`)));
export function humanizeText(ctx, text) {
  if (typeof text !== 'string') return text;
  const contracts = new Map((ctx.data?.contracts || []).map((row) => [row.id, row]));
  const members = new Map((ctx.members || []).map((row) => [row.user_id, row.display_name]));
  return spokenDates(text
    .replace(ISO_RE, (iso) => formatDateTime(iso))
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y, m, d) => `${d}/${m}/${y}`)
    .replace(/template ([a-z_]+):v(\d+)/gi, 'modelo de plano v$2')
    .replace(new RegExp(`decisão (${ID_RE.source})`, 'gi'), 'decisão registrada')
    .replace(new RegExp(`contrato (${ID_RE.source})`, 'gi'), (_, id) => contracts.has(id.toLowerCase()) ? `contrato ${contractName(contracts.get(id.toLowerCase()))}` : 'contrato vinculado')
    .replace(new RegExp(`(responsável:?|confirmado por) (${ID_RE.source})`, 'gi'), (_, label, id) => `${label} ${members.get(id.toLowerCase()) || 'pessoa não identificada'}`)
    .replace(ID_RE, (id) => members.get(id.toLowerCase()) || (contracts.has(id.toLowerCase()) ? contractName(contracts.get(id.toLowerCase()))  : 'registro vinculado')));
}
let currentCtx = null;
/** Indicadores do cartão, em faixa: número grande, rótulo curto e o complemento embaixo. */
const metricStrip = (metrics) => el('dl', { class: 'ledger-strip' }, metrics.map((m) => el('div', { class: `ledger-metric${m.tone ? ` is-${m.tone}` : ''}` }, [
  el('dt', { text: m.label }), el('dd', {}, [el('span', { class: 'ledger-value', text: spokenDates(String(m.value)) }), m.note ? el('span', { class: 'ledger-note', text: spokenDates(m.note) }) : null])])));
/** Lista do cartão: nome, o que o descreve e a situação à direita. */
const itemList = (items, actionsOf = () => []) => el('ul', { class: 'ledger-items', role: 'list' }, items.map((item) => {
  const actions = actionsOf(item);
  return el('li', { dataset: item.id ? { item: item.id } : {} }, [
    el('div', {}, [el('span', { class: 'ledger-item-title', text: humanizeText(currentCtx, item.title) }), item.value ? el('span', { class: 'ledger-item-value', text: item.value }) : null,
      item.meta ? el('span', { class: 'ledger-item-meta', text: humanizeText(currentCtx, item.meta) }) : null,
      ...(item.details || []).filter(Boolean).map((text) => el('span', { class: 'ledger-item-detail', text: humanizeText(currentCtx, text) })),
      actions.length > 1 ? el('div', { class: 'ledger-item-actions' }, actions) : null]),
    // Uma ação só cabe ao lado da situação e não estica a lista.
    actions.length === 1 ? el('div', { class: 'ledger-item-side' }, [item.tag ? tag(item.tag.text, item.tag.tone) : null, actions[0]]) : item.tag ? tag(item.tag.text, item.tag.tone) : null]);
}));
/** Detalhe: tabela de critérios e pares rótulo–valor, com o mesmo cuidado de nunca mostrar identificador. */
const detailTable = (ctx, { title, columns, rows }) => el('section', { class: 'ledger-block' }, [el('h3', { text: title }), el('table', { class: 'data-table compact ledger-criteria', 'aria-label': title }, [
  el('thead', {}, el('tr', {}, columns.map((text) => el('th', { scope: 'col', text })))),
  el('tbody', {}, rows.map((row) => el('tr', {}, row.map((text, index) => el('td', { class: index ? null : 'cell-primary', 'data-label': index ? columns[index] : null, text: humanizeText(ctx, text) })))))])]);
const detailFields = (ctx, { title, items }) => el('section', { class: 'ledger-block' }, [el('h3', { text: title }), el('dl', { class: 'ledger-pairs' }, items.map(([label, text]) => el('div', {}, [el('dt', { text: label }), el('dd', { text: humanizeText(ctx, text).replace('registro vinculado', / por$/.test(label) ? 'Pessoa não identificada' : 'registro vinculado') })])))]);
/** Seção do detalhe: itens com situação e ação próprias, ou linhas de texto. `fold` deixa o histórico à mão sem empurrar o resto. */
const detailSection = (ctx, s, actionsOf) => {
  const body = !s.items.length ? el('p', { class: 'muted', text: s.empty })
    : typeof s.items[0] === 'object' ? itemList(s.items, actionsOf) : el('ol', { class: 'plain-list small' }, s.items.map((text) => textItem(humanizeText(ctx, text))));
  if (!s.fold || !s.items.length) return card({ title: s.title, className: 'ledger-card', body });
  return el('details', { class: 'ledger-rest' }, [el('summary', {}, [textSpan(`${s.title} (${s.items.length})`), icon('chevronDown', { size: 14 })]), body]);
};
const detailLinks = (links) => links.length ? el('p', { class: 'ledger-links' }, links.map((l) => el('a', { href: l.href, text: l.text }))) : null;
const lines = (items = [], cls = null) => items.map((text) => el('p', { class: cls, text: currentCtx ? humanizeText(currentCtx, text) : text }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const contractName = (contract) => contract.title
  || [contract.provider_name, productLabel(contract.product, { short: true }), contract.ends_on ? `vence ${formatDate(contract.ends_on)}` : ''].filter(Boolean).join(' · ') || 'Contrato sem título';

// Chegada a partir de um contrato (?contrato=): diz de onde a pessoa veio,
// devolve-a ao contrato e declara o recorte que o servidor de fato aplicou.
// A API filtra por instituição/entidade, não por contrato: a lista pode ter
// itens de outros contratos com a mesma instituição, e a tela diz isso.
export function originContext(ctx, { contractId, noun, controls, filters, entities }) {
  if (!noun || !contractId || !UUID.test(contractId)) return null;
  const contract = (ctx.data.contracts || []).find((row) => row.id === contractId);
  const box = el('aside', { class: 'callout callout-info origin-context', 'aria-label': 'Contrato de origem' });
  const describe = () => {
    const applied = filters.filter(([key]) => controls[key]?.value).map(([key, label]) => `${label.toLowerCase()} ${controls[key].selectedOptions?.[0]?.text || 'selecionado'}`);
    const exact = controls.contract_id && controls.contract_id.value === contractId;
    const sameProvider = contract?.provider_id && controls.provider_id?.value === contract.provider_id;
    const scopeText = exact
      ? `Filtro aplicado: este contrato. A lista mostra só os ${noun} vinculados a ele.`
      : !applied.length
        ? `Sem filtro: a lista mostra ${noun} de todo o seu escopo, não só deste contrato.`
        : `Filtro aplicado: ${applied.join(' · ')}. Sem o filtro de contrato, a lista pode incluir outros contratos${sameProvider ? ' com a mesma instituição' : ''}.`;
    box.replaceChildren(icon('info', { size: 16 }), el('div', {}, [
      el('p', {}, [textStrong('Vindo do contrato: '), textSpan(contract
        ? `${CONTRACT_CATEGORIES[contract.product] || productLabel(contract.product)} com ${contract.provider_name || 'instituição não informada'}${contract.legal_entity_id ? ` · ${entityName(entities, contract.legal_entity_id)}` : ''}${contract.ends_on ? ` · vence ${formatDate(contract.ends_on)}` : ''}`
        : 'contrato fora da lista carregada nesta sessão')]),
      el('p', { class: 'small', text: scopeText }),
      el('a', { class: 'contract-link', href: ctx.href(`/finance/contracts.html${contract ? `#contract-${contract.id}` : ''}`) }, [textSpan(contract ? 'Voltar ao contrato' : 'Abrir contratos'), icon('arrowRight', { size: 14 })])
    ]));
  };
  describe();
  return { node: box, update: describe };
}

export async function ledgerPage(ctx, { resource, title, subtitle, filters, scope = 'Filtros', originNoun = null, detailExtra = null, extraActions = null, embedded = false, fixed = {} }) {
  currentCtx = ctx;
  const entities = await loadEntities(ctx);
  const params = new URL(location.href).searchParams;
  const year = new Date().getUTCFullYear();
  const manage = ['admin', 'finance_manager'].includes(ctx.viewer?.role);
  const sources = {
    entities: [['', entities.scope === 'group' ? 'Todas as entidades' : 'Todas as minhas entidades'], ...entities.rows.map((x) => [x.id, entityName(entities, x.id)])],
    providers: [['', 'Todos'], ...(ctx.data.providers || []).map((x) => [x.id, x.name])],
    // Contrato sem título é nomeado pelo que a pessoa reconhece (instituição,
    // produto, vencimento), nunca pelo identificador interno.
    contracts: [['', 'Todos'], ...(ctx.data.contracts || []).map((x) => [x.id, contractName(x)])]
  };
  const controls = {}, initial = {};
  const filterField = ([key, label, kind]) => {
    const control = kind === 'date' ? el('input', { type: 'date' }) : /^(start|end)\b/.test(kind) ? el('input', { type: 'date', value: `${year + Number(kind.split(':')[1] ?? 0)}-${kind.startsWith('start') ? '01-01' : '12-31'}` })
      : el('select', {}, (sources[kind] || [['', 'Todos']]).map(([value, text]) => el('option', { value, text })));
    initial[key] = control.value;
    // Filtro vindo de link (ex.: contract_id) nunca se perde em silêncio: sem a
    // opção na lista carregada, entra uma opção neutra com o mesmo valor.
    if (params.get(key) && control.tagName === 'SELECT' && ![...control.options].some((o) => o.value === params.get(key))) {
      const stand = new Option(key === 'contract_id' ? 'Contrato do link' : 'Selecionado pelo link', params.get(key)); stand.dataset.stand = ''; control.add(stand);
    }
    if (params.get(key)) control.value = params.get(key);
    control.addEventListener('change', () => {
      // Enquanto a pessoa digita o ano, o campo de data já avisa com 0002, 0020…: só vale o ano inteiro.
      if (control.type !== 'date' || !control.value || /^(19|20|21)/.test(control.value)) apply();
    });
    controls[key] = control;
    return field({ label, control });
  };
  // Os filtros do dia a dia numa linha; os de recorte fino ficam em "Mais filtros", já aberto quando o link traz um deles.
  const main = filters.filter((entry) => entry[3] !== 'more').map(filterField);
  const fine = filters.filter((entry) => entry[3] === 'more');
  const more = fine.length ? el('details', { class: 'ledger-more', open: fine.some(([key]) => params.get(key)) }, [el('summary', {}, [textSpan('Mais filtros'), icon('chevronDown', { size: 14 })]), el('div', { class: 'ledger-more-fields' }, fine.map(filterField))]) : null;
  const result = el('div', { class: 'stack' }, loading());
  // Sem botão de aplicar, quem usa leitor de tela precisa ouvir que a lista mudou.
  const found = el('p', { class: 'sr-only', role: 'status' });
  const origin = originContext(ctx, { contractId: params.get('contrato'), noun: originNoun, controls, filters, entities });
  let cursor = null;
  let busy = false;
  let filled = false;
  let again = false;
  const reload = () => { cursor = null; return load(); };
  // Vale ao escolher, como nas outras telas, e fica no endereço: recarregar ou mandar o link mantém o recorte.
  const clear = button('Limpar filtros', { size: 'sm', variant: 'ghost', onClick: () => { for (const [key, control] of Object.entries(controls)) control.value = initial[key]; apply(); } });
  const changed = () => Object.keys(controls).filter((key) => controls[key].value !== initial[key]);
  function apply() {
    clear.hidden = !changed().length;
    paintScope();
    if (!embedded) {
      const url = new URL(location.href);
      for (const [key, control] of Object.entries(controls)) if (control.value && control.value !== initial[key]) url.searchParams.set(key, control.value); else url.searchParams.delete(key);
      for (const key of ['id', 'item']) url.searchParams.delete(key);
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    reload();
  }
  // De que empresa é a lista. A empresa em foco vem de outra tela e aqui não filtra sozinha: muitos registros ficam no
  // nível do grupo e a lista pareceria vazia. A linha diz o que está à vista e deixa trocar num toque.
  const scopeLine = el('div', { class: 'ledger-scope' });
  function paintScope() {
    const control = controls.legal_entity_id, chosen = control?.value || fixed.legal_entity_id || '';
    const focus = !chosen && control && entities.byId.has(selectedEntity()) ? selectedEntity() : null;
    const pick = (text, id) => el('button', { type: 'button', class: 'link-button', text, onclick: () => { control.value = id; apply(); control.closest('details')?.setAttribute('open', ''); control.focus(); } });
    const text = chosen ? outsideEntityText(entities, chosen) : focus ? 'Esta lista mostra todas as entidades.' : null;
    scopeLine.hidden = !text;
    scopeLine.replaceChildren(...(text ? [el('p', { class: 'focus-note', 'data-testid': 'ledger-scope' }, [textSpan(text),
      focus ? pick(`Ver só ${entityName(entities, focus)}`, focus) : control ? pick('Ver todas as entidades', '') : null].filter(Boolean))] : []));
  }
  // Filtro sem registro não é ausência de registro: a frase de "nada registrado" só vale sem filtro nenhum.
  const nothing = (empty) => (!changed().length && !Object.keys(fixed).length ? emptyState(empty) : emptyState({ title: 'Nenhum registro com estes filtros', iconName: 'search', text: 'Pode haver registros fora deles.',
    action: changed().length ? button('Limpar filtros', { size: 'sm', onClick: () => clear.click() }) : null }));
  // Aberto a partir de um contrato (?contrato= / filtro): o formulário já vem
  // com esse contrato selecionado, se ele estiver entre as opções permitidas.
  const known = new Map((ctx.data.contracts || []).map((row) => [row.id, contractName(row)]));
  const chooseContract = (fields) => withContractField(fields, { contracts: ctx.data.contracts, entities, wanted: params.get('contrato') || controls.contract_id?.value || '' });
  // Registro de prazo longo não some da lista logo depois de gravado: o intervalo se alarga até ele; se passar do máximo, fica só o dele.
  const include = ({ start, end }) => {
    if (!controls.start || !controls.end || (controls.start.value <= start && controls.end.value >= end)) return;
    const wide = [controls.start.value, start].sort()[0], late = [controls.end.value, end].sort()[1];
    const fits = wide && Date.parse(late) - Date.parse(wide) <= 366 * 5 * 86400000;
    controls.start.value = fits ? wide : start; controls.end.value = fits ? late : end;
    apply();
  };
  const open = async (form, done = reload) => {
    const targets = form.targets ? (await import('./performance-targets.js')).targetFields(form.targets) : null;
    return formDrawer(form.title, form.intro && spokenDates(form.intro), [...chooseContract(form.fields), targets?.node].filter(Boolean), async (values) => {
      const saved = await post(ctx, form.post, { organization_id: ctx.organization.id, ...form.fixed, ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)), ...(targets ? { dimensions: targets.read() } : {}) });
      if (saved?.period) include(saved.period);
      await done();
    }, undefined, { onUncertain: reload });
  };
  const whose = (id) => { const member = (ctx.members || []).find((row) => row.user_id === id); return member ? `Com ${member.display_name || 'membro da equipe'}${id === ctx.viewer?.id ? ' (você)' : ''}` : 'Responsável indisponível'; };
  let forms = [];
  const actions = el('div', { class: 'actions' });
  // Dentro de outra tela o cabeçalho é dela; as ações acompanham os filtros.
  if (!embedded) ctx.header({ title, subtitle, actions: [actions] });
  async function load() {
    // Pedido feito durante outra carga não se perde: ao terminar, a lista é relida com os filtros que estão na tela.
    if (busy) { again = true; return; }
    busy = true;
    const first = !filled;
    // A lista anterior fica à vista enquanto a nova chega: a tela não pula a cada escolha.
    if (first) result.replaceChildren(loading()); else result.setAttribute('aria-busy', 'true');
    try {
      // `fixed`: recorte escolhido na tela que contém a lista (ex.: a instituição em Custos), sem um segundo campo igual aqui.
      const q = new URLSearchParams({ organization_id: ctx.organization.id, ...fixed });
      for (const [k, control] of Object.entries(controls)) if (control.value) q.set(k, control.value);
      if (cursor) q.set('after', cursor);
      const data = await ctx.api(`${resource}?${q}`);
      if (!filled) {
        filled = true;
        for (const [k, list] of Object.entries(data.options || {})) if (controls[k]) {
          const wanted = controls[k].value;
          controls[k].querySelector('[data-stand]')?.remove();
          for (const [v, t] of list) controls[k].add(new Option(t, v));
          // Valor do link que o servidor não reconhece continua à vista como escolha, sem virar "Todos" em silêncio.
          if (wanted && ![...controls[k].options].some((o) => o.value === wanted)) controls[k].add(new Option('Selecionado pelo link', wanted));
          controls[k].value = wanted;
        }
        forms = manage ? data.forms || [] : [];
        // A ação principal vem primeiro: no celular os botões seguem numa faixa e só os primeiros ficam à vista.
        actions.replaceChildren(...[...forms].sort((x, y) => Number(Boolean(y.primary)) - Number(Boolean(x.primary))).map((form) => button(form.label, { variant: form.primary ? 'primary' : 'secondary', onClick: () => { open(form).catch(toastError); } })), ...(extraActions ? extraActions() : []));
        actions.hidden = !actions.childElementCount;
      }
      const numeric = new Set(data.numeric || []), quiet = new Set(data.quiet || []);
      const cell = (row, text, index) => {
        // Dia, mês e ano ficam juntos na linha: a coluna quebra entre as datas, não dentro delas.
        const value = String(humanizeText(ctx, text) ?? '').replace(/\d{2} de \p{L}{3}(?: de \d{4})?/gu, (date) => date.replaceAll(' ', '\u00a0'));
        const tone = row.tones?.[index];
        // De qual contrato é a linha: o servidor manda o vínculo e a tela usa o nome que a pessoa conhece.
        const contract = index === 0 && row.contract_id ? known.get(row.contract_id) : null;
        const sub = index === 0 ? [row.note, contract && contract !== value ? contract : null].filter(Boolean).join(' · ') : '';
        return el('td', { class: [index === 0 && 'cell-primary', numeric.has(index) && 'num', tone === 'late' && 'urgent', String(value || '').length > 48 && 'cell-long'].filter(Boolean).join(' ') || null, 'data-label': index === 0 ? null : data.columns[index] || '' },
          [index === 0 ? el('button', { type: 'button', class: 'row-open', 'aria-haspopup': 'dialog', text: value, onclick: () => detail(row.id) }) : tone && tone !== 'late' ? tag(value, tone) : textSpan(value),
            sub ? el('span', { class: 'row-sub', text: spokenDates(sub) }) : null, index === 0 && row.owner_id ? el('span', { class: 'row-sub', text: whose(row.owner_id) }) : null].filter(Boolean));
      };
      if (!first) found.textContent = data.rows.length ? `${plural(data.rows.length, 'registro', 'registros')}${data.next || cursor ? ' nesta página' : ' neste filtro'}.` : 'Nenhum registro neste filtro.';
      const table = data.rows.length ? el('div', { class: 'table-card' }, el('div', { class: 'table-scroll' }, el('table', { class: 'data-table ledger-table' }, [
        el('thead', {}, el('tr', {}, [...data.columns, 'Ação'].map((text, index) => quiet.has(index) ? null : index === data.columns.length ? el('th', { scope: 'col' }, el('span', { class: 'sr-only', text })) : el('th', { scope: 'col', class: numeric.has(index) ? 'num' : null, text })))),
        // No celular o cabeçalho some e cada célula vira "rótulo: valor"; sem
        // data-label as linhas eram valores soltos ("Aguardando dados", "Ausentes").
        el('tbody', {}, data.rows.map((row) => el('tr', {}, [...row.cells.map((text, index) => quiet.has(index) ? null : cell(row, text, index)),
          el('td', { class: 'cell-action' }, row.action && manage ? el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href(row.action.href), ...attrsForHref(row.action.href), 'aria-label': `${row.action.label}: ${[row.cells[0], row.note].filter(Boolean).join(', ')}`, text: row.action.label })
            : button(data.detail_label || 'Detalhe', { size: 'sm', onClick: () => detail(row.id) }))])))
      ]))) : nothing(data.empty);
      origin?.update();
      // Item do cartão com ação própria: formulário já preenchido, só para quem pode registrar, ou o registro onde o próximo passo está.
      const itemActions = (item) => [item.form && manage ? button(item.form.label, { size: 'sm', attrs: { 'aria-label': `${item.form.label}: ${item.title}` }, onClick: () => { open(item.form).catch(toastError); } }) : null,
        item.link ? el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href(item.link.href), 'aria-label': `${item.link.label}: ${item.title}` }, textSpan(item.link.label)) : null].filter(Boolean);
      const view = (c) => {
        const actions = manage ? (c.actions || []).map((form) => button(form.label, { size: 'sm', onClick: () => { open(form).catch(toastError); } })) : [];
        return card({ title: c.title, className: 'ledger-card', actions: actions.length ? actions : null, body: [
          c.metrics?.length ? metricStrip(c.metrics) : null, c.items?.length ? itemList(c.items, itemActions) : null,
          c.more ? el('details', { class: 'ledger-rest' }, [el('summary', {}, [textSpan(c.more.label), icon('chevronDown', { size: 14 })]), itemList(c.more.items)]) : null,
          ...lines(c.lines, c.metrics || c.items ? 'muted small' : null), ...lines(c.note ? [c.note] : [], 'muted small'), c.href ? el('a', { href: c.href, text: c.link }) : null] });
      };
      const pages = [data.next && button('Próxima página', { onClick: () => { cursor = data.next; load(); } }), cursor && button('Primeira página', { onClick: reload })].filter(Boolean);
      result.replaceChildren(...data.cards.filter((c) => !c.after).map(view), table, ...(pages.length ? [el('div', { class: 'actions' }, pages)] : []), ...data.cards.filter((c) => c.after).map(view));
    } catch (error) { result.replaceChildren(errorState({ error, onRetry: load })); }
    finally { busy = false; result.removeAttribute('aria-busy'); }
    if (again) { again = false; await load(); }
  }
  async function detail(id) {
    const body = el('div', { class: 'stack' }), foot = el('div', { class: 'actions' });
    let dialog = null;
    const fill = async () => {
      const d = await ctx.api(`${resource}/detail?${new URLSearchParams({ id, organization_id: ctx.organization.id })}`);
      const all = manage ? d.actions || [] : [];
      const press = (form, text = form.label) => button(text, { size: 'sm', variant: form.primary ? 'primary' : 'secondary', attrs: text === form.label ? {} : { 'aria-label': form.label }, onClick: () => { open(form, done).catch(toastError); } });
      const actionsOf = (item) => item.id ? all.filter((form) => form.item === item.id).map((form) => press(form, form.short || form.label)) : [];
      const own = new Set((d.sections || []).flatMap((s) => s.items).map((item) => item?.id).filter(Boolean));
      // Histórico vazio não ocupa a tela; seção vazia que a pessoa procura (exceções, aceite) continua dizendo que está vazia.
      const sections = (d.sections || []).filter((s) => !s.fold || s.items.length);
      const parts = [d.facts?.length ? el('div', { class: 'ledger-facts' }, metricStrip(d.facts)) : null, ...lines(d.lines), ...(d.tables || []).map((t) => detailTable(ctx, t)),
        ...sections.filter((s) => s.lead).map((s) => detailSection(ctx, s, actionsOf)), ...(d.fields || []).map((f) => detailFields(ctx, f)), detailLinks(d.links || []),
        ...sections.filter((s) => !s.lead).map((s) => detailSection(ctx, s, actionsOf))];
      if (d.graph) parts.push(await import('./graph-context.js').then((m) => m.graphContextCard(ctx, d.graph)));
      if (detailExtra) parts.push(await detailExtra(ctx, id, { manage, onDone: () => reload() }));
      body.replaceChildren(...parts.filter(Boolean));
      foot.replaceChildren(...all.filter((form) => !form.item || !own.has(form.item)).map((form) => press(form)));
      if (dialog) dialog.querySelector('.drawer-foot').hidden = !foot.childElementCount;
      return d;
    };
    // Gravado: a lista e este painel são relidos no lugar, com o resultado à vista para o próximo passo.
    const done = async () => {
      await Promise.all([reload(), fill().catch((error) => { dialog.close(); toastError(error); })]);
      // O formulário fecha logo depois desta função; o botão que o abriu foi trocado na releitura.
      setTimeout(() => { const heading = dialog.querySelector('.drawer-title'); heading.tabIndex = -1; heading.focus({ preventScroll: true }); }, 0);
    };
    try {
      const d = await fill();
      dialog = drawer({ title: humanizeText(ctx, d.title), body, footer: foot });
      dialog.querySelector('.drawer-foot').hidden = !foot.childElementCount;
    } catch (e) { toastError(e); }
  }
  clear.hidden = !changed().length;
  paintScope();
  const bar = el('div', { class: 'ledger-filters', role: 'group', 'aria-label': scope }, [el('div', { class: 'ledger-fields' }, [...main, clear]), more, found, embedded ? actions : null].filter(Boolean));
  const root = el('div', { class: 'stack portfolio' }, [origin?.node, bar, scopeLine, result].filter(Boolean));
  await load();
  if (params.get('id')) {
    await detail(params.get('id'));
    // Vindo de uma tarefa: o item de que ela trata aparece marcado, sem procurar na lista.
    const item = params.get('item') && [...document.querySelectorAll('dialog[open] .ledger-items>li[data-item]')].find((row) => row.dataset.item.split(':').at(-1) === params.get('item'));
    if (item) { item.classList.add('highlighted'); item.closest('details')?.setAttribute('open', ''); item.scrollIntoView({ block: 'center' }); }
  }
  return root;
}
