// Planejamento de liquidez na página Cenários (ARA-51): o que a dívida leva do caixa em cada mês e, com o caixa e as entradas que
// a pessoa declarar, o saldo mês a mês. Recebimentos e gastos de um mês entram à parte. O servidor calcula tudo com o motor de
// liquidez; a tela só desenha. Calcular não grava e um saldo negativo não prova necessidade de captação.
import { el, icon, formatDate, plural, textSpan } from '../core.js';
import { button, card, errorState, field, iconButton, linkButton, loading, mutedText, tag } from '../ui.js';
import { basisTag, renderBlock } from './economic-blocks.js';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { FIXED_BASIS_OPTIONS, fixedOperationsText } from '../../../lib/finance/fixed-rate-interest.mjs';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';
import { pluralText } from '../../../lib/finance/display-text.mjs';
import { fundingCard, fundingStudy } from './liquidity-funding.js';
import { lossCard, lossStudy } from './liquidity-loss.js';
import { structureCard, structureStudy } from './liquidity-structure.js';
import { eventRows, lossFrom, missingTasks, planArgs, planMonths, studyFrom } from '../../../lib/finance/liquidity-plan.mjs';
import { structureFrom } from '../../../lib/finance/structure-cash.mjs';
import { scenarioRefusalText } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { dueRows, equalMonthsText, tightMonthLabel } from '../../../lib/finance/liquidity-month-dues.mjs';
import { LIQUIDITY_EVENTS_MAX } from '../../../lib/finance/liquidity-position.mjs';
import { marginText } from '../../../lib/finance/liquidity-stress.mjs';
import { notStartedText, startsText } from '../../../lib/finance/operation-start.mjs';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { ownGaps } from '../../../lib/finance/group-level-debt.mjs';
import { outsideGapNote } from './shared/group-level.js';
import { memoryNote, planMemory } from './liquidity-memory.js';

const HORIZONS = [['6', '6 meses'], ['12', '12 meses'], ['24', '24 meses'], ['36', '36 meses']];
const callout = (tone, text) => el('p', { class: `callout callout-${tone} compact` }, [icon(tone === 'warning' ? 'alert' : 'info', { size: 14 }), textSpan(text)]);
const names = (list, shown = 3) => (list.length > shown ? `${list.slice(0, shown).join(', ')} e mais ${list.length - shown}` : list.join(', '));

/**
 * @param {object} ctx
 * @param {{ scope: ()=>object, entityLabel: (id:string)=>string, canWrite: ()=>boolean, saveRow: Function, openAlternatives: (target?:{operation?:string,study?:object})=>void }} options
 */
