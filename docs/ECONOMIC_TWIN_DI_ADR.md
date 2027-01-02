# ADR — Primeira projeção do Economic Digital Twin (ARA-44)

Status: proposta para revisão técnica, com projeção de leitura isolada.

A primeira fatia identifica facilities ativas da entidade selecionada usando
os IDs canônicos de `fin_facilities`. O chamador deverá ler as linhas pelo JWT
do usuário e pelas políticas RLS existentes. O filtro de escopo na projeção
é defesa adicional. O módulo ainda não está ligado à API.

## Contrato para a ARA-27

Uma facility com indexador CDI é candidata. Para calcular, resolver a versão
autorizada do contrato, o saldo de referência em `fin_facility_balances` e
comprovar percentual do DI, spread, capitalização, sistema de amortização e
calendário. Usar competência e instante de registro do saldo no recorte temporal.
O saldo histórico nunca é substituído por principal original ou limite.
Antes de consolidar, resolver facilities que representem a mesma obrigação e
agrupar somente resultados na mesma moeda.

Primeira convenção candidata: percentual do DI com spread anual efetivo
multiplicativo em base de 252 dias úteis, quando a cláusula comprovar equivalência
com `simulateIndexedCredit`. ARA-27 valida a referência independente antes de
adotá-la. Se a evidência ou a convenção faltar, o valor fica indisponível.
Covenants dependem de regra e insumos próprios.

ARA-24 fornece série, cutoff, fração diária, coleta por observação e datas
faltantes. Captura é evidência do instante observado. Publicação anterior ao
instante de coleta exige evidência própria. Cenário projetado usa premissas
declaradas em separado.

A primeira prova cobre uma facility CDI pendente de termos comprovados, uma
prefixada fora do choque e outra com indexador desconhecido. A projeção é
derivada, sem tabela paralela, migration, escrita ou efeito externo. Persistência
do snapshot e execução de ações têm entregas próprias.

## Estado da projeção ligada à API (ARA-44, 09/12/2026, revisão 2)

Implementado: `lib/finance/economic-twin.mjs` (metodologia `economic-twin-di-exposure-v3`; o que mudou da v2 está na revisão 6)
monta um snapshot as-of das exposições da entidade. A rota é
`GET /api/finance/economic-twin/di-exposures?organization_id&legal_entity_id[&as_of]`
(somente leitura, JWT do usuário, organização `BUYER`). Não grava, não cria tabela e não
calcula impacto.

### Garantias temporais por fonte

- `fin_contract_versions`: imutáveis. Conhecimento = `recorded_at` até o fim do dia de corte,
  com `effective_from <= as_of`.
- `fin_facility_balances`: append-only. Conhecimento = `recorded_at` até o corte, com
  `as_of <= as_of`. Saldo sem instante de registro não é usado.
- `fin_facilities`: mutáveis. Status, indexador, entidade, contrato, spread e moeda são
  reconstruídos desfazendo as alterações posteriores ao corte, a partir de
  `fin_facility_history`. A cobertura do trigger só existe desde sua instalação; alterações
  anteriores não são verificáveis. Por isso `replay_integral` é sempre `false`.
- RLS: só entidades visíveis ao usuário. Facility movida para entidade oculta não é observável.

### Termos DI declarados na versão contratual

Chaves do catálogo `contract-terms.mjs` (sem migração, pois `terms` é JSON validado):
`indexer = cdi`, `spread_pct_year`, `di_percentage` (0 a 1000, até 4 casas),
`di_convention = di_252_effective_multiplicative` e `di_calendar` (datas ou `nenhum`).

### Classificações e capacidades

Classificações: `calculable_di_252` (termos DI completos, saldo conhecido e sem conflito),
`candidate_incomplete` (com `missing_terms`), `outside_di`, `unknown_indexer`,
`out_of_scope` (inativa, criada após o corte, de outra entidade no corte ou contratada que ainda não começou) e
`evidence_conflict` (com `conflicts`).

