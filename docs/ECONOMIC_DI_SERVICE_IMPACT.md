# Impacto DI no serviço da dívida (ARA-27)

Status: módulo puro (`lib/finance/di-impact.mjs`), sem rota de API nesta entrega.
Metodologia: `economic-di-service-impact-v1`.

## Entrada

- Uma exposição com `classification = confirmed_calculable` no formato do
  Economic Digital Twin (ADR `docs/ECONOMIC_TWIN_DI_ADR.md`), moeda BRL e convenção
  `di_252_effective_multiplicative`.
- Premissas declaradas pelo chamador, que não existem como registro canônico:
  data inicial (dia de 1 a 28), prazo em meses (1 a 120), sistema
  (`price`, `sac` ou `bullet`), calendário de feriados, fonte e tarifas opcionais.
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
- `baseline`, `alternative`, `delta` (absoluta e percentual, meio para cima,
  só com base positiva), `payments` por vencimento e `sensitivity`.

## Recusas (sem valor presumido)

`exposure_not_confirmed`, `currency_outside_scope`, `convention_unsupported`,
`balance_unavailable`, `premises_required`, `start_date_invalid`, `term_invalid`,
`system_unsupported`, `source_required`, `calendar_invalid`, `fees_invalid`,
`sensitivity_too_large` e as recusas do motor de cronograma.

## Cálculo

Reutiliza `compareDiDebtService` (PR #435): convenção 252 dias úteis, capitalização
multiplicativa do spread e motor de amortização. Não há outra aritmética financeira.

## Pendências

- Dedupe das cópias de convenção e calendário com `lib/finance/contract-terms.mjs`,
  depois do merge da PR do Economic Digital Twin (ARA-44).
- Rota de API e consumo pela Demo (incrementos seguintes).
- Covenants e fluxo de caixa: não avaliados.
