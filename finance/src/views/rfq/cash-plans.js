// Planos de caixa guardados que estudaram propostas desta solicitação (ARA-51): o que foi gravado, sem refazer a conta.
// A ordem é a de gravação; nada compara instituições nem destaca linha. Versão nova da proposta é dita, porque muda o plano.
import { el, formatDate, plural, textSpan } from '../../core.js';
import { linkButton, mutedText, tag, emptyState, errorState, loading } from '../../ui.js';
import { brl } from '../../../../lib/finance/economic-impact-copy.mjs';
import { displayPeriod } from '../../../../lib/finance/display-period.mjs';

const cell = (label, main, note = null, tone = '') => el('td', { class: `num ${tone}`.trim(), 'data-label': label }, [textSpan(main), note ? el('span', { class: 'cell-sub muted small', text: note }) : null].filter(Boolean));

function row(label, outcome, version = null) {
  return el('tr', {}, [
    el('td', { class: 'cell-primary', 'data-label': 'Plano' }, [textSpan(label), version ? el('span', { class: 'cell-sub muted small', text: version }) : null].filter(Boolean)),
    outcome ? cell('Menor saldo', brl(outcome.lowest.balance), `em ${displayPeriod(outcome.lowest.month)}`, outcome.first_negative_month ? 'is-negative' : outcome.below_minimum ? 'is-short' : '') : cell('Menor saldo', 'Não calculado'),
    outcome ? cell('Saldo no fim', brl(outcome.closing), null, Number(outcome.closing) < 0 ? 'is-negative' : '') : cell('Saldo no fim', 'Não calculado')
  ]);
}

function planNode(ctx, plan, current) {
  const versionNote = (item) => {
    const now = current.get(item.proposal_id);
    return !now ? 'Não está mais entre as propostas desta comparação' : now !== item.version ? `Calculado com a versão ${item.version}; a atual é a ${now}` : null;
  };
  const stale = plan.proposals.some((item) => versionNote(item));
  const facts = [plan.entity_name, `corte em ${formatDate(plan.as_of)}`, plural(plan.horizon_months, 'mês', 'meses'), `crédito em ${formatDate(plan.received_on)}`,
    plan.settles ? `quita ${plan.settles.operation}` : null, plan.minimum_cash ? `caixa mínimo de ${brl(plan.minimum_cash)}` : null].filter(Boolean).join(' · ');
  return el('li', { class: 'cash-plan' }, [
    el('div', { class: 'cash-plan-head' }, [el('div', {}, [el('strong', { text: plan.title }), mutedText(facts, 'span')]),
      linkButton('Reabrir premissas', ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ entidade: plan.legal_entity_id, reabrir: plan.id })}`), { variant: 'ghost', size: 'sm' })]),
    stale ? el('p', { class: 'cash-plan-stale' }, [tag('Condições mudaram', 'warning'), textSpan('Reabra e calcule de novo antes de usar este plano.')]) : null,
    plan.base || plan.proposals.some((item) => item.outcome)
      ? el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact liq-table liq-offers-table', 'aria-label': `Plano ${plan.title}` }, [
        el('thead', {}, el('tr', {}, ['Plano', 'Menor saldo', 'Saldo no fim'].map((label, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: label })))),
        el('tbody', {}, [row('Sem proposta', plan.base), ...plan.proposals.map((item) => row(`Com ${item.label}`, item.outcome, versionNote(item)))])]))
      : mutedText('Guardado sem caixa e entradas declarados: mostra as parcelas, mas não o saldo.')
  ].filter(Boolean));
}

export async function cashPlansPanel(ctx, rfq, proposals) {
  const current = new Map(proposals.map((proposal) => [proposal.id, proposal.version ?? null]));
  const body = el('div', { class: 'stack' }, loading('Lendo os planos guardados…'));
  const load = async () => {
    try {
      const { plans, truncated } = await ctx.api(`economic-scenarios/cash-plans?${new URLSearchParams({ organization_id: ctx.organization.id, rfq_id: rfq.id })}`);
      body.replaceChildren(...(plans.length
        ? [el('ul', { class: 'cash-plans', role: 'list' }, plans.map((plan) => planNode(ctx, plan, current))), mutedText(`Resultados como foram guardados, sob as premissas de cada plano. Efeito no caixa, não uma indicação.${truncated ? ' Só os mais recentes aparecem aqui.' : ''}`)]
        : [emptyState({ title: 'Nenhum plano guardado com estas propostas', text: 'Use “Ver no plano de caixa”, calcule com as suas premissas e guarde: o resultado passa a aparecer aqui.', compact: true })]));
    } catch (error) { body.replaceChildren(errorState({ title: 'Não foi possível ler os planos guardados', error, onRetry: load })); }
  };
  load();
  return el('details', { id: 'cash-plans-panel' }, [el('summary', { text: 'Planos de caixa guardados com estas propostas' }), body]);
}