Cada exposição traz `capabilities` separadas: `di_indexed_exposure`, `calculable_di_252`,
`full_schedule_declared` (falso: cronograma não é canônico), `debt_service_projection_eligible`
(falso) e `covenant_evaluation_eligible` (falso). Os motivos ficam em `limits`.

Conflitos não resolvíveis são classificados, nunca escolhidos: versões divergentes na mesma
chave, saldos divergentes no mesmo instante, histórico de facility ambíguo no mesmo instante,
e contratos compartilhados por mais de uma facility (`shared_contract_split_not_declared`).

### Três leituras de saldo, sem misturar

- `registered_outstanding_by_currency`: saldo conhecido de todas as facilities no escopo.
- `calculable_outstanding_by_currency`: só exposições `calculable_di_252`.
- `consolidated_di_exposure`: `complete` somente quando nenhuma exposição DI bloqueia
  (candidatas incompletas, conflitos e indexador desconhecido). Quando `partial`, `by_currency`
  é `null`.

### Precisão monetária

Cadeia: banco numeric(18,2) → PostgREST (`outstanding_amount::text`, `spread_pct_year::text`)
→ JSON string → texto decimal exato → centavos BigInt. Número JS só é aceito se a representação
for exata; caso contrário o saldo é indisponível, nunca arredondado.

### Pendências

- Cálculo do serviço da dívida por exposição (ARA-27): PR separada, ver
  `docs/ECONOMIC_DI_SERVICE_IMPACT.md`.
- Covenants e cronograma completo: não avaliados.

## Revisão 3 — leitura integrada (ARA-44 + ARA-27 + ARA-24)

Implementado: `lib/finance/economic-impact-read.mjs` (metodologia `economic-impact-read-v1`) e
`POST /api/finance/economic-twin/di-impact` (somente leitura; nada é gravado). Detalhes em
`docs/ECONOMIC_INTEGRATED_READING.md`. Este bloco substitui a pendência "Cálculo do serviço da dívida
(ARA-27): PR separada" da revisão 2.

- Exposições: snapshot as-of do twin, sem alteração de regra.
- Impacto: `projectDiServiceImpact` (ARA-27), sem segunda aritmética.
- CDI observado: série SGS 12 consultada na fonte oficial e aceita somente se coletada até o corte
  (`replayDi`, ARA-24). Corte anterior à coleta recusa o baseline. Não há look-ahead.
- Premissas por exposição (cronograma, prazo, calendário, carência, fonte): vêm do chamador. Sem
  premissa, a exposição fica incompleta; não há cronograma presumido.

Correções de defeitos comprovados nesta revisão:

- Truncamento do PostgREST: a leitura completa usa `count=exact` e exige linhas recebidas iguais ao
  total em `Content-Range`. Antes, um teto de servidor abaixo do limite declarado (ex.: 1000 contra 2000)
  produzia snapshot silenciosamente incompleto.
- UUID de entidade em maiúsculas: era aceito, mas a comparação literal excluía todas as facilities,
  e o snapshot saía "completo" com zero exposição. Agora os ids são normalizados.
- Ausência de exposição DI: o consolidado não é mais "complete" com total zero. Sem exposição DI
  registrada, o status é `no_di_exposure_registered` e não há total.

Limitações desta revisão: a janela de referência termina no `as_of` e exige que o dia já esteja
publicado; antes da publicação, o baseline fica indisponível. Sem covenant, sem fluxo de caixa e sem
conversão cambial. Selic não é convertida em CDI.

## Revisão 4 — séries oficiais de mercado (ARA-24)

Implementado: `lib/finance/bcb-sgs-series.mjs` e `GET /api/finance/economic-twin/market-series`
(membro BUYER; somente leitura).

- Catálogo fechado, conferido na página oficial de dados abertos do BCB (licença ODbL): SGS 11
  (Selic, percentual ao dia), SGS 432 (Meta Selic, percentual ao ano) e SGS 1 (dólar americano
  venda, R$ por US$, transação PTAX800). O CDI (SGS 12) segue em `bcb-sgs-di.mjs`.
