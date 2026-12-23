import { ledgerPage } from './ledger.js';

// Valor e savings: textos, totais por tipo e moeda, formulários e
// evidência compostos no servidor (lib/finance/value-presenter.mjs).
export const value = (ctx) => ledgerPage(ctx, {
  resource: 'value', title: 'Valor e savings',
  subtitle: 'Quanto a contratação mudou o custo: antes, no contrato e o que foi verificado, com a evidência de cada número.',
  filters: [['start', 'Período inicial', 'start:-1'], ['end', 'Período final', 'end:1'], ['product', 'Categoria'], ['kind', 'Tipo de valor'], ['provider_id', 'Instituição', 'providers'],
    ['legal_entity_id', 'Entidade', 'entities', 'more'], ['currency', 'Moeda', null, 'more']]
});
