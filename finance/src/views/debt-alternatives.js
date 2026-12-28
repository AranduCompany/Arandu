// Alternativas de estrutura na página Cenários (ARA-51): uma operação em reais registrada (CDI, IPCA ou prefixada), a estrutura de hoje e até três
// mudanças informadas pela pessoa (amortizar, prazo, sistema, taxa). O servidor calcula tudo com o mesmo motor; a tela só
// mostra lado a lado, sem ordenar, sem nota e sem indicar instituição. Calcular não grava.
import { cutoffToday, el, icon, formatDate, moneyIn, plural, textSpan, todayIso } from '../core.js';
import { button, emptyState, errorState, field, linkButton, loading, mutedText, onSubmit } from '../ui.js';
import { basisTag, renderBlock } from './economic-blocks.js';
import { covenantFields } from './structure-covenant.js';
import { clauseDebtField } from './shared/registered-debt.js';
import { memoryCallout, tabMemory } from './tab-memory.js';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { STRUCTURE_SYSTEMS, alternativeName, alternativeRequestHref, alternativeRows, alternativesBlocks, alternativesBoundary, alternativesFromForm, changeTexts, formFromAlternatives, indexText, rateText, signedBrl,
  systemText } from '../../../lib/finance/debt-alternatives-copy.mjs';
import { covenantBlocks } from '../../../lib/finance/structure-covenant.mjs';
import { FIXED_BASIS_OPTIONS } from '../../../lib/finance/fixed-rate-interest.mjs';
import { operationActionHref } from '../../../lib/finance/intent-actions.mjs';

const MAX = 3;
/** Algum campo escrito? O resto do rascunho (operação, índice) sozinho não vale guardar. */
const written = ({ values: { rows, ...others }, covenant }) => Boolean(covenant) || [...rows, others].some((row) => Object.values(row).some((value) => value !== ''));
const months = (n) => plural(n, 'mês', 'meses');
const callout = (tone, text) => el('p', { class: `callout callout-${tone} compact` }, [icon('info', { size: 14 }), textSpan(text)]);
const STATUS = {
  balance_behind: 'O saldo registrado é anterior à última parcela vencida. Com um saldo mais novo, dá para comparar estruturas.',
  schedule_missing: 'O contrato registrado não traz um cronograma mensal completo. Declare prazo, sistema e início desta operação na aba Juros (CDI) e volte aqui: a declaração vale para as duas abas.',
  schedule_short: 'As parcelas registradas não cobrem o saldo desta operação na data de corte. Registre ou confira o cronograma para comparar estruturas.',
  rate_missing: 'A taxa desta operação prefixada não está registrada. Complete a operação para comparar estruturas.',
  not_started: 'Esta operação ainda não começou na data de corte. Escolha uma data em que ela já esteja em andamento.',
  incomplete: 'Faltam termos do contrato ou um saldo válido para calcular esta operação. Complete o registro para comparar estruturas.'
};
const RATE_FIELD = { fixed: ['Taxa prefixada (% a.a.)', 'Ex.: 14,5'], spread: ['Spread sobre o CDI (% a.a.)', 'Ex.: 1,8'], percentage: ['Percentual do CDI (%)', 'Ex.: 108'], real: ['Spread sobre o IPCA (% a.a.)', 'Ex.: 6,5'] };
// O que muda no formulário com o índice da operação. Trocar de índice não é calculado, então não é oferecido.
const INDEX = {
  cdi: { rates: [['spread', 'Mudar o spread'], ['percentage', 'Mudar o percentual do CDI'], ['fixed', 'Trocar por prefixada']], level: 'cdi_pct', summary: 'CDI e valor presente (opcional)', label: 'CDI até o fim (% a.a.)', example: 'Ex.: 12,5', hint: 'Vazio usa o CDI observado na data de corte.' },
  ipca: { rates: [['real', 'Mudar o spread'], ['fixed', 'Trocar por prefixada']], level: 'ipca_pct', summary: 'IPCA e valor presente (opcional)', label: 'IPCA até o fim (% em 12 meses)', example: 'Ex.: 4,5', hint: 'Vazio usa o acumulado dos últimos 12 meses publicados.' },
  // Sem índice; a contagem de dias não tem campo no contrato e é declarada aqui.
  pre: { rates: [['fixed', 'Mudar a taxa']], level: null, summary: 'Valor presente (opcional)' }
};
// O que falta no registro e onde se resolve.
const FIX = { balance_behind: ['Registrar saldo', 'registrar-saldo'], schedule_short: ['Registrar cronograma', 'registrar-cronograma'], rate_missing: ['Completar a operação', 'completar-operacao'] };

