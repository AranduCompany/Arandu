# Benchmark do impacto DI no serviço da dívida

Referência: `tests/fixtures/economic-impact/generate_reference.py`, que grava
`tests/fixtures/economic-impact/reference-cases.json`. A referência usa decimal de 80 dígitos e
não reutiliza código do motor. Casos sintéticos, sem dados reais.

Execução: `python3 tests/fixtures/economic-impact/generate_reference.py`

## Cobertura (46 casos, 44 calculados e 2 recusas esperadas)

| Categoria | Casos |
| --- | --- |
| CDI constante e choques (+1, +3, -2 p.p.) | PRICE, SAC e bullet com horizontes de 6, 12 e 36 meses (27 casos) |
| Saldo parcial com centavos e SAC de 24 meses | 2 |
| Feriados dentro do período | 1 |
| Spread zero | 1 |
| Início no dia 28 | 1 |
| DI a 110% do CDI | 1 |
| Valores extremos (R$ 5 bi calculado; 1 centavo e R$ 2 trilhões recusados) | 3 |
| CDI zero nos dois cenários | 1 |

Cobertura em outros arquivos de teste: versão contratual posterior ao corte, saldo sem registro,
histórico ambíguo, duplicidade de contrato, moedas, convenção inválida, dados insuficientes e
observação tardia (`tests/unit/procurement/economic-twin.test.mjs`, `di-replay.test.mjs`,
`economic-impact-read.test.mjs`).

## Tolerância e o que ela prova

A taxa efetiva de cada período é quantizada a 8 casas na fração, como a convenção de DI. O erro
máximo do juro de um período é `principal × 1e-8`, mais R$ 0,01 de arredondamento. Por isso:

- tolerância por vencimento: `principal × 1e-8 + R$ 0,01`;
- tolerância de totais: `n × (principal × 1e-8 + R$ 0,01) + n × R$ 0,01` (desvio de centavos do saldo);
- erro acima disso é defeito, não quantização.

Resultado medido: todos os 44 casos calculados estão dentro da tolerância. A maior diferença é de
centavos em R$ 2,5 mi, e de cerca de R$ 1.450 em juros no total do caso de R$ 5 bi, dentro da tolerância.

Sensibilidade: um deslocamento de 0,01 p.p. no spread faz 44 de 44 casos ultrapassarem a tolerância.
Deslocar uma data de início em um dia também é detectado.

## Lacunas conhecidas

- A referência usa taxa constante no horizonte, como a leitura. Não há série de CDI futura.
- Não há caso de covenant (sem definição comprovada) nem de fluxo de caixa.
- Os 30 casos mínimos da guideline são cumpridos com 44 calculados. Mais casos com
  calendário brasileiro real dependem de calendário declarado pela fonte, ainda não integrado.
