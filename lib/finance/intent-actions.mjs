// Ações abertas pela URL (`?acao=`): lista fechada, sem seletor vindo da URL.
// Módulo separado de intents.mjs para que o carregamento inicial de toda tela
// (finance/app.js) não traga o catálogo de intenções, usado só pelo "Começar".

export const INTENT_ACTIONS = Object.freeze(['cadastrar-empresa', 'convidar-pessoa', 'registrar-contrato', 'registrar-facility', 'importar-dividas', 'importar-cronogramas', 'importar-pagamentos', 'registrar-contratos', 'registrar-cronogramas', 'atualizar-saldos', 'registrar-pagamentos', 'conferir-pagamentos', 'cadastrar-instituicao', 'registrar-clausula']);
/** Índices cujos termos a ação `registrar-contratos` sabe registrar em várias operações. Fica aqui para a Central não carregar o formulário. */
export const BATCH_INDEXERS = Object.freeze(['cdi', 'ipca']);
export function requestedAction(search) {
  const value = new URLSearchParams(search || '').get('acao');
  return INTENT_ACTIONS.includes(value) ? value : null;
}

/** Carteira já na empresa que a pessoa estava lendo, com o formulário pedido aberto. Sem empresa, vale a última escolha dela. */
export function portfolioHref(entity = null, action = null) {
  const query = [action ? `acao=${action}` : null, entity ? `entidade=${encodeURIComponent(entity)}` : null].filter(Boolean).join('&');
  return `/finance/portfolio.html${query ? `?${query}` : ''}`;
}

// Ações sobre UMA operação da carteira: `?acao=<ação>#facility-<id>` abre o formulário daquela operação. A Carteira as trata,
// porque a tabela chega depois da tela; sem permissão ou sem a operação na lista, o link só leva até a linha.
export const OPERATION_ACTIONS = Object.freeze(['registrar-saldo', 'registrar-cronograma', 'completar-operacao', 'vincular-contrato', 'registrar-pagamento', 'encerrar-operacao', 'comparar-operacao']);
export const operationActionHref = (action, facilityId, from = null) => `/finance/portfolio.html?acao=${action}${from ? `&de=${from}` : ''}#facility-${encodeURIComponent(facilityId)}`;
export function requestedOperationAction(search, hash) {
  const value = new URLSearchParams(search || '').get('acao');
  const id = /^#facility-([0-9a-f-]{36})$/i.exec(hash || '')?.[1] ?? null;
  return OPERATION_ACTIONS.includes(value) && id ? { action: value, facility_id: id } : null;
}
