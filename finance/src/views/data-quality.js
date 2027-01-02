// Qualidade dos dados (ARA-51): o que falta em cada operação, o que isso impede e o formulário que resolve, sem sair da tela.
// A situação de cada dado vem pronta de lib/finance/data-quality.mjs; os formulários são os da Carteira.
import { el, formatDate, icon, moneyIn, plural, textSpan } from '../core.js';
import { button, card, emptyState, errorState, field, linkButton, loading, mutedText, tag, toast, toastError } from '../ui.js';
import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import { economicEntitySelect, entitiesGate, entityName, loadEntities } from './entities.js';
import { keepReturnPoint, returnPoint } from './return-point.js';
import { registerFromContract } from './shared/contract-operation.js';
import { agreementCard } from './record-agreement.js';
import { reconciliationCard } from './balance-reconciliation.js';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { outsideDebtNote } from './shared/group-level.js';
import { qualityChange, qualityMark } from '../../../lib/finance/data-quality-change.mjs';
import { readyText, unsureText } from '../../../lib/finance/data-quality-copy.mjs';
import { canTakeStep } from '../../../lib/finance/covenant-actions.mjs';

const GROUP = 'grupo';
const STATE = { ok: ['check', 'Em dia'], none: ['', 'Nada a registrar'], gap: ['x', 'Falta'], check: ['alert', 'Conferir'], waits: ['clock', 'Depende de outro dado'], unread: ['refresh', 'Não lido'] };
const PENDING = ['gap', 'check', 'waits', 'unread'];
const VERB = { balance: 'Registrar saldo', complete: 'Completar cadastro', correct: 'Conferir cadastro', schedule: 'Registrar cronograma', terms: 'Registrar termos', payment: 'Registrar pagamento', verify: 'Ver pagamentos', payments: 'Ver pagamentos', confirm: 'Confirmar cadastro', repeated: 'Comparar registros' };
// O dado existe e não confere com outro: o verbo é corrigir, não registrar.
const FIX = { balance: 'Atualizar saldo', schedule: 'Corrigir cronograma' };
const verb = (cell) => (cell.mismatch && FIX[cell.action]) || VERB[cell.action];
const stateLabel = (cell) => (cell.mismatch ? 'Não confere' : STATE[cell.state][1]);
const gapLabel = (o) => (!o.mismatches ? plural(o.gaps, 'dado falta', 'dados faltam') : o.mismatches === o.gaps ? plural(o.gaps, 'dado não confere', 'dados não conferem') : plural(o.gaps, 'dado a acertar', 'dados a acertar'));
const soft = (text) => mutedText(text, 'span');
const monthName = (month) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
// O que a pessoa abriu continua aberto depois de gravar, quando a tela relê.
const opened = new Set();

/** Duas ou mais operações com a mesma lacuna: o registro em conjunto evita um formulário por operação. */
const BATCH = { 'registrar-contratos': (n) => `Registrar ${n} contratos`, 'registrar-cronogramas': (n) => `Registrar ${n} cronogramas`, 'atualizar-saldos': (n) => `Atualizar ${n} saldos`, 'registrar-pagamentos': (n) => `Registrar pagamentos de ${n} operações`, 'conferir-pagamentos': (n) => `Conferir pagamentos de ${n} operações` };
/** Contrato e conferência são de quem gere a equipe. */
const MANAGER = ['registrar-contratos', 'conferir-pagamentos'];
function batchLinks(ctx, rows, key, entity) {
  if (!ctx.can('edit_profile')) return [];
  const wanted = rows.map((o) => o.cells[key].batch).filter(Boolean), times = (action) => wanted.filter((one) => one === action).length;
  return [...new Set(wanted)].filter((action) => times(action) > 1 && (!MANAGER.includes(action) || ctx.can('create_rfq'))).map((action) => linkButton(BATCH[action](times(action)), ctx.href(portfolioHref(entity, action)), { size: 'sm' }));
}

