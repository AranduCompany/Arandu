// Multi-entity na interface: contexto de entidade e seletores. Administração do grupo, escopo dos membros e consolidado por
// entidade ficam em entity-forms.js, que só as telas que os mostram carregam.
//
// Quem decide o que cada pessoa enxerga é o banco (RLS). O contexto escolhido
// aqui é só um filtro de tela sobre linhas que a pessoa já pode ler; trocar o
// contexto nunca amplia acesso. Sem entidades cadastradas (ou num transporte
// que não as conhece), tudo continua funcionando como antes.

import { el, notHere, plural, textSpan } from '../core.js';
import { button, tag, field, emptyState, errorState, toast, toastError } from '../ui.js';
import { entityLabel, entityTree } from '../../../lib/finance/entities.mjs';

const CONTEXT_KEY = 'arandu-finance-entity';
export const ALL = '';
export const GROUP = 'group';

/**
 * Carrega (uma vez por página) as entidades que a pessoa enxerga. Lista que não foi lida (`failed`) é diferente de lista vazia:
 * a tela avisa e deixa ler de novo (`ctx.entitiesError`, app.js), e nenhum cadastro abre sem saber de que empresa ele é.
 */
export function loadEntities(ctx) {
  if (ctx.audience !== 'company' || !ctx.organization) return Promise.resolve(emptyEntities());
  ctx.entitiesPromise ||= ctx.api(`entities?organization_id=${ctx.orgId}`)
    .then((result) => {
      const rows = result.rows || [];
      return { rows, byId: new Map(rows.map((row) => [row.id, row])), scope: result.scope || 'group', canAdmin: Boolean(result.can_admin), baseCurrency: result.base_currency || null, available: true };
    })
    .catch((error) => {
      const failed = ![403, 404].includes(error?.status) && !notHere(error);
      if (failed) ctx.entitiesError = error;
      return { ...emptyEntities(), failed };
    });
  return ctx.entitiesPromise;
}
function emptyEntities() { return { rows: [], byId: new Map(), scope: 'group', canAdmin: false, baseCurrency: null, available: false }; }

/** A lista não foi lida: o que houve e como tentar de novo. */
export const entitiesFailed = (ctx) => el('div', { 'data-entities-failed': '' }, errorState({ title: 'Não foi possível ler as empresas do grupo',
  error: 'Os registros continuam salvos. Sem a lista, esta tela não sabe de que empresa é cada um.', onRetry: () => ctx.rerender() }));

/**
 * Tela que lê uma empresa por vez: o que mostrar quando a lista não foi lida ou está vazia. `null` quando dá para seguir. Vazia tem três
 * causas, com passos diferentes: o administrador ainda não cadastrou nenhuma (cadastra aqui mesmo), quem lê não é o administrador, ou
 * o acesso da pessoa é restrito e nada foi liberado para ela.
 */
export function entitiesGate(ctx, entities, { text, iconName = 'layers' }) {
  if (entities.available && entities.rows.length) return null;
  if (entities.failed) return entitiesFailed(ctx);
  if (!entities.available) return emptyState({ title: 'Empresas do grupo indisponíveis', iconName, text: `${text} A lista de empresas não está disponível neste ambiente ou para a sua conta.` });
  if (entities.canAdmin) return emptyState({ title: 'Cadastre a empresa que tem a dívida', iconName, text: `${text} Os dados da organização já vêm preenchidos; depois é só registrar as operações.`,
    action: button('Cadastrar empresa', { variant: 'primary', iconName: 'plus', attrs: { 'data-intent': 'cadastrar-empresa' }, onClick: () => import('./entity-create.js').then((m) => m.openFirstEntity(ctx, entities)).catch(toastError) }) });
  return entities.scope === 'group' ? emptyState({ title: 'Nenhuma empresa cadastrada', iconName, text: `${text} Quem cadastra é o administrador do grupo.` })
    : emptyState({ title: 'Nenhuma empresa liberada para você', iconName, text: `${text} O seu acesso é por empresa: peça ao administrador do grupo para liberar a que você acompanha.` });
}

/** Cadastro sem a lista de empresas gravaria no grupo sem ninguém escolher: não abre, e diz por quê. */
export function entitiesReady(entities) {
  if (!entities?.failed) return true;
  toast('A lista de empresas não carregou, e o registro ficaria sem empresa. Atualize a página e tente de novo.', 'error');
  return false;
}

