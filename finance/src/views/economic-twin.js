// Visão do Digital Twin (ARA-44, ARA-58): grupo → entidade → operação → contrato → evidência.
// Abas: estrutura da dívida, o que mudou, dependências, vencimentos, covenants, custos pagos, cobertura dos dados e exposição ao CDI.
// Os números vêm prontos do servidor (economic-twin/structure e economic-twin/di-exposures), sob o acesso do usuário.
// Nada é calculado, somado entre moedas ou completado aqui: o que falta aparece como falta.

import { recordAttrs } from '../../../lib/finance/record-links.mjs';
import { el, formatDate, formatDateTime, cutoffHint, cutoffToday, textSpan, moneyIn } from '../core.js';
import { button, field, emptyState, errorState, loading, tag, mutedText, linkButton, tabs } from '../ui.js';
import { economicEntitySelect, entitiesGate, loadEntities, entityName } from './entities.js';
import { keepReturnPoint } from './return-point.js';
import { startInvestigationHref } from '../../../lib/finance/economic-investigation-copy.mjs';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { canPropose } from '../../../lib/finance/mission-state.mjs';
import { BATCH_INDEXERS } from '../../../lib/finance/contract-batch.mjs';
import { dataStep } from '../../../lib/finance/resolution-queue.mjs';
import { structurePanel, dependenciesPanel, ladderPanel, covenantsPanel, costsPanel, coveragePanel } from './economic-structure.js';
import { exposureView, exposureRank, withoutSchedule, exposureGaps, exposureSteps, consolidatedView, ipcaView, limitationText, indexerLabel, withIpca } from '../../../lib/finance/economic-twin-copy.mjs';

// Cada aba leva à investigação do seu tema; a página de destino só prepara, criar continua sendo um clique da pessoa.
const TAB_TOPIC = Object.freeze({
  estrutura: { journey: 'concentration', label: 'a concentração' }, mudancas: { journey: 'diagnosis', label: 'a posição atual' }, dependencias: { journey: 'concentration', label: 'a concentração' }, vencimentos: { journey: 'commitments', label: 'os compromissos', simulate: ['Simular o saldo de caixa', 'liquidity'] },
  covenants: { journey: 'covenants', label: 'os covenants', simulate: ['Simular o EBITDA', 'covenant'] }, custos: { journey: 'costs', label: 'os custos' },
  cobertura: { journey: 'diagnosis', label: 'a posição completa' }, cdi: { journey: 'exposure', label: 'a exposição' }
});
const GROUP_LIMIT = 12;
const GROUP = 'grupo';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Contrato e cadastro dizem coisas diferentes: a comparação lado a lado está em Qualidade dos dados.
const MISMATCH = new Set(['indexer_mismatch', 'spread_mismatch', 'amortization_mismatch']);

