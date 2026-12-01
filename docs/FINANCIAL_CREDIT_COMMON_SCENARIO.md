# Cenário comum de crédito (comparação de propostas)

**Estado:** M2 local (`LOCAL_VALIDATED`); aguarda quatro gates no SHA da PR. Sem migração, sem tabela nova, sem endpoint novo.

## O que faz

Na aba Comparação de uma solicitação de crédito com duas ou mais propostas, a empresa informa até 5 cenários de **valor e prazo**. Para cada cenário, o Arandu calcula a parcela e o custo total estimado de **cada proposta**, mantendo a taxa mensal e as tarifas que a instituição declarou.

Mostra a diferença entre a maior e a menor estimativa calculável. **Não recomenda, não ordena e não destaca vencedora.**

## Onde está

- `lib/finance/credit-scenario.mjs`: cálculo puro, reaproveitando `estimateCreditTotalCost` (`lib/finance/products.mjs`).
- `finance/src/views/rfq/common-scenario.js`: painel na aba Comparação (só crédito, com duas ou mais propostas).
- `tests/unit/procurement/credit-common-scenario.test.mjs`: 9 casos (fórmula confere com o motor, recusas, ausência ≠ zero, ausência de ranking, validação de entrada).

## Recusas (o motor não projeta)

Devolvem o motivo no lugar do número: indexado (CDI/IPCA etc.), SAC ou bullet, carência, moeda não-BRL, e qualquer campo obrigatório ausente (`interest_rate_month`, `index`, `amortization`, `grace_months`, `fees_amount`).

## Premissas

Valor e prazo do cenário comum; taxa mensal declarada mantida no cenário; tarifas declaradas; taxa pré-fixada; amortização PRICE; sem carência; sem tributos adicionais. A taxa de uma instituição pode não valer para outro prazo ou valor na prática: por isso o cenário é apresentado como estimativa, não como oferta.

## Limites

- Não é CET nem substitui o custo informado pela instituição.
- Não compara split award (lotes): o modelo de RFQ atual não tem lotes (matriz P1.12 segue `missing`).
- Verificação de navegador feita em Chromium local com dados sintéticos, em 390 px; a suíte E2E do repositório não foi executada nesta rodada.
