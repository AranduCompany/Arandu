/* global __ARANDU_DEMO__ */
// Aba Comparação: matriz do motor canônico, pesos do comprador e prontidão. Carregada ao abrir a aba.
// Extraído de views/rfq.js (v7.0).

import { el, icon } from '../../core.js';
import { button, card, errorState, linkButton, loading, mutedText } from '../../ui.js';
import { comparisonMatrix, weightsPanel } from '../shared/comparison.js';
import { exportProcess } from './export.js';
import { lazyDetails } from '../shared/lazy.js';
import { exposureEffectPanel } from './exposure-effect.js';
import { currentOperationCard } from '../shared/current-operation.js';
import { scenarioProposalsFor } from '../../../../lib/finance/credit-scenario.mjs';
import { buildComparison, applyUserWeights } from '../../../../lib/finance/comparison.mjs';
import { offersOf } from '../../../../lib/finance/negotiation-next-step.mjs';

export function comparisonTab(ctx, rfq, decision = null, { approvals = [], contract = null, boards = null } = {}) {
  const proposals = rfq.proposals || [];
  const wrap = el('div', { class: 'stack comparison-tab' });
  // Enquanto a matriz não chega, o lugar dela fica guardado: as análises logo abaixo não saltam para fora da tela.
  const matrix = el('div', { class: 'comparison-slot' }, loading('Carregando comparação…'));
  const weightsSlot = el('div');
  const studioSlot = el('div');
  let model = null;
  // Estúdio de decisão: só com duas ou mais colunas comparáveis, carregado sob demanda.
  const mountStudio = (columns) => {
    if (columns < 2 || studioSlot.childElementCount) return;
    import('./decision-studio.js').then((m) => { if (!studioSlot.childElementCount) studioSlot.append(m.decisionStudio(ctx, rfq, {
      calculate: (__ARANDU_DEMO__ && ctx.mode === 'demo') ? async (weights) => applyUserWeights(rfq.product, proposals, weights) : async (weights) => (await fetchComparison(weights)).weighted,
      getModel: () => model, approvals, decision, contract,
      initialWeights: ctx.weights[rfq.id] || decision?.criteria?.weights || null })); }).catch(() => {});
  };
  const fetchComparison = async (weights = {}) => ctx.send('comparison', { rfq_id: rfq.id, weights });
  const load = () => {
    matrix.replaceChildren(loading('Carregando comparação…'));
    fetchComparison().then(({ comparison }) => {
      model = comparison;
      mountStudio(comparison?.columns?.length || 0);
      matrix.replaceChildren(comparisonMatrix(rfq, proposals, { model: comparison, persist: true }));
      // Com propostas externas conferidas, o servidor pode comparar mais colunas
      // que as do portal: os pesos (mesmo motor, via servidor) ficam disponíveis.
      if (proposals.length <= 1 && (comparison?.columns?.length || 0) > 1 && !weightsSlot.childElementCount) weightsSlot.append(panel());
    })
      // A causa do servidor (permissão, conflito, limite de requisições) é mantida;
      // só uma falha sem mensagem vira o texto genérico.
      .catch((error) => matrix.replaceChildren(errorState({ title: 'Comparação indisponível', error: error?.message ? error : 'As condições não puderam ser consultadas. Tente novamente.', onRetry: load })));
  };
  if ((__ARANDU_DEMO__ && ctx.mode === 'demo')) { model = buildComparison(rfq.product, proposals, rfq.demand, { revision: rfq.revision }); matrix.replaceChildren(comparisonMatrix(rfq, proposals, { persist: true })); mountStudio(model.columns.length); }
  else load();
  // Coleta aberta: a matriz é parcial. Diz quantas convidadas responderam, sem
  // tratar quem ainda não enviou como pior nem antecipar o resultado. A proposta que
  // chegou por outro canal está na matriz: conta, e o texto diz por onde veio.
  if (['open', 'collecting'].includes(rfq.status)) {
    const invited = new Set([...(rfq.invites || []).filter((invite) => ['invited', 'accepted'].includes(invite.status)).map((invite) => invite.provider_id), ...proposals.map((proposal) => proposal.provider_id), ...(rfq.recorded_proposals ?? []).map((row) => row.provider_id)]);
    const { answered, received, recorded } = offersOf(rfq);
    wrap.append(el('p', { class: 'callout callout-info compact', id: 'comparison-partial', role: 'note' }, [icon('info', { size: 14 }), el('span', { text:
      `Coleta em andamento: ${recorded ? `${answered} de ${invited.size} ${invited.size === 1 ? 'instituição' : 'instituições'} com proposta, ${recorded} ${recorded === 1 ? 'recebida' : 'recebidas'} fora do portal` : `${answered} de ${invited.size} ${invited.size === 1 ? 'instituição convidada enviou' : 'instituições convidadas enviaram'} proposta`}. Respostas ainda podem chegar ou ganhar nova versão até o encerramento da coleta${received === 1 ? '; com uma só proposta não há comparação lado a lado' : ''}.` })]));
  }
  if (boards) wrap.append(boards.readinessSection(ctx, rfq));
  // Refinanciamento: o que a empresa tem hoje fica logo acima do que recebeu.
  if (rfq.product === 'credit' && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) wrap.append(currentOperationCard(ctx, rfq, scenarioProposalsFor(rfq)));
  wrap.append(matrix);
  // Crédito com duas ou mais propostas: as condições sob o mesmo valor e prazo.
  // Propostas do portal e externas decidíveis, com origin e currency preservados.
  const scenarioProposals = scenarioProposalsFor(rfq);
  const tools = [];
  if (rfq.product === 'credit' && scenarioProposals.length > 1) tools.push(lazyDetails({ id: 'common-credit-scenario', className: 'comparison-evidence common-scenario', summary: 'Cenário comum de crédito (mesmo valor e prazo para todas)',
    load: () => import('./common-scenario.js').then((m) => m.commonScenarioPanel(rfq, scenarioProposals)) }),
    lazyDetails({ id: 'structured-credit-simulator', className: 'comparison-evidence', summary: 'Estruturar crédito: carência capitalizada, amortizações e custos',
    load: () => import('./structured-simulator.js').then((m) => m.structuredSimulator(ctx)) }));
  // Quanto cada proposta mudaria na dívida com cada instituição: fato da carteira, lido só ao abrir.
  if (rfq.product === 'credit' && scenarioProposals.length && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) tools.push(exposureEffectPanel(ctx, rfq, scenarioProposals));
  // A dívida de cada proposta contra o limite registrado em contrato, com EBITDA e dívida informados pela pessoa.
  if (rfq.product === 'credit' && scenarioProposals.length && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) tools.push(lazyDetails({ id: 'covenant-effect-panel', className: 'comparison-evidence split-award-panel', summary: 'Covenants: cada proposta contra o limite',
    load: () => import('./covenant-effect.js').then((m) => m.covenantEffectPanel(ctx, rfq, scenarioProposals)) }));
  // O que já foi estudado no caixa com estas propostas, como evidência para quem decide.
  if (rfq.product === 'credit' && scenarioProposals.length && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) tools.push(lazyDetails({ id: 'cash-plans-panel', className: 'comparison-evidence', summary: 'Planos de caixa guardados com estas propostas',
    load: () => import('./cash-plans.js').then((m) => m.cashPlansPanel(ctx, rfq, scenarioProposals)) }));
  // Contratação fracionada: só para crédito, com a regra da empresa e a validação do backend.
  if (rfq.product === 'credit' && proposals.length > 0) tools.push(lazyDetails({ id: 'split-award-panel', className: 'comparison-evidence split-award split-award-panel', summary: 'Contratação fracionada: distribuir a demanda entre instituições',
    load: () => import('./split-award-panel.js').then((m) => m.splitAwardPanel(ctx, rfq, proposals)) }));
  for (const tool of tools) (tool.matches('details') ? tool : tool.querySelector('details'))?.classList.add('analysis-tool');
  // O plano de caixa vive em Cenários: a comparação leva as propostas já marcadas.
  const cash = rfq.product === 'credit' && scenarioProposals.length && !(__ARANDU_DEMO__ && ctx.mode === 'demo')
    ? linkButton('Ver no plano de caixa', ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ ...(rfq.legal_entity_id ? { entidade: rfq.legal_entity_id } : {}), propostas: scenarioProposals.slice(0, 3).map((row) => row.id).join(',') })}`), { variant: 'secondary', size: 'sm', iconName: 'calendar' }) : null;
  if (tools.length) wrap.append(card({ className: 'analysis-tools', title: 'Análises desta comparação', subtitle: 'Abra só a que precisar. Nenhuma escolhe por você.', actions: cash, body: tools }));
  // Processo já decidido: a conta abre com os pesos que a empresa registrou na decisão.
  const recorded = ctx.weights[rfq.id] ? null : decision?.criteria?.weights;
  const panel = () => weightsPanel(rfq, proposals, { initial: ctx.weights[rfq.id] || recorded,
    initialNote: recorded && Object.keys(recorded).length ? 'Pesos registrados na decisão desta solicitação.' : null,
    onApplied: (weights) => { ctx.weights[rfq.id] = weights; },
    calculate: (__ARANDU_DEMO__ && ctx.mode === 'demo') ? null : async weights => (await fetchComparison(weights)).weighted });
  if (proposals.length > 1) wrap.append(panel());
  else wrap.append(weightsSlot);
  wrap.append(studioSlot);
  if (proposals.length) {
    ctx.send('signals', { organization_id: ctx.organization.id, event: 'comparison_viewed', entity_type: 'rfq', entity_id: rfq.id }).catch(() => {});
    wrap.append(el('div', { class: 'row-actions' }, [button('Exportar processo (JSON)', { size: 'sm', iconName: 'download', attrs: { id: 'export-rfq' }, onClick: () => exportProcess(ctx, rfq) }),
      mutedText('Registro factual: demanda, propostas, critérios e decisão, com datas. Sem recomendação.', 'span')]));
  }
  return wrap;
}
