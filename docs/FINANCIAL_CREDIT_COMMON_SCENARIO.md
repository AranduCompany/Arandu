# Cenário comum de crédito (comparação de propostas)

**Estado:** M2 local (`LOCAL_VALIDATED`); aguarda quatro gates no SHA da PR. Sem migração, sem tabela nova, sem endpoint novo.

## O que faz

Na aba Comparação de uma solicitação de crédito com duas ou mais propostas, a empresa informa até 5 cenários de **valor e prazo**. Para cada cenário, o Arandu calcula a parcela e o custo total estimado de **cada proposta**, mantendo a taxa mensal e as tarifas que a instituição declarou.

Mostra a diferença entre a maior e a menor estimativa calculável. **Não recomenda, não ordena e não destaca vencedora.**

## Onde está

- `lib/finance/credit-scenario.mjs`: cálculo puro, reaproveitando `estimateCreditTotalCost` (`lib/finance/products.mjs`).
- `finance/src/views/rfq/common-scenario.js`: painel na aba Comparação (só crédito, com duas ou mais propostas).
- `tests/unit/procurement/credit-common-scenario.test.mjs`: 19 casos, incluindo regressão dos defeitos D1 (origem externa sem moeda) e D2 (0,001) (fórmula confere com o motor, recusas, ausência ≠ zero, ausência de ranking, validação de entrada).

## Recusas (o motor não projeta)

Devolvem o motivo no lugar do número: indexado (CDI/IPCA etc.), amortização customizada (tabela própria da instituição), carência, moeda não-BRL, e qualquer campo obrigatório ausente (`interest_rate_month`, `index`, `amortization`, `grace_months`, `fees_amount`).

**Moeda:** proposta externa (`origin = buyer_recorded_external`) sem moeda declarada **não** é tratada como BRL; recebe o motivo "moeda não declarada". Proposta do portal sem moeda segue como BRL, pelo schema v1.

**Valor:** mínimo de R$ 0,01 e máximo de R$ 1 trilhão, validados **depois** do arredondamento para centavos. Assim 0,001 e 0,004 são recusados (arredondariam para zero), e 0,005 vira 0,01.

**Fluxo:** a interface passa às funções de cálculo os objetos de proposta inteiros (com `origin` e `currency`), incluindo as externas decidíveis, por `scenarioProposalsFor`.

## Premissas

Valor e prazo do cenário comum; taxa mensal declarada mantida no cenário; tarifas declaradas; taxa pré-fixada; amortização PRICE, SAC ou pagamento único, calculada pelo cronograma de `lib/finance/amortization.mjs` (fórmula, arredondamento e limites em "Cronograma" na própria interface); sem carência; sem tributos adicionais.

## Cronograma

O cenário mostra a parcela de cada sistema: PRICE tem parcela constante; SAC mostra a primeira e a última parcela; pagamento único mostra o valor no vencimento. "Ver cronograma" abre período, saldo inicial, juros, amortização, parcela e saldo final.

- Juros de cada período: arredondamento do saldo matemático do início do período × taxa.
- Em PRICE e SAC, a parcela (ou amortização) regular é constante em centavos; a última absorve o resíduo de arredondamento, que aparece na interface quando não é zero.
- Desvio em relação ao cálculo matemático: até 1 centavo por período em saldos e total.
- Recusas com motivo: centavos insuficientes para uma parcela, quitação antecipada por arredondamento, amortização SAC zerada, e valores acima de R$ 90 trilhões em centavos. A taxa de uma instituição pode não valer para outro prazo ou valor na prática: por isso o cenário é apresentado como estimativa, não como oferta.

## Limites

- Não é CET nem substitui o custo informado pela instituição.
- Não compara split award (lotes): o modelo de RFQ atual não tem lotes (matriz P1.12 segue `missing`).
- Verificação de navegador feita em Chromium local com dados sintéticos, em 390 px; a suíte E2E do repositório não foi executada nesta rodada.
