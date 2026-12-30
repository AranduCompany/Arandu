# Impacto DI no serviço da dívida (ARA-27)

Status: módulo puro (`lib/finance/di-impact.mjs`), metodologia `economic-di-service-impact-v2`.
Consumido pela leitura integrada `lib/finance/economic-impact-read.mjs` e exposto por
`POST /api/finance/economic-twin/di-impact` (somente leitura; ver
`docs/ECONOMIC_INTEGRATED_READING.md`).

## Entrada

- Uma exposição com `classification = calculable_di_252` no formato do Economic
  Digital Twin (ADR `docs/ECONOMIC_TWIN_DI_ADR.md`), moeda BRL e convenção
  `di_252_effective_multiplicative`. Qualquer outra classificação é recusada
  (`exposure_not_calculable`).
- Premissas declaradas pelo chamador, que não existem como registro canônico:
  data inicial (dia de 1 a 28), prazo em meses (1 a 120), sistema
  (`price`, `sac` ou `bullet`), calendário de feriados, fonte, tarifa fixa opcional
  (`feesAmount`), carência (somente 0) e liquidação (somente `period_end`).
- Taxa de referência (`baselineAnnualDiPct`) e taxa do cenário
  (`alternativeAnnualDiPct`), em percentual a.a.; opcionalmente uma lista de
  sensibilidade (máximo 10).

O saldo conhecido ao corte é usado como principal. Esse uso é uma premissa,
registrada em `limitations`.

## Saída e rótulos

- `labels.realized = null`: nada realizado é produzido aqui.
- `labels.counterfactual` e `labels.scenario`: as duas taxas declaradas.
- `labels.direct_contractual_impact = false`: a agenda é premissa, não contrato.
- `labels.premise_dependent_estimate = true`: sempre.
- `baseline` e `alternative`: parcelas, juros e principal totais.
- `delta`: diferença absoluta (`_cents` e texto) e percentual (quatro casas,
  meio para cima, só com base positiva) para parcelas, juros e principal.
- `payments`: por vencimento, com parcela, juros e principal de cada cenário.
- `sensitivity`: delta de parcelas para cada taxa adicional, ou recusa individual.
- `limitations`: lista explícita de premissas não modeladas.

Tarifa fixa aparece em `premises.fees`. Ela não entra em parcelas, juros nem
principal: o motor de amortização a registra à parte. Como é igual nos dois
cenários, não altera o delta. Quando não foi informada, `premises.fees` é `null`.

## Recusas (sem valor presumido)

`exposure_not_calculable`, `currency_outside_scope`, `convention_unsupported`,
`balance_unavailable`, `premises_required`, `start_date_invalid`, `term_invalid`,
`system_unsupported`, `source_required`, `calendar_invalid`, `fees_invalid`,
`grace_unsupported` (carência diferente de 0), `settlement_unsupported`
(liquidação diferente de `period_end`), `sensitivity_too_large`,
`schedule_not_reconciled`, `principal_not_reconciled` (diferença de principal
acima de 1 centavo entre cenários) e `calculation_refused` para recusas do motor.

## Cálculo e reconciliação

- Parcela por cenário: `compareDiDebtService` (PR #435), que fornece convenção 252
  dias úteis, capitalização multiplicativa do spread e pagamentos por vencimento.
- Juros e principal por vencimento: `simulateIndexedCredit` (`indexed-credit.mjs`),
  mesma convenção, mesmo calendário e mesmas premissas.
- Cada parcela de cada vencimento é conferida entre as duas leituras em centavos.
  Divergência recusa o resultado. Não há segunda aritmética financeira.

## Testes

`tests/unit/procurement/di-impact.test.mjs` (15 testes):

- Referência independente em ponto flutuante, com contagem de dias úteis feita
  pelo próprio teste e feriados declarados, para bullet (tolerância 0,01) e SAC
  (tolerância 0,5). PRICE é coberto por invariantes, sem fórmula fechada.
- Decomposição por vencimento: parcela = juros + principal em cada cenário.
- Principal igual nos dois cenários; diferença de parcelas igual à de juros em PRICE.
- DI zero nos dois cenários: delta zero.
- Arredondamento meio para cima do percentual, sensibilidade monotônica e limite.
- Horizonte de 120 meses.
- Recusas: classificação, moeda, saldo, convenção, premissas, carência, liquidação,
  tarifa negativa.
- Spread e calendário alteram o resultado quando declarados.

Casos sintéticos em `tests/fixtures/economic-impact/cases.mjs`. Nenhum dado real.

## Pendências

- Convenção e calendário vêm de `contract-terms.mjs` (`DI_CONVENTIONS`,
  `parseDiCalendar`), já na `main` desde o merge da PR #439 (ARA-44). Não há cópia local.
- Consumo pela interface da Demo: incremento D (ainda com valores estáticos).
- Covenants, fluxo de caixa e impacto de caixa real: não avaliados.
- Liquidação diária, carência e cronograma contratual canônico: não suportados.

## Composição com IPCA e principal declarado

`get_projected_debt_service` usa `projected-debt-service-composition-v2`. O
vencimento efetivo determina se uma parcela entra no horizonte inclusivo, inclusive
quando o horizonte termina no meio do mês. Para o IPCA com cronograma mensal
comprovado, o Twin fornece o dia contratual; a competência do motor continua
em AAAA-MM. A composição preserva centavos inteiros e devolve valores decimais
em texto. Correção capitalizada, inclusive negativa, é informativa: integra o
principal quando amortizada.

Cada canal calculado cobre operações ativas em BRL. Operação repetida em
dois canais, escopo incompatível, duplicidade cadastral ou parcela sem data
válida ou valor integral em centavos retorna uma recusa sem total. Cronograma
de principal removido por moeda incompatível aparece na cobertura.
