// Cronogramas de várias operações, de uma vez: preencher, conferir e gravar. As regras das parcelas estão em schedule-batch.mjs; a
// gravação é a mesma do formulário de uma operação, com a versão esperada (zero, porque nenhuma delas tem cronograma).
import { dueText, el, formatDate, plural, textSpan, todayIso } from '../core.js';
import { button, emptyState, field, loading, mutedText, onSubmit, rateControl } from '../ui.js';
import { operationActionHref, portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { conditionsFromContract, operationsWithoutSchedule, sameSchedule, scheduleFromOperation } from '../../../lib/finance/schedule-batch.mjs';
import { FILL_PERIODS, FILL_SYSTEMS, fillSystemsFor, installmentsUntil } from '../../../lib/finance/schedule-fill.mjs';
import { batchDrawer, batchItem, batchRunner, definite, LONG_LIST, notSent, openItems, pickBar, stopsBatch } from './batch-common.js';
import { entityName } from './entities.js';
import { alertBox, picker, showError } from './import-common.js';
import { amount } from './portfolio-shared.js';

const RESULT = { refused: 'Não registrado', unknown: 'O servidor não confirmou', waiting: 'Ainda não enviado' };
const PERIOD = Object.fromEntries(FILL_PERIODS.map(([months, label]) => [months, label.toLowerCase()]));
const LABELS = { system: 'Como o principal é pago', first: 'Próxima parcela', every: 'Periodicidade', count: 'Número de parcelas', rate: 'Taxa mensal (%)' };

/** @param {{ facilities: object[], declared: object[] }} options operações do recorte aberto na carteira e o último saldo lido de cada uma. */
export function openScheduleBatch(ctx, entities, { facilities, declared }) {
  const { ready, without_balance: noBalance } = operationsWithoutSchedule(facilities, declared, todayIso());
  const items = ready.map((row) => ({ ...row, state: null, made: null, sent: false, reason: null, notes: [] }));
  const area = el('div', { class: 'stack import-area', 'aria-live': 'polite' });
  const flags = { dirty: false, wrote: false, saving: false };
  let contracts = new Map(); // condições que os contratos já declaram, por operação
  const money = (item, value) => amount(value, item.facility.currency, 2);

  function card(item) {
    const { facility } = item, known = conditionsFromContract(facility, contracts.get(facility.id), item.as_of);
    const systems = fillSystemsFor(facility.indexer);
    const c = item.controls = {
      system: picker([['', 'Escolha'], ...systems.map((key) => [key, FILL_SYSTEMS[key]])]), first: el('input', { type: 'date' }),
      every: picker([['', 'Escolha'], ...FILL_PERIODS]), count: el('input', { type: 'number', min: '1', max: '600', step: '1', inputmode: 'numeric' }), rate: rateControl({ name: 'rate' })
    };
    item.fields = Object.fromEntries(Object.entries(c).map(([key, control]) => [key, field({ label: LABELS[key], control, required: true, hint: key === 'rate' ? 'Só divide a prestação; não é gravada.' : null })]));
    let counted = false, forced = false;
    const suggest = () => { if (counted) return; c.count.value = installmentsUntil(c.first.value, facility.maturity_on, Number(c.every.value) || 1) ?? ''; if (c.count.value) item.fields.count.setError(''); };
    // O que a operação e o contrato registrado já informam vem preenchido; o resto fica vazio até a pessoa copiar do contrato.
    const shape = () => {
      const system = c.system.value, single = system === 'bullet';
      item.fields.rate.hidden = system !== 'price'; item.fields.every.hidden = single || system === 'price'; item.fields.count.hidden = single;
      // Prestação fixa é mensal; ao trocar de sistema, a periodicidade que a pessoa não escolheu volta a ficar em aberto.
      if (system === 'price') { forced ||= c.every.value !== '1'; c.every.value = '1'; } else if (forced) { forced = false; c.every.value = ''; }
      item.fields.first.querySelector('label').firstChild.textContent = single ? 'Vencimento' : LABELS.first;
      // A data sugerida muda com o sistema: no pagamento único é o vencimento, nos outros a próxima parcela. A que a pessoa digitou fica.
      if (single && (!c.first.value || c.first.value === known.first)) c.first.value = facility.maturity_on ?? '';
      else if (!single && known.first && c.first.value === facility.maturity_on) c.first.value = known.first;
      if (c.every.value) suggest();
    };
    c.system.value = known.system; c.every.value = known.every; c.first.value = known.first;
    c.system.addEventListener('change', shape);
    c.count.addEventListener('input', () => { counted = c.count.value !== ''; });
    for (const control of [c.first, c.every]) control.addEventListener('change', () => { if (c.every.value) suggest(); });
    shape();
    return batchItem(item, { checked: items.length <= LONG_LIST, note: known.note || known.own ? mutedText([known.note, known.own].filter(Boolean).join(' ')) : null, sub: [facility.provider_name, `saldo de ${money(item, item.outstanding)} em ${formatDate(item.as_of)}`, facility.maturity_on ? dueText(facility.maturity_on) : 'sem vencimento registrado', entities.rows.length ? entityName(entities, facility.legal_entity_id) : null],
      body: el('div', { class: 'batch-fields' }, Object.values(item.fields)) });
  }

  // ------------------------------------------------------------ preencher
  const error = alertBox();
  const list = el('div', { class: 'stack' });
  const form = el('form', { class: 'stack', id: 'schedule-batch-form', novalidate: true });
  const skipped = noBalance.length ? el('p', { class: 'small', 'data-testid': 'schedule-batch-skipped' }, [textSpan(`Fora desta lista, sem saldo registrado para repartir: `),
    ...noBalance.flatMap(({ facility }, i) => [i ? textSpan(', ') : null, el('a', { href: ctx.href(operationActionHref('registrar-saldo', facility.id)), text: facility.name })]).filter(Boolean), textSpan('.')]) : null;
  // A planilha de operações já pode trazer as condições: as registradas são reconhecidas, e só o cronograma entra.
  const bySheet = items.length > LONG_LIST ? el('div', { class: 'callout callout-neutral', 'data-testid': 'schedule-batch-sheet' }, el('span', {}, [
    textSpan(`São ${items.length} operações. Se a sua planilha tem amortização, próxima parcela e periodicidade, `), el('a', { href: ctx.href(portfolioHref(null, 'importar-dividas')), text: 'importe-a com essas colunas' }), textSpan(': as operações já registradas são reconhecidas, e só o cronograma entra.')])) : null;
  function stepFill() {
    for (const item of openItems(items)) item.node ??= card(item);
    list.replaceChildren(...openItems(items).map((item) => item.node)); error.hidden = true;
    form.replaceChildren(...[
      mutedText('Copie as condições de cada contrato; o que o contrato registrado já diz vem preenchido. O principal repartido é o último saldo registrado. Juros não entram, e dia que não é útil não é ajustado.'),
      bySheet, pickBar(openItems(items)), list, skipped, error, el('div', { class: 'form-actions' }, [button('Conferir parcelas', { variant: 'primary', type: 'submit', iconName: 'arrowRight' })])].filter(Boolean));
    area.replaceChildren(form);
  }
  onSubmit(form, (event) => {
    event.preventDefault();
    const chosen = openItems(items).filter((item) => item.include.checked);
    if (!chosen.length) return showError(error, 'Marque ao menos uma operação.');
    const failures = [];
    for (const item of chosen) {
      const out = scheduleFromOperation(item, Object.fromEntries(Object.entries(item.controls).map(([key, control]) => [key, control.value])), todayIso());
      for (const [key, wrap] of Object.entries(item.fields)) { wrap.setError(out.errors[key] ?? ''); if (out.errors[key]) failures.push(item.controls[key]); }
      Object.assign(item, { made: out.items, notes: out.notes });
    }
    if (failures.length) { showError(error, `Falta completar ${plural(failures.length, 'campo', 'campos')}.`); failures[0].focus(); return undefined; }
    return stepReview(chosen);
  });

  // ------------------------------------------------------------- conferir
  function stepReview(chosen) {
    const title = el('h3', { class: 'card-title', tabindex: '-1', text: 'Confira antes de gravar' });
    const span = (a, b) => (a === b ? a : `${a} a ${b}`), range = (item, read) => span(read(item.made[0]), read(item.made.at(-1)));
    const how = ({ controls: c, made }) => (made.length === 1 ? 'Parcela única' : `${made.length} parcelas, ${PERIOD[Number(c.every.value)]}`);
    area.replaceChildren(title,
      el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview' }, [
        el('thead', {}, el('tr', {}, ['Operação', 'Parcelas', 'Quando', 'Principal de cada uma'].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, chosen.map((item) => el('tr', { dataset: { facility: item.facility.id } }, [
          el('td', { 'data-label': 'Operação', class: 'cell-primary' }, [el('strong', { text: item.facility.name }), el('span', { class: 'row-sub', text: `${money(item, item.outstanding)} de principal` }), ...item.notes.map((text) => el('span', { class: 'row-sub warn-text', text }))]),
          el('td', { 'data-label': 'Parcelas', text: how(item) }),
          el('td', { 'data-label': 'Quando', text: range(item, (row) => formatDate(row.due_on)) }),
          el('td', { 'data-label': 'Principal de cada uma', text: range(item, (row) => money(item, row.principal_amount)) })])))])),
      ...chosen.filter((item) => item.made.length > 2).map((item) => el('details', { class: 'eco-details' }, [el('summary', { text: `Ver as ${item.made.length} parcelas de ${item.facility.name}` }),
        el('ol', { class: 'plain-list small batch-parcels' }, item.made.map((row) => el('li', {}, [textSpan(formatDate(row.due_on)), textSpan(money(item, row.principal_amount))])))])),
      mutedText('A soma de cada cronograma fecha com o saldo registrado. Nada foi gravado ainda.'),
      el('div', { class: 'form-actions' }, [button('Voltar e corrigir', { variant: 'ghost', onClick: stepFill }),
        button(`Registrar ${plural(chosen.length, 'cronograma', 'cronogramas')}`, { variant: 'primary', iconName: 'check', onClick: () => run(chosen) })]));
    title.focus();
  }

  // --------------------------------------------------------------- gravar
  /** Resposta que não chegou: o cronograma do servidor é lido antes de enviar de novo. A versão esperada impede gravar por cima do de outra pessoa. */
  async function saveOne(item, send) {
    let checking = false;
    try {
      if (item.sent) {
        checking = true;
        const read = await ctx.api(`facility-schedule?facility_id=${encodeURIComponent(item.facility.id)}`);
        if (!Array.isArray(read.items)) { item.state = 'unknown'; return null; }
        if (read.version) {
          Object.assign(item, sameSchedule(read.items, item.made) ? { state: 'done', reason: null } : { state: 'refused', sent: false, reason: 'Outra pessoa registrou um cronograma nesta operação. Confira pela carteira.' });
          flags.wrote = true;
          return null;
        }
        checking = false;
      }
      item.sent = true;
      await send('facility-schedule', { facility_id: item.facility.id, expected_version: 0, items: item.made });
      Object.assign(item, { state: 'done', reason: null }); flags.wrote = true;
      return null;
    } catch (cause) {
      if (checking) item.state = 'unknown';
      else if (notSent(cause)) Object.assign(item, { state: 'waiting', sent: false });
      else if (definite(cause)) Object.assign(item, { state: 'refused', sent: false, reason: cause.message });
      else item.state = 'unknown';
      return stopsBatch(cause);
    }
  }
  const run = batchRunner({ ctx, area, flags, saveOne, onFix: () => stepFill(),
    words: { done: (n) => `${plural(n, 'cronograma registrado', 'cronogramas registrados')}.`, none: 'Nenhum cronograma registrado ainda.', state: RESULT, complete: 'O calendário e o plano de caixa já usam estas parcelas.' },
    next: (chosen) => {
      const entity = chosen.map((item) => item.facility.legal_entity_id).find(Boolean);
      return el('a', { class: 'btn btn-primary', href: ctx.href(`/finance/calendar.html${entity ? `?entidade=${encodeURIComponent(entity)}` : ''}`) }, el('span', { class: 'btn-label', text: 'Ver calendário' }));
    } });

  // Só adianta o preenchimento: sem essa leitura o lote abre igual, com os campos em branco.
  async function open() {
    if (items.some((item) => item.facility.contract_id)) {
      area.replaceChildren(loading('Lendo o que os contratos já dizem…'));
      const read = await ctx.api(`facility-schedule/from-contracts?organization_id=${encodeURIComponent(ctx.organization.id)}`).catch(() => null);
      contracts = new Map((Array.isArray(read?.rows) ? read.rows : []).map((row) => [row.facility_id, row]));
    }
    stepFill();
  }
  if (items.length) open();
  else area.replaceChildren(...[emptyState({ compact: true, title: 'Nenhum cronograma a preencher', text: noBalance.length ? 'As operações sem cronograma também estão sem saldo. Registre o saldo primeiro.' : 'Toda operação ativa deste recorte já tem cronograma registrado.' }), skipped].filter(Boolean));
  form.addEventListener('input', () => { flags.dirty = true; error.hidden = true; });
  return batchDrawer({ ctx, area, flags, title: 'Registrar cronogramas', subtitle: 'As parcelas de principal de cada operação, pelas condições do contrato.', unsaved: 'Os cronogramas ainda não foram gravados.' });
}
