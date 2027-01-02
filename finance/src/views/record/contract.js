// Contrato no painel: vigência, prazo de aviso, condições vigentes e o que está ligado a ele. A ficha completa (termos, aditivos,
// marcos, tarifas) abre por cima, sem trocar de página.
import { dueText, el, formatDate } from '../../core.js';
import { button, linkButton, mutedText, tag } from '../../ui.js';
import { contractTermFields } from '../../../../lib/finance/contract-terms.mjs';
import { recordPage } from '../../../../lib/finance/record-links.mjs';
import { entityName, loadEntities } from '../entities.js';
import { contractLabel, definitionList, lazySection, recordLink, recordRows } from '../context-panel.js';
import { contractSummary } from '../contract-center/summary.js';
import { termValue } from '../contract-center/terms.js';
import { contractStepButton } from '../contract-center/renewal.js';
import { amount } from '../portfolio-shared.js';
import { currentPeriods, obligationState } from './covenant-shared.js';

const SHOWN = 5;
const more = (rows, has, what) => (rows.length > SHOWN || has ? mutedText(`${rows.length > SHOWN ? `Mais ${rows.length - SHOWN}` : 'Há mais'} ${what} na ficha completa.`) : null);

export async function readRecord(ctx, { id }, panel) {
  const [detail, entities] = await Promise.all([ctx.api(`contract-detail?id=${encodeURIComponent(id)}`), loadEntities(ctx)]);
  const c = detail.contract;
  const s = contractSummary(detail, { members: ctx.members || [] });
  const section = (name) => ctx.api(`contract-detail?id=${encodeURIComponent(id)}&section=${name}`);
  const registered = detail.effective ?? detail.scheduled ?? null;
  const terms = contractTermFields(c.product).map((spec) => [spec.label, termValue(spec, registered?.terms?.[spec.key], registered?.terms?.currency || c.currency)]).filter(([, value]) => value !== null);
  const full = () => import('../contract-center.js').then((m) => m.openContract(ctx, c).addEventListener('close', () => panel.reread()));
  return {
    title: contractLabel(c), subtitle: [s.product, c.title ? c.provider_name : null].filter(Boolean).join(' · '), page: null,
    status: el('div', { class: 'context-status' }, [s.status ? tag(s.status.label, s.status.tone) : null, s.debtClosed ? tag('Dívida já encerrada', 'warning') : null, s.replaced ? tag('Substituto contratado', 'info') : null, s.endPassed ? tag('Fim da vigência já passou', 'warning') : s.deadlinePassed && (!s.replaced || s.replaced.kind === 'auto') ? tag('Prazo do aviso já passou', 'warning') : null].filter(Boolean)),
    sections: [
      { title: 'Registro', body: [definitionList([
        ['Instituição', recordLink(ctx, 'instituicao', c.provider_id, c.provider_name || 'Instituição')],
        entities.rows.length ? ['Entidade', entityName(entities, c.legal_entity_id)] : null,
        s.replaced ? ['Novo contrato', recordLink(ctx, 'contrato', s.replaced.next.contract_id, [s.replaced.next.provider_name, s.replaced.next.title].filter(Boolean).join(' · ') || 'Contrato')] : null,
        ['Vigência', `${s.period[0] ? formatDate(s.period[0]) : 'início não informado'} a ${s.period[1] ? formatDate(s.period[1]) : 'fim não informado'}`],
        ['Avisar a não renovação', s.deadline ? `até ${formatDate(s.deadline)}` : 'Não calculável com o que está registrado'],
        ['Renovação automática', s.autoRenew], ['Responsável', s.owner ?? 'Sem responsável'],
        s.origin.kind === 'sourcing' ? ['Origem', el('a', { href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(s.origin.rfq.id)}#decisao`), text: s.origin.rfq.title })] : ['Origem', s.origin.kind === 'imported' ? 'Contrato existente registrado' : 'Registro manual']
      ])] },
      { title: 'O que falta', body: s.gaps.length ? el('ul', { class: 'impact-list', role: 'list' }, s.gaps.map((gap) => el('li', { text: gap.text }))) : null },
      { title: s.versionFrom ? 'Condições registradas' : 'Condições vigentes', body: terms.length ? [definitionList(terms), s.version ? mutedText(`Versão ${s.version} dos termos${registered.effective_from ? `, ${s.versionFrom ? 'a partir de' : 'desde'} ${formatDate(registered.effective_from)}` : ''}.`) : null] : null },
      ...(c.legal_entity_id && entities.byId.has(c.legal_entity_id)
        ? [{ title: 'Contexto econômico da entidade', body: entityEvidence(ctx, c.legal_entity_id) }] : []),
      lazySection('Operações deste contrato', { testid: 'record-operations', empty: 'Nenhuma operação da carteira está ligada a este contrato.',
        read: () => ctx.api(`portfolio/context?${new URLSearchParams({ organization_id: ctx.organization.id, contract_id: id, section: 'facilities' })}`),
        render: ({ rows }) => (rows.length ? recordRows(rows.slice(0, SHOWN).map((o) => { const balance = o.latest_balance?.outstanding_amount; return [recordLink(ctx, 'operacao', o.id, o.name), balance === null || balance === undefined ? 'Sem saldo' : amount(balance, o.currency),
          [o.latest_balance?.as_of ? `Saldo em ${formatDate(o.latest_balance.as_of)}` : null, o.maturity_on ? dueText(o.maturity_on) : null].filter(Boolean).join(' · ') || null]; })) : null) }),
      lazySection('Documento, contrato e cadastro', { testid: 'record-agreement', empty: 'Nenhuma condição deste contrato aparece em mais de um registro.',
        read: () => Promise.all([ctx.api(`record-agreement?${new URLSearchParams({ organization_id: ctx.organization.id, contract_id: id })}`), import('../record-agreement.js')]),
        render: ([data, view]) => view.contractAgreement(ctx, data, { onTask: () => panel.reread() }) }),
      lazySection('Covenants e obrigações', { testid: 'record-obligations', empty: 'Nenhum covenant ou obrigação registrado neste contrato.', read: () => section('obligations'),
        render: ({ rows, page }) => { const list = currentPeriods(rows); return list.length ? [recordRows(list.slice(0, SHOWN).map((p) => { const [label, tone] = obligationState(p.facts?.status); return [recordLink(ctx, 'covenant', p.id, p.title), tag(label, tone), `Prazo ${formatDate(p.due_on)}`]; })), more(list, page?.has_more, 'itens')] : null; } }),
      lazySection('Tarefas abertas', { testid: 'record-tasks', empty: 'Nenhuma tarefa aberta neste contrato.', read: () => section('tasks'),
        render: ({ rows, page }) => (rows.length ? [recordRows(rows.slice(0, SHOWN).map((t) => [el('a', { href: ctx.href(`/finance/tasks.html#task-${t.id}`), text: t.title }), t.due_on ? formatDate(t.due_on) : 'Sem prazo', t.assignee_name ?? 'Sem responsável'])), more(rows, page?.has_more, 'tarefas')] : null) }),
      lazySection('Documentos', { testid: 'record-documents', empty: 'Nenhum documento anexado.', read: () => section('documents'),
        render: ({ rows, page }) => (rows.length ? [recordRows(rows.slice(0, SHOWN).map((d) => [recordLink(ctx, 'documento', d.id, d.title, { href: recordPage('contrato', id) }), d.current?.completed_at ? formatDate(d.current.completed_at) : 'Em envio'])), more(rows, page?.has_more, 'documentos')] : null) })
    ],
    actions: [linkButton('Tarefas do contrato', ctx.href(`/finance/tasks.html?contrato=${encodeURIComponent(id)}`)), contractStepButton(ctx, c, { onClosed: () => { panel.reread(); ctx.reload(); } }), button('Abrir ficha completa', { variant: 'primary', onClick: full })]
  };
}

// Entity membership is the only join. Specific mission links come from the investigation reader.
function entityEvidence(ctx, entity) {
  const result = el('div', { class: 'stack-sm', 'aria-live': 'polite' });
  function load() {
    const params = new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: entity });
    const section = lazySection('Investigações da entidade', {
      read: () => ctx.api('economic-investigations?' + params),
      empty: 'Nenhuma investigação registrada para esta entidade.',
      render: ({ investigations }) => investigations.length ? [
        mutedText('Até 50 investigações recentes da mesma entidade. O vínculo com a entidade não prova que o contrato foi analisado. Abra uma investigação para conferir a evidência e as missões preparadas.'),
        recordRows(investigations.map(row => [
          recordLink(ctx, 'investigacao', row.id, row.title), 'Corte em ' + formatDate(row.as_of)
        ]))
      ] : null
    });
    result.replaceChildren(section.node);
  }
  result.append(button('Consultar investigações da entidade', { size: 'sm', onClick: load }));
  return result;
}