/** Sem um dado escolhido: os registros em conjunto que resolvem mais de uma operação, na ordem em que um ajuda o seguinte (o contrato já
 *  preenche o cronograma). Só os dois primeiros; os outros aparecem ao escolher o dado. */
function firstBatches(ctx, rows, entity) {
  if (!ctx.can('edit_profile')) return [];
  const count = (action) => rows.filter((o) => Object.values(o.cells).some((cell) => cell.batch === action)).length;
  return ['atualizar-saldos', 'registrar-contratos', 'registrar-cronogramas', 'registrar-pagamentos', 'conferir-pagamentos'].filter((action) => count(action) > 1 && (!MANAGER.includes(action) || ctx.can('create_rfq')))
    .slice(0, 2).map((action) => linkButton(BATCH[action](count(action)), ctx.href(portfolioHref(entity, action)), { size: 'sm' }));
}

/** Abre, sobre esta tela, o formulário que resolve a pendência. A carteira só é lida quando alguém vai gravar. */
export function resolver(ctx, entities) {
  let book = null;
  const portfolio = () => (book ??= ctx.api(`portfolio?organization_id=${ctx.organization.id}&horizon_months=12`).catch((error) => { book = null; throw error; }));
  return async (o, cell, trigger) => {
    trigger.disabled = true;
    try {
      if (cell.action === 'confirm') { await ctx.send('facilities/confirm', { facility_id: o.facility_id }); toast('Cadastro confirmado como atual.'); ctx.reload(); return; }
      if (cell.action === 'payment') {
        const { paymentForm } = await import('./portfolio-payments.js');
        paymentForm(ctx, { operations: [{ facility_id: o.facility_id, operation: o.operation, currency: o.currency }], installment: cell.months[0]?.principal ? cell.months[0] : null, payoff: cell.payoff ?? null, onSaved: () => ctx.reload() });
        return;
      }
      const [read, forms] = await Promise.all([portfolio(), import('./portfolio-forms.js')]);
      const { facilities: rows, guarantees } = read, facility = rows.find((row) => row.id === o.facility_id);
      if (!facility) throw new Error('Esta operação não está mais disponível para a sua conta.');
      const edit = (row, name) => forms.facilityForm(ctx, entities, row, null, { guarantees }).querySelector(`[name="${name}"]`)?.focus();
      if (cell.action === 'repeated') {
        const first = rows.find((row) => row.id === cell.first);
        if (!first) throw new Error('O outro registro não está mais disponível para a sua conta.');
        const { openRepeatedOperation } = await import('./repeated-operation.js');
        await openRepeatedOperation(ctx, { rows: [first, facility], balances: read.balances, edit: (row) => edit(row, 'source_reference') });
      } else if (cell.action === 'balance') forms.balanceForm(ctx, facility, read);
      else if (cell.action === 'schedule') forms.scheduleForm(ctx, entities, rows, facility);
      else edit(facility, cell.field);
    } catch (error) { toastError(error); } finally { trigger.disabled = false; }
  };
}

function actionFor(ctx, o, cell, { manage, resolve, what }) {
  if (cell.action === 'terms') return linkButton(manage ? VERB.terms : 'Ver contrato', ctx.href(recordPage('contrato', o.contract_id)), { size: 'sm', attrs: recordAttrs('contrato', o.contract_id) });
  if (['verify', 'payments'].includes(cell.action)) return linkButton(VERB[cell.action], ctx.href(recordPage('operacao', o.facility_id)), { size: 'sm', attrs: recordAttrs('operacao', o.facility_id) });
  if (!manage || !cell.action) return null;
  const node = button(verb(cell), { size: 'sm', attrs: { 'aria-label': `${verb(cell)}: ${o.operation}, ${what}` }, onClick: () => resolve(o, cell, node) });
  return node;
}

const mark = (state) => el('span', { class: 'dq-mark', 'data-state': state, 'aria-hidden': 'true' }, STATE[state][0] ? icon(STATE[state][0], { size: 14 }) : null);