/**
 * @param {object} ctx
 * @param {{ scope: ()=>object, entityLabel: (id:string)=>string, canWrite: ()=>boolean, saveRow: Function, declareSchedule: ()=>void, toCash: (study:object)=>void }} options
 */
export function debtAlternativesPanel(ctx, { scope, entityLabel, canWrite, saveRow, declareSchedule, toCash }) {
  const select = el('select', { class: 'input', name: 'alternatives_operation' });
  const facts = el('div', { class: 'stack' });
  const formSlot = el('div');
  const listSlot = el('div', { class: 'stack' });
  const out = el('div', { class: 'stack', 'aria-live': 'polite', 'data-testid': 'alternatives-result' });
  let list = null, listKey = null, reading = 0, turn = 0, wanted = null, fromLink = null, absent = null, preferred = null, form = null, formIndex = null, note = null;
  const covenant = covenantFields((field) => clauseDebtField(ctx, { ...field, on: cutoffToday() }));
  // De que empresa é o formulário. As condições e o EBITDA de uma não valem para outra: cada uma tem o seu rascunho nesta aba.
  let owner = null;
  const memory = tabMemory('arandu-alternativas', () => `${ctx.viewer?.id}:${ctx.organization.id}:${owner}`, written);
  const keep = () => { if (owner && form) memory.keep({ facility_id: select.value, index: formIndex, values: form.read(), covenant: covenant.draft() }); };

  const query = (s) => new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: s.entity, as_of: s.asOf });
  const chosen = () => list?.operations.find((row) => row.facility_id === select.value) ?? null;
  /** Cronograma declarado na aba Juros vale aqui: o servidor recebe as mesmas premissas. */
  const ready = (row) => row.status === 'available' || ['schedule_missing', 'balance_behind'].includes(row.status) && Boolean(scope().declared?.premises?.[row.facility_id]);

  function alternative(index, values, { rates, level }) {
    const key = (name) => `alternatives.${index}.${name}`;
    const text = (name, extra = {}) => el('input', { class: 'input', name: key(name), type: 'text', autocomplete: 'off', value: values[name] ?? '', ...extra });
    const options = (name, items, first) => { const node = el('select', { class: 'input', name: key(name) }, [el('option', { value: '', text: first }), ...items.map(([value, label]) => el('option', { value, text: label }))]); node.value = values[name] ?? ''; return node; };
    const controls = {
      label: text('label', { maxlength: '40', placeholder: `Alternativa ${index + 1}` }), prepayment_brl: text('prepayment_brl', { inputmode: 'decimal' }), term_months: text('term_months', { inputmode: 'numeric' }),
      system: options('system', STRUCTURE_SYSTEMS, 'Manter como está'), rate_kind: options('rate_kind', rates, 'Manter como está'),
      rate_value: text('rate_value', { inputmode: 'decimal' }), cost_brl: text('cost_brl', { inputmode: 'decimal' })
    };
    const rateField = field({ label: 'Nova taxa', control: controls.rate_value });
    const syncRate = () => {
      const copy = RATE_FIELD[controls.rate_kind.value];
      rateField.hidden = !copy;
      if (!copy) { controls.rate_value.value = ''; return; }
      rateField.querySelector('.field-label').textContent = copy[0];
      controls.rate_value.placeholder = copy[1];
    };
    controls.rate_kind.addEventListener('change', () => { controls.rate_value.value = ''; syncRate(); });
    const read = () => Object.fromEntries(Object.entries(controls).map(([name, control]) => [name, control.value]));
    // O nome sugerido acompanha o que muda; o que a pessoa escreveu não é trocado.
    const syncName = () => { controls.label.placeholder = alternativeName(read(), index, !level); };
    const node = el('fieldset', { class: 'alt-card' }, [
      el('legend', { text: `Alternativa ${index + 1}` }),
      field({ label: 'Amortizar agora (R$)', control: controls.prepayment_brl, hint: 'Até o saldo devedor. O saldo inteiro quita a operação.' }),
      field({ label: 'Prazo a partir de hoje (meses)', control: controls.term_months, hint: 'Vazio mantém o prazo atual.' }),
      field({ label: 'Sistema de amortização', control: controls.system }),
      field({ label: 'Taxa', control: controls.rate_kind }), rateField,
      field({ label: 'Custo da mudança (R$)', control: controls.cost_brl, required: true, hint: 'Multa, tarifa, imposto. Se não houver, escreva 0.' }),
      field({ label: 'Nome', control: controls.label, hint: 'Opcional. Aparece no quadro e no cenário guardado.' })
    ]);
    node.addEventListener('input', syncName);
    node.addEventListener('change', syncName);
    syncRate(); syncName();
    return { node, read, focus: () => controls.prepayment_brl.focus() };
  }

  function buildForm(index, values = {}) {
    const cards = [], own = INDEX[index];
    const grid = el('div', { class: 'alt-grid' });
    const add = button('Adicionar alternativa', { variant: 'ghost', size: 'sm', iconName: 'plus', onClick: () => { append(); cards.at(-1).focus(); } });
    function append(row) {
      cards.push(alternative(cards.length, row ?? {}, own));
      grid.append(cards.at(-1).node);
      add.hidden = cards.length >= MAX;
    }
    for (const row of values.rows?.length ? values.rows.slice(0, MAX) : [{}]) append(row);
    const basis = own.level ? null : el('select', { class: 'input', name: 'alternatives_basis' }, [['', 'Escolha como o contrato conta'], ...FIXED_BASIS_OPTIONS].map(([value, label]) => el('option', { value, text: label })));
    if (basis) basis.value = values.fixed_rate_basis ?? '';
    const level = own.level && el('input', { class: 'input', name: `alternatives_${index}`, type: 'text', inputmode: 'decimal', autocomplete: 'off', value: values[own.level] ?? '', placeholder: own.example });
    const discount = el('input', { class: 'input', name: 'alternatives_discount', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: values.discount_rate_pct_year ?? '', placeholder: 'Ex.: 13' });
    const message = el('ul', { class: 'field-error alt-errors', role: 'alert', hidden: true });
    const node = el('form', { class: 'stack', novalidate: 'novalidate', 'aria-label': 'Alternativas de estrutura' }, [
      basis ? field({ label: 'Como o contrato conta os juros', control: basis, required: true, className: 'alt-operation', hint: 'A taxa e as parcelas vêm do cadastro; a contagem de dias está no contrato.' }) : null,
      grid, add,
      el('details', { class: 'eco-details', ...(values[own.level] || values.discount_rate_pct_year ? { open: '' } : {}) }, [el('summary', { text: own.summary }), el('div', { class: 'impact-form-grid' }, [
        level ? field({ label: own.label, control: level, hint: own.hint }) : null,
        field({ label: 'Taxa de desconto (% a.a.)', control: discount, hint: 'Só para trazer os pagamentos a valor de hoje. É uma escolha sua.' })].filter(Boolean))]),
      covenant.node, message, el('div', { class: 'form-actions' }, [button('Comparar com hoje', { variant: 'primary', type: 'submit', iconName: 'arrowRight' })])
    ].filter(Boolean));
    onSubmit(node, async (event) => {
      event.preventDefault();
      const s = scope(), operation = chosen();
      const built = alternativesFromForm({ rows: cards.map((card) => card.read()), ...(level ? { [own.level]: level.value } : { fixed_rate_basis: basis.value }), discount_rate_pct_year: discount.value, covenant: covenant.read() });
      const errors = [...(s.ok ? [] : s.errors), ...(built.errors ?? [])];
      message.replaceChildren(...errors.map((text) => el('li', { text })));
      message.hidden = !errors.length;
      if (errors.length || !operation) return;
      await calculate({ facility_id: operation.facility_id, ...built.args }, operation, s);
    });
    return { node, submit: () => node.querySelector('button[type=submit]'), read: () => ({ rows: cards.map((card) => card.read()), discount_rate_pct_year: discount.value, ...(basis ? { fixed_rate_basis: basis.value } : {}), ...(level ? { [own.level]: level.value } : {}) }) };
  }
  /** O formulário do índice da operação. Ao trocar de índice, o que vale nos dois continua; a taxa do outro índice sai. */
  function setForm(index, values = null) {
    if (!values && index === formIndex) return;
    const kept = values ?? (form ? form.read() : {}), known = INDEX[index].rates.map(([key]) => key);
    form = buildForm(index, values ?? { ...kept, rows: (kept.rows ?? []).map((row) => (row.rate_kind && !known.includes(row.rate_kind) ? { ...row, rate_kind: '', rate_value: '' } : row)) });
    formIndex = index;
    formSlot.replaceChildren(form.node);
  }

  const fact = (label, value) => el('div', {}, [el('dt', { text: label }), el('dd', { text: value })]);
  function paintOperation() {
    turn += 1;
    out.replaceChildren();
    const row = chosen();
    if (!row) { facts.replaceChildren(); formSlot.hidden = true; return; }
    const { structure } = row;
    facts.replaceChildren(el('dl', { class: 'alt-facts', 'aria-label': `Hoje: ${row.name}` }, [
      fact('Saldo devedor', row.outstanding === null ? 'Não informado' : `${moneyIn(row.outstanding, row.currency)}${row.balance_as_of ? ` em ${formatDate(row.balance_as_of)}` : ''}`),
      ...(structure ? [fact('Prazo restante', months(structure.term_months)), fact('Sistema', systemText(structure.system).replace(/^./, (c) => c.toUpperCase())), fact('Taxa', rateText(structure.rate))] : []),
      fact('Vencimento', row.maturity_on ? formatDate(row.maturity_on) : 'Não informado')
    ]), ...(ready(row) ? note ? [typeof note === 'string' ? callout('info', note) : note] : [] : [callout('warning', STATUS[row.status]),
      row.status === 'schedule_missing' ? el('div', { class: 'form-actions' }, [button('Declarar o cronograma', { size: 'sm', onClick: declareSchedule })]) : null,
      FIX[row.status] && ctx.can('edit_profile') ? el('div', { class: 'form-actions' }, [linkButton(FIX[row.status][0], ctx.href(operationActionHref(FIX[row.status][1], row.facility_id)), { size: 'sm' })]) : null,
      row.status === 'incomplete' ? el('div', { class: 'form-actions' }, [linkButton('Abrir a operação', ctx.href(`/finance/portfolio.html#facility-${row.facility_id}`), { size: 'sm' })]) : null].filter(Boolean)));
    formSlot.hidden = !ready(row);
    setForm(row.indexer);
  }

  async function calculate(args, operation, s) {
    const mine = ++turn;
    out.replaceChildren(loading('Calculando cada estrutura mês a mês…'));
    try {
      const result = await ctx.send(`economic-scenarios/alternatives?${query(s)}`, { args, declared: s.declared });
      if (mine !== turn) return;
      out.replaceChildren(...render(args, operation, s, result));
      out.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      if (mine === turn) out.replaceChildren(errorState({ title: 'Não foi possível comparar', error, onRetry: () => calculate(args, operation, s) }));
    }
  }

  function render(args, operation, s, result) {
    if (result.status !== 'calculated') return [callout('warning', result.reason_text)];
    const { data } = result;
    const [, ...blocks] = alternativesBlocks(data, 'compare_debt_alternatives');
    const chart = blocks.find((block) => block.type === 'chart');
    const requests = canWrite() && ctx.can('create_rfq') ? data.alternatives.filter((row) => Number(row.balance_after_brl) > 0) : [];
    return [
      mutedText(`${entityLabel(s.entity)} · ${data.operation.name} · corte em ${formatDate(result.as_of)} · ${indexText(data)} · nada foi gravado`),
      board(data), ...limitBlocks(data.covenant), chart ? renderBlock(chart) : null, callout('info', alternativesBoundary(data)),
      el('section', { class: 'alt-next' }, [el('h4', { text: 'O que isso faz com o caixa' }),
        mutedText(`Leva ${data.alternatives.length === 1 ? 'esta estrutura' : 'estas estruturas'} para o plano de liquidez, mês a mês, ao lado da dívida de hoje.${args.cdi_pct || args.ipca_pct ? ' O plano usa o índice de hoje para toda a dívida, não o que você informou aqui.' : ''}`),
        el('div', { class: 'form-actions' }, [button('Ver no plano de caixa', { variant: 'secondary', iconName: 'arrowRight', onClick: () => toCash({ facility_id: args.facility_id, operation: data.operation.name, alternatives: args.alternatives, ...(args.fixed_rate_basis ? { fixed_rate_basis: args.fixed_rate_basis } : {}) }) })])]),
      canWrite() ? saveRow('alternatives', [{ tool: 'compare_debt_alternatives', args }], s, { prefix: data.operation.name }) : null,
      requests.length ? el('section', { class: 'alt-next' }, [el('h4', { text: 'Pedir condições reais' }),
        mutedText('Abre uma solicitação de crédito com o saldo e o prazo da alternativa. A taxa que você testou não vai: quem oferta não deve vê-la.'),
        el('div', { class: 'form-actions' }, requests.map((row) => linkButton(requests.length === 1 ? 'Preparar solicitação' : `Solicitar: ${row.label}`, alternativeRequestHref(data.operation, row), { variant: 'secondary', iconName: 'file' })))]) : null
    ].filter(Boolean);
  }

  /** O covenant ao lado do quadro; sem conta, o motivo no lugar dela. */
  const limitBlocks = (limit) => (!limit ? [] : limit.ok ? covenantBlocks(limit, 'compare_debt_alternatives').map(renderBlock) : [callout('warning', `${limit.title}: ${limit.text}`)]);

  const on = (iso) => (iso ? formatDate(iso) : null);
  function cell(row, i) {
    if (row.id === 'last') return row.dates[i] ? [el('span', { class: 'alt-value', text: on(row.dates[i]) }), el('small', { text: plural(row.counts[i], 'pagamento', 'pagamentos') })] : [textSpan('Sem pagamentos')];
    const { value, delta } = row.cells[i];
    if (value === null) return [textSpan('Sem pagamentos')];
    const when = row.id === 'first' ? on(row.dates[i]) : null;
    return [el('span', { class: 'alt-value', text: brl(value) }), when ? el('small', { text: `em ${when}` }) : null,
      i && delta !== null && row.id !== 'upfront' ? el('small', { class: 'alt-delta', text: signedBrl(delta) }) : null].filter(Boolean);
  }

  function board(data) {
    const heads = [{ label: 'Hoje', texts: [`${months(data.current.term_months)}, ${systemText(data.current.system)}`, rateText(data.current.rate)] }, ...data.alternatives.map((row) => ({ label: row.label, texts: changeTexts(row) }))];
    return el('section', { class: 'eco-block' }, [
      el('header', { class: 'eco-block-head' }, [el('h3', { text: 'Hoje e alternativas' }), basisTag('simulated')]),
      el('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': 'Quadro de alternativas' }, el('table', { class: 'data-table compact alt-table', 'aria-label': `${data.operation.name}: hoje e alternativas` }, [
        el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Efeito' }), ...heads.map((head) => el('th', { scope: 'col', class: 'num' }, [textSpan(head.label), ...head.texts.map((text) => el('small', { text }))]))])),
        el('tbody', {}, alternativeRows(data).map((row) => el('tr', {}, [
          el('td', { class: 'cell-primary' }, [el('strong', { text: row.label }), el('small', { class: 'muted', text: row.nature })]),
          ...heads.map((head, i) => el('td', { class: 'num', 'data-label': head.label }, el('div', { class: 'alt-cell' }, cell(row, i))))
        ])))
      ])),
      mutedText('Diferenças contra a estrutura de hoje. As linhas se sobrepõem e não se somam.')
    ]);
  }

  function startOver() {
    memory.forget(); covenant.fill(null); covenant.load(list.covenants, { past: scope().asOf < todayIso(), units: list.unit_covenants > 0 });
    note = null; setForm(chosen().indexer, {}); paintOperation();
  }
  /** Outra empresa: o formulário começa com o rascunho dela, ou vazio. `asked`: a operação que outra tela mandou abrir; as condições
   * vão com ela, como ao trocar a operação na tela, e o aviso diz para qual foram escritas. */
  function changeOwner(entity, operations, asked) {
    if (owner === entity) return null;
    const first = owner === null;
    owner = entity;
    const draft = memory.read(), usable = draft && INDEX[draft.index] ? draft : null;
    covenant.fill(usable?.covenant ?? null);
    if (usable) setForm(usable.index, usable.values);
    else if (!first && operations.length) setForm(formIndex ?? 'cdi', {});
    const row = usable && operations.find((item) => item.facility_id === usable.facility_id);
    const from = !usable || row && (!asked || asked === row.facility_id) ? '' : row ? ` Foram escritas para “${row.name}”.` : ' A operação para a qual foram escritas não está mais nesta lista.';
    note = usable ? memoryCallout({ testid: 'alternatives-memory', text: `Condições que você deixou aqui, nesta aba do navegador.${from}` }, startOver) : null;
    return row?.facility_id ?? null;
  }

  /** Primeira operação do índice pedido, se a escolhida for de outro. A lista já vem com as calculáveis na frente. */
  function pickPreferred() {
    const row = preferred && chosen()?.indexer !== preferred ? list.operations.find((item) => item.indexer === preferred) : null;
    preferred = null;
    if (row) { select.value = row.facility_id; note = null; }
    return Boolean(row);
  }
  /** Relê as operações da entidade na data de corte. */
  async function refresh() {
    const s = scope();
    if (!s.entity || !s.asOf) return;
    const key = `${s.entity}|${s.asOf}`;
    if (key === listKey) { paintIfNeeded(); return; }
    listKey = key;
    const mine = ++reading;
    turn += 1; list = null; out.replaceChildren();
    listSlot.replaceChildren(loading('Lendo as operações da entidade…'));
    try {
      const answer = await ctx.api(`economic-scenarios/operations?${query(s)}`);
      if (mine !== reading) return;
      list = answer;
      const resumed = changeOwner(s.entity, answer.operations, wanted);
      covenant.load(answer.covenants, { past: s.asOf < todayIso(), units: answer.unit_covenants > 0 });
      if (!answer.operations.length) {
        listSlot.replaceChildren(emptyState({ title: 'Nenhuma operação em CDI, IPCA ou prefixada nesta entidade', iconName: 'layers', compact: true,
          text: answer.other_indexers ? `${answer.other_indexers === 1 ? 'A única operação ativa usa' : `As ${answer.other_indexers} operações ativas usam`} outro indexador ou outra moeda. Para comparar condições que você informar, use “Condições de crédito” em Vários fatores.`
            : 'Quando houver uma operação ativa em reais registrada, em CDI, IPCA ou prefixada, ela aparece aqui.' }));
        return;
      }
      const picked = [wanted, resumed, select.value].find((id) => answer.operations.some((row) => row.facility_id === id));
      select.replaceChildren(...answer.operations.map((row) => el('option', { value: row.facility_id, text: `${row.name}${row.outstanding && row.currency === 'BRL' ? `, ${brl(row.outstanding)}` : ''}` })));
      if (picked) select.value = picked;
      // Link para uma operação que não dá para comparar aqui: a tela diz isso em vez de mostrar outra no lugar dela sem aviso.
      absent = fromLink && fromLink === wanted && select.value !== wanted ? callout('warning', `A operação do link não está entre as que dá para comparar aqui. Ela pode estar encerrada, em outra moeda, em outro indexador ou em outra empresa. A escolhida abaixo é “${chosen().name}”.`) : null;
      wanted = null; fromLink = null; pickPreferred();
      listSlot.replaceChildren(...[absent, field({ label: 'Operação', control: select, className: 'alt-operation' }),
        answer.other_indexers ? mutedText(`${plural(answer.other_indexers, 'operação ativa usa', 'operações ativas usam')} outro indexador ou outra moeda e não ${answer.other_indexers === 1 ? 'entra' : 'entram'} aqui.`) : null, facts, formSlot].filter(Boolean));
      paintOperation();
    } catch (error) {
      if (mine === reading) { listKey = null; listSlot.replaceChildren(errorState({ title: 'Não foi possível ler as operações', error, onRetry: refresh })); }
    }
  }
  // Premissa declarada em outra aba muda o que dá para calcular aqui.
  function paintIfNeeded() { if (list && chosen() && formSlot.hidden === ready(chosen())) paintOperation(); }

  select.addEventListener('change', () => { note = null; absent?.remove(); paintOperation(); keep(); });
  for (const type of ['input', 'change']) formSlot.addEventListener(type, keep);
  return {
    refresh,
    /** Link de outra tela: já abre na operação pedida, se ela for da entidade. */
    open(facilityId) { wanted = fromLink = facilityId; listKey = null; return refresh(); },
    /** Resultado de outra aba que fala de um índice: abre em uma operação dele. */
    prefer(indexer) { preferred = indexer; if (list?.operations.length && pickPreferred()) paintOperation(); },
    /** Estruturas que estão no plano de caixa, de volta ao formulário para mudar. */
    edit(args) { return this.reopen({ form: { values: formFromAlternatives(args) } }, 'Estruturas que estão no plano de caixa. Mude o que quiser, compare e leve de volta.'); },
    /** Cenário guardado de volta ao formulário, com as mesmas hipóteses. */
    async reopen(saved, message = `Hipóteses de “${saved.title}”, calculadas com corte em ${formatDate(saved.as_of)}. Compare para usar os registros da data de corte acima.`) {
      const values = saved.form.values;
      // Só a operação diz o índice; antes de lê-la, valem os campos que o cenário guardado usa.
      setForm(values.fixed_rate_basis ? 'pre' : values.ipca_pct || values.rows?.some((row) => row.rate_kind === 'real') ? 'ipca' : 'cdi', values);
      note = message;
      // O que veio do cenário guardado ou do plano de caixa vale para a empresa em foco: a releitura não o troca pelo rascunho.
      const same = owner === scope().entity;
      owner = scope().entity;
      // Estruturas que voltam do plano de caixa não trazem covenant: vale o que está preenchido nesta empresa.
      if (saved.id) covenant.fill(values.covenant); else if (!same) covenant.fill(memory.read()?.covenant ?? null);
      wanted = values.facility_id; listKey = null;
      await refresh();
      if (list && select.value !== values.facility_id) facts.prepend(callout('warning', 'A operação deste cenário não está mais entre as operações que dá para comparar. As hipóteses ficaram no formulário.'));
      form.submit()?.focus();
    },
    node: el('div', { class: 'stack scenario-pane' }, [mutedText('Amortizar, mudar o prazo, o sistema ou a taxa de uma operação em reais, contra a estrutura de hoje. O saldo e o cronograma vêm do registro; as condições são suas.'), listSlot, out])
  };
}
