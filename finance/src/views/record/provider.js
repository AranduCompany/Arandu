// Instituição no painel: o que está em aberto com ela, as operações e os contratos. O relacionamento completo (contatos,
// questões, avaliações, agenda) abre por cima. Sem nota, sem posição e sem comparação entre instituições.
import { dueText, el, formatDate, PROVIDER_KINDS, productLabel, contractState } from '../../core.js';
import { button, linkButton, mutedText, tag } from '../../ui.js';
import { CONTRACT_CATEGORIES } from '../../../../lib/finance/contract-terms.mjs';
import { definitionList, recordLink, recordRows } from '../context-panel.js';
import { relationshipSummary } from '../relationship-context.js';
import { amount } from '../portfolio-shared.js';

const SHOWN = 5;
const TONE = { overdue: ['Vencido', 'danger'], soon: ['Próximo', 'warning'], open: ['Em aberto', 'info'], missing: ['Falta dado', 'neutral'] };
const rest = (rows, what) => (rows.length > SHOWN ? mutedText(`Mais ${rows.length - SHOWN} ${what} no relacionamento completo.`) : null);

export async function readRecord(ctx, { id }, panel) {
  const detail = await ctx.api(`provider-relationship?organization_id=${ctx.orgId}&provider_id=${encodeURIComponent(id)}`);
  const provider = detail.provider;
  const s = relationshipSummary(detail, { members: ctx.members ?? [], role: ctx.viewer?.role, viewerId: ctx.viewer?.id });
  const latest = new Map();
  for (const row of detail.balances ?? []) if (!latest.has(row.facility_id)) latest.set(row.facility_id, row);
  const facilities = [...(detail.facilities ?? [])].sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || String(a.maturity_on ?? '9').localeCompare(String(b.maturity_on ?? '9')));
  const contracts = [...(detail.contracts ?? [])].sort((a, b) => Number(['active', 'renewing'].includes(b.status)) - Number(['active', 'renewing'].includes(a.status)) || String(a.ends_on ?? '9').localeCompare(String(b.ends_on ?? '9')));
  const target = (item) => item.target.type === 'contract' ? recordLink(ctx, 'contrato', item.target.id, item.title)
    : item.target.type === 'task' ? el('a', { href: ctx.href(`/finance/tasks.html#task-${item.target.id}`), text: item.title })
      : item.target.type === 'rfq' ? el('a', { href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(item.target.id)}`), text: item.title }) : el('span', { text: item.title });
  const full = () => import('../provider-relationship.js').then((m) => m.openProviderRelationship(ctx, provider)).then((dialog) => dialog?.addEventListener?.('close', () => panel.reread()));
  return {
    title: provider.name, subtitle: [PROVIDER_KINDS[provider.kind] ?? 'Tipo não informado', provider.region].filter(Boolean).join(' · '), page: null,
    status: el('div', { class: 'context-status' }, [tag(s.status, s.status === 'Ativo' || s.status === 'Com contrato vigente' ? 'success' : 'neutral')]),
    sections: [
      { title: 'O que está em aberto', testid: 'record-attention', body: s.attention.length ? [recordRows(s.attention.slice(0, SHOWN).map((item) => [target(item), tag(...(TONE[item.kind] ?? TONE.open)), item.detail])), rest(s.attention, 'itens')] : mutedText('Nada em aberto no que está registrado.') },
      { title: 'Operações', testid: 'record-operations', body: facilities.length ? [recordRows(facilities.slice(0, SHOWN).map((o) => { const balance = latest.get(o.id); const value = balance?.outstanding_amount; return [recordLink(ctx, 'operacao', o.id, o.name),
        value === null || value === undefined ? 'Sem saldo' : amount(value, o.currency), [value === null || value === undefined ? null : `Saldo em ${formatDate(balance.as_of)}`, o.maturity_on ? dueText(o.maturity_on) : null].filter(Boolean).join(' · ') || null]; })), rest(facilities, 'operações')]
        : mutedText('Nenhuma operação da carteira com esta instituição.') },
      { title: 'Contratos', testid: 'record-contracts', body: contracts.length ? [recordRows(contracts.slice(0, SHOWN).map((c) => { const state = contractState(c); return [recordLink(ctx, 'contrato', c.id, c.title || CONTRACT_CATEGORIES[c.product] || productLabel(c.product)), state ? tag(state.label, state.tone) : null, c.ends_on ? `Até ${formatDate(c.ends_on)}` : 'Fim de vigência não informado']; })), rest(contracts, 'contratos')]
        : mutedText('Nenhum contrato registrado com esta instituição.') },
      { title: 'Registro', body: definitionList([['Produtos', s.products.join(', ') || 'Não informados'], ['Contato principal', s.contact ?? 'Não registrado'], provider.website ? ['Site', provider.website.replace(/^https?:\/\//, '')] : null]) }
    ],
    actions: [linkButton('Covenants', ctx.href(`/finance/covenants.html?provider_id=${encodeURIComponent(id)}`)), button('Abrir relacionamento', { variant: 'primary', onClick: full })]
  };
}