export function operationRow(ctx, o, dimensions, { picked = null, fixed = null, ...options }) {
  // Na que parece repetida, decidir isso vem antes de completar os outros dados.
  const first = (d) => Number(o.cells[d.key].action === 'repeated');
  const every = dimensions.filter((d) => PENDING.includes(o.cells[d.key].state)).sort((a, b) => first(b) - first(a));
  const pending = picked ? every.filter((d) => d.key === picked) : every;
  // O que não pôde ser lido não é pendência de cadastro: vem dito à parte.
  const named = (test) => every.filter((d) => (o.cells[d.key].state === 'unread') === test).map((d) => d.label.toLowerCase()), missing = named(false), unseen = named(true);
  const status = !every.length ? tag('Em dia', 'success') : o.repeated ? tag('Parece repetida', 'warning') : o.gaps ? tag(gapLabel(o), 'warning') : o.checks ? tag('Conferir', 'info') : tag('Não lido', 'neutral');
  const head = [
    el('div', { class: 'dq-name' }, [el('strong', { text: o.operation }), soft([o.institution, o.entity].filter(Boolean).join(' · ')),
      o.starts_on ? soft(`Começa em ${formatDate(o.starts_on)}`) : null,
      every.length ? el('span', { class: 'dq-missing', text: [missing.length ? `Pendente: ${LIST.format(missing)}.` : null, unseen.length ? `Não lido: ${LIST.format(unseen)}.` : null].filter(Boolean).join(' ') }) : null,
      // Quem corrigiu no meio da lista vê o efeito onde está, sem voltar ao topo.
      fixed ? el('span', { class: 'dq-fixed' }, [icon('check', { size: 14 }), textSpan(`Em dia agora: ${LIST.format(fixed)}.`)]) : null].filter(Boolean)),
    ...dimensions.map((d) => el('span', { class: 'dq-cell', 'data-state': o.cells[d.key].state, 'data-picked': picked === d.key ? 'true' : null, 'aria-hidden': 'true', title: `${d.label}: ${stateLabel(o.cells[d.key]).toLowerCase()}` }, STATE[o.cells[d.key].state][0] ? icon(STATE[o.cells[d.key].state][0], { size: 14 }) : null)),
    el('span', { class: 'dq-status' }, status)
  ];
  if (!pending.length) return el('li', { class: 'dq-row' }, el('div', { class: 'dq-head' }, head));
  const box = el('details', { open: opened.has(o.facility_id) || options.expand ? 'open' : null, ontoggle: () => (box.open ? opened.add(o.facility_id) : opened.delete(o.facility_id)) }, [
    el('summary', { class: 'dq-head' }, head),
    el('ul', { class: 'dq-pending', role: 'list' }, pending.map((d) => {
      const cell = o.cells[d.key];
      const text = cell.months?.length ? `${cell.text.slice(0, -1)}: ${LIST.format(cell.months.map((m) => monthName(m.month)))}.` : cell.text;
      return el('li', {}, [mark(cell.state), el('div', {}, [el('p', {}, [el('strong', { text: `${d.label}. ` }), textSpan(`${text}${cell.on ? ` Data: ${formatDate(cell.on)}.` : ''}`)]),
        ['gap', 'check'].includes(cell.state) ? soft(cell.effect ?? d.effect) : null].filter(Boolean)), actionFor(ctx, o, cell, { ...options, what: d.label.toLowerCase() })].filter(Boolean));
    }))
  ]);
  return el('li', { class: 'dq-row' }, box);
}

