// Planos de caixa guardados que estudaram propostas desta solicitação (ARA-51): o que foi gravado, sem refazer a conta.
// A ordem é a de gravação; nada compara instituições nem destaca linha. Versão nova da proposta é dita, porque muda o plano.
import { el, formatDate, icon, plural, textSpan } from '../../core.js';
import { linkButton, mutedText, tag, emptyState, errorState, loading } from '../../ui.js';
import { brl } from '../../../../lib/finance/economic-impact-copy.mjs';
import { displayPeriod } from '../../../../lib/finance/display-period.mjs';
import { marginText } from '../../../../lib/finance/liquidity-stress.mjs';
import { sinceNodes } from '../record-changes.js';

const cell = (label, main, note = null, tone = '') => el('td', { class: `num ${tone}`.trim(), 'data-label': label }, [textSpan(main), note ? el('span', { class: 'cell-sub muted small', text: note }) : null].filter(Boolean));

/** O plano de hoje pode não ter saldo e o da proposta ter: a coluna existe quando alguma linha tem folga. */
const hasMargin = (plan) => [plan.base, ...plan.proposals.map((item) => item.outcome)].some((outcome) => outcome?.margin);

function row(plan, label, outcome, stressed, version = null, partial = false) {
  const worse = (pick) => (stressed ? `com ${plan.stressed.label}, ${brl(pick(stressed))}` : null);
  const margin = outcome?.margin ? marginText(outcome.margin, plan.minimum_cash) : null;
  return el('tr', {}, [
    el('td', { class: 'cell-primary', 'data-label': 'Plano' }, [textSpan(label), version ? el('span', { class: 'cell-sub muted small', text: version }) : null].filter(Boolean)),
    outcome ? cell('Menor saldo', brl(outcome.lowest.balance), [`em ${displayPeriod(outcome.lowest.month)}${partial ? ', sem as tarifas' : ''}`, worse((view) => view.lowest.balance)].filter(Boolean).join('; '), outcome.first_negative_month ? 'is-negative' : outcome.below_minimum ? 'is-short' : '') : cell('Menor saldo', 'Não calculado'),
    outcome ? cell('Saldo no fim', brl(outcome.closing), [partial ? 'sem as tarifas' : null, worse((view) => view.closing)].filter(Boolean).join('; ') || null, Number(outcome.closing) < 0 ? 'is-negative' : '') : cell('Saldo no fim', 'Não calculado'),
    hasMargin(plan) ? margin ? cell('Folga das entradas', margin.main, margin.note, ['short', 'before_inflow'].includes(outcome.margin.state) ? 'is-negative' : '') : cell('Folga das entradas', 'Não calculada') : null
  ].filter(Boolean));
}