export function liquidityPlanPanel(ctx, { scope, entityLabel, canWrite, saveRow, openAlternatives }) {
  const out = el('div', { class: 'stack liq-out', 'aria-live': 'polite', 'data-testid': 'liquidity-result' });
  const formSlot = el('div', { class: 'liq-side' });
  let entity = null, asOf = null, turn = 0, controls = {}, events = null, study = null, loss = null, shape = null, horizon = '12', noInterest = [], fixedRate = null, askBasis = false;

  const query = (s) => new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: s.entity, as_of: s.asOf });
  const text = (name, extra = {}) => (controls[name] = el('input', { class: 'input', name, type: 'text', autocomplete: 'off', ...extra }));
  const amount = (name) => text(name, { inputmode: 'decimal', placeholder: 'Ex.: 400.000,00' });
  const values = () => ({ horizon_months: horizon, ...Object.fromEntries(Object.entries(controls).map(([name, control]) => [name, control.value])) });

  const memory = planMemory(() => `${ctx.viewer?.id}:${ctx.organization.id}:${entity}`);
  const keep = () => { if (entity && controls.cash_brl) memory.keep({ as_of: asOf, values: values(), rows: events.read(), wanted: study.read(), lost: loss.read(), structure: shape.read() }); };
  /** Formulário com o que a pessoa já tinha digitado para esta empresa nesta aba. `instead` troca o que está em estudo (vindo de outra tela). */
  function paintKept(instead = {}) {
    const kept = memory.read(asOf);
    if (!kept) { paintForm({}, instead); return; }
    const { values: typed, rows, wanted, lost, structure } = kept;
    paintForm(typed, { rows, wanted, lost, structure, ...instead });
    formSlot.prepend(memoryNote(kept, () => { memory.forget(); horizon = '12'; noInterest = []; fixedRate = null; out.replaceChildren(); paintForm(); calculate(); controls.cash_brl.focus(); }));
  }

  function eventsEditor(rows = []) {
    const list = el('ul', { class: 'liq-events', role: 'list' });
    const items = [];
    const add = button('Adicionar', { size: 'sm', variant: 'ghost', iconName: 'plus', attrs: { 'aria-label': 'Adicionar recebimento ou gasto' }, onClick: () => { append(); items.at(-1).label.focus(); } });
    const monthOptions = (select) => {
      const kept = select.value;
      select.replaceChildren(el('option', { value: '', text: 'Mês' }), ...planMonths(asOf, Number(horizon)).map((value) => el('option', { value, text: displayPeriod(value) })));
      select.value = kept;
      if (select.selectedIndex < 0) select.value = '';
    };
    const sync = () => { add.hidden = items.length >= LIQUIDITY_EVENTS_MAX; };
    function append(row = {}) {
      const n = items.length + 1;
      const item = {
        label: el('input', { class: 'input', type: 'text', maxlength: '120', autocomplete: 'off', 'aria-label': `Descrição ${n}`, placeholder: 'Ex.: 13º salário', value: row.label ?? '' }),
        direction: el('select', { class: 'input', 'aria-label': `Sentido ${n}` }, [el('option', { value: 'out', text: 'Sai' }), el('option', { value: 'in', text: 'Entra' })]),
        month: el('select', { class: 'input', 'aria-label': `Mês ${n}` }),
        amount: el('input', { class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': `Valor em reais ${n}`, placeholder: 'Valor (R$)', value: row.amount ?? '' })
      };
      monthOptions(item.month);
      item.direction.value = row.direction === 'in' ? 'in' : 'out';
      if (row.month) item.month.value = row.month;
      const node = el('li', { class: 'liq-event' }, [item.label, iconButton('x', 'Remover este item', { onClick: () => {
        items.splice(items.indexOf(item), 1); node.remove(); sync(); keep(); (items.at(-1)?.label ?? add).focus();
      } }), el('div', { class: 'liq-event-row' }, [item.direction, item.month, item.amount])]);
      items.push(item);
      list.append(node);
      sync();
    }
    for (const row of rows) append(row);
    return { node: el('div', { class: 'liq-events-box' }, [list, add]), read: () => items.map((item) => ({ month: item.month.value, label: item.label.value, direction: item.direction.value, amount: item.amount.value })),
      count: () => items.length, months: () => items.forEach((item) => monthOptions(item.month)) };
  }

  const monthEnd = () => { const [y, m] = planMonths(asOf, Number(horizon)).at(-1).split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

  function paintForm(saved = {}, { wanted = studyFrom(saved), lost = lossFrom(saved), structure = structureFrom(saved), rows = eventRows(saved) } = {}) {
    controls = {};
    if (HORIZONS.some(([value]) => value === String(saved.horizon_months ?? ''))) horizon = String(saved.horizon_months);
    events = eventsEditor(rows);
    shape = structureStudy({ structure, openAlternatives, basis: () => controls.fixed_rate_basis.value, onRemove: () => calculate() });
    study = fundingStudy(ctx, { asOf: () => asOf, lastDay: monthEnd, study: wanted, load: () => ctx.api(`economic-scenarios/proposals?${query(scope())}`) });
    loss = lossStudy(ctx, { asOf: () => asOf, horizon: () => Number(horizon), loss: lost, load: () => ctx.api(`counterparties?${new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: scope().entity })}`) });
    const periods = el('div', { class: 'segmented liq-periods', role: 'group', 'aria-label': 'Período' }, HORIZONS.map(([value, label]) => el('button', { type: 'button', class: 'segment', 'aria-pressed': String(value === horizon), text: label, onclick: (event) => {
      horizon = value;
      for (const node of periods.children) node.setAttribute('aria-pressed', String(node === event.currentTarget));
      events.months();
      study.sync();
      loss.sync();
      calculate();
    } })));
    const message = el('ul', { class: 'field-error alt-errors', role: 'alert', hidden: true });
    const fold = (title, open, ...nodes) => el('details', { class: 'liq-fold', ...(open ? { open: '' } : {}) }, [el('summary', { text: title }), el('div', { class: 'liq-fields' }, nodes)]);
    const cash = [
      field({ label: 'Caixa na data de corte (R$)', control: amount('cash_brl') }), field({ label: 'De onde vem', control: text('cash_source', { placeholder: 'Ex.: saldo consolidado dos bancos' }) }),
      field({ label: 'Entrada líquida por mês (R$)', control: amount('inflow_monthly_brl'), hint: 'Recebimentos menos despesas, antes da dívida. Vale a partir do mês seguinte.' }), field({ label: 'De onde vem', control: text('inflow_source', { placeholder: 'Ex.: orçamento aprovado' }) }),
      field({ label: 'Quem conferiu as saídas', control: text('outflow_source', { placeholder: 'Ex.: tesouraria conferiu a lista' }), hint: 'Confirma que não falta nenhuma outra saída no período.' })
    ];
    // Prefixada com taxa, saldo e cronograma no cadastro: falta só saber como o contrato conta os dias, e isso ninguém presume.
    controls.fixed_rate_basis = el('select', { class: 'input', name: 'fixed_rate_basis' }, [['', 'Escolha como o contrato conta'], ...FIXED_BASIS_OPTIONS].map(([value, label]) => el('option', { value, text: label })));
    const fixed = field({ label: 'Juros das prefixadas', control: controls.fixed_rate_basis, className: 'liq-fixed' });
    fixed.append(el('span', { class: 'field-hint', dataset: { role: 'fixed-names' } }));
    // Só aparece quando alguma operação tem cronograma sem juros: antes disso o campo não muda nada.
    const interest = field({ label: 'Outros juros por mês (R$)', control: amount('other_interest_monthly_brl'), className: 'liq-interest' });
    interest.append(el('span', { class: 'field-hint', dataset: { role: 'interest-names' } }));
    const minimum = field({ label: 'Caixa mínimo (R$)', control: amount('minimum_cash_brl'), hint: 'Mostra em que mês o saldo fica abaixo dele.' });
    const shock = field({ label: 'Mudança no CDI (p.p.)', control: text('cdi_shock_pp', { inputmode: 'decimal', placeholder: 'Ex.: 2 ou -1' }), hint: 'Vale para as operações e as propostas em CDI.' });
    const drop = field({ label: 'Queda das entradas (%)', control: text('inflow_drop_pct', { inputmode: 'decimal', placeholder: 'Ex.: 20' }), hint: 'Vale para a entrada por mês, igual em todos os meses.' });
    for (const [name, control] of Object.entries(controls)) if (saved[name] !== undefined) control.value = saved[name];
    // O mesmo rótulo para duas fontes: quem usa leitor de tela ouve de qual valor se trata.
    controls.cash_source.setAttribute('aria-label', 'De onde vem o caixa');
    controls.inflow_source.setAttribute('aria-label', 'De onde vem a entrada por mês');
    // As propostas só são lidas quando a pessoa abre este grupo.
    const offers = fold('Propostas recebidas', study.count() > 0, study.node);
    offers.addEventListener('toggle', () => { if (offers.open) study.open(); });
    if (offers.open) study.open();
    const losses = fold('Perda de uma instituição', loss.count() > 0, loss.node);
    losses.addEventListener('toggle', () => { if (losses.open) loss.open(); });
    if (losses.open) loss.open();
    const form = el('form', { class: 'card liq-form', novalidate: 'novalidate', 'aria-label': 'Premissas de liquidez' }, [
      el('div', { class: 'liq-form-head' }, [el('h2', { text: 'Premissas' }), periods]),
      fold('Caixa e entradas', true, ...cash, fixed, interest, minimum),
      fold('Recebimentos e gastos de um mês', events.count() > 0, mutedText('O que não se repete: bônus, imposto anual, venda de ativo, dividendo.'), events.node),
      fold('Outra forma de pagar uma operação', shape.count() > 0, shape.node), offers, losses, fold('Estresse: CDI e entradas', Boolean(saved.cdi_shock_pp || saved.inflow_drop_pct), mutedText('Valem ao mesmo tempo, também em tudo o que está em estudo.'), shock, drop),
      message, el('div', { class: 'form-actions' }, [button('Calcular o saldo', { type: 'submit', variant: 'primary', iconName: 'arrowRight' })])
    ]);
    for (const type of ['input', 'change']) form.addEventListener(type, keep);
    // Calcular não grava: mudar uma premissa e calcular de novo vale na hora, sem esperar a conta anterior (`turn` descarta a velha).
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      await calculate({ message });
      // Em uma coluna só, o plano fica abaixo do formulário: a tela desce até ele.
      if (message.hidden && out.getBoundingClientRect().top > window.innerHeight * 0.6) out.scrollIntoView({ block: 'start' });
    });
    formSlot.replaceChildren(form);
    syncInterest();
  }

  function syncInterest() {
    const wrap = formSlot.querySelector('.liq-interest');
    if (!wrap) return;
    // A prefixada que a escolha resolve não pede também um valor digitado.
    const basis = controls.fixed_rate_basis.value, waiting = basis ? [] : (fixedRate?.operations ?? []).map((row) => row.operation), rest = noInterest.filter((name) => !waiting.includes(name));
    wrap.hidden = !rest.length && !controls.other_interest_monthly_brl.value;
    wrap.querySelector('[data-role="interest-names"]').textContent = rest.length ? `Sem cálculo de juros: ${names(rest)}.` : 'Das operações só com cronograma de principal.';
    const fixed = formSlot.querySelector('.liq-fixed');
    fixed.hidden = !fixedRate && !basis && !askBasis;
    fixed.querySelector('[data-role="fixed-names"]').textContent = `${fixedRate ? `Pela taxa do cadastro: ${fixedOperationsText(fixedRate.operations)}. ` : ''}Contam da data de corte e são pagos com cada parcela de principal.`;
  }

  async function calculate({ message = formSlot.querySelector('.alt-errors') } = {}) {
    const s = scope();
    keep();
    const built = planArgs(values(), events.read(), study.read(), loss.read(), shape.read());
    const errors = [...(s.ok ? [] : s.errors), ...(built.errors ?? [])];
    message.replaceChildren(...errors.map((line) => el('li', { text: line })));
    message.hidden = !errors.length;
    if (errors.length) { if (!out.children.length) out.replaceChildren(mutedText('Corrija as premissas para ver o plano.')); return; }
    const mine = ++turn;
    if (!out.querySelector('.liq-card')) out.replaceChildren(loading('Lendo as parcelas e calculando o serviço da dívida…'));
    out.setAttribute('aria-busy', 'true');
    try {
      const result = await ctx.send(`economic-scenarios/compare?${query(s)}`, { kind: 'liquidity', args: built.args, declared: s.declared });
      if (mine !== turn) return;
      // Recusa por falta da contagem de dias não traz cobertura: o campo que resolve precisa aparecer assim mesmo.
      askBasis = result.reason === 'settlement_basis_missing' || result.structure_reason === 'basis_required';
      if (result.plan) { noInterest = result.plan.coverage?.without_interest ?? []; fixedRate = result.plan.coverage?.fixed_rate ?? null; }
      shape.named(result.plan?.structure?.operation);
      syncInterest();
      out.replaceChildren(...render(result, built.args, s));
    } catch (error) {
      if (mine === turn) out.replaceChildren(errorState({ title: 'Não foi possível calcular a liquidez', error, onRetry: () => calculate() }));
    } finally { if (mine === turn) out.removeAttribute('aria-busy'); }
  }

  const fact = (label, value, note, tone = null) => el('div', { class: `liq-fact${tone ? ` is-${tone}` : ''}` }, [el('dt', { text: label }), el('dd', {}, [el('strong', { text: value }), note ? el('span', { text: note }) : null].filter(Boolean))]);
  const owes = (plan) => plan.months.some((row) => row.due !== null);
  function headline(plan) {
    const debt = fact('Dívida no período', plan.known_total === null ? 'Sem vencimento conhecido' : brl(plan.known_total), plan.peak ? `Mais pesado: ${displayPeriod(plan.peak.month)}, ${brl(plan.peak.amount)}${equalMonthsText(plan.peak.same)}` : null);
    if (!plan.base) return [fact('Dívida no período', plan.known_total === null ? 'Sem vencimento conhecido' : brl(plan.known_total), owes(plan) ? `Em ${plural(plan.months.filter((row) => row.due !== null).length, 'mês com parcela', 'meses com parcela')}` : 'Nenhuma parcela em reais registrada'),
      ...(plan.peak ? [fact('Mês mais pesado', brl(plan.peak.amount), `em ${displayPeriod(plan.peak.month)}${equalMonthsText(plan.peak.same)}`)] : [])];
    const { base, stressed } = plan;
    const last = plan.months.at(-1).month;
    const low = base.first_negative_month ? 'danger' : base.below_minimum ? 'warning' : null;
    return [
      fact('Menor saldo', brl(base.lowest.balance), `em ${displayPeriod(base.lowest.month)}${stressed ? `; com ${stressed.label}, ${brl(stressed.lowest.balance)}` : ''}`, low),
      plan.minimum_cash === null ? fact('Abaixo de zero', base.first_negative_month ? displayPeriod(base.first_negative_month) : 'Em nenhum mês', stressed?.first_negative_month && !base.first_negative_month ? `com ${stressed.label}, em ${displayPeriod(stressed.first_negative_month)}` : 'Informe um caixa mínimo para comparar com ele', base.first_negative_month ? 'danger' : null)
        : base.below_minimum ? fact('Abaixo do mínimo', brl(base.below_minimum), `primeira vez em ${displayPeriod(base.first_month_below_minimum)}; mínimo de ${brl(plan.minimum_cash)}`, low)
          : fact('Caixa mínimo', 'Mantido', `${brl(plan.minimum_cash)} em todo o período${stressed?.below_minimum ? `; com ${stressed.label}, abaixo em ${displayPeriod(stressed.first_month_below_minimum)}` : ''}`),
      fact('Saldo no fim', brl(base.closing), `em ${displayPeriod(last)}${stressed ? `; com ${stressed.label}, ${brl(stressed.closing)}` : ''}`),
      ...(base.margin ? [fact('Folga das entradas', ...Object.values(marginText(base.margin, plan.minimum_cash)), low)] : []),
      debt
    ];
  }

  function chart(plan) {
    const losses = plan.loss?.institutions ?? [], swaps = plan.loss?.proposals ?? [];
    // Com a perda e as propostas juntas, a pergunta é se o crédito cobre a cobrança: as propostas sozinhas ficam no cartão delas.
    const offers = losses.length ? [] : plan.funding?.proposals ?? [], shapes = plan.structure?.alternatives ?? [];
    const xs = plan.months.map((row) => row.month);
    const line = (label, pick, extra = {}) => ({ label, points: xs.map((x, i) => ({ x, y: Number(pick(plan.months[i])) })), ...extra });
    if (plan.base) {
      return renderBlock({ type: 'chart', title: 'Saldo de caixa no fim de cada mês', kind: 'line', unit: 'BRL', series: [line(offers.length ? 'Sem proposta' : losses.length ? 'Dívida mantida' : shapes.length ? 'Estrutura de hoje' : 'Taxas atuais', (row) => row.balance),
        ...offers.map((offer, index) => line(`Com ${offer.label}`, (row) => row.proposals[index].balance)),
        ...losses.map((item, index) => line(`Sem ${item.institution}`, (row) => row.without[index].balance)),
        ...swaps.map((item, index) => line(`Com ${item.label} no lugar`, (row) => row.replaced[index].balance)),
        ...shapes.map((item, index) => line(`Com ${item.label}`, (row) => row.restructured[index].balance)),
        // Com propostas, perdas ou estruturas no gráfico, a outra taxa fica nos números acima e na tabela: linhas demais escondem a leitura.
        ...(plan.stressed && !offers.length && !losses.length && !shapes.length ? [line(plan.stressed.label, (row) => row.stressed_balance)] : []),
        ...(plan.minimum_cash === null ? [] : [line('Caixa mínimo', () => plan.minimum_cash, { reference: true })])] }, { under: 2 });
    }
    if (!owes(plan)) return null;
    const bar = (label, key) => ({ label, points: plan.months.map((row) => ({ x: row.month, y: row[key] === null ? null : Number(row[key]) })) });
    return renderBlock({ type: 'chart', title: 'O que a dívida leva em cada mês', kind: 'bar', stacked: true, unit: 'BRL', series: [bar('Principal', 'principal'), bar('Juros', 'interest')] }, { under: 2 });
  }

  function monthsTable(plan, s) {
    const computed = Boolean(plan.base), stressed = Boolean(plan.stressed);
    // Uma coluna por estudo: cada proposta, cada instituição perdida ou, com as duas, cada proposta no lugar dela.
    const lost = plan.loss?.institutions ?? [];
    const studies = [...(lost.length ? [] : plan.funding?.proposals ?? []).map((offer, index) => [`Com ${offer.label}`, (row) => row.proposals[index]]), ...lost.map((item, index) => [`Sem ${item.institution}`, (row) => row.without[index]]),
      ...(plan.loss?.proposals ?? []).map((item, index) => [`Com ${item.label} no lugar`, (row) => row.replaced[index]]), ...(plan.structure?.alternatives ?? []).map((item, index) => [`Com ${item.label}`, (row) => row.restructured[index]])];
    // Mês com juros sem cálculo soma só o que se conhece: o nome da coluna diz isso uma vez.
    const result = computed ? 'Saldo no fim' : plan.months.some((row) => row.complete === false) ? 'Total conhecido' : 'Total';
    const money = (value, empty = '—') => textSpan(value === null || value === undefined ? empty : brl(value));
    // Com saldo, a dívida ocupa uma coluna só: o saldo do mês precisa caber na tela sem rolar.
    const columns = ['Mês', ...(computed ? ['Entradas', 'Dívida'] : ['Principal', 'Juros']), result, ...(stressed ? [plan.stressed.label] : []), ...studies.map(([label]) => label)];
    const cell = (label, content, { empty = false, className = '' } = {}) => el('td', { class: `num ${className}`.trim(), 'data-label': label, ...(empty ? { 'data-empty': '' } : {}) }, content);
    const rows = plan.months.map((row) => {
      const lowest = computed && row.month === plan.base.lowest.month;
      const net = [Number(row.event_in) ? `+${brl(row.event_in)}` : null, Number(row.event_out) ? `−${brl(row.event_out)}` : null].filter(Boolean).join(' ');
      const missing = row.complete === false && row.interest === null;
      const cells = [
        el('td', { class: 'cell-primary liq-month', 'data-label': 'Mês' }, [el('a', { href: ctx.href(`/finance/calendar.html?entidade=${encodeURIComponent(s.entity)}&mes=${row.month}`), text: displayPeriod(row.month) }), lowest ? tag('Menor saldo', Number(row.balance) < 0 ? 'danger' : 'neutral') : null].filter(Boolean)),
        ...(computed ? [
          cell('Entradas', [money(row.inflow), net ? el('span', { class: 'cell-sub muted small liq-note', text: `${net} ${row.events.join(', ')}` }) : null].filter(Boolean), { empty: row.inflow === null && !net }),
          cell('Dívida', [money(row.due), Number(row.interest) ? el('span', { class: 'cell-sub muted small', text: `juros ${brl(row.interest)}` }) : null].filter(Boolean), { empty: row.due === null })
        ] : [cell('Principal', money(row.principal), { empty: row.principal === null }), cell('Juros', missing ? el('span', { class: 'muted', text: 'Não calculados' }) : money(row.interest), { empty: row.interest === null && !missing })]),
        cell(result, money(computed ? row.balance : row.due), { className: `liq-balance${computed && Number(row.balance) < 0 ? ' is-negative' : ''}` }),
        ...(stressed ? [cell(plan.stressed.label, money(row.stressed_balance), { className: Number(row.stressed_balance) < 0 ? 'is-negative' : '' })] : []),
        ...studies.map(([label, pick]) => { const { due, balance } = pick(row); return cell(label, [money(computed ? balance : due), computed && due !== row.due && due !== null ? el('span', { class: 'cell-sub muted small', text: `dívida ${brl(due)}` }) : !computed && balance !== null ? el('span', { class: 'cell-sub muted small', text: `saldo ${brl(balance)}` }) : null].filter(Boolean), { className: `liq-with${Number(balance) < 0 ? ' is-negative' : ''}` }); })
      ];
      return el('tr', lowest ? { class: 'is-lowest' } : {}, cells);
    });
    return el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact liq-table', 'aria-label': 'Plano mês a mês' }, [
      el('thead', {}, el('tr', {}, columns.map((label, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: label })))), el('tbody', {}, rows)]));
  }

  /** O mês do menor saldo e o mais pesado, com o que vence em cada um. As parcelas são as do plano; nada é recalculado aqui. */
  function tightCard(plan) {
    // Só no mês do menor saldo e só quando ele aperta: a operação que vence ali, pronta para estudar em Alternativas.
    const study = (tight, item) => (tight.lowest_balance && (plan.base?.first_negative_month || plan.base?.below_minimum) && item.interest !== null
      ? button('Estudar outra estrutura', { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `Estudar outra estrutura para ${item.operation}` }, onClick: () => openAlternatives({ operation: item.facility_id }) }) : null);
    const cell = (label, main, note = null) => el('td', { class: 'num', 'data-label': label }, [textSpan(main), note === null ? null : el('span', { class: 'cell-sub muted small', text: `${note}% da dívida do mês` })].filter(Boolean));
    const row = (name, principal, interest, total, share = null) => el('tr', {}, [el('td', { class: 'cell-primary', 'data-label': 'Operação' }, name), cell('Principal', principal), cell('Juros', interest), cell('Total conhecido', total, share)]);
    const blocks = plan.tight_months.map((tight) => {
      const name = `${displayPeriod(tight.month)}: ${tightMonthLabel(tight)}`, { operations, others, other_share: otherShare } = dueRows(tight);
      // Gasto pontual do mês não é dívida, mas pesa no mesmo saldo: sem ele, a leitura culparia só as operações.
      const spent = plan.months.find((item) => item.month === tight.month)?.event_out, also = Number(spent) ? mutedText(`Além da dívida, saem ${brl(spent)} em gastos que você informou para este mês.`) : null;
      if (!operations.length && !tight.other_interest) return el('div', { class: 'stack' }, [el('h3', { text: name }), mutedText('Nenhuma parcela de dívida vence neste mês.'), also].filter(Boolean));
      const rows = [
        ...operations.map((item) => row([el('a', { href: ctx.href(`/finance/portfolio.html#facility-${encodeURIComponent(item.facility_id)}`), text: item.operation }), study(tight, item)].filter(Boolean), brl(item.principal), item.interest !== null ? brl(item.interest) : tight.other_interest ? 'Na última linha' : 'Não calculados', brl(item.total), item.share)),
        ...(others ? [row(textSpan(`Mais ${plural(others.count, 'operação', 'operações')}`), '—', '—', brl(others.total))] : []),
        ...(tight.other_interest ? [row(textSpan('Juros informados por você'), '—', brl(tight.other_interest), brl(tight.other_interest), otherShare)] : [])
      ];
      return el('div', { class: 'stack' }, [el('h3', { text: name }), el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': `O que vence em ${displayPeriod(tight.month)}` }, [
        el('thead', {}, el('tr', {}, ['Operação', 'Principal', 'Juros', 'Total conhecido'].map((label, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: label })))), el('tbody', {}, rows)])), also].filter(Boolean));
    });
    return blocks.length ? card({ className: 'liq-card', headingLevel: 2, title: blocks.length > 1 ? 'O que vence nos meses que mais pesam' : 'O que vence no mês que mais pesa', actions: basisTag('simulated'),
      body: [...blocks, plan.base ? mutedText('Vencer no mês do menor saldo não prova que a operação causou o aperto: o saldo soma tudo o que entrou e saiu até ali.') : null].filter(Boolean) }) : null;
  }

  /** Contratada que ainda não começou: dito junto do saldo, com o caminho para ver o caixa com ela. */
  function notStarted(plan) {
    const studied = new Map((plan.funding?.proposals ?? []).filter((row) => row.contracted).map((row) => [row.contracted.contract_id, row.label]));
    return plan.coverage.not_started.map((row) => {
      const included = studied.get(row.contract_id);
      if (included) return mutedText(`${row.operation} ${startsText(row.starts_on)}: entra só no plano com ${included}.`);
      const note = el('div', { class: 'liq-missing', role: 'note' }, [el('p', { text: `${notStartedText(row)}.` })]);
      const see = row.contract_id ? button('Ver o caixa com ela', { size: 'sm', attrs: { 'aria-label': `Ver o caixa com ${row.operation}` }, onClick: async () => {
        const mine = study;
        see.disabled = true;
        const found = await study.signed(row.contract_id);
        if (mine !== study) return;
        if (!found) { see.replaceWith(mutedText('O contrato dela não veio de uma proposta que dê para calcular aqui. Registre o saldo e o cronograma quando o valor for liberado.')); return; }
        study.node.closest('details')?.setAttribute('open', '');
        calculate();
      } }) : null;
      if (see) note.append(see);
      return note;
    });
  }

  const unscheduledCount = (plan) => (plan.coverage?.not_covered_detail ?? []).filter((row) => row.facility_id && !row.reason_text).length;

  /** O que falta, com o caminho quando se resolve no cadastro. */
  const missingLine = (s, line, record, unscheduled = 0) => {
    // Saldo antigo e cronograma de várias operações se resolvem na mesma tela; o resto, operação por operação.
    const batch = !ctx.can?.('edit_profile') ? null : line.startsWith('atualizar o saldo') ? ['atualizar-saldos', 'Atualizar saldos'] : line.startsWith('cronograma ou condições') && unscheduled > 1 ? ['registrar-cronogramas', 'Registrar cronogramas'] : null;
    return el('li', {}, [textSpan(line), record ? el('span', {}, [textSpan('. '), el('a', { href: ctx.href(batch ? portfolioHref(s.entity, batch[0]) : `/finance/data-quality.html?entidade=${encodeURIComponent(s.entity)}`), text: batch ? batch[1] : /^(corrigir|atualizar)/.test(line) ? 'Conferir os dados' : 'Completar o registro' })]) : null].filter(Boolean));
  };

  // Sem mês nenhum: ou nada vence mesmo, ou há dívida que o registro não deixa calcular. As duas coisas nunca saem com a mesma frase.
  function emptyPlan(plan, s) {
    const study = 'Para ver o caixa com um crédito novo, marque a proposta em “Propostas recebidas”.', held = plan.coverage?.not_covered ?? [], foreign = plan.coverage?.other_currency ?? [];
    if (!held.length) return callout('info', [plan.status === 'no_active_facilities' ? 'Nenhuma operação ativa registrada.' : 'Nenhuma dívida em reais vence neste período.', ...foreign.map((row) => `${row.operation}: parcelas em ${row.currency}, fora do saldo em reais.`), study].join(' '));
    const tasks = plan.missing.filter((reason) => reason.endsWith('sem cronograma nem cálculo de serviço')).flatMap((reason) => missingTasks(reason, plan.coverage));
    return el('div', { class: 'liq-missing', role: 'note', 'data-testid': 'plan-without-months' }, [
      el('strong', { text: `Não dá para dizer o que vence neste período: ${plural(held.length, 'operação em reais ficou', 'operações em reais ficaram')} fora da conta. Falta:` }),
      el('ul', {}, tasks.map((line) => missingLine(s, line, true, unscheduledCount(plan)))), mutedText(study)]);
  }

  function render(result, args, s) {
    const plan = result.plan;
    if (result.status !== 'calculated' || !plan) return [callout('warning', result.reason_text ?? scenarioRefusalText(result.reason)),
      // A recusa que se resolve no cadastro leva ao registro da própria operação.
      result.reason === 'settlement_not_calculated' && args.funding?.settles ? linkButton('Abrir a operação', ctx.href(`/finance/portfolio.html#facility-${encodeURIComponent(args.funding.settles.facility_id)}`), { variant: 'secondary', size: 'sm' }) : null].filter(Boolean);
    const group = outsideGapNote(ctx, result.coverage_gaps, scope().entity);
    // Sem dívida em reais no período não há calendário, mas há o que estudar: o caixa declarado e a primeira proposta.
    if (!plan.months.length) return [emptyPlan(plan, s), ...plan.coverage ? notStarted(plan) : [], group, linkButton('Abrir a carteira de dívida', ctx.href(portfolioHref(entity)), { variant: 'secondary', size: 'sm' })].filter(Boolean);
    const first = displayPeriod(plan.months[0].month), last = displayPeriod(plan.months.at(-1).month);
    const { coverage } = plan;
    // Primeiro o que a pessoa escreve aqui; o que depende do cadastro leva à tela que resolve.
    const lines = [...new Set(plan.missing.flatMap((reason) => missingTasks(reason, coverage)))].map((line) => [line, /^(cronograma|condições|corrigir o registro|atualizar o saldo|completar o (c|registro)|registrar a taxa)/.test(line)]).sort((a, b) => a[1] - b[1]);
    const offered = Boolean(plan.funding?.proposals.some((row) => row.outcome));
    const missing = lines.length ? el('div', { class: 'liq-missing', role: 'note' }, [el('strong', { text: `Para ver o saldo de caixa${offered ? ' sem proposta' : ''}, falta:` }),
      el('ul', {}, lines.map(([line, record]) => missingLine(s, line, record, unscheduledCount(plan))))]) : null;
    // A pessoa pediu a comparação: se ela não saiu, o motivo fica à vista.
    const noShock = (result.coverage_gaps ?? []).find((gap) => gap.startsWith('choque no CDI não aplicado')) ?? null;
    const outside = [
      ...coverage.not_covered_detail.map((row) => `${row.operation}: ${row.reason_text ?? 'sem cronograma nem cálculo de serviço'}.`), ...coverage.other_currency.map((row) => `${row.operation}: parcelas em ${row.currency}, fora do saldo em reais.`),
      ...(coverage.due_by_cutoff ? [`${plural(coverage.due_by_cutoff, 'parcela com data até o corte ficou', 'parcelas com data até o corte ficaram')} fora: confira se já saiu do caixa declarado.`] : []),
      ...ownGaps(result.coverage_gaps).filter((gap) => gap !== noShock && !plan.missing.includes(gap) && ![...coverage.not_covered, ...[...coverage.other_currency, ...coverage.not_started].map((row) => row.operation), 'juros não calculados'].some((name) => gap.startsWith(name))).map(pluralText)
    ];
    const details = el('details', { class: 'eco-details' }, [el('summary', { text: outside.length ? `O que ficou fora e as fontes (${outside.length + result.sources.length})` : `Fontes (${result.sources.length})` }),
      outside.length ? el('ul', { class: 'impact-list', role: 'list' }, outside.map((line) => el('li', { text: line }))) : null,
      el('ul', { class: 'impact-list', role: 'list' }, result.sources.map((source) => el('li', {}, [basisTag(source.basis), ' ', source.href?.startsWith('/finance/') ? el('a', { href: source.href, text: source.label }) : textSpan(source.label)])))].filter(Boolean));
    // No celular cada mês vira um bloco com uma linha por proposta: fica recolhido, porque o gráfico e o resumo já respondem.
    const months = monthsTable(plan, s), studied = plan.loss?.proposals?.length ? `sem ${plan.loss.institutions[0].institution} e com cada proposta` : plan.loss?.institutions.length ? 'sem cada instituição' : plan.funding?.proposals.length ? 'com cada proposta' : plan.structure ? 'com cada estrutura' : null, narrow = Boolean(studied) && matchMedia('(max-width: 759px)').matches;
    const tight = plan.base && (plan.base.first_negative_month || plan.base.below_minimum);
    const actions = el('div', { class: 'liq-actions' }, [
      linkButton('Ver as parcelas no calendário', ctx.href(`/finance/calendar.html?entidade=${encodeURIComponent(s.entity)}`), { variant: 'ghost', size: 'sm', iconName: 'calendar' }),
      button(tight ? 'Estudar prazo ou amortização' : 'Estudar alternativas de estrutura', { variant: 'ghost', size: 'sm', iconName: 'layers', onClick: () => openAlternatives() })
    ]);
    return [
      card({ className: 'liq-card', headingLevel: 2, title: plan.base ? 'Saldo de caixa por mês' : 'O que a dívida leva do caixa',
        subtitle: `${entityLabel(s.entity)} · ${first} a ${last} · corte em ${formatDate(result.as_of)} · nada foi gravado`,
        body: [el('dl', { class: 'liq-facts' }, headline(plan)), missing, ...notStarted(plan), group, noShock ? callout('warning', `${noShock.charAt(0).toUpperCase()}${noShock.slice(1)}.`) : null, chart(plan), plan.base ? mutedText('Saldo sob as suas premissas. Não é previsão de caixa, um saldo negativo não prova necessidade de captação e limite contratado não é caixa.') : null,
          plan.base?.margin ? mutedText(`Folga das entradas: quanto a entrada por mês pode cair, igual em todos os meses, antes de o caixa ficar abaixo ${plan.minimum_cash === null ? 'de zero' : 'do mínimo'}. O resto do plano não muda.`) : null].filter(Boolean) }),
      structureCard(ctx, plan), tightCard(plan),
      // Juntas, a perda vem primeiro: é ela que as propostas respondem.
      ...(plan.loss?.institutions.length ? [lossCard(ctx, plan), fundingCard(ctx, plan, { onSettle: (id) => study.settle(id) })] : [fundingCard(ctx, plan, { onSettle: (id) => study.settle(id) }), lossCard(ctx, plan)]),
      card({ className: 'liq-card', headingLevel: 2, title: 'Mês a mês', body: [narrow ? el('details', { class: 'eco-details liq-months' }, [el('summary', { text: `Ver os ${plan.months.length} meses ${studied}` }), months]) : months, actions, details] }),
      (plan.base || offered) && canWrite() ? el('section', { class: 'card liq-save', 'aria-label': 'Guardar o plano' }, saveRow('liquidity', [{ tool: 'project_liquidity_position', args }], s)) : null
    ].filter(Boolean);
  }

  /** Entidade nova traz só as premissas que são dela: o caixa é de uma empresa só. Data nova mantém o que foi digitado. */
  function refresh() {
    const s = scope();
    if (!s.entity || !s.asOf || s.entity === entity && s.asOf === asOf) return;
    const other = s.entity !== entity;
    // As propostas em estudo são da solicitação e seguem para a nova empresa; a operação a quitar é da anterior e não segue.
    const kept = other && study ? study.read() : null;
    entity = s.entity; asOf = s.asOf;
    if (other || !controls.cash_brl) {
      noInterest = []; fixedRate = null;
      out.replaceChildren();
      paintKept(kept ? { wanted: { ...kept, facility_id: '', amount: '' } } : {});
      // Com propostas marcadas, a conta espera a lista desta empresa: proposta de solicitação alheia sai antes de calcular.
      if (study.count()) { const mine = study; study.open().then(() => { if (mine === study) calculate(); }); } else calculate();
      return;
    }
    events.months();
    study.sync();
    loss.sync();
    if (!controls.cash_brl.value) { calculate(); return; }
    turn += 1;
    out.replaceChildren(callout('warning', 'A data de corte mudou. Confira se o caixa informado é o dessa data e calcule de novo.'));
  }

  return {
    refresh,
    /** Propostas vindas da comparação, já marcadas no formulário. */
    study(ids, settles = '') {
      const s = scope();
      if (!s.entity || !s.asOf) return;
      entity = s.entity; asOf = s.asOf; noInterest = []; fixedRate = null;
      out.replaceChildren();
      paintKept({ wanted: { ids, received_on: '', facility_id: settles, amount: '' }, lost: null, structure: null });
      if (!settles) { calculate(); return; }
      // O valor de quitação é do banco: a tela pede, e só usa o saldo registrado se a pessoa mandar.
      const mine = study;
      study.open().then(() => {
        if (mine !== study) return;
        const operation = study.settled();
        if (!operation) { calculate(); return; }
        out.replaceChildren(callout('info', `Falta o valor para quitar ${operation.name}. Informe o que o banco cobra em “Valor para quitar” ou use o saldo registrado como hipótese.`));
        study.focusAmount();
      });
    },
    /** Instituição vinda da dívida por instituição, já marcada no formulário. */
    without(providerId) {
      const s = scope();
      if (!s.entity || !s.asOf) return;
      entity = s.entity; asOf = s.asOf; noInterest = []; fixedRate = null;
      out.replaceChildren();
      paintKept({ wanted: null, lost: null, structure: null });
      loss.node.closest('details').open = true;
      const mine = loss;
      loss.choose(providerId).then((found) => {
        if (mine !== loss) return;
        calculate();
        if (!found) formSlot.prepend(callout('info', 'A instituição do link não tem dívida em reais nesta empresa. Escolha outra em “Perda de uma instituição”.'));
      });
    },
    /** Estruturas vindas de Alternativas. O caixa, as entradas e o estresse já digitados ficam; propostas e perda marcadas saem, e a tela diz. */
    structure({ fixed_rate_basis: basis, ...next }) {
      const s = scope();
      if (!s.entity || !s.asOf) return;
      const same = entity === s.entity && asOf === s.asOf && Boolean(controls.cash_brl), rows = same ? events.read() : [];
      const kept = same ? values() : null, left = same && study.count() + loss.count() > 0;
      entity = s.entity; asOf = s.asOf; noInterest = []; fixedRate = null;
      out.replaceChildren();
      if (kept) paintForm(kept, { wanted: null, lost: null, structure: next, rows }); else paintKept({ wanted: null, lost: null, structure: next });
      if (basis) { controls.fixed_rate_basis.value = basis; syncInterest(); }
      if (left) formSlot.prepend(callout('info', 'As propostas e a perda de instituição que estavam marcadas saíram do plano: a estrutura é vista contra a dívida de hoje.'));
      calculate();
    },
    /** Choque no CDI vindo do cenário combinado. O caixa e as entradas que já estão no formulário ficam. */
    stress(shock) {
      const s = scope();
      if (!s.entity || !s.asOf) return;
      if (entity !== s.entity || asOf !== s.asOf || !controls.cdi_shock_pp) { entity = s.entity; asOf = s.asOf; noInterest = []; fixedRate = null; out.replaceChildren(); paintKept(); }
      controls.cdi_shock_pp.value = shock.replace('.', ',');
      controls.cdi_shock_pp.closest('details').open = true;
      calculate();
    },
    /** Cenário guardado de volta às premissas, recalculado com os registros de hoje. */
    reopen(saved) {
      const s = scope();
      entity = s.entity; asOf = s.asOf; noInterest = []; fixedRate = null;
      out.replaceChildren();
      paintForm(saved.form.values);
      formSlot.prepend(callout('info', `Premissas de “${saved.title}”, guardadas com corte em ${formatDate(saved.as_of)}. O plano usa os registros da data de corte acima.`));
      calculate();
    },
    node: el('div', { class: 'stack scenario-pane' }, [mutedText('O que a dívida leva do caixa em cada mês e, com as suas premissas, quanto sobra: hoje, com outra forma de pagar uma operação, com uma proposta recebida, sem um dos bancos ou com a proposta no lugar dele. Cenário é hipótese, não previsão.'), el('div', { class: 'liq-layout' }, [formSlot, out])])
  };
}
