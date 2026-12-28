// Dívida por instituição (ARA-51): concentração, o que vence em 12 meses e os outros vínculos com cada contraparte.
// Só desenha GET counterparties. A ordem é a do saldo dentro de cada moeda; não há nota nem comparação entre instituições.
import { el, formatDate, moneyIn, plural, textSpan } from '../core.js';
import { card, errorState, linkButton, loading, mutedText } from '../ui.js';
import { economicEntitySelect } from './entities.js';
import { recordLink } from './context-panel.js';
import { outsideDebtNote } from './shared/group-level.js';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { leftTexts } from '../../../lib/finance/maturity-only.mjs';

const GROUP = 'all';
const percent = (bps) => `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const soft = (text) => mutedText(text, 'span');
const cell = (label, value, note = null) => el('span', { class: 'cpx-cell' }, [el('span', { class: 'cpx-label', text: label }), el('span', { class: 'cpx-value', text: value }), note ? soft(note) : null]);

/** O que mais existe com a instituição, em uma linha. Fonte não lida é dita; zero só aparece quando foi lido. */
export function relationText(relation, read, entity = null) {
  if (!relation) return '';
  const parts = [];
  if (relation.contracts?.live) parts.push(plural(relation.contracts.live, 'contrato vigente', 'contratos vigentes'));
  for (const g of relation.guarantees ?? []) parts.push(g.committed === null ? plural(g.count, 'garantia sem valor', 'garantias sem valor') : `${moneyIn(g.committed, g.currency)} em ${g.count === 1 ? 'garantia' : 'garantias'}`);
  // Covenant do nível do grupo, de uma unidade ou da empresa da unidade aparece na entidade em foco, e a linha diz de onde ele é.
  const origins = entity ? [[relation.covenants?.group_level, 'do nível do grupo'], [relation.covenants?.unit_level, 'das unidades'], [relation.covenants?.company_level, 'da empresa desta unidade']].filter(([count]) => count) : [];
  const from = origins.length ? ` (${origins.map(([count, where]) => (count === relation.covenants.total ? where : `${count} ${where}`)).join(', ')})` : '';
  if (relation.covenants?.total) parts.push((relation.covenants.act ? `${plural(relation.covenants.act, 'covenant pede', 'covenants pedem')} ação` : plural(relation.covenants.total, 'covenant acompanhado', 'covenants acompanhados')) + from);
  const missing = [['contracts', 'contratos'], ['guarantees', 'garantias'], ['covenants', 'covenants']].filter(([key]) => !read[key]).map(([, label]) => label);
  if (missing.length) parts.push(`${missing.join(' e ')} não puderam ser lidos agora`);
  return parts.join(' · ');
}

/** O que ficou fora de "vence em 12 meses", com o motivo: dívida vencida ou saldo antigo não é "sem data". */
const leftOut = (row, currency) => [...leftTexts(row.undated_parts, (value) => moneyIn(value, currency)), ...(row.unscheduled ? [`${plural(row.unscheduled, 'operação', 'operações')} sem cronograma`] : [])];
const startsLaterText = (count) => (count ? plural(count, 'operação ainda não começou', 'operações ainda não começaram') : null);

function institutionRow(ctx, row, currency, relation, read, entity) {
  const share = row.share_bps ?? 0, later = Boolean(row.not_started) && row.not_started === row.operations;
  const meta = [plural(row.operations, 'operação', 'operações'), row.without_balance ? `${row.without_balance} sem saldo` : null, later ? null : startsLaterText(row.not_started), relationText(relation, read, entity)].filter(Boolean).join(' · ');
  return el('li', { class: 'cpx-row', 'data-testid': 'counterparty' }, [
    el('div', { class: 'cpx-name' }, [row.provider_id ? recordLink(ctx, 'instituicao', row.provider_id, row.name) : el('strong', { text: row.name }), soft(meta),
      // O plano de caixa é de uma empresa e em reais: sem os dois, não há para onde levar.
      row.provider_id && entity && currency === 'BRL' && !later ? el('a', { class: 'cpx-next', href: ctx.href(`/finance/economic-impact.html?entidade=${encodeURIComponent(entity)}&cenario=liquidity&perda=${encodeURIComponent(row.provider_id)}`), 'aria-label': `Ver o caixa sem ${row.name}`, text: 'Ver o caixa sem ela' }) : null].filter(Boolean)),
    el('div', { class: 'cpx-share' }, row.share_bps === null ? [soft(later ? 'Ainda não começou' : 'Sem saldo registrado')] : [el('strong', { text: percent(share) }), el('span', { class: 'share-bar', 'aria-hidden': 'true' }, el('span', { class: 'share-fill', style: `width:${Math.max(1, share / 100)}%` }))]),
    cell('Saldo', row.outstanding === null ? '—' : moneyIn(row.outstanding, currency)),
    // Sem cronograma, "nada vence" não é uma leitura: a parcela só não foi registrada.
    cell('Vence em 12 meses', row.due_12m === null ? '—' : (row.unscheduled || row.undated) && !Number(row.due_12m) ? 'Não informado' : moneyIn(row.due_12m, currency),
      leftOut(row, currency).join(' · ') || null),
    cell('Próxima parcela', row.next_due_on ? formatDate(row.next_due_on) : 'Sem data', row.next_due_note ? row.next_due_note : row.next_due_on && row.undated ? 'sem contar o que ficou fora' : row.unscheduled && row.unscheduled === row.operations - row.without_balance - (row.not_started ?? 0) ? 'vencimento final' : null)
  ]);
}

/** O que vence em 12 meses na moeda. Saldo sem data nenhuma não é "zero vence": é o que não se sabe. */
function dueText(view) {
  if (view.due_12m === null) return null;
  const parts = leftOut(view, view.currency), left = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}` : parts[0] ?? '';
  if (left && !Number(view.due_12m)) return `vencimentos em 12 meses não informados: ${left}`;
  return `${moneyIn(view.due_12m, view.currency)} vencem em 12 meses${left ? `, parcial: ${left}` : ''}`;
}