/**
 * Registrar dívida ou contrato sem nenhuma empresa cadastrada deixaria o registro no nível do grupo, fora do Twin, dos cenários e do
 * relatório. Quem administra o grupo cadastra a empresa antes, no mesmo caminho; com empresa, `open(entities)` segue direto.
 */
export async function inCompany(ctx, entities, open) {
  if (!entities.available || entities.rows.length || !entities.canAdmin) return open(entities);
  return (await import('./entity-create.js')).openFirstEntity(ctx, entities, { next: open });
}

/**
 * Empresa em que um registro novo já abre: a que está em foco na tela, ou a única do grupo. Antes, com uma empresa só, a dívida ia calada
 * para o nível do grupo e sumia do Twin e dos cenários. Com várias empresas e nenhuma em foco, a pessoa escolhe.
 */
export function companyForNew(entities, focused = selectedEntity()) {
  if (focused === GROUP) return '';
  const active = entities.rows.filter((row) => row.status === 'active');
  if (active.some((row) => row.id === focused)) return focused;
  const companies = active.filter((row) => row.kind !== 'business_unit');
  return companies.length === 1 ? companies[0].id : '';
}

export function selectedEntity() {
  try { return sessionStorage.getItem(CONTEXT_KEY) || ALL; } catch { return ALL; }
}
function remember(value) {
  try { if (value) sessionStorage.setItem(CONTEXT_KEY, value); else sessionStorage.removeItem(CONTEXT_KEY); } catch { /* segue sem memória */ }
}

/** Entidade que o endereço pede (`?entidade=`), se a pessoa a enxerga. Vale só nesta tela: não troca a última escolha lembrada. */
export function linkedEntity(entities) {
  const wanted = new URLSearchParams(location.search).get('entidade');
  const row = wanted ? entities.byId.get(wanted) : null;
  return row && row.status !== 'archived' ? row.id : null;
}

/** Uma linha (RFQ/contrato) pertence ao contexto escolhido? Unidade conta na entidade-mãe. */
export function inContext(entities, row, context = selectedEntity()) {
  // Sem a lista não há seletor na tela: um filtro que a pessoa não vê esconderia registros.
  if (!context || entities.failed) return true;
  if (context === GROUP) return !row.legal_entity_id;
  const entity = entities.byId.get(row.legal_entity_id);
  return row.legal_entity_id === context || entity?.parent_id === context;
}

/**
 * O que está no nível do grupo e some quando uma empresa está em foco. A escolha vem de outra tela e a pessoa pode não ter
 * notado o filtro: a linha diz quantos ficaram de fora e deixa ver todos. Só conta o que a pessoa pode ler.
 */
export function outsideFocus(ctx, entities, rows, { one, many, context = selectedEntity() }) {
  if (!context || context === GROUP || !entities.byId.has(context)) return null;
  const count = rows.filter((row) => !row.legal_entity_id).length;
  if (!count) return null;
  return el('p', { class: 'focus-note', 'data-testid': 'outside-focus' }, [
    textSpan(`${plural(count, one, many)} no nível do grupo, sem uma empresa específica, ${count === 1 ? 'fica' : 'ficam'} fora deste recorte.`),
    el('button', { type: 'button', class: 'link-button', text: 'Ver todas as entidades', onclick: () => { focusOn(ALL); ctx.rerender(); } })]);
}

/** O que o recorte exato de uma empresa deixa de fora nas listas de registros: o nível do grupo e as unidades dela. `null` se não há nada a dizer. */
export function outsideEntityText(entities, id) {
  if (!entities.byId.has(id)) return null;
  const outside = [entities.scope === 'group' ? 'no nível do grupo' : null, entities.rows.some((row) => row.parent_id === id) ? 'nas unidades desta empresa' : null].filter(Boolean);
  return outside.length ? `Registros ${outside.join(' e ')} ficam fora deste recorte.` : null;
}

/** Guarda a entidade escolhida. O pedido do endereço deixa de valer: sem isto, recarregar voltaria à entidade do link. */
export function focusOn(value) {
  remember(value);
  const url = new URL(location.href);
  if (url.searchParams.has('entidade')) { url.searchParams.delete('entidade'); history.replaceState(null, '', url.pathname + url.search + url.hash); }
}