function summary(data) {
  return el('section', { class: 'card dq-summary', 'aria-label': 'Resumo', 'data-testid': 'quality-summary' }, [
    el('div', {}, [mutedText('Operações com tudo registrado', 'span'), el('strong', { class: 'dq-big', text: readyText(data) }), soft(['Ativas, na data de hoje', unsureText(data.operations_unsure)].filter(Boolean).join('; ') + '.')]),
    ...data.by_currency.map((c) => {
      const share = c.outstanding && Number(c.outstanding) ? (Number(c.outstanding_ready) / Number(c.outstanding)) * 100 : 0;
      return el('div', {}, [mutedText(`Saldo em ${c.currency} nessas operações`, 'span'), el('strong', { class: 'dq-big', text: c.outstanding === null ? 'Sem saldo registrado' : c.outstanding_ready === null ? 'Não conferido' : moneyIn(c.outstanding_ready, c.currency) }),
        c.outstanding_ready === null ? null : el('span', { class: 'dq-share', 'aria-hidden': 'true' }, el('span', { style: `width:${share}%` })),
        soft([c.outstanding === null ? null : `de ${moneyIn(c.outstanding, c.currency)} registrados`, c.without_balance ? `${plural(c.without_balance, 'operação sem saldo fica', 'operações sem saldo ficam')} fora desta conta` : null, c.not_started ? plural(c.not_started, 'operação ainda não começou', 'operações ainda não começaram') : null].filter(Boolean).join('; ') + '.')].filter(Boolean));
    })
  ]);
}

// A primeira conferência do dia nesta aba fica guardada, por empresa: corrigir um dado, aqui ou em outra tela, mostra o que mudou desde ela.
const START_KEY = 'arandu-qualidade';
function startOf(ctx, scope, data, { restart = false } = {}) {
  let kept = null;
  try { kept = JSON.parse(sessionStorage.getItem(START_KEY)); } catch { /* sem memória, sem comparação */ }
  if (kept?.org !== ctx.organization.id || kept.as_of !== data.as_of) kept = { org: ctx.organization.id, as_of: data.as_of, scopes: {} };
  if (restart || !kept.scopes[scope]) {
    kept.scopes[scope] = { at: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }), mark: qualityMark(data) };
    try { sessionStorage.setItem(START_KEY, JSON.stringify(kept)); } catch { /* idem */ }
  }
  return kept.scopes[scope];
}

/** O que a correção destravou: some quando nada mudou, e a pessoa pode dispensar para contar de novo a partir de agora. */
function changeCard(ctx, change, { at, twin, onDismiss }) {
  const [was, is] = change.ready, total = change.total[1];
  const facts = [is === was ? `Operações com tudo registrado: ${is} de ${total}, como antes.` : `Operações com tudo registrado: de ${was} para ${is}, em ${total}.`,
    ...change.money.map((row) => `Saldo em ${row.currency} nessas operações: de ${moneyIn(row.before, row.currency)} para ${moneyIn(row.now, row.currency)}.`),
    change.added ? `${plural(change.added, 'operação entrou', 'operações entraram')} na conferência.` : null, change.removed ? `${plural(change.removed, 'operação saiu', 'operações saíram')} da conferência.` : null].filter(Boolean);
  const names = (items) => LIST.format(items.map((item) => item.label.toLowerCase()));
  return el('div', { 'data-testid': 'quality-change' }, card({ className: 'dq-change', headingLevel: 2, title: `O que mudou desde as ${at}`, subtitle: facts.join(' '),
    actions: [linkButton('Ver cobertura no Twin', ctx.href(twin), { size: 'sm' }), button('Dispensar', { size: 'sm', variant: 'ghost', attrs: { 'aria-label': 'Dispensar o resumo do que mudou' }, onClick: onDismiss })],
    body: [change.resolved.length || change.reopened.length ? el('ul', { class: 'dq-list', role: 'list' }, [
      ...change.resolved.map((row) => el('li', {}, [mark('ok'), el('div', {}, [el('strong', { text: row.operation }), ...row.items.map((item) => soft(`${item.label} em dia. ${item.gain ?? ''}`.trim()))]), row.complete ? tag('Tudo registrado', 'success') : null].filter(Boolean))),
      ...change.reopened.map((row) => el('li', {}, [mark('check'), el('div', {}, [el('strong', { text: row.operation }), soft(`Voltou a ter pendência em ${names(row.items)}.`)])]))]) : null].filter(Boolean) }));
}

/** Encerrar lê o contrato na hora: a situação e as tarefas dele podem ter mudado desde que a página abriu. */
const closeSettled = (ctx, id) => Promise.all([ctx.api(`contract-detail?id=${encodeURIComponent(id)}`), import('./contract-center/close-contract.js')])
  .then(([{ contract }, m]) => m.closeContract(ctx, contract)).catch(toastError);