export async function economicTwinPage(ctx) {
  const actions = el('div', { class: 'actions' });
  ctx.header({ title: 'Visão do Digital Twin', subtitle: 'A dívida registrada, o que depende dela e o que falta.', actions: [actions] });
  const entities = await loadEntities(ctx);
  const root = el('div', { class: 'twin-view' });
  if (!entities.available || !entities.rows.length) {
    root.append(entitiesGate(ctx, entities, { text: 'O Twin mostra a dívida registrada de cada empresa.' }));
    return root;
  }
  const org = ctx.organization.id;
  const asOf = el('input', { class: 'input', type: 'date', name: 'as_of', max: cutoffToday(), value: cutoffToday() });
  const scope = economicEntitySelect(entities, { name: 'entidade', group: { value: GROUP, label: 'Grupo: todas as entidades que você pode ler' } });
  const entity = () => (scope.value === GROUP ? null : scope.value);
  // A data de corte também faz parte do link: quem abre vê a mesma posição. Data inválida ou futura vale hoje.
  const wantedDay = new URLSearchParams(location.search).get('corte') ?? '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(wantedDay) && wantedDay <= cutoffToday()) asOf.value = wantedDay;
  if (!asOf.value) asOf.value = cutoffToday();

  const pane = () => el('div', { class: 'twin-pane' });
  const panes = { estrutura: pane(), mudancas: pane(), dependencias: pane(), vencimentos: pane(), covenants: pane(), custos: pane(), cobertura: pane(), cdi: pane() };
  let seq = 0;
  let tabId = 'estrutura';

  let cdiKey = null;

  // ───────── Estrutura, vencimentos, covenants, custos e cobertura: uma leitura só ─────────
  // Only materialize the selected panel. Drop all deferred renders on scope changes.
  const pending = new Map();
  function reveal(id) {
    const render = pending.get(id);
    if (!render) return;
    pending.delete(id);
    const mine = seq, failed = (error) => { if (mine === seq) panes[id].replaceChildren(errorState({ error, onRetry: loadStructure })); };
    try {
      const node = render();
      if (node instanceof Promise) node.then((ready) => { if (mine === seq) panes[id].replaceChildren(ready); }).catch(failed);
      else panes[id].replaceChildren(node);
    } catch (error) { failed(error); }
  }
  async function loadStructure() {
    pending.clear();
    const mine = ++seq;
    const targets = ['estrutura', 'dependencias', 'vencimentos', 'covenants', 'custos', 'cobertura'];
    for (const id of targets) panes[id].replaceChildren(loading('Lendo os registros…'));
    const params = new URLSearchParams({ organization_id: org, as_of: asOf.value });
    if (entity()) params.set('legal_entity_id', entity());
    try {
      const data = await ctx.api(`economic-twin/structure?${params}`);
      if (mine !== seq) return;
      pending.set('estrutura', () => structurePanel(ctx, data, entity()));
      pending.set('dependencias', () => dependenciesPanel(ctx, data, { onEntity: (id) => { scope.value = id; reload(); scope.focus(); }, scope: { organization_id: org, ...(entity() ? { legal_entity_id: entity() } : {}), as_of: asOf.value },
        entities: entities.rows.slice(0, GROUP_LIMIT).map((row) => ({ id: row.id, name: entityName(entities, row.id) })) }));
      pending.set('vencimentos', () => ladderPanel(ctx, data, entity()));
      pending.set('covenants', () => covenantsPanel(ctx, data, entity()));
      pending.set('custos', () => costsPanel(ctx, data, entity()));
      pending.set('cobertura', () => coveragePanel(ctx, data, entity()));
      reveal(tabId);
    } catch (error) {
      if (mine !== seq) return;
      for (const id of targets) panes[id].replaceChildren(errorState({ title: 'Não foi possível ler a estrutura', error, onRetry: loadStructure }));
    }
  }

  // ───────── O que mudou: lida só quando a aba abre, e de novo quando a entidade ou a data muda ─────────
  let changesKey = null;
  async function loadChanges() {
    const key = `${scope.value}|${asOf.value}`;
    if (tabId !== 'mudancas' || key === changesKey) return;
    changesKey = key;
    panes.mudancas.replaceChildren(loading('Comparando os dois momentos…'));
    try {
      const { changesPanel } = await import('./twin-changes.js');
      if (key === changesKey) panes.mudancas.replaceChildren(changesPanel(ctx, { org, entity: entity(), asOf: asOf.value }));
    } catch (error) {
      if (key === changesKey) { changesKey = null; panes.mudancas.replaceChildren(errorState({ error, onRetry: loadChanges })); }
    }
  }

  // ───────── Exposição ao CDI: lida só quando a aba abre ─────────
  const read = (id) => ctx.api(`economic-twin/di-exposures?${new URLSearchParams({ organization_id: org, legal_entity_id: id, as_of: asOf.value })}`);
  async function loadCdi({ force = false } = {}) {
    const key = `${scope.value}|${asOf.value}`;
    if (tabId !== 'cdi' || (key === cdiKey && !force)) return;
    cdiKey = key;
    panes.cdi.replaceChildren(loading('Lendo as exposições ao CDI e ao IPCA…'));
    const id = entity();
    if (id) {
      let node;
      try { node = cdiEntity(id, await read(id)); } catch (error) { node = errorState({ title: `Não foi possível ler o Twin de ${entityName(entities, id)}`, error, onRetry: () => loadCdi({ force: true }) }); }
      if (key === cdiKey) panes.cdi.replaceChildren(node);
      return;
    }
    const rows = entities.rows.slice(0, GROUP_LIMIT);
    const results = await Promise.allSettled(rows.map((row) => read(row.id)));
    if (key !== cdiKey) return;
    panes.cdi.replaceChildren(el('div', { class: 'twin-group' }, [
      mutedText(`Exposições ao CDI e ao IPCA por entidade, com o que se sabia em ${formatDate(asOf.value)}.`),
      el('div', { class: 'table-card' }, el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': 'Exposição ao CDI e ao IPCA por entidade' }, [
        el('thead', {}, el('tr', {}, CDI_COLUMNS.map((text, index) => el('th', { scope: 'col', class: index > 0 && index !== 4 ? 'num' : '', text })))),
        el('tbody', {}, rows.map((row, index) => groupRow(row.id, results[index])))
      ]))),
      entities.rows.length > GROUP_LIMIT ? mutedText(`Mostrando ${GROUP_LIMIT} de ${entities.rows.length} entidades. Escolha outra no campo Entidade.`) : null,
      mutedText('Entidades fora do seu acesso não aparecem e não entram em nenhum total. Moedas diferentes não são somadas.')
    ].filter(Boolean)));
  }

  const CDI_COLUMNS = ['Entidade', 'Operações em CDI', 'Calculáveis', 'Com pendência', 'Exposição ao CDI', 'IPCA calculáveis'];
  function groupRow(id, result) {
    const name = entityName(entities, id);
    const open = el('td', { class: 'cell-primary' }, button(name, { variant: 'ghost', size: 'sm', attrs: { 'aria-label': `Ver operações de ${name}`, class: 'btn btn-ghost btn-sm twin-entity-link' }, onClick: () => { scope.value = id; reload(); scope.focus(); } }));
    if (result.status === 'rejected') return el('tr', { 'data-testid': 'twin-entity-row' }, [open, el('td', { colspan: '5', text: 'Leitura indisponível. Nada é presumido.' })]);
    const s = result.value.summary, blocked = withoutSchedule(result.value.exposures);
    const pending = blocked + (s.counts.candidate_incomplete ?? 0) + (s.counts.evidence_conflict ?? 0) + (s.counts.unknown_indexer ?? 0);
    const consolidated = consolidatedView(s), ipca = result.value.ipca?.coverage?.total ? result.value.ipca.coverage : null;
    const total = consolidated.amounts.length ? consolidated.amounts.map((a) => moneyIn(a.amount, a.currency)).join(' · ') : consolidated.title;
    return el('tr', { 'data-testid': 'twin-entity-row' }, [open,
      ...[s.di_rows, (s.counts.calculable_di_252 ?? 0) - blocked, pending].map((value, index) => el('td', { class: 'num', 'data-label': CDI_COLUMNS[index + 1], text: String(value) })),
      el('td', { 'data-label': CDI_COLUMNS[4], text: total }),
      // Sem operação em IPCA não é zero calculável: não há o que calcular.
      el('td', { class: 'num', 'data-label': CDI_COLUMNS[5], text: ipca ? `${ipca.calculable} de ${ipca.total}` : 'Nenhuma em IPCA' })
    ]);
  }

  function cdiEntity(id, snap) {
    const name = entityName(entities, id);
    const consolidated = consolidatedView(snap.summary, snap.exposures), ipca = ipcaView(snap);
    const rows = withIpca(snap).sort((a, b) => exposureRank(a) - exposureRank(b));
    // Várias operações paradas pelo mesmo motivo: o registro em conjunto evita um formulário por contrato.
    const loose = ctx.can('create_rfq') && ctx.can('edit_profile') ? rows.filter((row) => BATCH_INDEXERS.includes(row.indexer) && row.missing_terms?.includes('contract')).length : 0;
    return el('section', { class: 'twin-entity', 'aria-label': `Operações de ${name}` }, [
      mutedText(`Posição em ${formatDate(snap.as_of)}. Saldos e termos considerados só se registrados até esta data.`),
      el('div', { class: 'twin-consolidated', 'data-testid': 'twin-consolidated', 'data-status': consolidated.status }, [
        el('strong', { text: consolidated.title }),
        ...consolidated.amounts.map((a) => el('span', { class: 'num twin-amount', text: moneyIn(a.amount, a.currency) })),
        mutedText(consolidated.text)
      ]),
      ipca ? el('div', { class: 'twin-consolidated', 'data-testid': 'twin-ipca', 'data-status': ipca.status }, [
        el('strong', { text: ipca.title }), ipca.amount ? el('span', { class: 'num twin-amount', text: moneyIn(ipca.amount, 'BRL') }) : null, mutedText(ipca.text),
        el('div', { class: 'form-actions' }, [linkButton('Simular a inflação', ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ entidade: id, cenario: 'ipca' })}`), { size: 'sm' })])].filter(Boolean)) : null,
      loose > 1 ? el('div', { class: 'form-actions', 'data-testid': 'twin-register-contracts' }, [mutedText(`${loose} operações esperam os termos do contrato.`), linkButton('Registrar os contratos', ctx.href(portfolioHref(id, 'registrar-contratos')), { size: 'sm' })]) : null,
      rows.length
        ? el('ul', { class: 'twin-exposures', role: 'list' }, rows.map((row) => exposureItem(row, id)))
        : emptyState({ title: 'Nenhuma operação registrada nesta entidade', text: 'Sem operação registrada não há exposição a mostrar. Isso não é exposição zero.', compact: true,
          action: el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href(portfolioHref(id)), text: 'Registrar na carteira' }) }),
      el('details', { class: 'eco-details' }, [el('summary', { text: 'Limites desta visão' }),
        el('ul', { class: 'impact-list', role: 'list' }, (snap.limitations ?? []).map((code) => el('li', { text: limitationText(code) })))])
    ]);
  }

  function stepsFor(row, id) {
    const steps = exposureSteps(row).map((gap) => dataStep(gap, row));
    // Sem nada a corrigir no registro, o que resta é declarar as parcelas no próprio cenário.
    if (!steps.length && row.schedule_gaps?.length && row.classification === 'calculable_di_252') steps.push({ verb: 'Declarar as parcelas em Cenários', href: `/finance/economic-impact.html?entidade=${encodeURIComponent(id)}#juros` });
    return steps.length ? el('div', { class: 'form-actions' }, steps.map((step) => linkButton(step.verb, ctx.href(step.href), { size: 'sm', attrs: { 'aria-label': `${step.verb}: ${row.name || 'operação'}` } }))) : null;
  }
  function exposureItem(row, id) {
    const view = exposureView(row);
    const gaps = exposureGaps(row);
    const balance = row.balance?.outstanding != null
      ? `${moneyIn(row.balance.outstanding, row.currency) ?? 'Valor sem moeda declarada'} em ${formatDate(row.balance.as_of)}`
      : row.balance?.conflict ? 'Saldos conflitantes' : 'Saldo não registrado';
    // Evidência: a versão do contrato e o saldo usados, com o instante do registro. Link só com identificador válido.
    const contract = UUID.test(String(row.contract_id ?? '')) ? ctx.href(`/finance/contracts.html?abrir=contrato#contract-${row.contract_id}`) : null;
    const evidence = [
      // Fora do CDI e do IPCA o contrato não é consultado: a tela não afirma nada sobre a versão dele.
      row.contract_version ? `Contrato, versão ${row.contract_version}` : !row.contract_id ? 'Sem contrato vinculado' : row.classification === 'outside_di' || row.begins_on ? 'Contrato vinculado' : 'Contrato sem versão conhecida na data',
      row.balance?.recorded_at ? `saldo registrado em ${formatDateTime(row.balance.recorded_at)}` : null,
      row.attributes_changed_after_cutoff ? 'a operação mudou depois da data de corte; vale o estado da data' : null
    ].filter(Boolean).join(' · ');
    return el('li', { class: 'twin-exposure', 'data-testid': 'twin-exposure', 'data-classification': row.classification }, [
      el('div', { class: 'twin-exposure-head' }, [
        el('strong', { text: row.name || 'Operação sem nome' }),
        tag(indexerLabel(row.indexer), 'neutral'),
        tag(view.label, view.tone)
      ]),
      row.begins_on ? null : el('p', { class: 'num', text: balance }),
      mutedText(view.text),
      gaps.length ? el('ul', { class: 'impact-list', role: 'list', 'aria-label': 'O que falta ou conflita' }, gaps.map((text) => el('li', { text }))) : null,
      // Numa data passada, o que faltava pode já ter sido registrado: o passo só aparece na leitura de hoje.
      asOf.value === cutoffToday() && ctx.can?.('edit_profile') ? stepsFor(row, id) : null,
      el('p', { class: 'muted small twin-evidence' }, [textSpan(`Evidência: ${evidence}. `), contract ? el('a', { href: contract, ...recordAttrs('contrato', row.contract_id), text: 'Abrir o contrato' }) : null,
        (row.conflicts ?? []).some((code) => MISMATCH.has(code)) ? el('span', {}, [textSpan(' · '), el('a', { href: ctx.href(`/finance/data-quality.html${entity() ? `?entidade=${encodeURIComponent(entity())}` : ''}#divergencias`), text: 'Comparar os registros' })]) : null].filter(Boolean))
    ].filter(Boolean));
  }

  // Continuidade: o ciclo segue para cenários, investigações e missões no mesmo recorte.
  function renderActions() {
    const topic = TAB_TOPIC[tabId] ?? TAB_TOPIC.estrutura;
    const suffix = entity() ? `?${new URLSearchParams({ entidade: entity() })}` : '';
    // Cada aba leva ao cenário que responde à pergunta dela.
    const [simulateLabel, kind] = topic.simulate ?? ['Simular cenários', null];
    const simulate = new URLSearchParams({ ...(entity() ? { entidade: entity() } : {}), ...(kind ? { cenario: kind } : {}) });
    actions.replaceChildren(
      linkButton(simulateLabel, ctx.href(`/finance/economic-impact.html${simulate.size ? `?${simulate}` : ''}`), { variant: 'primary', size: 'sm' }),
      ...(canPropose(ctx.viewer?.role) ? [linkButton(`Investigar ${topic.label}`, ctx.href(startInvestigationHref({ journey: topic.journey, entity: entity() || null, asOf: asOf.value })), { size: 'sm' })] : []),
      tabId === 'vencimentos' ? linkButton('Abrir calendário', ctx.href(`/finance/calendar.html${suffix}`), { size: 'sm' }) : linkButton('Ver missões', ctx.href(`/finance/missions.html${suffix}`), { size: 'sm' })
    );
  }

  function reload() {
    if (!asOf.value) return;
    const url = new URL(location.href);
    if (entity()) url.searchParams.set('entidade', entity()); else url.searchParams.delete('entidade');
    if (asOf.value !== cutoffToday()) url.searchParams.set('corte', asOf.value); else url.searchParams.delete('corte');
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    renderActions();
    loadStructure();
    loadChanges();
    loadCdi();
  }

  scope.addEventListener('change', reload);
  asOf.addEventListener('change', reload);
  const set = tabs([
    { id: 'estrutura', label: 'Estrutura da dívida', render: () => panes.estrutura },
    { id: 'mudancas', label: 'O que mudou', render: () => panes.mudancas },
    { id: 'dependencias', label: 'Dependências', render: () => panes.dependencias },
    { id: 'vencimentos', label: 'Vencimentos', render: () => panes.vencimentos },
    { id: 'covenants', label: 'Covenants', render: () => panes.covenants },
    { id: 'custos', label: 'Custos pagos', render: () => panes.custos },
    { id: 'cobertura', label: 'Cobertura dos dados', render: () => panes.cobertura },
    { id: 'cdi', label: 'CDI e IPCA', render: () => panes.cdi }
  ], { label: 'Leituras do Digital Twin', onChange: (id) => { tabId = id; reveal(id); if (asOf.value) renderActions(); if (!asOf.value) return; if (id === 'cdi') loadCdi(); if (id === 'mudancas') loadChanges(); } });
  root.append(
    el('div', { class: 'eco-scope' }, [
      field({ label: 'Entidade', control: scope }),
      field({ label: 'Data de corte', control: asOf, hint: cutoffHint('Só entra o que estava registrado até esta data.') })
    ]),
    set.node
  );
  keepReturnPoint(ctx, root, () => ({ at: 'do Twin', back: 'Voltar ao Twin', entity: entity() ? entityName(entities, entity()) : 'grupo' }));
  reload();
  return root;
}
