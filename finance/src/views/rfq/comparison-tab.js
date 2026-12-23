/* global __ARANDU_DEMO__ */
// Aba Comparação: matriz do motor canônico, pesos do comprador e prontidão. Carregada ao abrir a aba.
// Extraído de views/rfq.js (v7.0).

import { el, icon } from '../../core.js';
import { button, card, errorState, loading, mutedText } from '../../ui.js';
import { comparisonMatrix, weightsPanel } from '../shared/comparison.js';
import { exportProcess } from './export.js';
import { commonScenarioPanel } from './common-scenario.js';
import { splitAwardPanel } from './split-award-panel.js';
import { exposureEffectPanel } from './exposure-effect.js';
import { scenarioProposalsFor } from '../../../../lib/finance/credit-scenario.mjs';
import { buildComparison, applyUserWeights } from '../../../../lib/finance/comparison.mjs';

export function comparisonTab(ctx, rfq, decision = null, { approvals = [], contract = null } = {}) {
  const proposals = rfq.proposals || [];
  const wrap = el('div', { class: 'stack comparison-tab' });
  const matrix = el('div', {}, loading('Carregando comparação…'));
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
  // tratar quem ainda não enviou como pior nem antecipar o resultado.
  if (['open', 'collecting'].includes(rfq.status)) {
    const invited = new Set([...(rfq.invites || []).filter((invite) => ['invited', 'accepted'].includes(invite.status)).map((invite) => invite.provider_id), ...proposals.map((proposal) => proposal.provider_id)]);
    const answered = new Set(proposals.map((proposal) => proposal.provider_id)).size;
    wrap.append(el('p', { class: 'callout callout-info compact', id: 'comparison-partial', role: 'note' }, [icon('info', { size: 14 }), el('span', { text:
      `Coleta em andamento: ${answered} de ${invited.size} ${invited.size === 1 ? 'instituição convidada enviou' : 'instituições convidadas enviaram'} proposta. Respostas ainda podem chegar ou ganhar nova versão até o encerramento da coleta${answered === 1 ? '; com uma só proposta não há comparação lado a lado' : ''}.` })]));
  }
  if (!__ARANDU_DEMO__ && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) {
    const ready = el('div');
    wrap.append(ready);
    import('../negotiation-board.js').then((m) => { if (ready.parentNode) ready.replaceWith(m.readinessSection(ctx, rfq)); }).catch(() => ready.remove());
  }
  wrap.append(matrix);
  // Crédito com duas ou mais propostas: as condições sob o mesmo valor e prazo.
  // Propostas do portal e externas decidíveis, com origin e currency preservados.
  const scenarioProposals = scenarioProposalsFor(rfq);
  const tools = [];
  if (rfq.product === 'credit' && scenarioProposals.length > 1) tools.push(commonScenarioPanel(rfq, scenarioProposals, ctx));
  // Quanto cada proposta mudaria na dívida com cada instituição: fato da carteira, lido só ao abrir.
  if (rfq.product === 'credit' && scenarioProposals.length && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) tools.push(exposureEffectPanel(ctx, scenarioProposals));
  // Contratação fracionada: só para crédito, com a regra da empresa e a validação do backend.
  if (rfq.product === 'credit' && proposals.length > 0) tools.push(splitAwardPanel(ctx, rfq, proposals));
  for (const tool of tools) (tool.matches('details') ? tool : tool.querySelector('details'))?.classList.add('analysis-tool');
  if (tools.length) wrap.append(card({ className: 'analysis-tools', title: 'Análises desta comparação', subtitle: 'Abra só a que precisar. Nenhuma escolhe por você.', body: tools }));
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