function outsideRow(ctx, item, { manage, guarantee }) {
  const label = { size: 'sm', variant: 'ghost' };
  const action = item.register && manage ? button('Registrar operação', { ...label, attrs: { 'aria-label': `Registrar operação: ${item.title}` }, onClick: () => registerFromContract(ctx, item.id) })
    : item.close && ctx.can('create_rfq') ? button(item.action, { ...label, attrs: { 'aria-label': `${item.action}: ${item.title}` }, onClick: () => closeSettled(ctx, item.id) })
    : item.kind === 'garantia' ? (manage ? button(item.action, { ...label, onClick: () => guarantee(item.id) }) : null)
    : item.kind === 'extracao' ? linkButton(manage ? item.action : 'Ver dados', ctx.href(`/finance/extractions.html?id=${encodeURIComponent(item.id)}`), label)
      : linkButton(item.close ? 'Abrir contrato' : item.step && !canTakeStep(ctx.viewer?.role, item.step) ? 'Ver período' : item.action, ctx.href(recordPage(item.kind, item.id)), { ...label, attrs: recordAttrs(item.kind, item.id) });
  return el('li', {}, [el('div', {}, [el('strong', { text: item.title }), soft([item.text, item.on ? `Prazo ${formatDate(item.on)}${item.late ? ', vencido' : ''}.` : null].filter(Boolean).join(' '))]), action].filter(Boolean));
}

/** Operação sem uma empresa específica: pode ser mesmo do grupo, então não é pendência; a tela diz o efeito e deixa escolher. */
function groupLevelOperations(ctx, rows, { manage, resolve }) {
  if (!rows.length) return null;
  const choose = (o) => {
    const node = button('Escolher empresa', { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `Escolher empresa: ${o.operation}` }, onClick: () => resolve(o, { action: 'complete', field: 'legal_entity_id' }, node) });
    return node;
  };
  return el('section', { class: 'dq-group', 'data-group': 'group-level' }, [
    el('div', { class: 'dq-group-head' }, [el('h3', { text: 'Operações no nível do grupo' }), tag(String(rows.length), 'neutral')]),
    mutedText('Sem uma empresa específica, elas entram só nas leituras do grupo: ficam fora da dívida, dos cenários e do caixa de cada empresa. Se a dívida é de uma empresa, escolha qual; se é do grupo todo, deixe como está.'),
    el('ul', { class: 'dq-list', role: 'list' }, rows.map((o) => el('li', {}, [el('div', {}, [el('strong', { text: o.operation }), soft([o.institution, o.outstanding === null ? 'sem saldo registrado' : `saldo de ${moneyIn(o.outstanding, o.currency)}`].filter(Boolean).join(' · '))]), manage ? choose(o) : null].filter(Boolean))))
  ]);
}