function planNode(ctx, plan, current, focus) {
  const versionNote = (item) => {
    const now = current.get(item.proposal_id);
    return !now ? 'Não está mais entre as propostas desta comparação' : now !== item.version ? `Calculado com a versão ${item.version}; a atual é a ${now}` : null;
  };
  const stale = plan.proposals.some((item) => versionNote(item));
  const checks = [...plan.proposals.flatMap((item) => (item.checks ?? []).map((check) => `${item.label}: ${check.text}`)), ...(plan.settles?.reading?.covers === false ? [`${plan.settles.operation}: ${plan.settles.reading.text}`] : [])];
  const facts = [plan.entity_name, `corte em ${formatDate(plan.as_of)}`, plural(plan.horizon_months, 'mês', 'meses'), `crédito em ${formatDate(plan.received_on)}`,
    plan.settles ? `quita ${plan.settles.operation}` : null, plan.minimum_cash ? `caixa mínimo de ${brl(plan.minimum_cash)}` : null].filter(Boolean).join(' · ');
  return el('li', { class: 'cash-plan' }, [
    el('div', { class: 'cash-plan-head' }, [el('div', {}, [el('strong', { text: plan.title }), mutedText(facts, 'span')]),
      linkButton('Reabrir premissas', ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ entidade: plan.legal_entity_id, reabrir: plan.id })}`), { variant: 'ghost', size: 'sm' })]),
    stale ? el('p', { class: 'cash-plan-stale' }, [tag('Condições mudaram', 'warning'), textSpan('Reabra e calcule de novo antes de usar este plano.')]) : null,
    plan.base || plan.proposals.some((item) => item.outcome)
      ? el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact liq-table liq-offers-table', 'aria-label': `Plano ${plan.title}` }, [
        el('thead', {}, el('tr', {}, ['Plano', 'Menor saldo', 'Saldo no fim', ...(hasMargin(plan) ? ['Folga das entradas'] : [])].map((label, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: label })))),
        el('tbody', {}, [row(plan, 'Sem proposta', plan.base, plan.stressed), ...plan.proposals.map((item) => row(plan, `Com ${item.label}${item.proposal_id === focus ? ' (em aprovação)' : ''}`, item.outcome, item.stressed, versionNote(item), item.fees_known === false)),
          ...(plan.loss ? [row(plan, `Sem ${plan.loss.institution}`, plan.loss.outcome, plan.loss.stressed, `cobra ${brl(plan.loss.called)} em ${formatDate(plan.loss.on)}`), ...plan.loss.proposals.map((item) => row(plan, `Sem ${plan.loss.institution}, com ${item.label}`, item.outcome, item.stressed, null, item.fees_known === false))] : [])])]))
      : mutedText('Guardado sem caixa e entradas declarados: mostra as parcelas, mas não o saldo.'),
    plan.settles?.interest_note ? mutedText(plan.settles.interest_note) : null,
    el('div', { class: 'saved-since' }, sinceNodes(ctx, plan.changes)),
    checks.length ? el('div', { class: 'callout callout-warning compact liq-checks', role: 'note' }, [icon('alert', { size: 14 }), el('ul', {}, checks.map((text) => el('li', { text })))]) : null
  ].filter(Boolean));
}

// `focus` é a proposta em aprovação: só os planos que a estudaram respondem à pergunta de quem decide; os outros são contados.
function plansBody(ctx, rfq, proposals, { focus = null, empty }) {
  const current = new Map(proposals.map((proposal) => [proposal.id, proposal.version ?? null]));
  const body = el('div', { class: 'stack' }, loading('Lendo os planos guardados…'));
  const load = async () => {
    try {
      const { plans, truncated } = await ctx.api(`economic-scenarios/cash-plans?${new URLSearchParams({ organization_id: ctx.organization.id, rfq_id: rfq.id })}`);
      const shown = focus ? plans.filter((plan) => plan.proposals.some((item) => item.proposal_id === focus)) : plans;
      const others = plans.length - shown.length;
      body.replaceChildren(...[
        shown.length ? el('ul', { class: 'cash-plans', role: 'list' }, shown.map((plan) => planNode(ctx, plan, current, focus))) : empty(),
        shown.length ? mutedText(`Resultados como foram guardados, sob as premissas de cada plano. Efeito no caixa, não uma indicação.${truncated ? ' Só os mais recentes aparecem aqui.' : ''}`) : null,
        others ? mutedText(`${plural(others, 'plano guardado estudou', 'planos guardados estudaram')} só outras propostas desta solicitação.`) : null
      ].filter(Boolean));
    } catch (error) { body.replaceChildren(errorState({ title: 'Não foi possível ler os planos guardados', error, onRetry: load })); }
  };
  load();
  return body;
}

export async function cashPlansPanel(ctx, rfq, proposals) {
  return el('details', { id: 'cash-plans-panel' }, [el('summary', { text: 'Planos de caixa guardados com estas propostas' }), plansBody(ctx, rfq, proposals, {
    empty: () => emptyState({ title: 'Nenhum plano guardado com estas propostas', text: 'Use “Ver no plano de caixa”, calcule com as suas premissas e guarde: o resultado passa a aparecer aqui.', compact: true }) })]);
}

/** Efeito no caixa da proposta em aprovação, dentro do próprio pedido. */
export function approvalCashEffect(ctx, rfq, proposal) {
  const href = ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ ...(rfq.legal_entity_id ? { entidade: rfq.legal_entity_id } : {}), propostas: proposal.id })}`);
  const listed = rfq.proposals || [];
  return plansBody(ctx, rfq, listed.some((row) => row.id === proposal.id) ? listed : [...listed, proposal], { focus: proposal.id, empty: () => el('div', { class: 'cash-effect-empty' }, [
    mutedText('Ninguém guardou um plano de caixa com esta proposta. A decisão não depende dele, mas o efeito no caixa ainda não foi estudado.'),
    linkButton('Ver no plano de caixa', href, { variant: 'secondary', size: 'sm', iconName: 'calendar' })]) });
}