export function entityName(entities, id) {
  if (!id) return 'Nível de grupo';
  const entity = entities.byId.get(id);
  return entity ? entityLabel(entity, entities.byId) : entities.failed ? 'Empresa não lida agora' : 'Entidade sem acesso de leitura';
}

export function entityTag(entities, id) {
  if (!entities.rows.length) return null;
  return tag(entityName(entities, id), id ? 'neutral' : 'accent');
}

/** Seletor do contexto de entidade (barra lateral e listas). */
export function entityContextSelect(entities, { onChange = null, label = 'Entidade em foco', linked = null } = {}) {
  if (!entities.rows.length) return null;
  const select = el('select', { class: 'input entity-context-select', 'aria-label': label });
  select.add(new Option(entities.scope === 'group' ? 'Todas as entidades do grupo' : 'Todas as minhas entidades', ALL));
  for (const row of entityTree(entities.rows)) {
    if (row.status === 'archived') continue;
    select.add(new Option(`${row.depth ? '— ' : ''}${row.short_name || row.legal_name}`, row.id));
  }
  if (entities.scope === 'group') select.add(new Option('Somente nível de grupo (sem entidade)', GROUP));
  const current = selectedEntity();
  select.value = [...select.options].some((option) => option.value === current) ? current : ALL;
  if (select.value !== current) remember(select.value);
  if (linked) select.value = linked;
  select.addEventListener('change', () => {
    focusOn(select.value);
    onChange?.(select.value);
  });
  return select;
}

/**
 * Entidade das telas econômicas (Central, Twin, Cenários, Investigações, Missões, relatório). Mesma memória da carteira e
 * dos contratos: quem escolhe uma entidade não escolhe de novo na tela seguinte. Ordem: endereço, última escolha da
 * pessoa, padrão da tela. Entidade vinda de um link vale só nesta tela; só a escolha feita no seletor é lembrada.
 */
export function economicEntitySelect(entities, { name = 'legal_entity_id', group = null } = {}) {
  const select = el('select', { class: 'input', name }, [
    group && entities.rows.length > 1 ? el('option', { value: group.value, text: group.label }) : null,
    ...entities.rows.map((row) => el('option', { value: row.id, text: entityName(entities, row.id) }))].filter(Boolean));
  const has = (value) => Boolean(value) && [...select.options].some((option) => option.value === value);
  const wanted = new URLSearchParams(location.search).get('entidade');
  const start = [wanted, selectedEntity()].find(has);
  if (start) select.value = start;
  select.addEventListener('change', () => {
    remember(group && select.value === group.value ? ALL : select.value);
    // O endereço acompanha a escolha: recarregar, voltar e copiar o link abrem a mesma entidade. O item da entidade anterior sai.
    const url = new URL(location.href);
    url.searchParams.set('entidade', select.value);
    for (const key of ['missao', 'investigacao', 'iniciar', 'clausula', 'operacao', 'propostas', 'quita', 'perda', 'reabrir']) url.searchParams.delete(key);
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  });
  return select;
}

/** Campo de entidade para criar processo. Obrigatório para escopo restrito. */
export function entityField(entities, { value = companyForNew(entities) } = {}) {
  if (!entities.rows.length) return null;
  const select = el('select', { name: 'legal_entity_id' });
  if (entities.scope === 'group') select.add(new Option('Nível de grupo (sem entidade específica)', ''));
  for (const row of entityTree(entities.rows)) {
    if (row.status === 'archived') continue;
    select.add(new Option(`${row.depth ? '— ' : ''}${row.legal_name}${row.short_name ? ` (${row.short_name})` : ''}`, row.id));
  }
  const preferred = value && value !== GROUP ? value : '';
  select.value = [...select.options].some((option) => option.value === preferred) ? preferred : select.options[0]?.value || '';
  return field({
    label: 'Entidade do grupo', control: select, required: entities.scope !== 'group',
    hint: entities.scope === 'group'
      ? 'Define quem enxerga o processo. Sem entidade, só a tesouraria do grupo vê.'
      : 'Você só cria processos nas entidades do seu escopo.'
  });
}
