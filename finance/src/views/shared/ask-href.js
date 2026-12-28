// Endereço da conversa da solicitação com uma pergunta pronta. À parte de ask-institutions.js, que lê o cálculo das parcelas.
export const ASK_PARAM = 'pedir';
export const askHref = (rfqId, what = 'parcelas') => `/finance/rfq.html?${new URLSearchParams({ id: rfqId, [ASK_PARAM]: what })}#atividade`;
