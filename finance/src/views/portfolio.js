// Carteira: dívida, limites e garantias.
//
// Visão de procurement e relacionamento, não ledger: saldo e uso de limite são fotografias datadas registradas pela empresa
// (com origem), e toda visão é por moeda; nada é somado entre moedas. Ausência de dado aparece como ausência. Nenhuma métrica
// é nota, risco ou recomendação. A tela abre na posição e na lista de operações; o resto vem por aba, montado ao abrir.
import { el, icon, formatDate, percent, plural, relativeDays, daysUntil, textSpan, textStrong, todayIso } from '../core.js';
import { button, card, linkButton, tag, tabs, menu, emptyState, errorState, loading, mutedText, toastError } from '../ui.js';
import { FACILITY_KINDS, GUARANTEE_KINDS } from '../../../lib/finance/portfolio.mjs';
import { filterCount, groupOperations, limitPosition, monthlyPrincipal, operationRows, visibleOperations, OPERATION_FILTERS, OPERATION_GROUPS } from '../../../lib/finance/portfolio-view.mjs';
import { batchIndexers, indexersText, operationsWithoutContract } from '../../../lib/finance/contract-batch.mjs';
import { operationsWithoutSchedule } from '../../../lib/finance/schedule-batch.mjs';
import { requestedOperationAction } from '../../../lib/finance/intent-actions.mjs';
import { SCHEDULE_COVERAGE } from '../../../lib/finance/schedule-import-fields.mjs';
import { ALL, companyForNew, loadEntities, entityName, entityContextSelect, inCompany, inContext, linkedEntity, outsideFocus, selectedEntity } from './entities.js';
import { SOURCES, amount, indexerLabel, rateText } from './portfolio-shared.js';
import { replacementLabel } from '../../../lib/finance/operation-endings-copy.mjs';
import { LEFTOVER_UNREAD, leftoverLabel } from '../../../lib/finance/operation-leftovers-copy.mjs';

