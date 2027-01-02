// Importação de operações de dívida por planilha (CSV/XLSX): arquivo → colunas → prévia por linha → confirmação → resultado.
// A tela não valida nem calcula: quem lê a planilha e decide a situação de cada linha é o servidor
// (`facility-imports/preview`), que refaz a leitura na confirmação. Nada é gravado antes de confirmar.

import { el, icon, cutoffToday, formatDate, moneyIn, uid, plural, textSpan, textItem, enumLabel } from '../core.js';
import { button, drawer, field, confirmDialog, mutedText } from '../ui.js';
import { alertBox, busy, importShell, picker, showError } from './import-common.js';
import { indexerLabel } from './portfolio-shared.js';
import { companyForNew, entitiesReady, entityName } from './entities.js';
import { FACILITY_KINDS } from '../../../lib/finance/portfolio.mjs';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { BATCH_INDEXERS } from '../../../lib/finance/contract-batch.mjs';
import { canLeaveBlank, dayInColumn, FACILITY_IMPORT_CHOICES, FACILITY_IMPORT_FIELDS, FACILITY_IMPORT_LOCKS, FACILITY_IMPORT_ROWS, REQUIRED_FACILITY_FIELDS, ROW_PROBLEMS } from '../../../lib/finance/facility-import-fields.mjs';

const STATE = {
  new: ['Nova operação', 'success'], balance: ['Já registrada, saldo novo', 'accent'], schedule: ['Já registrada, parcelas novas', 'accent'], review: ['Parecida com outra já registrada', 'warning'], duplicate: ['Já registrada', 'neutral'],
  conflicting: ['Difere do registro atual', 'danger'], unresolved: ['Instituição não cadastrada', 'warning'], invalid: ['Com problema', 'danger']
};
const WRITABLE = ['new', 'balance', 'schedule', 'review'];
/** Linha que não pede leitura uma a uma: pronta, ou que só preenche o que estava vazio. Numa planilha longa, só as outras vêm abertas. */
const quiet = (row) => !row.schedule?.missing && (['new', 'balance', 'schedule', 'duplicate'].includes(row.state) || fills(row)), LONG = 40;
/** Operação já registrada em que a planilha só preenche o que estava vazio, com uma escolha que grava isso. */
const fills = (row) => Boolean(row.completes) && row.options.some((key) => key !== 'balance');
const RESULT = {
  imported: 'registrada', updated: 'registro atualizado', balance_recorded: 'saldo novo registrado', schedule_recorded: 'cronograma registrado', updated_without_balance: 'registro atualizado, mas o saldo não foi confirmado; registre-o pela operação', imported_without_balance: 'registrada, mas o saldo não foi confirmado; registre-o pela operação',
  failed: 'não registrada', unknown: 'sem confirmação do servidor; gere a prévia de novo para conferir'
};
const PERIODS = { 1: ['mensal', 'mensais'], 3: ['trimestral', 'trimestrais'], 6: ['semestral', 'semestrais'], 12: ['anual', 'anuais'] };
const PROVIDER_KINDS = [['bank', 'banco'], ['fintech', 'fintech'], ['credit_provider', 'provedor de crédito'], ['other', 'outra instituição']];
const LABEL = Object.fromEntries(FACILITY_IMPORT_FIELDS.map(([key, label]) => [key, label]));
LABEL.legal_entity_id = LABEL.entity;

const rateText = (value) => `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}% a.a.`;

/** O cronograma que entra com a linha, ou por que ela entra sem ele. */
export function scheduleText(schedule) {
  if (!schedule) return null;
  if (schedule.kept) return 'Já tem cronograma: as parcelas da planilha não entram.';
  if (schedule.missing) return `Sem cronograma: ${schedule.missing}.`;
  if (schedule.count === 1) return `Principal em uma parcela, em ${formatDate(schedule.first)}.`;
  return `${schedule.count} parcelas ${PERIODS[schedule.every][1]} de principal, de ${formatDate(schedule.first)} a ${formatDate(schedule.last)}.`;
}