export async function dataQuality(ctx) {
  ctx.header({ title: 'Qualidade dos dados', subtitle: 'O que falta registrar, o que isso impede e onde resolver.' });
  const entities = await loadEntities(ctx);
  const root = el('div', { class: 'stack dq-page' });
  const params = new URLSearchParams(location.search);
  if (!entities.available || !entities.rows.length) {
    root.append(entitiesGate(ctx, entities, { text: 'A conferência aponta o que falta nos registros de cada empresa.' }));
    return root;
  }
  const scope = economicEntitySelect(entities, { name: 'entidade', group: { value: GROUP, label: 'Grupo: todas as entidades que você pode ler' } });
  const manage = ctx.can('edit_profile');
  const resolve = resolver(ctx, entities);
  const agreement = agreementCard(ctx, { manage, resolve }), balances = reconciliationCard(ctx, { manage, resolve });
  const body = el('div', { class: 'stack' }, loading('Conferindo os registros…'));
  let focus = params.get('dado');
  // Quem veio de um estudo volta ao estudo; quem começou por aqui volta para cá, com a conferência refeita.
  keepReturnPoint(ctx, root, () => (returnPoint(ctx) ? null : { at: 'da Qualidade dos dados', back: 'Voltar à Qualidade dos dados', entity: scope.value === GROUP ? 'grupo' : entityName(entities, scope.value) }));
  let data = null;
  let seq = 0;
  const remember = () => {
    const url = new URL(location.href);
    if (focus) url.searchParams.set('dado', focus); else url.searchParams.delete('dado');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  };
  const guarantee = async (id) => {
    try {
      const [result, forms] = await Promise.all([ctx.api(`portfolio?organization_id=${ctx.organization.id}&horizon_months=12`), import('./portfolio-forms.js')]);
      forms.guaranteeForm(ctx, entities, result.guarantees.find((row) => row.id === id), result);
    } catch (error) { toastError(error); }
  };

  function draw(target = null) {
    if (!data.dimensions.some((d) => d.key === focus)) focus = null;
    const rows = data.operations.filter((o) => !focus || PENDING.includes(o.cells[focus].state));
    const picked = data.dimensions.find((d) => d.key === focus) ?? null;
    const pick = el('div', { class: 'dq-dims', role: 'group', 'aria-label': 'Mostrar só as operações em que falta' }, [el('span', { class: 'dq-dims-name', 'aria-hidden': 'true', text: 'Operação' }), ...data.dimensions.map((d) => el('button', { type: 'button', class: 'dq-dim', 'data-dim': d.key, 'aria-pressed': String(focus === d.key),
      'aria-label': `${d.label}: ${d.ok} de ${d.total} operações em dia${d.unread ? `, ${d.unread} não lidas` : ''}`, onclick: () => { focus = focus === d.key ? null : d.key; remember(); draw(`[data-dim="${d.key}"]`); } }, [
      el('span', { class: 'dq-dim-name', text: d.label }), el('strong', { text: `${d.ok}/${d.total}` }),
      el('span', { class: 'dq-bar', 'aria-hidden': 'true' }, [['ok', d.ok], ['check', d.check], ['gap', d.gap]].filter(([, n]) => n).map(([state, n]) => el('span', { 'data-state': state, style: `flex:${n}` })))
    ]))]);
    const outside = data.outside.filter((group) => group.items.length || !group.read);
    const clean = data.outside.filter((group) => group.read && !group.items.length && group.total);
    const loose = groupLevelOperations(ctx, scope.value === GROUP ? data.operations.filter((o) => !o.legal_entity_id) : [], { manage, resolve });
    // Leitura que falhou não serve de ponto de partida nem de chegada: a diferença seria da leitura, não dos registros.
    const start = data.operations_total && !data.dimensions.some((d) => d.unread) ? startOf(ctx, scope.value, data) : null, change = start && qualityChange(start.mark, data);
    const fixed = new Map((change?.resolved ?? []).map((row) => [row.facility_id, row.items.map((item) => item.label.toLowerCase())]));
    body.replaceChildren(...[
      scope.value === GROUP ? null : outsideDebtNote(ctx, data, '/finance/data-quality.html?entidade=grupo'),
      change ? changeCard(ctx, change, { at: start.at, twin: `/finance/twin.html?entidade=${encodeURIComponent(scope.value)}#cobertura`,
        onDismiss: () => { startOf(ctx, scope.value, data, { restart: true }); draw(); root.querySelector('.dq-summary')?.scrollIntoView({ block: 'nearest' }); } }) : null,
      data.operations_total ? summary(data) : null,
      data.operations_total ? card({ className: 'dq-card', headingLevel: 2, title: 'Por operação', subtitle: picked ? `${picked.label}: ${rows.length ? plural(rows.length, 'operação com pendência', 'operações com pendência') : 'nenhuma pendência'}. ${rows.length ? `Sem este dado: ${picked.effect.charAt(0).toLowerCase()}${picked.effect.slice(1)}` : ''}` : 'Escolha um dado para ver só as operações em que ele falta, ou abra uma operação.',
        actions: picked ? [...batchLinks(ctx, rows, focus, scope.value === GROUP ? null : scope.value), button('Ver todas', { size: 'sm', variant: 'ghost', onClick: () => { focus = null; remember(); draw('[data-dim]'); } })] : firstBatches(ctx, data.operations, scope.value === GROUP ? null : scope.value), body: [pick,
          rows.length ? el('ul', { class: 'dq-rows', role: 'list' }, rows.map((o) => operationRow(ctx, o, data.dimensions, { manage, resolve, picked: focus, fixed: fixed.get(o.facility_id) ?? null, expand: Boolean(picked) }))) : el('p', { class: 'muted', text: 'Todas as operações têm este dado em dia.' }),
          rows.length ? el('ul', { class: 'dq-legend', role: 'list', 'aria-label': 'Significado das marcas' }, Object.keys(STATE).filter((state) => rows.some((o) => Object.values(o.cells).some((cell) => cell.state === state))).map((state) => el('li', {}, [mark(state), textSpan(state === 'gap' && rows.some((o) => o.mismatches) ? 'Falta ou não confere' : STATE[state][1])]))) : null].filter(Boolean) })
        : emptyState({ title: 'Nenhuma operação ativa', iconName: 'layers', text: 'A qualidade é conferida por operação de dívida. Registre a primeira na carteira.', action: linkButton('Abrir a carteira', ctx.href(portfolioHref(scope.value === GROUP ? null : scope.value)), { variant: 'primary' }) }),
      balances.node, agreement.node,
      loose || outside.length || clean.length ? card({ headingLevel: 2, title: 'Outros registros', subtitle: scope.value === GROUP ? 'Covenants, contratos, garantias e documentos.' : 'Covenants, contratos e garantias desta entidade. Documentos aparecem na visão do grupo.', body: [
        loose, ...outside.map((group) => el('section', { class: 'dq-group', 'data-group': group.key }, [el('div', { class: 'dq-group-head' }, [el('h3', { text: group.label }), group.read ? tag(`${group.items.length} de ${group.total}`, 'warning') : tag('Não lido', 'neutral')]),
          mutedText(group.read ? group.effect : 'Não foi possível ler estes registros agora. Isso não quer dizer que estejam em dia.'),
          group.items.length ? el('ul', { class: 'dq-list', role: 'list' }, group.items.map((item) => outsideRow(ctx, item, { manage, guarantee }))) : null].filter(Boolean))),
        clean.length ? el('p', { class: 'dq-clean' }, [mark('ok'), textSpan(`Sem pendência: ${LIST.format(clean.map((group) => `${group.label.toLowerCase()} (${group.total})`))}.`)]) : null].filter(Boolean) }) : null,
      el('p', { class: 'muted small', text: data.sources === null ? 'As datas das fontes oficiais não puderam ser lidas agora.' : data.sources.length
        ? `Fontes oficiais guardadas (Banco Central): ${LIST.format(data.sources.map((s) => `${s.name}, consultado até ${formatDate(s.through)}`))}.` : 'Nenhuma consulta às fontes oficiais foi guardada ainda.' })
    ].filter(Boolean));
    if (target) body.querySelector(target)?.focus({ preventScroll: true });
  }

  async function load() {
    const mine = ++seq;
    if (!data) body.replaceChildren(loading('Conferindo os registros…'));
    const query = new URLSearchParams({ organization_id: ctx.organization.id });
    if (scope.value !== GROUP) query.set('legal_entity_id', scope.value);
    for (const one of [balances, agreement]) one.load(query);
    try {
      const next = await ctx.api(`data-quality?${query}`);
      if (mine === seq) { data = next; draw(); [balances.node, agreement.node].find((node) => location.hash === `#${node.id}`)?.scrollIntoView({ block: 'start' }); }
    } catch (error) { if (mine === seq) { data = null; body.replaceChildren(errorState({ title: 'Não foi possível conferir os dados', error, onRetry: load })); } }
  }
  scope.addEventListener('change', load);
  root.append(el('div', { class: 'cal-filters' }, [field({ label: 'Entidade', control: scope })]), body);
  load();
  return root;
}