- O valor é o texto decimal publicado, sem conversão. Selic não vira CDI; câmbio não converte saldo.
- Conhecimento no corte = capturas coletadas até o corte (`latestKnownObservation`). Captura
  posterior é ignorada e contada. Revisão entre capturas fica visível. Observação acima da tolerância
  da série (5 dias corridos) é `stale`; sem observação, `unavailable`, nunca zero.
- Sem `history_from`, a rota mantém a leitura da última observação conhecida. Um `as_of`
  explícito consulta apenas as capturas persistidas.

### Janela de capturas SGS

`GET /api/finance/economic-twin/market-series?organization_id=<uuid>&series_id=1&history_from=2026-10-27&as_of=2026-10-30`
solicita uma janela inclusiva de até 367 dias corridos. O servidor verifica o conteúdo das capturas
persistidas e seleciona, por data de referência, a última versão coletada até o fim do dia UTC
de corte (limitado ao instante da consulta para o dia atual). A rota usa a autorização BUYER e
RLS existentes. A leitura dessa janela dispensa consulta atual ao BCB e dispensa permissão de escrita.

`history.methodology` é `sgs-capture-window-v1`. Cada item de `history.observations` traz
`date`, `value` em texto na unidade de `series.unit`, `observed_at` da coleta, `origin_url`,
`capture_hash` e `revised`. `history.publication_history` é `unknown` pois o timestamp de
coleta só demonstra quando a observação já era conhecida. `history.unobserved_dates` explicita
competências mensais (dia 01) ou dias de segunda a sexta sem observação conhecida. A lista diária
dispensa ajustes de feriados e não comprova atraso de publicação. Uma janela sem observações tem
`status: unavailable` e `observation: null`. Intervalo inválido retorna 400 (`invalid_market_window`).

O IPCA mensal (SGS 433) usa competências com referência no dia 01. Focus segue pendente de
conferência da API Olinda, licença e convenções.

## Monitor contínuo de DI (ARA-24 e ARA-44)

A unidade de avaliação é uma entidade e uma captura SGS 12. A configuração é uma
decisão explícita de administrador da compradora, com limite positivo em centavos
por exposição e calendário informado. Cada versão vale para coletas posteriores.
Pausar ou perder a autorização interrompe o processamento. Não há limite implícito.

O job sgs_12 reutiliza o lease existente. Lê duas capturas consecutivas e compara
as janelas de 21 dias úteis encerradas nas respectivas últimas observações.
Aplica ambas as taxas anualizadas ao mesmo snapshot no instante da coleta nova.
A diferença é parcela projetada atual menos anterior, em BRL, por operação no
horizonte remanescente. Não compensa exposições e não infere CDI de outras séries.
Revisão é mudança no conteúdo observado, sem presumir publicação pelo BCB.

A trilha fin_events já possui RLS por entidade. Guarda configuração, recibo de avaliação
ou evento material com hashes, horários, política, versão, cobertura, limites e efeitos.
A chave entidade/captura e o fencing protegem a repetição. O registro de evidência
não cria missão nem concede autoridade à ARA-43. O consumidor futuro precisará
revalidar a evidência e as permissões no contrato definitivo.

## Revisão 5 — linha de base com o último DI já publicado no corte (ARA-54)

Observado em 16/12/2026 (consulta só de leitura ao SGS 12, uma amostra): às 22:05 em Brasília de um dia útil, a série ainda terminava no dia útil anterior. A janela da revisão 3 termina no próprio `as_of` e exigia o DI desse dia, que só aparece depois do fechamento: a leitura de impacto, o agente, a investigação e a missão por investigação ficavam sem linha de base (`baseline_capture_incomplete`), e uma captura do dia seguinte não serve ao corte do dia por causa do corte temporal.

