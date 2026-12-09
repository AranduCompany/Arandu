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
