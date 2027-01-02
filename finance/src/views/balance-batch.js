// Saldos de várias operações, de uma vez: a data e a origem valem para todas, e cada operação recebe o valor do extrato. O que fica em
// branco não muda. As regras estão em balance-batch.mjs; a gravação é a mesma do formulário de uma operação.
import { el, formatDate, plural, relativeDays, textSpan, todayIso } from '../core.js';
import { button, emptyState, field, linkButton, moneyBlocked, moneyControl, mutedText, onSubmit } from '../ui.js';
import { wholeMoney } from '../../../lib/finance/display-text.mjs';
import { operationsToBalance, readBalance, timesRecorded } from '../../../lib/finance/balance-batch.mjs';
import { operationActionHref } from '../../../lib/finance/intent-actions.mjs';
import { batchDrawer, batchRunner, definite, notSent, openItems, stopsBatch } from './batch-common.js';
import { entityName } from './entities.js';
import { alertBox, picker, showError } from './import-common.js';
import { SOURCES, amount, lastBalanceText } from './portfolio-shared.js';

const RESULT = { refused: 'Não registrado', unknown: 'O servidor não confirmou', waiting: 'Ainda não enviado' };

/** @param {{ result: object, facilities: object[], on?: string|null }} options leitura da carteira, as operações do recorte aberto nela e a data já pedida no link. */
export function openBalanceBatch(ctx, entities, { result, facilities, on = null }) {
  const today = todayIso();
  const { ready, ending } = operationsToBalance({ facilities, balances: result.balances ?? [], leftovers: result.leftovers, due: result.due_since_balance, ahead: result.debt_schedule?.items, today });
  const items = ready.map((row) => ({ ...row, state: null, sent: null, reason: null, before: 0 }));
  const area = el('div', { class: 'stack import-area', 'aria-live': 'polite' });
  const flags = { dirty: false, wrote: false, saving: false };
  const money = (item, value) => amount(value, item.facility.currency, 2);

  // ------------------------------------------------------------ preencher
  const asOf = el('input', { type: 'date', name: 'as_of', max: today, required: true, value: /^\d{4}-\d{2}-\d{2}$/.test(on ?? '') && on <= today ? on : null });
  const source = picker([['declared', SOURCES.declared], ['statement', SOURCES.statement]]);
  const reference = el('input', { maxlength: '300', placeholder: 'Ex.: extratos de fechamento do mês' });
  const day = field({ label: 'Data dos saldos', control: asOf, required: true, hint: 'A mesma para todos os valores abaixo.' });
  const common = el('div', { class: 'batch-fields' }, [day, field({ label: 'Origem', control: source }), field({ label: 'Referência', control: reference, optionalLabel: true })]);

  function row(item) {
    const { facility } = item, unit = facility.currency === 'BRL' ? '' : ` em ${facility.currency}`;
    // Recusado pelo servidor volta com o que a pessoa digitou, para ela mudar só o que precisa.
    const kept = item.state === 'refused' ? item.read?.values : null;
    const c = item.controls = { outstanding: moneyControl({ decimals: 2, value: kept?.outstanding_amount ?? null }), ...(item.uses_limit ? { used: moneyControl({ decimals: 2, value: kept?.used_limit_amount ?? null }) } : {}) };
    item.fields = { outstanding: field({ label: `Saldo devedor${unit}`, control: c.outstanding }), ...(c.used ? { used: field({ label: `Limite usado${unit}`, control: c.used }) } : {}) };
    for (const wrap of Object.values(item.fields)) wrap.addEventListener('input', () => wrap.setError(''));
    return el('fieldset', { class: 'balance-row', dataset: { facility: facility.id } }, [
      el('legend', { class: 'sr-only', text: facility.name }),
      el('div', {}, [el('strong', { text: facility.name }), entities.rows.length > 1 ? el('span', { class: 'row-sub', text: entityName(entities, facility.legal_entity_id) }) : null, el('span', { class: 'row-sub', text: lastBalanceText(item, item.last ? relativeDays(item.last.as_of) : '') }),
        item.state === 'refused' ? el('p', { class: 'callout callout-warning compact', text: `Não registrado. ${item.reason ?? ''}`.trim() }) : null].filter(Boolean)),
      el('div', { class: 'balance-values' }, Object.values(item.fields))]);
  }

  const error = alertBox();
  // Com alguma linha de limite na lista, o saldo devedor fica na mesma coluna em todas.
  const list = el('div', { class: `stack${items.some((item) => item.uses_limit) ? ' with-limit' : ''}` });
  const form = el('form', { class: 'stack', id: 'balance-batch-form', novalidate: true });
  const outside = ending.length ? el('p', { class: 'small', 'data-testid': 'balance-batch-ending' }, [textSpan('Fora desta lista, vencidas ou já substituídas: '),
    ...ending.flatMap((facility, i) => [i ? textSpan(', ') : null, el('a', { href: ctx.href(operationActionHref('encerrar-operacao', facility.id)), text: facility.name })]).filter(Boolean), textSpan('. Confirme se foram quitadas.')]) : null;
  function stepFill() {
    const banks = new Map();
    for (const item of openItems(items)) {
      const name = item.facility.provider_name || 'Instituição não informada';
      banks.set(name, [...(banks.get(name) ?? []), item.node ??= row(item)]);
    }
    list.replaceChildren(...[...banks].map(([name, nodes]) => el('section', { class: 'balance-bank' }, [el('h3', { class: 'card-title', text: name }), ...nodes])));
    error.hidden = true;
    form.replaceChildren(...[mutedText('Copie os saldos dos extratos. O que ficar em branco continua com o último saldo registrado.'), common, list, outside, error,
      el('div', { class: 'form-actions' }, [button('Conferir saldos', { variant: 'primary', type: 'submit', iconName: 'arrowRight' })])].filter(Boolean));
    area.replaceChildren(form);
  }
  onSubmit(form, (event) => {
    event.preventDefault();
    day.setError('');
    if (!asOf.value || asOf.value > today) { day.setError(asOf.value ? 'A data não pode ser futura.' : 'Informe a data dos saldos.'); asOf.focus(); return undefined; }
    if (moneyBlocked(list)) return showError(error, 'Há valor que não foi entendido.');
    const chosen = [], failures = [];
    for (const item of openItems(items)) {
      const read = item.read = readBalance(item, Object.fromEntries(Object.entries(item.controls).map(([key, control]) => [key, control.value])), asOf.value, today);
      for (const [key, wrap] of Object.entries(item.fields)) { wrap.setError(wholeMoney(read?.errors[key] ?? '')); if (read?.errors[key]) failures.push(item.controls[key]); }
      if (read) chosen.push(item);
    }
    if (failures.length) { showError(error, `Confira ${plural(failures.length, 'valor', 'valores')} antes de seguir.`); failures[0].focus(); return undefined; }
    if (!chosen.length) return showError(error, 'Informe o saldo de ao menos uma operação.');
    return stepReview(chosen);
  });

  // ------------------------------------------------------------- conferir
  const value = (item, { outstanding_amount: owed, used_limit_amount: used }, on = null) => el('div', {}, [owed === null ? null : textSpan(money(item, owed)), used === null ? null : el('span', { class: 'row-sub', text: `${money(item, used)} de limite usado` }), on ? el('span', { class: 'row-sub', text: formatDate(on) }) : null].filter(Boolean));
  const move = (item, { delta }) => (delta === null ? '—' : delta === 0 ? 'Sem variação' : `${delta > 0 ? '+' : '−'}${money(item, Math.abs(delta))}`);
  function stepReview(chosen) {
    const title = el('h3', { class: 'card-title', tabindex: '-1', text: 'Confira antes de gravar' }), older = chosen.filter((item) => item.read.change.kind === 'older').length;
    area.replaceChildren(...[title, mutedText(`Saldos de ${formatDate(asOf.value)}. ${SOURCES[source.value]}${reference.value.trim() ? `, ${reference.value.trim()}` : ''}.`),
      el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview' }, [
        el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Operação' }), ...['Saldo novo', 'Antes', 'Variação'].map((text) => el('th', { scope: 'col', class: 'num', text }))])),
        el('tbody', {}, chosen.map((item) => { const { change, notes, values } = item.read; return el('tr', { dataset: { facility: item.facility.id } }, [
          el('td', { 'data-label': 'Operação', class: 'cell-primary' }, [el('strong', { text: item.facility.name }), el('span', { class: 'row-sub', text: item.facility.provider_name || 'Instituição não informada' }),
            change.kind === 'older' ? el('span', { class: 'row-sub warn-text', text: 'Mais antigo que o último registrado: entra no histórico e não muda o saldo atual.' }) : change.kind === 'corrects' ? el('span', { class: 'row-sub', text: 'Corrige o saldo do mesmo dia. O anterior continua no histórico.' }) : null,
            ...notes.map((note) => el('span', { class: `row-sub${note.tone === 'warn' ? ' warn-text' : ''}`, text: wholeMoney(note.text) }))].filter(Boolean)),
          el('td', { 'data-label': 'Saldo novo', class: 'num' }, value(item, values)),
          el('td', { 'data-label': 'Antes', class: 'num' }, change.previous ? value(item, change.previous, change.previous.as_of) : textSpan('Primeiro saldo')),
          el('td', { 'data-label': 'Variação', class: 'num', text: move(item, change) })]); }))])),
      mutedText('Nada foi gravado ainda.'),
      el('div', { class: 'form-actions' }, [button('Voltar e corrigir', { variant: 'ghost', onClick: stepFill }),
        button(`Registrar ${plural(chosen.length, 'saldo', 'saldos')}`, { variant: 'primary', iconName: 'check', onClick: () => {
          words.complete = older === chosen.length ? 'Ficaram no histórico. O saldo atual não mudou.' : 'A dívida, os cenários e o plano de caixa já usam estes saldos.';
          run(chosen);
        } })])]);
    title.focus();
  }

  // --------------------------------------------------------------- gravar
  const recorded = async (item) => {
    const read = await ctx.api(`portfolio?organization_id=${encodeURIComponent(ctx.organization.id)}&horizon_months=12`);
    return Array.isArray(read.balances) ? timesRecorded(read.balances, item.sent) : null;
  };
  /** Resposta que não chegou: o histórico do servidor é lido antes de enviar de novo, para o mesmo saldo não entrar duas vezes. */
  async function saveOne(item, send) {
    let checking = false;
    try {
      if (item.sent) {
        checking = true;
        const now = await recorded(item);
        if (now === null) { item.state = 'unknown'; return null; }
        if (now > item.before) { Object.assign(item, { state: 'done', reason: null }); flags.wrote = true; return null; }
        checking = false;
      }
      item.sent = { facility_id: item.facility.id, as_of: asOf.value, ...item.read.values, source: source.value, source_reference: reference.value.trim() || null };
      item.before = timesRecorded(item.snapshots, item.sent);
      await send('facility-balances', item.sent);
      Object.assign(item, { state: 'done', reason: null }); flags.wrote = true;
      return null;
    } catch (cause) {
      if (checking) item.state = 'unknown';
      else if (notSent(cause)) Object.assign(item, { state: 'waiting', sent: null });
      else if (definite(cause)) Object.assign(item, { state: 'refused', sent: null, reason: cause.message });
      else item.state = 'unknown';
      return stopsBatch(cause);
    }
  }
  const words = { done: (n) => `${plural(n, 'saldo registrado', 'saldos registrados')}.`, none: 'Nenhum saldo registrado ainda.', state: RESULT, complete: null };
  const run = batchRunner({ ctx, area, flags, saveOne, onFix: () => stepFill(), words, next: (chosen) => {
    const owners = [...new Set(chosen.map((item) => item.facility.legal_entity_id ?? null))], entity = owners.length === 1 ? owners[0] : null;
    return linkButton('Conferir com os pagamentos', ctx.href(`/finance/data-quality.html${entity ? `?entidade=${encodeURIComponent(entity)}` : ''}#saldos`), { variant: 'primary' });
  } });

  if (items.length) stepFill();
  else area.replaceChildren(...[emptyState({ compact: true, title: 'Nenhuma operação a atualizar', text: ending.length ? 'As operações ativas deste recorte já venceram ou foram substituídas.' : 'Não há operação ativa neste recorte da carteira.' }), outside].filter(Boolean));
  form.addEventListener('input', () => { flags.dirty = true; error.hidden = true; });
  return batchDrawer({ ctx, area, flags, title: 'Atualizar saldos', subtitle: 'Um saldo por operação, na data do extrato.', unsaved: 'Os saldos digitados ainda não foram gravados.' });
}