const forms = () => import('./portfolio-forms.js');
const HORIZONS = [3, 6, 12, 18, 24, 36];
const MONTHS_SHOWN = 12;
const NEAR_DAYS = 90;
const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const READ_PARTS = { facilities: 'das operações', balances: 'dos saldos', repayments: 'das parcelas', guarantees: 'das garantias', providers: 'das instituições' };
const STATUS = { prospective: 'Em prospecção', matured: 'Encerrada', cancelled: 'Cancelada' };
const INDEX_LABEL = { cdi: 'CDI', selic: 'Selic', ipca: 'IPCA', sofr: 'SOFR', tr: 'TR', tjlp: 'TJLP', usd: 'Variação cambial (USD)' };
const pct = (value) => (value === null || value === undefined ? 'não informado' : `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value)}% a.a.`);
const monthName = (month) => new Date(`${month}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '');
const soft = (text) => mutedText(text, 'span');
const cell = (label, content, attrs = {}) => el('td', { 'data-label': label, ...attrs }, [content].flat().filter(Boolean));

// ------------------------------------------------------------------ estado
// Filtro, grupo e busca ficam no endereço: gravar um saldo, recarregar ou mandar o link mantém a consulta.
function readState() {
  const params = new URLSearchParams(location.search);
  const pick = (key, allowed, fallback) => (allowed.includes(params.get(key)) ? params.get(key) : fallback);
  return { filter: pick('filtro', OPERATION_FILTERS, 'todas'), group: pick('grupo', OPERATION_GROUPS, ''), q: (params.get('busca') ?? '').slice(0, 80) };
}
function writeState({ filter, group, q }) {
  const url = new URL(location.href);
  for (const [key, value] of [['filtro', filter === 'todas' ? '' : filter], ['grupo', group], ['busca', q]]) { if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); }
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}
// O pedido sai do endereço ao abrir: recarregar a página não reabre o formulário.
function takeOperationAction() {
  const action = requestedOperationAction(location.search, location.hash);
  if (!action) return null;
  const url = new URL(location.href);
  const fromCentral = url.searchParams.get('de') === 'central';
  for (const key of ['acao', 'de']) url.searchParams.delete(key);
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  return { ...action, fromCentral };
}

export async function portfolio(ctx) {
  const entities = await loadEntities(ctx);
  // Quem chega de uma tela econômica continua na mesma empresa: a lista, os totais e o registro novo seguem o link.
  const linked = linkedEntity(entities), focus = entities.failed ? ALL : linked ?? selectedEntity();
  const manage = ctx.can('edit_profile');
  const root = el('div', { class: 'stack portfolio' }, loading('Carregando a carteira…'));
  const state = readState();
  const shocks = { cdi: 1 };
  let horizon = 12;
  let result = null;
  let set = null;
  let operationAction = takeOperationAction();
  let settle;
  const ready = new Promise((resolve) => { settle = resolve; });

  // ---------------------------------------------------------------- ações
  const act = (run) => () => Promise.all([forms(), ready]).then(([module]) => run(module)).catch(toastError);
  // Sem nenhuma empresa cadastrada, a dívida ficaria no nível do grupo, fora do Twin e dos cenários: o cadastro da empresa vem antes.
  const inFocus = (list = entities) => ({ entity: companyForNew(list, focus) });
  const register = () => inCompany(ctx, entities, async (list) => (await forms()).facilityForm(ctx, list, null, null, inFocus(list))).catch(toastError);
  const importSheet = () => inCompany(ctx, entities, async (list) => (await import('./facility-import.js')).openFacilityImport(ctx, list, inFocus(list))).catch(toastError);
  const importSchedules = act((m) => { set?.select('vencimentos'); m.importSchedules(ctx, entities, scoped(result.facilities)); });
  const importPayments = act((m) => m.importPayments(ctx, entities, scoped(result.facilities)));
  // Contrato é registro de quem contrata; ligar a operação a ele é da carteira. O passo pede os dois.
  const contracts = manage && ctx.can('create_rfq');
  const registerContracts = () => ready.then(() => import('./contract-batch.js')).then((m) => m.openContractBatch(ctx, entities, { facilities: scoped(result.facilities) })).catch(toastError);
  const registerSchedules = () => ready.then(() => import('./schedule-batch.js')).then((m) => m.openScheduleBatch(ctx, entities, { facilities: scoped(result.facilities), declared: result.debt_schedule?.items ?? [] })).catch(toastError);
  const updateBalances = () => ready.then(() => import('./balance-batch.js')).then((m) => m.openBalanceBatch(ctx, entities, { result, facilities: scoped(result.facilities), on: new URLSearchParams(location.search).get('em') })).catch(toastError);
  const registerPayments = () => ready.then(() => import('./payment-batch.js')).then((m) => m.openPaymentBatch(ctx, entities, { facilities: scoped(result.facilities), entity: focus })).catch(toastError);
  // Conferir é de quem gere a equipe, como no painel da operação.
  const reviewPayments = () => ready.then(() => import('./payment-review.js')).then((m) => m.openPaymentReview(ctx, entities, { facilities: scoped(result.facilities) })).catch(toastError);
  const guarantee = (row = null) => act((m) => m.guaranteeForm(ctx, entities, row, result, inFocus()))();
  const more = menu('Mais ações da carteira', [
    ...(manage ? [{ label: 'Atualizar saldos', icon: 'refresh', onClick: updateBalances, attrs: { 'data-intent': 'atualizar-saldos' } },
      { label: 'Registrar pagamentos', icon: 'check', onClick: registerPayments, attrs: { 'data-intent': 'registrar-pagamentos' } },
      ...(ctx.can('create_rfq') ? [{ label: 'Conferir pagamentos', icon: 'eye', onClick: reviewPayments, attrs: { 'data-intent': 'conferir-pagamentos' } }] : []),
      { label: 'Importar planilha', icon: 'download', onClick: importSheet, attrs: { 'data-intent': 'importar-dividas' } },
      { label: 'Importar cronogramas', icon: 'download', onClick: importSchedules, attrs: { 'data-intent': 'importar-cronogramas' } },
      { label: 'Registrar cronogramas', icon: 'calendar', onClick: registerSchedules, attrs: { 'data-intent': 'registrar-cronogramas' } },
      { label: 'Importar pagamentos', icon: 'download', onClick: importPayments, attrs: { 'data-intent': 'importar-pagamentos' } },
      ...(contracts ? [{ label: 'Registrar contratos de CDI e IPCA', icon: 'briefcase', onClick: registerContracts, attrs: { 'data-intent': 'registrar-contratos' } }] : []),
      { label: 'Registrar garantia', icon: 'shield', onClick: () => guarantee() }] : []),
    { label: 'Analisar com IA', icon: 'sparkles', href: ctx.href(`/finance/economic-center.html?pergunta=${encodeURIComponent('Faça uma análise da composição do endividamento, da concentração e dos vencimentos desta carteira.')}`) }
  ], { visibleLabel: 'Mais' });
  ctx.header({ title: 'Dívida, limites e garantias', subtitle: 'Quanto a empresa deve, a quem e até quando, por moeda.', actions: [
    entityContextSelect(entities, { linked, onChange: () => ctx.rerender() }), more,
    manage ? button('Registrar operação', { variant: 'primary', iconName: 'plus', attrs: { 'data-intent': 'registrar-facility' }, onClick: register }) : null].filter(Boolean) });

  // --------------------------------------------------------------- leitura
  const scoped = (rows) => rows.filter((row) => inContext(entities, row, focus));
  // A garantia é da empresa da dívida que ela cobre, mesmo registrada antes de a operação mudar de empresa.
  const coveredHere = () => result.guarantees.filter((row) => inContext(entities, { legal_entity_id: row.owner_entity_id ?? null }, focus));
  const read = () => {
    const query = Object.entries(shocks).map(([key, value]) => `&shock_${key}=${encodeURIComponent(value)}`).join('');
    return ctx.api(`portfolio?organization_id=${ctx.orgId}&horizon_months=${horizon}${focus ? `&legal_entity_id=${encodeURIComponent(focus)}` : ''}${query}`);
  };
  const load = async () => {
    try {
      result = await read();
      root.replaceChildren(...render());
      settle();
      openRequested();
    } catch (error) {
      root.replaceChildren(error.status === 404 ? emptyState({ title: 'Carteira indisponível neste ambiente', iconName: 'layers', text: 'A visão de dívida e limites não está disponível aqui.' }) : errorState({ error, onRetry: load }));
    }
  };
  // Mudar horizonte ou variação relê e redesenha só o que depende disso: aba, filtros e rolagem ficam onde estavam.
  const redraw = async (...parts) => {
    for (const part of parts) part.node?.setAttribute('aria-busy', 'true');
    try { result = await read(); for (const part of parts) part.draw(); } catch (error) { toastError(error); } finally { for (const part of parts) part.node?.removeAttribute('aria-busy'); }
  };
  // Os dois registros que parecem a mesma dívida, lado a lado. O aviso fica no mais recente.
  const firstOf = (id) => result.repeated?.find((row) => row.facility_id === id)?.first_id ?? null;
  const compareRepeated = (id) => act(async (m) => {
    const [facility, first] = [id, firstOf(id)].map((key) => result.facilities.find((row) => row.id === key));
    if (!facility || !first) return;
    const { openRepeatedOperation } = await import('./repeated-operation.js');
    await openRepeatedOperation(ctx, { rows: [first, facility], balances: result.balances, edit: (row) => m.facilityForm(ctx, entities, row, null, { guarantees: result.guarantees }).querySelector('[name="source_reference"]')?.focus() });
  });
  const slot = (attrs, build) => { const part = { node: el('div', attrs), draw: () => part.node.replaceChildren(...build().filter(Boolean)) }; part.draw(); return part; };

  function openRequested() {
    if (!operationAction) return;
    const { action, facility_id: id, fromCentral } = operationAction;
    operationAction = null;
    const facility = manage ? result.facilities.find((row) => row.id === id) : null;
    if (!facility) return;
    act((m) => {
      if (fromCentral) m.resolvingFromCentral(id);
      ({ 'registrar-saldo': () => m.balanceForm(ctx, facility, result), 'registrar-cronograma': () => m.scheduleForm(ctx, entities, result.facilities, facility), 'completar-operacao': () => m.facilityForm(ctx, entities, facility, null, { guarantees: result.guarantees }), 'vincular-contrato': () => m.facilityForm(ctx, entities, facility, null, { guarantees: result.guarantees }).querySelector('[name="contract_id"]')?.focus(),
        'comparar-operacao': () => compareRepeated(id)(), 'registrar-pagamento': () => m.registerPayment(ctx, facility),
        'encerrar-operacao': () => m.settleForm(ctx, rowsOf(result.facilities).find((row) => row.id === id)) })[action]();
    })();
  }

  // --------------------------------------------------------------- posição
  function positionRow(view, showFilter) {
    const maturing = scoped(result.views.refinancing_windows).filter((row) => row.currency === view.currency);
    const limit = limitPosition(view), here = new Set(scoped(result.facilities).map((row) => row.id)), lingering = (result.leftovers ?? []).filter((row) => here.has(row.facility_id) && row.currency === view.currency && row.outstanding !== null).length;
    const doubled = (result.repeated ?? []).filter((row) => here.has(row.facility_id) && result.facilities.find((f) => f.id === row.facility_id)?.currency === view.currency);
    const cellOf = (label, value, notes) => el('div', { class: 'position-cell' }, [el('dt', { text: label }), el('dd', {}, [el('strong', { text: value }), ...notes.filter(Boolean)])]);
    return el('section', { class: 'position-row', 'aria-label': `Posição em ${view.currency}`, 'data-testid': `position-${view.currency}` }, [
      el('div', { class: 'position-head' }, [el('h2', { text: view.currency }), soft(plural(view.facilities, 'operação ativa', 'operações ativas'))]),
      el('dl', { class: 'position-cells' }, [
        cellOf('Saldo devedor', view.not_started === view.facilities ? 'Ainda não começou' : view.outstanding_unknown + (view.not_started ?? 0) === view.facilities ? 'Sem saldo registrado' : amount(view.outstanding, view.currency),
          [view.not_started && view.not_started !== view.facilities ? soft(plural(view.not_started, 'operação ainda não começou', 'operações ainda não começaram')) : null, view.outstanding_unknown ? el('button', { type: 'button', class: 'link-button', text: `${plural(view.outstanding_unknown, 'operação', 'operações')} sem saldo registrado`, onclick: () => showFilter('sem-saldo') }) : null,
          lingering ? el('button', { type: 'button', class: 'link-button', 'data-testid': 'position-leftovers', text: `Inclui ${plural(lingering, 'operação vencida ou já substituída', 'operações vencidas ou já substituídas')}`, onclick: () => showFilter('confirmar-quitacao') }) : null,
          ...(manage ? doubled : []).slice(0, 1).map((row) => el('button', { type: 'button', class: 'link-button', 'data-testid': 'position-repeated', text: `${plural(doubled.length, 'operação parece repetida', 'operações parecem repetidas')}: comparar`, onclick: compareRepeated(row.facility_id) }))]),
        cellOf('Limite disponível', { none: 'Sem limite registrado', unmeasured: 'Não informado', measured: amount(view.available_limit, view.currency) }[limit.state], [
          limit.state === 'measured' ? el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${limit.share ?? 0}%` })) : null,
          limit.state === 'measured' ? soft(`Usado ${amount(view.used_limit, view.currency)} de ${amount(limit.measured, view.currency)}`) : null,
          limit.without_usage ? soft(`${limit.state === 'measured' ? 'Fora da conta: ' : ''}${amount(limit.without_usage_limit, view.currency)} de limite em ${plural(limit.without_usage, 'operação', 'operações')} sem uso registrado`) : null]),
        cellOf(`Vencimento final em ${result.views.horizon_months} meses`, maturing.length ? plural(maturing.length, 'operação', 'operações') : 'Nenhuma', maturing.length
          ? [el('button', { type: 'button', class: 'link-button', text: `Próximo em ${formatDate(maturing[0].maturity_on)}`, onclick: () => showFilter('vencem') })] : [])
      ])
    ]);
  }

  // -------------------------------------------------------------- operações
  const FILTERS = () => [['todas', 'Todas'], ['vencem', `Vencem em ${result.views.horizon_months} meses`], ['sem-saldo', 'Sem saldo'], ['confirmar-quitacao', 'Vencidas ou substituídas'], ['revisar', 'Dado a confirmar']];
  const GROUPS = [['', 'Sem agrupar'], ['instituicao', 'Instituição'], ...(entities.rows.length ? [['entidade', 'Entidade']] : []), ['indexador', 'Indexador']];
  const groupLabel = { instituicao: (row) => row.facility.provider_name || 'Instituição não informada', entidade: (row) => entityName(entities, row.facility.legal_entity_id), indexador: (row) => indexerLabel(row.facility.indexer) };

  const rowsOf = (facilities) => operationRows({ facilities, balances: result.balances, windows: result.views.refinancing_windows, reviewDue: result.views.review_due, leftovers: result.leftovers, today: todayIso() });
  function openRow(row) {
    import('./portfolio-operation.js').then((m) => m.openPortfolioOperation(ctx, { row, entities, result, manage, run: act })).catch(toastError);
  }
  const operationRow = (withEntity) => (row) => {
    const { facility, last } = row;
    const days = facility.maturity_on ? daysUntil(facility.maturity_on) : null;
    const limit = facility.approved_limit ?? facility.principal_amount;
    return el('tr', { id: `facility-${facility.id}`, tabindex: '-1', dataset: { entity: 'facility', id: facility.id } }, [
      cell('Operação', [el('button', { type: 'button', class: 'row-open', 'aria-haspopup': 'dialog', text: facility.name, onclick: () => openRow(row) }), row.active ? null : tag(STATUS[facility.status] ?? 'Inativa'),
        el('span', { class: 'row-sub' }, [textSpan(facility.provider_name || 'Instituição não informada'), el('span', { class: 'op-kind', text: ` · ${FACILITY_KINDS[facility.kind] ?? 'Outra'}` }), rateText(facility) ? textSpan(` · ${rateText(facility)}`) : null].filter(Boolean)),
        row.leftover ? el('span', { class: 'row-sub warn', text: leftoverLabel(row.leftover) }) : null,
        !firstOf(facility.id) ? null : manage ? el('button', { type: 'button', class: 'link-button', text: 'Parece repetida: comparar registros', 'aria-label': `Parece repetida: comparar registros de ${facility.name}`, onclick: compareRepeated(facility.id) })
          : el('span', { class: 'row-sub warn', text: 'Parece repetida' })], { class: 'cell-primary' }),
      withEntity ? cell('Entidade', textSpan(entityName(entities, facility.legal_entity_id)), { class: 'op-entity' }) : null,
      cell('Saldo', row.outstanding !== null || row.used !== null
        ? [textStrong(amount(row.outstanding ?? row.used, facility.currency)), el('span', { class: 'row-sub', text: [row.outstanding === null ? 'uso do limite' : null, formatDate(last.as_of, { withYear: 'auto' }), SOURCES[last.source] ?? null].filter(Boolean).join(' · ') })]
        : row.begins ? [textSpan('Ainda não começou'), el('span', { class: 'row-sub', text: `saldo a partir de ${formatDate(row.begins)}` })]
        : manage && row.active ? el('button', { type: 'button', class: 'link-button', text: 'Registrar saldo', 'aria-label': `Registrar saldo de ${facility.name}`, onclick: act((m) => m.balanceForm(ctx, facility, result)) }) : textSpan('Sem saldo'), { class: 'num op-balance' }),
      cell('Limite ou principal', textSpan(amount(limit, facility.currency)), { class: 'num op-limit' }),
      cell('Vencimento', facility.maturity_on ? [textSpan(formatDate(facility.maturity_on)), el('span', { class: `row-sub${row.active && days <= NEAR_DAYS ? ' warn' : ''}`, text: days < 0 ? `venceu ${relativeDays(facility.maturity_on)}` : relativeDays(facility.maturity_on) })] : soft('Não informado'), { class: 'op-due' })
    ].filter(Boolean));
  };
  // Uma tabela só: as colunas alinham entre grupos e o cabeçalho aparece uma vez. Agrupar por entidade dispensa a coluna dela.
  function operationsTable(rows, group) {
    const withEntity = entities.rows.length > 0 && group !== 'entidade';
    const columns = [['Operação'], ...(withEntity ? [['Entidade']] : []), ['Saldo', 'num'], ['Limite ou principal', 'num'], ['Vencimento']];
    const groupHead = (item) => el('tr', { class: 'group-row' }, el('th', { scope: 'rowgroup', colspan: String(columns.length) }, [el('span', { class: 'group-name', text: item.label }),
      soft([plural(item.rows.length, 'operação', 'operações'), ...item.totals.map((total) => `saldo ${amount(total.amount, total.currency)}`), item.unknown ? `${item.unknown} sem saldo` : null].filter(Boolean).join(' · '))]));
    return el('div', { class: 'table-scroll' }, el('table', { class: 'data-table facility-table' }, [
      el('thead', {}, el('tr', {}, columns.map(([label, className]) => el('th', { scope: 'col', text: label, ...(className ? { class: className } : {}) })))),
      ...(groupLabel[group] ? groupOperations(rows, groupLabel[group]).map((item) => el('tbody', {}, [groupHead(item), ...item.rows.map(operationRow(withEntity))])) : [el('tbody', {}, rows.map(operationRow(withEntity)))])]));
  }
  function operationsPane() {
    const rows = rowsOf(scoped(result.facilities));
    const list = el('div', { class: 'operations-list' });
    const status = el('p', { class: 'muted small operations-status', role: 'status' });
    const search = el('input', { type: 'search', class: 'input', 'aria-label': 'Buscar operação', placeholder: 'Nome, instituição ou tipo', value: state.q });
    const group = el('select', { class: 'input', 'aria-label': 'Agrupar por' }, GROUPS.map(([value, label]) => el('option', { value, text: value ? `Por ${label.toLowerCase()}` : label })));
    group.value = GROUPS.some(([value]) => value === state.group) ? state.group : '';
    const chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar operações' });
    const extra = (row) => [FACILITY_KINDS[row.facility.kind], indexerLabel(row.facility.indexer), entityName(entities, row.facility.legal_entity_id)];
    const draw = () => {
      writeState(state);
      chips.replaceChildren(...FILTERS().filter(([id]) => id === 'todas' || id === state.filter || filterCount(rows, id)).map(([id, label]) => el('button', { type: 'button', class: 'chip', 'aria-pressed': String(state.filter === id), dataset: { filter: id }, onclick: () => { state.filter = id; draw(); chips.querySelector(`[data-filter="${id}"]`)?.focus(); } }, [textSpan(label), el('span', { class: 'chip-count', text: String(filterCount(rows, id)) })])));
      const shown = visibleOperations(rows, { ...state, extra });
      const clear = () => { Object.assign(state, { filter: 'todas', q: '' }); search.value = ''; draw(); };
      status.textContent = shown.length === rows.length ? '' : `${shown.length} de ${plural(rows.length, 'operação', 'operações')}`;
      if (!rows.length) list.replaceChildren(emptyState({ compact: true, title: 'Nenhuma operação nesta entidade', text: manage ? 'Registre a primeira ou troque a entidade em foco para ver as outras.' : 'Troque a entidade em foco para ver as outras.',
        action: manage ? [button('Importar planilha', { size: 'sm', iconName: 'download', onClick: importSheet }), button('Registrar operação', { size: 'sm', variant: 'primary', iconName: 'plus', onClick: register })] : null }));
      else if (!shown.length) list.replaceChildren(emptyState({ compact: true, title: 'Nenhuma operação neste recorte', action: button('Limpar filtros', { size: 'sm', onClick: clear }) }));
      else list.replaceChildren(operationsTable(shown, state.group));
    };
    search.addEventListener('input', () => { state.q = search.value.trim(); draw(); });
    group.addEventListener('change', () => { state.group = group.value; draw(); });
    draw();
    const waiting = contracts ? operationsWithoutContract(scoped(result.facilities)).map((row) => row.facility) : [], loose = waiting.length, indexes = indexersText(batchIndexers(waiting));
    const node = el('section', { class: 'card operations-card', 'aria-label': 'Operações' }, [
      result.leftovers === null ? el('p', { class: 'small operations-note', 'data-testid': 'leftovers-unread', text: LEFTOVER_UNREAD }) : null,
      loose ? el('p', { class: 'small operations-note', 'data-testid': 'index-without-contract' }, [textSpan(`${plural(loose, `operação em ${indexes} sem contrato registrado`, `operações em ${indexes} sem contrato registrado`)}. O efeito do índice só é calculado com os termos do contrato. `),
        el('button', { type: 'button', class: 'link-button', text: loose === 1 ? 'Registrar o contrato' : 'Registrar os contratos', onclick: registerContracts })]) : null,
      el('div', { class: 'operations-toolbar' }, [el('div', { class: 'toolbar-search' }, [icon('search'), search]), group, chips]), status, list]);
    return { node, show: (filter) => { Object.assign(state, { filter, q: '' }); search.value = ''; draw(); } };
  }

  // ------------------------------------------------------------ vencimentos
  function windowsPane() {
    const horizonSelect = el('select', { class: 'input', 'aria-label': 'Horizonte de refinanciamento' }, HORIZONS.map((months) => el('option', { value: String(months), text: `${months} meses` })));
    horizonSelect.value = String(horizon);
    const part = slot({ class: 'pane-body' }, () => {
      const rows = scoped(result.views.refinancing_windows);
      const replacing = new Map((result.replacements ?? []).map((row) => [row.facility_id, row]));
      const step = (row, request) => (request ? el('a', { class: 'link-button', href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(request.id)}`), 'aria-label': `Ver solicitação de ${row.name}`, text: 'Ver solicitação' })
        : ctx.can('create_rfq') ? el('a', { class: 'link-button', href: ctx.href(`/finance/new-rfq.html?refinance=${encodeURIComponent(row.id)}`), dataset: { intent: 'preparar-refinanciamento' }, 'aria-label': `Preparar refinanciamento de ${row.name}`, text: 'Preparar refinanciamento' }) : null);
      const stage = (item) => (!item ? null : el('span', { class: 'row-sub', text: item.state === 'unread' ? 'Não foi possível ler se já há solicitação' : replacementLabel(item) }));
      return rows.length ? [el('ul', { class: 'window-list', role: 'list' }, rows.map((row) => el('li', { class: 'refinancing-row' }, [
        textStrong(row.name),
        el('span', { class: `window-date${daysUntil(row.maturity_on) <= NEAR_DAYS ? ' warn' : ''}` }, [textSpan(formatDate(row.maturity_on)), soft(` ${relativeDays(row.maturity_on)}`)]),
        el('span', { class: 'muted' }, [textSpan([row.provider || 'Instituição não informada', entities.rows.length ? entityName(entities, row.legal_entity_id) : null, row.outstanding === null || row.outstanding === undefined ? 'sem saldo registrado' : `saldo ${amount(row.outstanding, row.currency)}`].filter(Boolean).join(' · ')), stage(replacing.get(row.id))].filter(Boolean)),
        step(row, replacing.get(row.id)?.request)
      ].filter(Boolean))))] : [mutedText('Nenhum vencimento final no horizonte escolhido.')];
    });
    horizonSelect.addEventListener('change', () => { horizon = Number(horizonSelect.value); redraw(part, ...later); });
    return paneCard('Vencimento final por operação', null, [horizonSelect], [part.node]);
  }
  function calendarPane() {
    const byId = new Map(scoped(result.facilities).map((row) => [row.id, row]));
    const declared = (result.debt_schedule?.items || []).filter((item) => byId.has(item.facility_id));
    const months = monthlyPrincipal(declared, byId);
    const monthRow = (currency) => (row) => el('details', { class: 'month-row' }, [
      el('summary', {}, [el('span', { class: 'month-name', text: monthName(row.month) }), el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(1, Math.round(row.share * 100))}%` })),
        el('strong', { text: amount(row.total, currency, 2) }), soft(plural(row.payments.length, 'parcela', 'parcelas'))]),
      el('ul', { role: 'list' }, row.payments.map((item) => el('li', {}, [textSpan(formatDate(item.due_on)), textSpan(item.facility.name), el('strong', { text: amount(item.principal, currency, 2) })])))
    ]);
    const unavailable = declared.filter((item) => item.status !== 'available');
    const reason = (item) => (item.reasons ?? []).map((code) => SCHEDULE_COVERAGE[code]).filter(Boolean).join(' ') || 'Confira saldos e cronogramas registrados.';
    const settled = declared.filter((item) => item.outstanding === 0);
    const loose = operationsWithoutSchedule([...byId.values()], declared).ready.length;
    return paneCard('Principal declarado por mês', 'Saldos e cronogramas registrados, sem juros e encargos.', manage ? [loose ? button('Registrar cronogramas', { size: 'sm', iconName: 'calendar', onClick: registerSchedules }) : null, button('Importar cronogramas', { size: 'sm', iconName: 'download', onClick: importSchedules })].filter(Boolean) : [], [
      ...(months.length ? months.map((view) => el('section', { class: 'month-list', 'aria-label': `Principal por mês em ${view.currency}` }, [
        months.length > 1 ? el('h3', { text: view.currency }) : null, ...view.months.slice(0, MONTHS_SHOWN).map(monthRow(view.currency)),
        view.months.length > MONTHS_SHOWN ? el('details', { class: 'month-more' }, [el('summary', { text: `Mais ${plural(view.months.length - MONTHS_SHOWN, 'mês', 'meses')}, até ${monthName(view.months.at(-1).month)}` }), ...view.months.slice(MONTHS_SHOWN).map(monthRow(view.currency))]) : null].filter(Boolean)))
        : [mutedText('Nenhuma amortização futura com cobertura suficiente.')]),
      settled.length ? mutedText(`${settled.map((item) => `${byId.get(item.facility_id).name}: saldo registrado de ${amount(0, item.currency, 2)}`).join('; ')}.`) : null,
      unavailable.length ? el('details', { class: 'eco-details', open: unavailable.length <= 3 }, [el('summary', { text: plural(unavailable.length, 'operação fora do calendário', 'operações fora do calendário') }),
        el('ul', { class: 'plain-list small' }, unavailable.map((item) => el('li', { text: `${byId.get(item.facility_id).name}: projeção indisponível. ${reason(item)}` })))]) : null
    ]);
  }
  function yearsPane() {
    const views = result.views.currencies.filter((view) => view.maturity_wall.length);
    if (!views.length) return null;
    return paneCard('Principal por ano', null, [], views.map((view) => el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact pair-table maturity-table' }, [
      el('thead', {}, el('tr', {}, ['Ano', 'Pelo cronograma', 'Saldo no vencimento final'].map((label, index) => el('th', { scope: 'col', text: label, ...(index ? { class: 'num' } : {}) })))),
      el('tbody', {}, view.maturity_wall.map((row) => el('tr', {}, [cell('Ano', textSpan(views.length > 1 ? `${row.year} em ${view.currency}` : row.year)), cell('Pelo cronograma', textSpan(row.scheduled ? amount(row.scheduled, view.currency) : '—'), { class: 'num' }),
        cell('Saldo no vencimento final', textSpan(row.final_balance ? amount(row.final_balance, view.currency) : '—'), { class: 'num' })])))
    ]))));
  }

  // -------------------------------------------------------------- exposição
  function mixPane(view) {
    const shares = (title, rows, labelOf) => el('section', {}, [el('h3', { text: title }), rows.length ? el('ul', { class: 'share-list', role: 'list' }, rows.map((row) => el('li', { class: 'share-row' }, [
      textSpan(labelOf(row)), el('span', { class: 'share-value', text: `${amount(row.amount, view.currency)} · ${percent(row.share_pct)}` }),
      el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(2, Math.min(100, row.share_pct || 0))}%` }))]))) : mutedText('Sem saldo conhecido nesta moeda.')]);
    return paneCard(`Composição do saldo em ${view.currency}`, null, [], [el('div', { class: 'portfolio-grid' }, [
      shares('Por indexador', view.indexer_mix, (row) => indexerLabel(row.key === 'nao_informado' ? null : row.key)),
      shares('Por instituição', view.provider_concentration.outstanding, (row) => row.provider)])]);
  }
  // Custo declarado e sensibilidade: estimativa linear com as premissas na tela.
  function sensitivityPane() {
    if (!result.debt?.currencies?.length) return null;
    const part = slot({ class: 'pane-body' }, () => result.debt.currencies.map((view) => el('section', { class: 'debt-currency' }, [
      el('h3', { text: view.currency }),
      el('ul', { class: 'plain-list small' }, [
        view.fixed_rate_avg ? el('li', {}, [textStrong('Prefixado: '), textSpan(`${pct(view.fixed_rate_avg.pct_year)} médio sobre ${amount(view.fixed_rate_avg.covered_outstanding, view.currency)}`),
          view.fixed_rate_avg.facilities_missing_rate ? soft(` · ${view.fixed_rate_avg.facilities_missing_rate} sem taxa declarada`) : null].filter(Boolean)) : null,
        ...view.spread_avg.map((row) => el('li', {}, [textStrong(`${INDEX_LABEL[row.indexer] || row.indexer}: `), textSpan(`spread médio ${row.pct_year === null ? 'não informado' : `+${pct(row.pct_year)}`}`),
          row.facilities_missing_spread ? soft(` · ${row.facilities_missing_spread} sem spread declarado`) : null].filter(Boolean)))].filter(Boolean)),
      view.sensitivity.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact pair-table' }, [
        el('thead', {}, el('tr', {}, ['Indexador', 'Saldo exposto', 'Por 1 p.p. ao ano', 'Variação simulada', 'Efeito anual estimado'].map((label, index) => el('th', { scope: 'col', text: label, ...(index ? { class: 'num' } : {}) })))),
        el('tbody', {}, view.sensitivity.map((row) => el('tr', {}, [cell('Indexador', textSpan(INDEX_LABEL[row.indexer] || row.indexer)), cell('Saldo exposto', textSpan(amount(row.exposed_outstanding, view.currency)), { class: 'num' }),
          cell('Por 1 p.p. ao ano', textSpan(`≈ ${amount(row.per_1pp_estimate, view.currency)}`), { class: 'num' }), cell('Variação simulada', textSpan(row.shock_pp === null ? '—' : `${row.shock_pp > 0 ? '+' : ''}${String(row.shock_pp).replace('.', ',')} p.p.`), { class: 'num' }),
          cell('Efeito anual estimado', textSpan(row.annual_impact_estimate === null ? '—' : `≈ ${amount(row.annual_impact_estimate, view.currency)}`), { class: 'num' })])))
      ])) : mutedText('Sem saldo pós-fixado conhecido nesta moeda.'),
      view.facilities_without_balance || view.facilities_without_indexer ? mutedText(`Fora do cálculo: ${[view.facilities_without_balance ? `${view.facilities_without_balance} sem saldo registrado` : null, view.facilities_without_indexer ? `${view.facilities_without_indexer} sem indexador` : null].filter(Boolean).join(', ')}.`) : null
    ].filter(Boolean))));
    const inputs = ['cdi', 'selic', 'ipca', 'sofr'].map((key) => {
      const input = el('input', { class: 'input', type: 'number', step: '0.25', min: '-50', max: '50', inputmode: 'decimal', 'aria-label': `Variação do ${INDEX_LABEL[key]} em pontos percentuais`, value: shocks[key] ?? '' });
      input.addEventListener('change', () => {
        const value = input.value === '' ? null : Number(input.value);
        if (value === null) delete shocks[key]; else if (Number.isFinite(value) && Math.abs(value) <= 50) shocks[key] = value; else return;
        redraw(part);
      });
      return el('label', { class: 'shock-input' }, [textSpan(`${INDEX_LABEL[key]} (p.p.)`), input]);
    });
    return paneCard('Custo declarado e sensibilidade a juros', result.debt.definitions.sensitivity, [], [el('div', { class: 'shock-inputs' }, inputs), part.node, mutedText(`${result.debt.definitions.fixed_rate_avg} ${result.debt.definitions.spread_avg}`)]);
  }

  // -------------------------------------------------------------- garantias
  function guaranteesPane() {
    const rows = coveredHere();
    const names = new Map(result.facilities.map((row) => [row.id, row.name]));
    return paneCard('Garantias comprometidas', null, manage ? [button('Registrar garantia', { size: 'sm', iconName: 'shield', onClick: () => guarantee() })] : [], [
      ...result.views.guarantees.map((view) => el('p', { class: 'guarantee-summary' }, [textStrong(`${view.currency}: ${amount(view.committed, view.currency)} em ${plural(view.count, 'garantia ativa', 'garantias ativas')}`),
        view.unknown_amount ? soft(` · ${view.unknown_amount} sem valor registrado`) : null].filter(Boolean))),
      rows.length ? el('ul', { class: 'mini-list guarantee-list', role: 'list' }, rows.map((row) => el('li', { class: 'mini-row guarantee-row' }, [
        el('div', { class: 'mini-main' }, [textStrong(row.description), el('span', { class: 'mini-meta', text: [GUARANTEE_KINDS[row.kind] || 'Outra garantia', names.get(row.facility_id), entities.rows.length ? entityName(entities, row.owner_entity_id) : null, (row.owner_entity_id ?? null) === (row.legal_entity_id ?? null) ? null : row.legal_entity_id ? `registrada em ${entityName(entities, row.legal_entity_id)}` : 'registrada no nível do grupo', row.ends_on ? `até ${formatDate(row.ends_on)}` : null].filter(Boolean).join(' · ') })]),
        row.status !== 'active' ? tag(row.status === 'released' ? 'Liberada' : 'Expirada') : null,
        el('span', { class: 'mini-side', text: row.committed_amount === null || row.committed_amount === undefined ? 'Sem valor' : amount(row.committed_amount, row.currency) }),
        manage ? button('Editar', { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `Editar garantia ${row.description}` }, onClick: () => guarantee(row) }) : null].filter(Boolean)))) : mutedText('Nenhuma garantia registrada.')
    ]);
  }

  // A fonte não entregou tudo: total sobre parte das linhas pareceria dívida menor do que é.
  function incompleteNote() {
    const cut = Object.keys(READ_PARTS).filter((name) => result.incomplete?.includes(name));
    return cut.length ? el('p', { class: 'callout callout-warning', role: 'status', 'data-testid': 'portfolio-incomplete' }, [icon('alert'), el('span', {}, [
      `Só parte ${LIST.format(cut.map((name) => READ_PARTS[name]))} foi lida agora. Os totais, os vencimentos e as listas abaixo podem estar menores do que o real. `,
      el('button', { type: 'button', class: 'link-button', text: 'Ler de novo', onclick: () => ctx.rerender() })])]) : null;
  }

  const paneCard = (title, subtitle, actions, body) => card({ title, subtitle, actions: actions.length ? actions : null, body: body.filter(Boolean) });
  // Partes de outras abas que também mudam com o horizonte.
  const later = [];

  function render() {
    later.length = 0;
    if (!result.facilities.length && !result.guarantees.length) {
      return [emptyState({ title: 'Nenhuma operação registrada', iconName: 'layers', text: 'Registre empréstimos, linhas e limites atuais com a origem de cada dado. O Arandu organiza vencimentos, limites e concentração; não calcula juros nem substitui a contabilidade.',
        action: manage ? [button('Importar planilha', { iconName: 'download', onClick: importSheet }), button('Registrar operação', { variant: 'primary', iconName: 'plus', onClick: register })] : null })];
    }
    let operations = null;
    const showFilter = (filter) => { set.select('operacoes'); operations.show(filter); operations.node.scrollIntoView({ block: 'nearest' }); operations.node.querySelector('.chip[aria-pressed="true"]')?.focus({ preventScroll: true }); };
    const position = slot({ class: 'card position' }, () => result.views.currencies.map((view) => positionRow(view, showFilter)));
    const operationsSlot = slot({}, () => { operations = operationsPane(); return [operations.node]; });
    later.push(position, operationsSlot);
    const partial = focus && result.focus !== focus;
    set = tabs([
      { id: 'operacoes', label: 'Operações', count: scoped(result.facilities).filter((row) => row.status === 'active').length, render: () => operationsSlot.node },
      { id: 'vencimentos', label: 'Vencimentos', render: () => { const years = yearsPane(); return el('div', { class: 'due-layout' }, [calendarPane(), el('div', { class: 'stack' }, [windowsPane(), years].filter(Boolean))]); } },
      { id: 'exposicao', label: 'Exposição e custo', render: () => el('div', { class: 'stack' }, [...result.views.currencies.map(mixPane), sensitivityPane()].filter(Boolean)) },
      { id: 'garantias', label: 'Garantias', count: coveredHere().filter((row) => row.status === 'active').length, render: guaranteesPane }
    ], { label: 'Carteira', initial: 'operacoes' });
    // Link direto a uma operação: a linha aparece mesmo que um filtro guardado a escondesse.
    const requested = /^#facility-(.+)$/.exec(location.hash)?.[1];
    if (requested && result.facilities.some((row) => row.id === requested)) queueMicrotask(() => {
      if (!document.getElementById(`facility-${requested}`)) operations.show('todas');
      const target = document.getElementById(`facility-${requested}`);
      target?.scrollIntoView({ block: 'center' }); target?.focus({ preventScroll: true });
    });
    const definitions = result.views.definitions;
    return [
      incompleteNote(),
      partial ? el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan('Os totais por moeda consideram todo o seu escopo de acesso; a lista abaixo segue a entidade em foco.')]) : null,
      outsideFocus(ctx, entities, result.facilities.filter((row) => row.status === 'active'), { one: 'operação ativa', many: 'operações ativas', context: focus }),
      result.views.currencies.length ? position.node : null, set.node,
      el('details', { class: 'eco-details portfolio-method' }, [el('summary', { text: 'Como cada número é formado' }), el('ul', { class: 'plain-list small' }, [definitions.outstanding, definitions.approved_limit, definitions.used_limit, definitions.available_limit, definitions.maturity_wall, definitions.indexer_mix, definitions.provider_concentration, definitions.committed_guarantees, definitions.review_due].filter(Boolean).map((text) => el('li', { text })))]),
      mutedText(result.boundary)
    ].filter(Boolean);
  }

  load();
  return root;
}
