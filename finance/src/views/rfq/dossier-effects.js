// Seções do dossiê da análise sobre caixa, dívida e covenant (ARA-51). Lê o que as análises da comparação leem e escreve em frases, para o
// arquivo baixado valer sozinho. Leitura que falha é dita na própria seção; nada é recalculado nem escolhido aqui.
import { el, moneyIn } from '../../core.js';
import { mutedText } from '../../ui.js';
import { assumedPayoff } from './payoff-choice.js';
import { proposalCurrency } from '../../../../lib/finance/comparison-context.mjs';
import { counterpartyEffect } from '../../../../lib/finance/counterparty-effect.mjs';
import { cashPlanText, covenantStudyText, debtEffectText } from '../../../../lib/finance/dossier-effects.mjs';

const section = (title, nodes) => el('section', { class: 'cc-section dossier-section' }, [el('h3', { text: title }), ...nodes.filter(Boolean)]);
const list = (lines) => el('ul', {}, lines.map((text) => el('li', { text })));

async function cash(ctx, rfq, proposals) {
  const { plans, truncated } = await ctx.api(`economic-scenarios/cash-plans?${new URLSearchParams({ organization_id: ctx.organization.id, rfq_id: rfq.id })}`);
  if (!plans.length) return [mutedText('Ninguém guardou um plano de caixa com estas propostas. O efeito no caixa não foi estudado.')];
  const versions = new Map(proposals.map((proposal) => [proposal.id, proposal.version ?? null]));
  return [...plans.map((plan) => cashPlanText(plan, versions)).map((text) => el('div', { class: 'dossier-scenario' }, [el('strong', { text: text.title }), mutedText(text.premises), list(text.lines)])),
    mutedText(`Resultados como foram guardados, sob as premissas de cada plano.${truncated ? ' Só os mais recentes aparecem aqui.' : ''}`)];
}

async function debt(ctx, rfq, proposals) {
  const board = await ctx.api(`counterparties?organization_id=${encodeURIComponent(ctx.organization.id)}`);
  const operations = board.operations.filter((o) => o.currency === 'BRL'), { payoff, failed } = await assumedPayoff(ctx, rfq, operations);
  const effect = counterpartyEffect({ board, currency: 'BRL', payoffId: payoff?.facility_id ?? null,
    proposals: proposals.map((p) => ({ id: p.id, provider_id: p.provider_id ?? null, provider_name: p.provider_name || 'Instituição', amount: p.terms?.offered_amount, currency: proposalCurrency(p) })) });
  return [list(debtEffectText(effect)), mutedText([effect.total_before === null ? 'Nenhuma dívida em reais registrada hoje.' : `Dívida registrada hoje: ${moneyIn(effect.total_before, 'BRL')}, só principal.`,
    payoff ? `Considera quitar ${payoff.operation} (${moneyIn(payoff.outstanding, 'BRL')}).` : 'Considera a contratação como dívida nova.',
    failed ? 'Não foi possível conferir se a solicitação nasceu de um contrato em vigor.' : null, effect.without_balance ? 'Operações sem saldo ficam fora da conta.' : null].filter(Boolean).join(' '))];
}

function covenant(ctx, rfq) {
  const made = Object.values(ctx.covenantStudies?.[rfq.id] ?? {});
  if (!made.length) return [mutedText('Nenhuma conta de covenant feita nesta sessão. Ela depende dos valores que a empresa informar, em Análises desta comparação.')];
  return [...made.map(covenantStudyText).map((text) => el('div', { class: 'dossier-scenario' }, [el('strong', { text: text.title }), mutedText(text.premises), list(text.lines), text.note ? mutedText(text.note) : null].filter(Boolean))),
    mutedText('A conformidade depende da medição e da revisão do período.')];
}

/** As três seções, já lidas. Cada leitura que falha vira uma frase na sua seção. */
export async function dossierEffects(ctx, rfq, proposals) {
  const attempt = (work, what) => work.catch(() => [mutedText(`Não foi possível ler ${what} agora. Esta seção está incompleta; abra o dossiê de novo antes de usá-lo.`)]);
  const [cashNodes, debtNodes] = await Promise.all([attempt(cash(ctx, rfq, proposals), 'os planos de caixa guardados'), attempt(debt(ctx, rfq, proposals), 'a dívida por instituição')]);
  return [section('Efeito no caixa', cashNodes), section('Efeito na dívida por instituição', debtNodes), section('Limites de covenant', covenant(ctx, rfq))];
}
