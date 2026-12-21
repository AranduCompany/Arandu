// Visão do Digital Twin (ARA-44, ARA-58): grupo → entidade → exposição → evidência.
// Lê só o snapshot as-of das exposições ao CDI (GET economic-twin/di-exposures), sob o acesso do usuário.
// Não calcula impacto, não soma moedas e não completa dado faltante: o que falta aparece como falta.

import { el, formatDate, formatDateTime, todayIso, textSpan, moneyIn } from '../core.js';
import { card, button, field, emptyState, errorState, loading, tag, mutedText, linkButton } from '../ui.js';
import { loadEntities, entityName } from './entities.js';
import { classificationView, CLASSIFICATION_ORDER, exposureGaps, consolidatedView, limitationText, indexerLabel } from '../../../lib/finance/economic-twin-copy.mjs';

const GROUP_LIMIT = 12;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function economicTwinPage(ctx) {
  ctx.header({ title: 'Visão do Digital Twin', subtitle: 'O que a empresa tem registrado, por entidade e operação, com a origem de cada dado e o que falta para calcular. Esta visão não calcula impacto.' });
  const entities = await loadEntities(ctx);
  const root = el('div', { class: 'twin-view' });
  if (!entities.available || !entities.rows.length) {
    root.append(emptyState({ title: 'Nenhuma entidade disponível', iconName: 'layers', text: 'O Twin é lido por entidade jurídica. Cadastre ou libere uma entidade para a sua conta.',
      action: el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href('/finance/settings.html'), text: 'Abrir configurações' }) }));
    return root;
  }
  const org = ctx.organization.id;
  const asOf = el('input', { class: 'input', type: 'date', name: 'as_of', max: todayIso(), value: todayIso() });
  const group = el('div', { class: 'twin-group' });
  const detail = el('div', { class: 'twin-detail' });
  let selected = null;
  let seq = 0;
  const snapshots = new Map();

  const read = (entity) => ctx.api(`economic-twin/di-exposures?${new URLSearchParams({ organization_id: org, legal_entity_id: entity, as_of: asOf.value })}`);

  // ───────── Grupo ─────────
  async function loadGroup() {
    const mine = ++seq;
    snapshots.clear();
    group.replaceChildren(card({ title: 'Grupo', body: [loading('Lendo o Twin de cada entidade…')] }));
    const rows = entities.rows.slice(0, GROUP_LIMIT);
    const results = await Promise.allSettled(rows.map((row) => read(row.id)));
    if (mine !== seq) return;
    rows.forEach((row, index) => snapshots.set(row.id, results[index]));
    const body = el('tbody', {}, rows.map((row) => groupRow(row.id, snapshots.get(row.id))));
    group.replaceChildren(card({ title: 'Grupo', subtitle: `Exposições ao CDI por entidade, com o que se sabia em ${formatDate(asOf.value)}`, body: [
      el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact' }, [
        el('thead', {}, el('tr', {}, ['Entidade', 'Operações em CDI', 'Calculáveis', 'Com pendência', 'Exposição consolidada'].map((text) => el('th', { scope: 'col', text })))),
        body
      ])),
      entities.rows.length > GROUP_LIMIT ? mutedText(`Mostrando ${GROUP_LIMIT} de ${entities.rows.length} entidades. Escolha outra na lista da entidade.`) : null,
      mutedText('Entidades fora do seu acesso não aparecem e não entram em nenhum total. Moedas diferentes não são somadas.')
    ].filter(Boolean) }));
    const wanted = new URLSearchParams(location.search).get('entidade');
    const first = selected && snapshots.has(selected) ? selected : wanted && snapshots.has(wanted) ? wanted : rows[0].id;
    showEntity(first);
  }

  function groupRow(entity, result) {
    const name = entityName(entities, entity);
    const open = el('td', {}, button(name, { variant: 'ghost', size: 'sm', attrs: { 'aria-label': `Ver operações de ${name}`, class: 'btn btn-ghost btn-sm twin-entity-link' }, onClick: () => showEntity(entity, { focus: true }) }));
    if (result.status === 'rejected') return el('tr', { 'data-testid': 'twin-entity-row' }, [open, el('td', { colspan: '4', text: 'Leitura indisponível. Nada é presumido.' })]);
    const s = result.value.summary;
    const pending = (s.counts.candidate_incomplete ?? 0) + (s.counts.evidence_conflict ?? 0) + (s.counts.unknown_indexer ?? 0);
    const consolidated = consolidatedView(s);
    const total = consolidated.amounts.length ? consolidated.amounts.map((a) => moneyIn(a.amount, a.currency)).join(' · ') : consolidated.title;
    return el('tr', { 'data-testid': 'twin-entity-row' }, [
      open,
      el('td', { class: 'num', text: String(s.di_rows) }),
      el('td', { class: 'num', text: String(s.counts.calculable_di_252 ?? 0) }),
      el('td', { class: 'num', text: String(pending) }),
      el('td', { text: total })
    ]);
  }

  // ───────── Entidade → exposição → evidência ─────────
  function showEntity(entity, { focus = false } = {}) {
    selected = entity;
    const result = snapshots.get(entity);
    const name = entityName(entities, entity);
    if (!result) { detail.replaceChildren(loading('Carregando…')); return; }
    if (result.status === 'rejected') {
      detail.replaceChildren(errorState({ title: `Não foi possível ler o Twin de ${name}`, error: result.reason, onRetry: loadGroup }));
      return;
    }
    const snap = result.value;
    const consolidated = consolidatedView(snap.summary);
    const rows = [...snap.exposures].sort((a, b) => CLASSIFICATION_ORDER.indexOf(a.classification) - CLASSIFICATION_ORDER.indexOf(b.classification));
    const scenario = `/finance/economic-impact.html?${new URLSearchParams({ entidade: entity })}`;
    const investigations = `/finance/investigations.html?${new URLSearchParams({ entidade: entity })}`;
    const missions = `/finance/missions.html?${new URLSearchParams({ entidade: entity })}`;
    const heading = el('h2', { class: 'card-title', tabindex: '-1', text: name });
    detail.replaceChildren(
      el('section', { class: 'twin-entity', 'aria-label': `Operações de ${name}` }, [
        el('div', { class: 'twin-entity-head' }, [heading, mutedText(`Posição em ${formatDate(snap.as_of)}. Saldos e termos considerados só se registrados até esta data.`)]),
        el('div', { class: 'twin-consolidated', 'data-testid': 'twin-consolidated', 'data-status': consolidated.status }, [
          el('strong', { text: consolidated.title }),
          ...consolidated.amounts.map((a) => el('span', { class: 'num twin-amount', text: moneyIn(a.amount, a.currency) })),
          mutedText(consolidated.text)
        ]),
        el('div', { class: 'form-actions' }, [
          linkButton('Simular um choque no CDI', ctx.href(scenario), { variant: 'primary', size: 'sm' }),
          linkButton('Abrir investigações da entidade', ctx.href(investigations), { size: 'sm' }),
          linkButton('Ver missões da entidade', ctx.href(missions), { size: 'sm' })
        ]),
        rows.length
          ? el('ul', { class: 'twin-exposures', role: 'list' }, rows.map((row) => exposureItem(row)))
          : emptyState({ title: 'Nenhuma operação registrada nesta entidade', text: 'Sem operação registrada não há exposição a mostrar. Isso não é exposição zero.', compact: true,
            action: el('a', { class: 'btn btn-secondary btn-sm', href: ctx.href('/finance/portfolio.html'), text: 'Registrar na carteira' }) }),
        el('details', { class: 'eco-details' }, [el('summary', { text: 'Limites desta visão' }),
          el('ul', { class: 'impact-list', role: 'list' }, (snap.limitations ?? []).map((code) => el('li', { text: limitationText(code) })))])
      ])
    );
    if (focus) heading.focus();
  }

  function exposureItem(row) {
    const view = classificationView(row.classification);
    const gaps = exposureGaps(row);
    const balance = row.balance?.outstanding != null
      ? `${moneyIn(row.balance.outstanding, row.currency) ?? 'Valor sem moeda declarada'} em ${formatDate(row.balance.as_of)}`
      : row.balance?.conflict ? 'Saldos conflitantes' : 'Saldo não registrado';
    // Evidência: a versão do contrato e o saldo usados, com o instante do registro. Link só com identificador válido.
    const contract = UUID.test(String(row.contract_id ?? '')) ? ctx.href(`/finance/contracts.html?abrir=contrato#contract-${row.contract_id}`) : null;
    const evidence = [
      row.contract_version ? `Contrato, versão ${row.contract_version}` : row.contract_id ? 'Contrato sem versão conhecida na data' : 'Sem contrato vinculado',
      row.balance?.recorded_at ? `saldo registrado em ${formatDateTime(row.balance.recorded_at)}` : null,
      row.attributes_changed_after_cutoff ? 'a operação mudou depois da data de corte; vale o estado da data' : null
    ].filter(Boolean).join(' · ');
    return el('li', { class: 'twin-exposure', 'data-testid': 'twin-exposure', 'data-classification': row.classification }, [
      el('div', { class: 'twin-exposure-head' }, [
        el('strong', { text: row.name || 'Operação sem nome' }),
        tag(indexerLabel(row.indexer), 'neutral'),
        tag(view.label, view.tone)
      ]),
      el('p', { class: 'num', text: balance }),
      mutedText(view.text),
      gaps.length ? el('ul', { class: 'impact-list', role: 'list', 'aria-label': 'O que falta ou conflita' }, gaps.map((text) => el('li', { text }))) : null,
      el('p', { class: 'muted small twin-evidence' }, [textSpan(`Evidência: ${evidence}. `), contract ? el('a', { href: contract, text: 'Abrir o contrato' }) : null].filter(Boolean))
    ].filter(Boolean));
  }

  asOf.addEventListener('change', () => { if (asOf.value) loadGroup(); });
  root.append(
    el('div', { class: 'eco-scope' }, [field({ label: 'Data de corte', control: asOf, hint: 'O Twin mostra só o que se sabia nesta data.' })]),
    group,
    detail
  );
  loadGroup();
  return root;
}

