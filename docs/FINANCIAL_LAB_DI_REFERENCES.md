# Financial Lab — referências para o DI

Consulta em 06/12/2026 à [calculadora oficial CALC B3](https://apicalculadorarendafixa.b3.com.br/) e à [série 12 do SGS/BCB](https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=02%2F01%2F2024&dataFinal=29%2F02%2F2024). As taxas da série 12 são expressas em **percentual diário**; divide-se por 100 para obter a fração diária de entrada. Datas inicial inclusiva e final exclusiva.

| Inicial | Final | Percentual DI | Observações BCB | Fator CALC B3 |
|---|---|---:|---:|---:|
| 02/01/2024 | 01/02/2024 | 100% | 22 × 0,043739% a.d. | [1,00966690](https://apicalculadorarendafixa.b3.com.br/calculadora/di/calculo?dataInicio=2024-01-02&dataFim=2024-02-01&percentual=100) |
| 02/01/2024 | 01/02/2024 | 120% | 22 × 0,043739% a.d. | [1,01161096](https://apicalculadorarendafixa.b3.com.br/calculadora/di/calculo?dataInicio=2024-01-02&dataFim=2024-02-01&percentual=120) |
| 01/02/2024 | 01/03/2024 | 90% | 19 × 0,041957% a.d. | [1,00719908](https://apicalculadorarendafixa.b3.com.br/calculadora/di/calculo?dataInicio=2024-02-01&dataFim=2024-03-01&percentual=90) |

O último intervalo exclui os dias sem observação da série, incluindo 12 e 13 de fevereiro (Carnaval), e inclui 14 de fevereiro. A série é a fonte das datas: fins de semana ou feriados não são inferidos por esta função. Esses fatores validam os exemplos, não provam equivalência universal nem convenções de contratos. O método de produto, truncamento a 16 casas em cada etapa e arredondamento final a 8 segue a [metodologia B3](https://www.b3.com.br/pt_br/market-data-e-indices/indices/indices-de-segmentos-e-setoriais/di/metodologia-de-calcudo-acumulado-de-di/). CDI futuro exige trajetória explicitamente projetada; valores realizados e condições contratuais podem diferir.

## Convenções da simulação local

O calendário é declarado pelo usuário: segunda a sexta, excluídos os feriados informados, em períodos mensais de data a data, sem ajuste de vencimento; dia inicial restrito a 1–28 e prazo a 120 meses. Não há busca automática nem validação externa do calendário. A série histórica requer uma fração diária para cada dia útil e uma data de referência, e é identificada como declarada, não verificada. Na projeção, uma taxa anual efetiva constante informada é convertida para taxa diária por raiz 252 calculada com inteiros e arredondada a 8 casas. O mesmo procedimento é aplicado ao spread anual efetivo. O fator do percentual DI usa a regra B3 acima; o fator do spread capitaliza diariamente, truncando a 16 casas por etapa e arredondando a 8 ao final do período. A composição é multiplicativa: fator DI × fator spread, arredondado a 8 casas. Essa é uma convenção de simulação, não uma inferência sobre cláusulas específicas.

O fator efetivo de cada período alimenta o motor único de amortização. PRICE desconta as parcelas pela trajetória inteira, logo a parcela é uma estimativa condicionada a essa trajetória; SAC usa amortização constante e pagamento único capitaliza até o vencimento. São mantidas as reconciliações e os limites de apresentação do motor. Tarifas são pontuais e acrescentadas ao total, sem juros; impostos e seguros não são incluídos. A comparação prefixada usa a taxa mensal e os mesmos principal, prazo, sistema e tarifa. Os resultados não são CET, nem cotação, nem valor de liquidação, nem garantia. Dados da simulação não são salvos.