Regra (`latest_known_at_cutoff_v1`, usada por `prepareEconomicImpact`): a janela de 21 dias úteis termina no último dia útil, até 5 dias corridos antes do `as_of`, cujo DI já constava de captura coletada até o corte. A conta é a mesma; só muda o dia final da janela.

- A defasagem é declarada: `baseline.reference_policy`, `baseline.reference_lag_business_days` (0 quando o próprio dia já estava publicado: resultado idêntico ao da janela exata), a limitação `baseline_reference_precedes_as_of`, a linha "Defasagem da referência" na tela de impacto, a dica do bloco da Central e `baseline_window.lag_business_days` nos fatos da missão. A janela usada (`window_from` a `window_to`) e o resumo dela já iam na leitura.
- Sem observação nos últimos 5 dias corridos, a leitura segue indisponível; não há taxa velha nem zero.
- Sem look-ahead: só entram capturas coletadas até o corte.
- Feriado nacional não declarado dentro da janela continua recusando o cálculo (a regra "feriado não declarado não é presumido" não mudou); a declaração do calendário segue obrigatória.
- O monitor fixa a própria data (`baselineAsOf`) e não é afetado.
- Sem a política (`baselinePolicy: 'exact'`, o padrão do motor puro), o resultado não ganha campo algum.

Não validado: o atraso de publicação vem de uma única amostra e a história de publicação segue `unknown` no replay; o limite de 5 dias corridos é uma escolha conservadora (a do monitor), não uma propriedade da fonte.

## Revisão 6 — operação contratada que ainda não começou (ARA-44, ARA-51)

O cadastro da operação é feito quando o contrato é assinado, e o saldo só existe depois da liberação. Na v2, uma operação em CDI com início depois do corte entrava como `candidate_incomplete` ("nenhum saldo registrado", "nenhuma versão do contrato"): pedia dados que ainda não podem existir, deixava o total consolidado em `partial` e impedia a margem do covenant (`di_coverage_incomplete`) de toda a empresa até o dia da liberação.

Regra da v3: operação ativa com `starts_on` posterior ao corte e **sem saldo conhecido** não é exposição no corte.

- Em CDI ou sem indexador confirmado: `out_of_scope`, motivo `starts_after_cutoff`. Outro índice continua `outside_di`; em IPCA, fica fora de `economic-twin-ipca-exposure-v1`, que só lê as linhas com `ipca_source`.
- A linha traz `begins_on`, e a operação não some: o Twin, o contrato e a consulta do agente dizem "Ainda não começou", e o cenário a lista entre as que ficaram fora da conta.
- Com saldo registrado até o corte, vale o saldo: a regra não se aplica. No dia do início ela volta a ser cobrada como qualquer outra.
- Histórico ambíguo da operação continua `evidence_conflict`.
- Nenhum valor calculado muda: a operação já não tinha saldo. Mudam a contagem do que falta, o estado do total e a cobertura. Leituras já gravadas em investigações e missões guardam a metodologia com que foram feitas.

### Tarifas deixam de impedir as parcelas

Até a v2, uma operação em CDI com termos completos só tinha parcelas montadas se o contrato registrasse tarifa única: ausente (`fees_in_contract_terms`), recorrente (`fees_not_one_off`) ou cobrada na contratação de operação já iniciada (`one_off_fee_already_started`), a dívida ficava fora dos cenários. A tarifa nunca entrou em parcela, juros, principal nem na diferença entre cenários; só aparecia em `premises.fees`. A trava pedia um registro de valor zero para liberar a conta e punia quem registrava a tarifa verdadeira.

Na v3 as três lacunas deixam de ser produzidas. A leitura declara `contract_fees_outside_installments`, e `premises.fees` fica `null` quando a soma não é conhecida (não vira zero). Nenhum valor já calculado muda; mais operações passam a ser calculáveis, e o monitor do CDI passa a cobri-las. Os textos das lacunas antigas continuam, para leituras já gravadas.