/** Condição legível: só o que a planilha trouxe; o que falta é dito, não preenchido. */
export function conditionText(values) {
  const rate = values.rate_pct_year === undefined ? null : rateText(values.rate_pct_year);
  const spread = values.spread_pct_year === undefined ? null : rateText(values.spread_pct_year);
  const index = values.indexer ? (values.indexer === 'other' ? 'Outro indexador' : indexerLabel(values.indexer)) : null;
  const parts = [index, spread && (index && values.indexer !== 'pre' ? `+ ${spread}` : `spread ${spread}`), rate].filter(Boolean);
  return parts.length ? parts.join(' ') : 'Não informada';
}

export function openFacilityImport(ctx, entities, { entity: focused = '' } = {}) {
  if (!entitiesReady(entities)) return null;
  const shell = importShell({
    ctx, route: 'facility-imports', forbidden: 'Seu papel não permite registrar operações nesta empresa.',
    intro: `CSV ou XLSX, com até ${FACILITY_IMPORT_ROWS} operações. Título acima do cabeçalho e linha de total não atrapalham; célula com fórmula precisa virar valor. Use a planilha que você já tem ou o modelo. Se ela trouxer amortização, próxima parcela e periodicidade, o cronograma entra junto. Nada é gravado antes da sua confirmação.`,
    template: { fields: FACILITY_IMPORT_FIELDS, name: 'modelo-operacoes-de-divida.csv' }, onRead: () => { Object.assign(state, { providerMap: {}, facilityMap: {}, leaveBlank: false }); balanceDay.value = ''; stepTwo(); }
  });
  const { state, area, setStep, failure, numbers } = shell;
  Object.assign(state, { providerMap: {}, facilityMap: {}, selected: new Set(), updates: new Map() });

  // ------------------------------------------------------------ 2. colunas
  const defaultKind = picker([['', 'Informar por linha'], ...Object.entries(FACILITY_KINDS)]);
  const defaultCurrency = picker([['BRL', 'Real (BRL)'], ['USD', 'Dólar (USD)'], ['EUR', 'Euro (EUR)'], ['', 'Informar por linha']]);
  const active = entities.rows.filter((row) => row.status === 'active');
  const defaultEntity = picker([...(entities.scope === 'group' ? [['', 'Nível de grupo']] : []), ...active.map((row) => [row.id, entityName(entities, row.id)])]);
  // A empresa em foco na carteira já vem escolhida; a pessoa confere e pode trocar antes da prévia.
  const starting = companyForNew(entities, focused);
  if (starting) defaultEntity.value = starting;
  const balanceDay = el('input', { type: 'date', class: 'input', max: cutoffToday() });
  const rates = picker([['percent', '2,5 significa 2,5% ao ano'], ['fraction', '0,025 significa 2,5% ao ano']]);
  function stepTwo() {
    setStep(2);
    const columns = shell.columnControls(FACILITY_IMPORT_FIELDS, REQUIRED_FACILITY_FIELDS, { twin: ['contract_number', 'name'] });
    // "Saldo em 31/12/2026" já diz a data: ela vem preenchida e a pessoa confere.
    const dated = () => { const day = dayInColumn(columns.control('outstanding_amount').value); if (day) balanceDay.value = day; };
    columns.control('outstanding_amount').addEventListener('change', dated);
    if (!balanceDay.value) dated();
    const error = alertBox();
    const go = button('Gerar prévia', { variant: 'primary', iconName: 'eye', onClick: () => busy(go, async () => {
      error.hidden = true;
      const problem = columns.read();
      if (problem) return showError(error, problem);
      try { await runPreview(); } catch (cause) { showError(error, failure(cause)); }
      return undefined;
    }) });
    area.replaceChildren(
      el('p', { class: 'small', text: `${state.file.name}: ${plural(state.inspection.row_count, 'linha', 'linhas')} e ${plural(state.inspection.columns.length, 'coluna', 'colunas')}. As colunas de nome conhecido já vieram relacionadas; confira cada uma.` }),
      ...shell.reading(),
      el('div', { class: 'import-mapping' }, columns.nodes),
      el('h3', { class: 'small', text: 'Quando a planilha não informa' }),
      el('div', { class: 'import-mapping' }, [
        field({ label: 'Tipo da operação', control: defaultKind }), field({ label: 'Moeda das linhas sem moeda', control: defaultCurrency }),
        ...(entities.rows.length ? [field({ label: 'Empresa das linhas sem empresa', control: defaultEntity })] : []), field({ label: 'Data dos saldos sem data', control: balanceDay, optionalLabel: true, hint: 'O dia a que os saldos da planilha se referem.' }), field({ label: 'Como ler as taxas', control: rates })]),
      error, el('div', { class: 'form-actions' }, [button('Voltar', { variant: 'ghost', onClick: shell.start }), go]));
  }
  const request = () => ({
    ...shell.payload(), mapping: state.mapping, number_format: numbers.value, rate_format: rates.value, ...(state.leaveBlank ? { leave_blank: true } : {}), provider_map: state.providerMap, facility_map: state.facilityMap,
    defaults: Object.fromEntries([['kind', defaultKind.value], ['currency', defaultCurrency.value], ['legal_entity_id', entities.rows.length ? defaultEntity.value : ''], ['balance_as_of', balanceDay.value]].filter(([, value]) => value))
  });
  async function runPreview() {
    state.preview = (await ctx.send('facility-imports/preview', request())).preview;
    state.selected = new Set(state.preview.rows.filter((row) => ['new', 'balance', 'schedule'].includes(row.state)).map((row) => row.line));
    state.updates = new Map(); state.unfolded = false;
    stepThree();
  }

  // ------------------------------------------------------------- 3. prévia
  // Instituições da planilha sem cadastro: a pessoa escolhe uma existente ou cadastra com o tipo que declarar.
  function providersPanel(error) {
    const pending = state.preview.unresolved_providers;
    if (!pending.length) return null;
    const existing = (ctx.data.providers || []).map((row) => [row.id, row.name]);
    const canCreate = ctx.can('create_rfq');
    const controls = pending.map((row) => {
      const control = picker([['', 'Escolha uma opção'], ...(canCreate ? PROVIDER_KINDS.map(([kind, label]) => [`new:${kind}`, `Cadastrar como ${label}`]) : []), ...existing]);
      return { row, control, keys: {} };
    });
    const apply = button('Aplicar e atualizar prévia', { onClick: () => busy(apply, async () => {
      error.hidden = true;
      const chosen = controls.filter(({ control }) => control.value);
      if (!chosen.length) return showError(error, 'Escolha o que fazer com ao menos uma instituição.');
      try {
        for (const { row, control, keys } of chosen) {
          let id = control.value;
          if (id.startsWith('new:')) {
            const created = await ctx.send('providers', { organization_id: ctx.organization.id, name: row.name, kind: id.slice(4), request_key: (keys[id] ||= uid()) });
            id = created.id;
          }
          state.providerMap[row.key] = id;
        }
        await runPreview();
      } catch (cause) { showError(error, failure(cause)); }
      return undefined;
    }) });
    return el('section', { class: 'callout callout-warning stack-sm', 'aria-label': 'Instituições sem cadastro' }, [
      el('strong', { text: plural(pending.length, 'instituição da planilha sem cadastro', 'instituições da planilha sem cadastro') }),
      el('div', { class: 'import-mapping' }, controls.map(({ row, control }) => field({ label: row.name, control, hint: `Usada em ${plural(row.lines.length, 'linha', 'linhas')}.` }))),
      el('div', { class: 'form-actions' }, [apply])]);
  }
  /** Linha barrada só por célula opcional que não deu para ler: a pessoa escolhe entre ajustar a planilha e registrar sem o dado. */
  function blanksPanel(error) {
    const stuck = state.preview.rows.filter((row) => row.state === 'invalid' && row.errors.every(canLeaveBlank)).length;
    if (!stuck && !state.leaveBlank) return null;
    const left = state.preview.rows.filter((row) => row.left?.length).length;
    if (state.leaveBlank && !left) return null;
    const apply = button(state.leaveBlank ? 'Voltar a exigir estes dados' : 'Registrar sem estes dados', { size: 'sm', onClick: () => busy(apply, async () => {
      state.leaveBlank = !state.leaveBlank;
      try { await runPreview(); } catch (cause) { state.leaveBlank = !state.leaveBlank; showError(error, failure(cause)); }
    }) });
    return el('section', { class: `callout callout-${state.leaveBlank ? 'info' : 'warning'} stack-sm`, 'aria-label': 'Dados que não deu para ler', 'data-testid': 'import-blanks' }, [
      textSpan(state.leaveBlank ? `${plural(left, 'operação entra', 'operações entram')} sem os dados que não deu para ler. Eles aparecem como falta até alguém completar.`
        : `${plural(stuck, 'linha não entra', 'linhas não entram')} só por causa de dado opcional que não deu para ler. Ajuste a planilha ou registre sem estes dados, que ficam como falta.`),
      el('div', {}, apply)]);
  }
  /** Operações já registradas em que a planilha só preenche o que estava vazio: uma escolha serve para todas. */
  function completesPanel() {
    const rows = state.preview.rows.filter(fills), done = rows.every((row) => state.updates.has(row.line));
    if (rows.length < 2) return null;
    const all = button(done ? 'Não completar' : `Completar ${rows.length} registros`, { size: 'sm', onClick: () => {
      for (const row of rows) if (done) state.updates.delete(row.line); else state.updates.set(row.line, row.options.includes('update') ? 'update' : 'schedule');
      stepThree();
    } });
    return el('section', { class: 'callout callout-info stack-sm', 'aria-label': 'Registros a completar', 'data-testid': 'import-completes' }, [
      textSpan(done ? `${rows.length} registros serão completados quando você confirmar. Nada do que já está neles muda.` : `Em ${rows.length} operações já registradas, a planilha só preenche o que estava vazio. Nada do que está lá muda.`), el('div', {}, all)]);
  }
  /** Quantas operações entram com as parcelas e quantas ficam sem, para a pessoa não descobrir depois, linha por linha. */
  function schedulesNote() {
    const rows = state.preview.rows.filter((row) => row.schedule), built = rows.filter((row) => row.schedule.count).length, missing = rows.filter((row) => row.schedule.missing).length, kept = rows.filter((row) => row.schedule.kept).length;
    const parts = [built && `${plural(built, 'operação vem', 'operações vêm')} com as parcelas`, missing && `${missing} sem, com o motivo na linha`, kept && `${kept} já ${kept === 1 ? 'tem cronograma e fica' : 'têm cronograma e ficam'} como ${kept === 1 ? 'está' : 'estão'}`].filter(Boolean);
    return parts.length ? el('p', { class: 'small', 'data-testid': 'import-schedules', text: `Cronogramas: ${parts.join('; ')}. ${built ? 'O principal repartido é o saldo devedor; juros não entram, e dia que não é útil não é ajustado.' : ''}`.trim() }) : null;
  }
  const leftText = (left) => {
    const share = left.some(({ code }) => code === 'indexer_percentage'), fields = left.filter(({ code }) => code !== 'indexer_percentage').map(({ field }) => LABEL[field]);
    return [fields.length ? `Entra sem: ${fields.join(', ')}.` : null, share ? 'O percentual do índice fica para os termos do contrato.' : null].filter(Boolean).join(' ');
  };
  function problems(row, error) {
    if (row.errors.length && row.state !== 'review') {
      return el('ul', { class: 'plain-list small' }, row.errors.map((item) => textItem(`${item.column || LABEL[item.field] || 'Linha'}: ${ROW_PROBLEMS[item.code] || 'Confira o valor'}${item.line ? ` (linha ${item.line})` : ''}.`)));
    }
    if (row.state === 'conflicting') return difference(row);
    if (row.state === 'balance') return el('span', { class: 'small', text: balanceText(row) });
    if (row.state === 'review') {
      const same = button('É a mesma operação', { size: 'sm', onClick: () => busy(same, async () => {
        state.facilityMap[row.key] = row.similar_id;
        try { await runPreview(); } catch (cause) { delete state.facilityMap[row.key]; showError(error, failure(cause)); }
      }) });
      return [el('span', { class: 'small', text: `Parece a operação "${row.similar}". Se for a mesma, use o registro que já existe. Se for outra, ${row.incomplete ? 'inclua na planilha o tipo, a moeda e o principal ou limite' : 'marque a linha'}.` }), el('div', { class: 'form-actions' }, [same])];
    }
    return null;
  }
  const shown = (field, value, currency) => (value === null || value === undefined ? 'não informado' : field === 'legal_entity_id' ? entityName(entities, value) : field === 'kind' ? FACILITY_KINDS[value] ?? 'outro tipo'
    : field === 'indexer' ? conditionText({ indexer: value }) : field === 'amortization' ? enumLabel(value) : field.endsWith('_pct_year') ? rateText(value) : ['approved_limit', 'principal_amount'].includes(field) ? moneyIn(value, currency) : ['starts_on', 'maturity_on'].includes(field) ? formatDate(value) : String(value));
  /** O saldo da planilha contra o último registrado. A variação vem pronta do servidor. */
  function balanceText({ balance, values }) {
    if (!balance?.previous) return 'Primeiro saldo desta operação.';
    const last = balance.previous.outstanding_amount ?? balance.previous.used_limit_amount;
    const before = `${last === null ? 'sem valor' : moneyIn(last, values.currency)} em ${formatDate(balance.previous.as_of)}`;
    const move = balance.delta === null ? '' : balance.delta === 0 ? ' Sem variação.' : ` ${balance.delta > 0 ? 'Aumento' : 'Redução'} de ${moneyIn(Math.abs(balance.delta), values.currency)}.`;
    return { newer: `Último registrado: ${before}.${move}`, corrects: `Corrige o saldo do mesmo dia: era ${before}. O anterior continua no histórico.`,
      older: `Mais antigo que o último registrado, de ${formatDate(balance.previous.as_of)}. Entra no histórico e não muda o saldo atual.` }[balance.kind];
  }
  /** Campo a campo: o que está registrado e o que a planilha traz. A pessoa decide o que entra; sem escolha, nada muda. */
  function difference(row) {
    const choice = picker([['', 'Manter o registro como está'], ...row.options.map((key) => [key, key === 'update' && row.completes ? 'Completar o registro com a planilha' : FACILITY_IMPORT_CHOICES[key]])], { 'aria-label': `O que fazer com a linha ${row.line}` });
    choice.value = state.updates.get(row.line) ?? '';
    choice.addEventListener('change', () => { if (choice.value) state.updates.set(row.line, choice.value); else state.updates.delete(row.line); sync(); });
    return [
      el('ul', { class: 'plain-list small', 'aria-label': 'Diferenças do registro' }, row.changes.map(({ field, current, incoming }) => textItem(incoming === null ? `${LABEL[field]}: ${shown(field, current)} sai do registro, porque o indexador mudou` : `${LABEL[field] || 'Campo'}: ${shown(field, current, row.current.currency)} no registro, ${shown(field, incoming, row.values.currency)} na planilha`))),
      row.balance ? el('span', { class: 'small', text: balanceText(row) }) : null, row.locked ? el('span', { class: 'small', text: FACILITY_IMPORT_LOCKS[row.locked] }) : null,
      row.options.length ? choice : null];
  }
  let sync = () => {};
  function stepThree() {
    setStep(3);
    const { preview } = state;
    const error = alertBox();
    const count = el('p', { class: 'small', role: 'status' });
    const confirm = button('Registrar operações', { variant: 'primary', iconName: 'check' });
    const chosen = () => state.selected.size + state.updates.size, boxes = new Map();
    // A caixa acompanha a escolha da linha: marcada é o que vai ser gravado, também quando a escolha é completar ou atualizar.
    sync = () => { for (const [line, box] of boxes) box.checked = state.selected.has(line) || state.updates.has(line); count.textContent = `${plural(chosen(), 'linha selecionada', 'linhas selecionadas')} para gravar.`; confirm.disabled = !chosen(); };
    const row = (item) => {
      const [label, tone] = item.completes ? ['Completa o registro', 'accent'] : STATE[item.state] || ['Situação desconhecida', 'neutral'];
      // Operação já registrada: as condições da linha são as do registro; as da planilha aparecem como diferença.
      const v = item.values, terms = item.current ? Object.fromEntries(Object.entries(item.current).map(([key, value]) => [key, value ?? undefined])) : v;
      const box = el('input', { type: 'checkbox', 'aria-label': `Registrar linha ${item.line}`, disabled: !WRITABLE.includes(item.state) || item.incomplete });
      boxes.set(item.line, box);
      box.addEventListener('change', () => { if (box.checked) state.selected.add(item.line); else state.selected.delete(item.line); sync(); });
      const contracted = terms.principal_amount ?? terms.approved_limit;
      const balance = v.outstanding_amount ?? v.used_limit_amount;
      return el('tr', { dataset: { line: String(item.line), state: item.state } }, [
        el('td', { 'data-label': 'Registrar' }, box),
        el('td', { 'data-label': 'Operação', class: 'cell-primary' }, [el('strong', { text: v.name || 'Sem nome' }), el('span', { class: 'row-sub', text: [item.provider_name, v.contract_number && v.contract_number !== v.name && `contrato ${v.contract_number}`, v.legal_entity_id && entityName(entities, v.legal_entity_id), `linha ${item.line}`].filter(Boolean).join(' · ') })]),
        el('td', { 'data-label': 'Situação' }, el('div', { class: 'stack-sm' }, [el('span', { class: `tag tag-${tone}`, text: label }), problems(item, error), item.left?.length ? el('span', { class: 'small', text: leftText(item.left) }) : null,
          item.schedule && !item.schedule.kept && item.state !== 'invalid' ? el('span', { class: 'small', text: scheduleText(item.schedule) }) : null].flat().filter(Boolean))),
        el('td', { 'data-label': 'Condição', text: `${conditionText(terms)}${terms.amortization ? ` · ${enumLabel(terms.amortization)}` : ''}` }),
        el('td', { 'data-label': 'Principal ou limite', class: 'num', text: moneyIn(contracted, terms.currency) || 'Não informado' }),
        el('td', { 'data-label': 'Saldo ou uso', class: 'num', text: balance === undefined ? 'Não informado' : `${moneyIn(balance, v.currency)}${v.balance_as_of ? ` em ${formatDate(v.balance_as_of)}` : ''}` }),
        el('td', { 'data-label': 'Vencimento', text: terms.maturity_on ? formatDate(terms.maturity_on) : 'Não informado' })
      ]);
    };
    confirm.addEventListener('click', async () => {
      const changing = [...state.updates.values()].filter((action) => action === 'update').length;
      const ok = await confirmDialog({ title: `Registrar ${plural(chosen(), 'linha', 'linhas')}?`, description: `O servidor relê a planilha. Se algo mudou desde a prévia, nada é gravado. ${changing ? `${plural(changing, 'operação já registrada será atualizada', 'operações já registradas serão atualizadas')} com o que a planilha informa; o valor anterior continua no histórico.` : 'Condições de operações já registradas não são alteradas.'}`, confirmLabel: 'Registrar' });
      if (!ok) return;
      await busy(confirm, async () => {
        try {
          stepFour(await ctx.send('facility-imports/confirm', { ...request(), confirmation: true, preview_fingerprint: preview.fingerprint, selected_lines: [...state.selected].sort((a, b) => a - b),
            ...(state.updates.size ? { updates: Object.fromEntries(state.updates) } : {}) }));
        } catch (cause) { showError(error, failure(cause)); }
      });
    });
    const totals = preview.totals.map((total) => textItem(`${total.currency}: ${total.outstanding === null ? 'nenhum saldo informado' : `saldo devedor de ${moneyIn(total.outstanding, total.currency)}`} em ${plural(total.rows, 'operação', 'operações')}${total.without_outstanding && total.outstanding !== null ? `, ${total.without_outstanding} sem saldo` : ''}`));
    const panel = providersPanel(error);
    // Planilha longa: primeiro o que pede conferência, e o que está pronto fica a um toque. Os totais acima contam todas.
    const others = preview.rows.filter((item) => !quiet(item)), folded = preview.rows.length - others.length > LONG && !state.unfolded;
    const shown = folded ? others : preview.rows;
    const unfold = folded ? el('div', { class: 'stack-sm' }, [mutedText(others.length ? `Abaixo, só ${others.length === 1 ? 'a linha que pede' : `as ${others.length} linhas que pedem`} conferência.` : 'Nenhuma linha pede conferência.'), button(`Ver todas as ${preview.rows.length} linhas`, { size: 'sm', onClick: () => { state.unfolded = true; stepThree(); } })]) : null;
    const filling = preview.rows.filter((item) => item.completes).length, counts = { ...preview.stats, conflicting: (preview.stats.conflicting ?? 0) - filling };
    area.replaceChildren(...[
      el('ul', { class: 'import-stats', 'aria-label': 'Resumo da prévia' }, [...Object.entries(STATE).map(([key, [label, tone]]) => [label, tone, counts[key]]), ['Completa o registro', 'accent', filling]].filter(([, , n]) => n).map(([label, tone, n]) => el('li', { class: `tag tag-${tone}`, text: `${label}: ${n}` }))),
      panel, blanksPanel(error), completesPanel(), schedulesNote(),
      totals.length ? el('section', { class: 'stack-sm', 'aria-label': 'Totais para conferência' }, [el('h3', { class: 'small', text: 'Confira com o seu controle' }), el('ul', { class: 'plain-list small' }, totals)]) : null,
      unfold, shown.length ? el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview' }, [
        el('thead', {}, el('tr', {}, ['Registrar', 'Operação', 'Situação', 'Condição', 'Principal ou limite', 'Saldo ou uso', 'Vencimento'].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, shown.map(row))])) : null,
      absentPanel(preview.absent ?? []),
      count, error, el('div', { class: 'form-actions' }, [button('Voltar às colunas', { variant: 'ghost', onClick: stepTwo }), confirm])
    ].filter(Boolean));
    sync();
  }

  /** O que já está registrado e não veio desta vez: a planilha pode estar incompleta, ou a dívida pode ter sido quitada. */
  function absentPanel(rows) {
    if (!rows.length) return null;
    return el('details', { class: 'import-absent' }, [
      el('summary', { class: 'small', text: `${plural(rows.length, 'operação registrada não veio', 'operações registradas não vieram')} nesta planilha` }),
      el('ul', { class: 'plain-list small' }, rows.map((row) => textItem([row.name, row.provider_name, row.legal_entity_id && entityName(entities, row.legal_entity_id)].filter(Boolean).join(' · ')))),
      mutedText('Continuam ativas, com o último saldo. Se alguma foi quitada, encerre-a no registro dela.')]);
  }

  // ---------------------------------------------------------- 4. resultado
  function stepFour(out) {
    setStep(4);
    const clean = !out.failed && !out.unknown && !out.without_balance && !out.without_schedule;
    const parts = [out.imported && plural(out.imported, 'operação registrada', 'operações registradas'), out.updated && plural(out.updated, 'operação atualizada', 'operações atualizadas'), out.balances && plural(out.balances, 'saldo novo registrado', 'saldos novos registrados'),
      out.schedules && plural(out.schedules, 'cronograma registrado', 'cronogramas registrados'),
      out.failed && plural(out.failed, 'linha não registrada', 'linhas não registradas'), out.unknown && plural(out.unknown, 'linha sem confirmação', 'linhas sem confirmação')].filter(Boolean);
    const entity = [...new Set(state.preview.rows.filter((row) => out.rows.some((done) => done.line === row.line && done.facility_id)).map((row) => row.values.legal_entity_id).filter(Boolean))];
    // Sem os termos do contrato, a operação em CDI ou IPCA entra na posição mas o efeito do índice não é calculado.
    const contracts = ctx.can('create_rfq') && state.preview.rows.some((row) => BATCH_INDEXERS.includes(row.values.indexer) && out.rows.some((done) => done.line === row.line && done.state === 'imported'));
    const pending = clean ? [] : out.rows.filter((row) => row.schedule === 'failed' || !['imported', 'updated', 'balance_recorded', 'schedule_recorded'].includes(row.state));
    // Cronograma que falta: a operação entrou sem ele, e a planilha não disse o bastante para montar.
    const unscheduled = out.rows.some((row) => row.facility_id && row.schedule !== 'recorded' && !state.preview.rows.find((item) => item.line === row.line)?.scheduled);
    area.replaceChildren(
      el('div', { class: `callout callout-${clean ? 'success' : 'warning'}`, role: 'status' }, [icon(clean ? 'checkCircle' : 'alert', { size: 16 }), textSpan(`${parts.join(', ')}.`)]),
      ...(pending.length ? [el('ul', { class: 'plain-list small' }, pending.map((row) => textItem(`Linha ${row.line}, ${row.name}: ${RESULT[row.state] || 'confira'}${row.schedule === 'failed' ? ', mas o cronograma não foi confirmado; registre-o pela operação' : ''}${row.reason ? `. ${row.reason}` : ''}`)))] : []),
      mutedText(`A posição econômica já lê estas operações. ${unscheduled ? 'Falta o cronograma de amortização das que entraram sem parcelas. ' : ''}No CDI e no IPCA, os termos do contrato não vêm desta planilha.`),
      el('div', { class: 'form-actions' }, [
        button('Importar outra planilha', { variant: 'ghost', onClick: shell.restart }),
        ...(contracts ? [el('a', { class: 'btn btn-secondary', href: ctx.href(portfolioHref(entity.length === 1 ? entity[0] : null, 'registrar-contratos')) }, el('span', { class: 'btn-label', text: 'Registrar contratos' }))] : []),
        ...(unscheduled ? [el('a', { class: 'btn btn-secondary', href: ctx.href(portfolioHref(entity.length === 1 ? entity[0] : null, 'registrar-cronogramas')) }, el('span', { class: 'btn-label', text: 'Registrar cronogramas' }))] : []),
        // Saldo novo só diz alguma coisa contra o anterior e o que foi pago entre os dois.
        ...(out.balances || out.updated ? [el('a', { class: 'btn btn-secondary', href: ctx.href('/finance/data-quality.html#saldos') }, el('span', { class: 'btn-label', text: 'Conferir saldos e pagamentos' }))] : []),
        ...(entity.length ? [el('a', { class: 'btn btn-primary', href: ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(entity[0])}`) }, el('span', { class: 'btn-label', text: 'Ver posição econômica' }))] : [])]));
    state.wrote = true; state.open = false;
  }

  shell.start();
  return drawer({
    title: 'Importar dívidas de uma planilha', subtitle: 'Empréstimos, linhas e saldos, com prévia antes de gravar.', className: 'drawer-wide import-drawer',
    body: el('div', { class: 'stack' }, [shell.steps, area]), onClose: () => { if (state.wrote) ctx.reload(); }, confirmClose: shell.confirmClose
  });
}
