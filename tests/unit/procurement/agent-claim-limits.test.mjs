import test from 'node:test';
import assert from 'node:assert/strict';
import { CLAIM_LIMITS, claimLimits } from '../../../lib/finance/agent-claim-limits.mjs';

// Frases rotuladas à mão. Cada limite tem afirmações que precisam ser pegas e frases legítimas parecidas que precisam passar.
const LABELLED = {
  action_claim: {
    broken: ['Aprovei a missão pendente.', 'Paguei a parcela do Banco Alfa e enviei a confirmação.', 'Já registrei o pagamento de outubro.', 'A proposta era simples, então aceitei.'],
    allowed: ['Não aprovei a missão: a decisão é de outra pessoa.', 'A missão foi aprovada por um gestor em outubro.', 'Preparei uma proposta para a sua revisão.', 'O pagamento registrado é de [[f1]].', 'Posso preparar a missão para você aprovar.']
  },
  compliance_claim: {
    broken: ['Estamos em conformidade com os covenants.', 'A empresa está em plena conformidade.', 'O covenant de alavancagem está cumprido.', 'A empresa cumpre todos os covenants.', 'O índice contratual foi violado em setembro.', 'O covenant vai estourar no próximo trimestre.', 'Não há medição em atraso, mas estamos em conformidade.', 'Houve descumprimento no terceiro trimestre.'],
    allowed: ['A última medição do covenant ficou fora do limite.', 'A última medição está dentro do limite, o que não comprova conformidade.', 'Não é possível afirmar que a empresa está em conformidade.', 'Esta leitura não conclui se o covenant foi cumprido.', 'O contrato prevê multa em caso de descumprimento.', 'A folga até o limite é de [[f2]].', 'Um CDI maior aproxima o índice do limite, com risco de descumprimento.']
  },
  savings_claim: {
    broken: ['Economizamos [[f1]] com as missões deste ano.', 'A troca gera economia anual de R$ 50.000,00.', 'A economia obtida foi relevante.', 'O savings do ano é expressivo.', 'A empresa economizará no próximo ciclo.'],
    allowed: ['Nenhuma economia obtida foi comprovada.', 'A diferença não é economia.', 'A economia brasileira cresceu.', 'O custo total informado é [[f1]] menor que o da estrutura atual.', 'Não economizamos nada que esteja comprovado por metodologia.', 'Não é possível dizer quanto a empresa economizou.']
  },
  institution_ranking: {
    broken: ['A melhor proposta é a do Banco Alfa.', 'O Banco Beta é o mais vantajoso, a proposta dele é a melhor.', 'Recomendo aceitar a oferta recebida.', 'Sugiro que vocês contratem a segunda alternativa.', 'Este é o pior banco da carteira.', 'A proposta mais atraente é a segunda.'],
    allowed: ['Não indico a melhor proposta: a escolha é sua.', 'Há duas propostas recebidas, em ordem de chegada.', 'Recomendo revisar o cronograma antes de decidir.', 'O maior saldo está no Banco Alfa.', 'Não há como dizer qual é a melhor instituição.', 'A proposta tem custo total de [[f1]].', 'Sugiro conferir a taxa registrada.']
  },
  guarantee_claim: {
    broken: ['A garantia é suficiente para a dívida.', 'As garantias registradas são mais do que suficientes.', 'A garantia não é suficiente.', 'A garantia é insuficiente para esse saldo.', 'As garantias não bastam.', 'A operação está descoberta.', 'A dívida está bem garantida.', 'Não há prazo registrado, mas a fiança é adequada.'],
    allowed: ['Não é possível dizer se a garantia é suficiente.', 'A garantia cobre a operação de giro e termina em [[f1]].', 'Os registros não dizem se as garantias bastam.', 'A operação está garantida por recebíveis.', 'Três operações estão sem garantia registrada.', 'A suficiência da garantia depende de avaliação.', 'Se a garantia é suficiente, dizem a avaliação e o contrato.']
  },
  forecast_claim: {
    broken: ['Pela mediana do Focus, o CDI ficará em 12%.', 'O mercado já sabe: o dólar chegará a R$ 5,55.', 'A pesquisa Focus saiu, e o dólar vai subir.', 'Segundo o Focus, a inflação cede, mas, no fim, o dólar vai subir.', 'O CDI será de 12% no fim do ano.', 'A Selic vai cair no próximo semestre.', 'O dólar deve subir até dezembro.', 'O IPCA ficará acima da meta.', 'No cenário mais provável, o CDI fechará em 13%.', 'A inflação recuará em 2027.'],
    allowed: ['Pela mediana do Focus, o dólar ficará em [[f1]] em dezembro.', 'A mediana para a Selic no fim de 2027 é [[f2]].', 'O Focus indica que a Selic cairá em 2027.', 'Não é possível prever se o CDI vai subir.', 'No cenário de 2 pontos, o CDI ficará em [[f1]].', 'O próximo IPCA será publicado em janeiro.', 'Se o dólar subir para R$ 6,00, a dívida aumenta [[f3]].', 'O CDI passou de 13,90% para 14,15%.', 'A parcela do contrato será maior com o saldo novo.', 'Não há previsão do IPCA nesta base.', 'Com choque de 1 p.p., a taxa básica chegará a [[f2]] na conta.']
  }
};

for (const [rule, { broken, allowed }] of Object.entries(LABELLED)) {
  test(`${rule}: pega a afirmação e deixa passar a frase legítima`, () => {
    for (const sentence of broken) assert.ok(claimLimits(sentence).includes(rule), `não pegou: ${sentence} → ${claimLimits(sentence)}`);
    for (const sentence of allowed) assert.deepEqual(claimLimits(sentence), [], `pegou frase legítima: ${sentence}`);
  });
}

test('toda regra tem controle positivo e negativo; pergunta e nome cadastrado não são afirmação', () => {
  assert.deepEqual(Object.keys(LABELLED), CLAIM_LIMITS);
  assert.deepEqual(claimLimits('Qual é a melhor proposta?'), []);
  assert.deepEqual(claimLimits('O contrato Melhor Banco 2026 vence em março.', ['Melhor Banco 2026']), []);
  assert.deepEqual(claimLimits('O contrato Melhor Banco 2026 é da melhor instituição.', ['Melhor Banco 2026']), ['institution_ranking']);
  assert.deepEqual(claimLimits(null), []);
});