// Contratos, garantias e covenants são da instituição, não da moeda: aparecem uma vez, na primeira moeda em que ela está.
function currencyBlock(ctx, view, data, relations, entity) {
  const facts = [plural(view.institutions.length, 'instituição', 'instituições'), dueText(view),
    view.without_balance ? `${plural(view.without_balance, 'operação sem saldo fica', 'operações sem saldo ficam')} fora da conta` : null, startsLaterText(view.not_started)].filter(Boolean);
  return el('section', { class: 'cpx-currency', 'data-currency': view.currency }, [
    el('div', { class: 'cpx-head' }, [el('h3', {}, [textSpan(`Dívida em ${view.currency}: `), el('strong', { text: view.outstanding === null ? 'sem saldo registrado' : moneyIn(view.outstanding, view.currency) })]), soft(facts.join(' · '))]),
    el('ul', { class: 'cpx-rows', role: 'list' }, view.institutions.map((row) => {
      const relation = relations.get(row.provider_id);
      relations.delete(row.provider_id);
      return institutionRow(ctx, row, view.currency, relation, data.read, entity);
    }))
  ]);
}

/** Covenant ou garantia pesa na entidade mesmo sem dívida ativa com a instituição: sem esta lista, o vínculo sumiria do cartão. */
function linkedBlock(ctx, relations, data, entity) {
  const names = new Map((ctx.data?.providers ?? []).map((provider) => [provider.id, provider.name]));
  const linked = [...relations.values()].filter((relation) => relation.covenants?.total || relation.guarantees?.length)
    .map((relation) => ({ relation, name: names.get(relation.provider_id) ?? 'Instituição não identificada' })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  if (!linked.length) return null;
  return el('section', { class: 'cpx-currency', 'data-testid': 'linked-without-debt' }, [
    el('div', { class: 'cpx-head' }, [el('h3', { text: entity ? 'Sem dívida ativa nesta entidade, com vínculo que pesa nela' : 'Sem dívida ativa, com vínculo registrado' }), soft(plural(linked.length, 'instituição', 'instituições'))]),
    el('ul', { class: 'cpx-rows', role: 'list' }, linked.map(({ relation, name }) => el('li', { class: 'cpx-linked' }, [
      el('div', { class: 'cpx-name' }, [recordLink(ctx, 'instituicao', relation.provider_id, name), soft(relationText(relation, data.read, entity))]),
      relation.covenants?.total ? linkButton('Ver covenants', ctx.href(`/finance/covenants.html?${new URLSearchParams({ provider_id: relation.provider_id, ...(entity ? { legal_entity_id: entity } : {}) })}`), { size: 'sm', attrs: { 'aria-label': `Ver covenants com ${name}` } }) : null
    ].filter(Boolean))))
  ]);
}

/** Devolve o cartão já lido. A falha fica dentro dele, com nova tentativa, e não derruba a página. */
export async function counterpartyExposureCard(ctx, entities) {
  if (!entities.available || !entities.rows.length) return null;
  const scope = economicEntitySelect(entities, { name: 'entidade', group: { value: GROUP, label: 'Todas as entidades' } });
  scope.setAttribute('aria-label', 'Entidade da dívida');
  const body = el('div', { class: 'cpx-body' }, loading('Lendo a dívida por instituição…'));
  let seq = 0;
  async function load() {
    const mine = ++seq;
    const entity = scope.value === GROUP ? null : scope.value;
    body.setAttribute('aria-busy', 'true');
    try {
      const data = await ctx.api(`counterparties?${new URLSearchParams({ organization_id: ctx.organization.id, ...(entity ? { legal_entity_id: entity } : {}) })}`);
      if (mine !== seq) return;
      const relations = new Map(data.relations.map((row) => [row.provider_id, row]));
      const group = outsideDebtNote(ctx, data);
      const unread = data.by_currency.length ? '' : relationText({}, data.read);
      body.replaceChildren(...[...(data.by_currency.length ? [...data.by_currency.map((view) => currencyBlock(ctx, view, data, relations, entity)),
        // Parcela que venceu depois do último saldo: um saldo de hoje por operação resolve todas de uma vez.
        ctx.can('edit_profile') && data.by_currency.some((view) => view.undated_parts?.some((part) => part.kind === 'stale')) ? el('div', { class: 'form-actions' }, linkButton('Atualizar saldos', ctx.href(portfolioHref(entity, 'atualizar-saldos')), { size: 'sm' })) : null,
        el('p', { class: 'cpx-note muted' }, [textSpan(data.ladder_status === 'available' ? 'Principal pelas parcelas declaradas ou, sem elas, pelo saldo no vencimento final. ' : 'As parcelas não puderam ser lidas agora. '),
          el('a', { href: ctx.href(`/finance/twin.html${entity ? `?entidade=${encodeURIComponent(entity)}` : ''}#vencimentos`), text: 'Ver vencimentos no Twin' }), textSpan(entity ? '.' : '. Escolha uma entidade para ver o caixa sem uma instituição.')])]
        : [el('div', { class: 'cpx-empty' }, [mutedText(entity ? 'Esta entidade não tem operação de dívida ativa.' : 'Nenhuma operação de dívida ativa registrada.'), linkButton('Abrir a carteira', ctx.href(portfolioHref(entity)), { size: 'sm' })]),
          unread ? mutedText(`${unread.charAt(0).toLocaleUpperCase('pt-BR')}${unread.slice(1)}.`) : null]), linkedBlock(ctx, relations, data, entity), group].filter(Boolean));
    } catch (error) {
      if (mine === seq) body.replaceChildren(errorState({ title: 'Não foi possível ler a dívida por instituição', error, onRetry: load }));
    } finally { if (mine === seq) body.removeAttribute('aria-busy'); }
  }
  scope.addEventListener('change', load);
  await load();
  return card({ className: 'cpx-card', id: 'counterparty-exposure', title: 'Dívida por instituição', subtitle: 'Quanto do saldo está com cada uma. A ordem é a do saldo, não uma avaliação.', actions: entities.rows.length > 1 ? scope : null, body });
}
