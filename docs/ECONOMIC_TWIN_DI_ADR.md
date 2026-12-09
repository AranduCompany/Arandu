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

## Estado da projeção ligada à API (ARA-44, 09/12/2026)

Implementado: `lib/finance/economic-twin.mjs` monta um snapshot as-of das exposições
da entidade. Entradas são linhas já autorizadas por RLS: `fin_facilities`,
`fin_contract_versions` e `fin_facility_balances`. A rota é
`GET /api/finance/economic-twin/di-exposures?organization_id&legal_entity_id[&as_of]`
(somente leitura, JWT do usuário, organização `BUYER`). Não grava, não cria tabela e
não calcula impacto.

Regras de conhecimento: versão com `effective_from <= as_of` e `recorded_at` até o fim
do dia de corte (UTC); saldo com `as_of <= as_of` e `recorded_at` até o mesmo corte.
Saldo sem instante de registro não é usado. Revisão posterior não altera o passado.

Termos DI declarados na versão contratual (chaves do catálogo `contract-terms.mjs`,
sem migração, pois `terms` é JSON validado):

- `indexer = cdi` e `spread_pct_year`;
- `di_percentage`: percentual do DI, 0 a 1000;
- `di_convention = di_252_effective_multiplicative` (única convenção suportada);
- `di_calendar`: datas AAAA-MM-DD separadas por vírgula, ou `nenhum`.

Classificações: `confirmed_calculable`, `candidate_incomplete` (com `missing_terms`),
`outside_di`, `unknown_indexer`, `out_of_scope`, `evidence_conflict` (com `conflicts`).
Facilities que compartilham o mesmo contrato viram `evidence_conflict`
(`shared_contract_split_not_declared`) até que a divisão seja declarada. Totais
são por moeda e em texto monetário exato. Volume acima do limite de leitura retorna 422,
sem resposta parcial.

Pendente para a próxima fatia (ARA-27): cálculo do serviço da dívida por exposição
confirmada, com agenda declarada, e conexão à jornada da Demo.
