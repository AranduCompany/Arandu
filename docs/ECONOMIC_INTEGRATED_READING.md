# Leitura econômica integrada (ARA-44 + ARA-27 + ARA-24)

Status: API somente leitura, metodologia `economic-impact-read-v1`. Dados de demonstração devem ser
sintéticos. Não é valor contratual, não é realizado e não aprova ações.

## Rota

`POST /api/finance/economic-twin/di-impact?organization_id=&legal_entity_id=&as_of=AAAA-MM-DD`

Corpo JSON (todos opcionais, exceto as premissas por exposição quando se quer impacto):

| Campo | Significado |
| --- | --- |
| `shock_pp` | Choque paralelo sobre o CDI observado, em pontos percentuais (até 4 casas). Padrão `0`. |
| `window_business_days` | Dias úteis da referência, de 5 a 252. Padrão 21. |
| `holidays` | Calendário da janela: datas `AAAA-MM-DD` separadas por vírgula, ou `nenhum`. |
| `premises` | Objeto por `facility_id` com `startDate`, `termMonths`, `system` (`price`, `sac`, `bullet`), `holidays`, `source`, e opcionalmente `feesAmount`, `graceMonths` (somente 0), `settlement` (somente `period_end`). |

Leitura: nada é gravado. A série SGS 12 é consultada na fonte oficial. Se a consulta falhar,
`source_status` vira `unavailable` e o baseline fica indisponível.

## Entrada e definição

- Organização (BUYER), entidade jurídica e data de corte (`as_of`, até hoje).
- Cenário-base: CDI observado na janela, anualizado a 252 dias úteis. Premissa: taxa constante no horizonte.
- Cenário alternativo: base + `shock_pp`. Selic nunca é convertida em CDI.
- Versão da metodologia: `economic-impact-read-v1`, com `economic-di-service-impact-v2` e
  `economic-twin-di-exposure-v2` declarados na resposta.

## Saída

- `calculation.status`: `calculated`, `baseline_unavailable`, `no_eligible_exposure` ou `alternative_out_of_range`.
- `exposures`: `eligible`, `incomplete` (com motivo, ex.: `schedule_premises_missing`, `premises_refused`,
  `contract_terms_incomplete`, `indexer_unconfirmed`, `balance_unavailable`) e `excluded` (ex.: `evidence_conflict`,
  `currency_outside_scope`, `indexer_not_di`, `status_*`).
- `totals` (BRL): saldo comprovado, serviço da dívida nos dois cenários, deltas de parcela, juros e principal, horizonte.
- `maturities`: impacto por vencimento, agregado entre exposições.
- `coverage`: saldo elegível sobre o saldo DI registrado, em pontos-base, com contagens.
- `baseline` e `alternative`: taxas, janela, série, data de coleta.
- `provenance` e `limitations`.

## Regras que não podem ser quebradas

- Dia útil esperado sem observação recusa o baseline. Feriado não declarado não é presumido.
- Captura coletada depois do corte não entra no corte. Corte passado sem captura de época fica indisponível.
- Ausência de exposição não é zero: sem exposição elegível não há total.
- Saldo é o registrado conhecido ao corte, não o valor original contratado.
- Covenant, fluxo de caixa e conversão cambial não são calculados.

## Testes

- `scripts/test-economic-impact-api.mjs`: rota, autorização, entradas inválidas, fonte indisponível, corte passado,
  moeda, premissas, truncamento e ausência de escrita.
- `tests/unit/procurement/economic-impact-read.test.mjs`: baseline, janela, calendário, choques, duplicidade,
  cobertura e proveniência.
- `tests/unit/procurement/economic-impact-reference.test.mjs`: benchmark de 46 casos contra referência independente
  (`docs/ECONOMIC_IMPACT_BENCHMARK.md`).
