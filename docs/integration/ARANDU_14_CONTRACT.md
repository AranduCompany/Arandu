# Arandu 14 — contrato de integração v0.1

Coordenação: issue #373; base `d217761117de0e13ea8e8985c825220f6cac0863`. Este documento descreve somente interfaces existentes e as extensões explicitamente identificadas abaixo. Não pressupõe entrega de outras frentes.

## Responsabilidades

Codex: `lib/finance/**`, `lib/api/**`, `api/**`, migrations e testes de backend, este contrato. Claude: `finance/src/**`, estilos e testes de interface. Coordenar alterações em arquivos compartilhados na issue; atualizar este contrato antes de mudar uma interface consumida pelo frontend. Integração: backend revisado primeiro, frontend atualizado depois.

## Portfólio existente

`GET /api/finance/portfolio/context?organization_id={uuid}` retorna `ok`, `scope`, `views`, `drilldowns`, `coverage`, `consistency` e `boundary`. Filtros opcionais: `provider_id`, `legal_entity_id`, `contract_id`, `facility_id`, `product`, `facility_kind`, `currency`, `status`, `guarantee_status`, `maturity_from`, `maturity_to`, `horizon_months` (3, 6, 12, 18, 24 ou 36). `section=facilities|guarantees`, `limit` e `cursor` retornam páginas, não totais da organização. Organização e entidade são filtradas sob JWT/RLS; requer membro BUYER. Limites de cobertura geram 422 `portfolio_context_coverage_limit`, leitura de versão alterada gera 409 `portfolio_context_changed`, filtros inválidos 400. Não persistido; leituras ao vivo não formam snapshot transacional. Valores monetários são unidades da moeda ISO de cada linha; moedas nunca são somadas. Totais desconhecidos são `null`, e somas conhecidas parciais estão em `recorded_*`.

`GET /api/finance/portfolio?organization_id={uuid}&horizon_months=12&shock_cdi=1` é a interface legada. `debt.currencies[].sensitivity` contém choque em pontos percentuais e estimativa linear anual sobre saldo estático, não juros projetados. Seus limites legados não demonstram cobertura integral; para agregações executivas use o contexto acima. Nenhuma mudança incompatível planejada nesta versão.

## Projeção de dívida

Uma extensão será documentada aqui antes de ser exposta por HTTP. Valores observados, declarados, contratuais, estimados, projetados e hipotéticos não são intercambiáveis. Ausência é `null`, não zero. Sem cronograma ou condições suficientes, um cálculo será parcial ou indisponível com motivos. Não se presumem indexadores, FX, juros, amortização ou despesas não informados. Sem recomendação de instituição nem economia realizada.

## Convenções e persistência

Taxas percentuais indicam explicitamente a periodicidade; choques são pontos percentuais. Cálculos monetários são estimativas, com arredondamento especificado por cálculo; não substituem liquidação contratual ou contábil. Cenários hipotéticos não são expectativas oficiais. Interfaces existentes permanecem compatíveis. Nenhuma operação financeira real, persistência adicional ou migration é autorizada por este contrato. Exemplos são sintéticos.

## Extensão aditiva planejada: cronograma declarado no contexto

A resposta agregada de `GET /api/finance/portfolio/context` acrescentará `debt_schedule`, sem alterar campos existentes. Para cada facility ativa no escopo, `items` contém `facility_id`, `currency`, `as_of`, `outstanding`, `status`, `reasons` e `cashflows`. Cada fluxo tem `due_on`, `principal` e `projected_outstanding`; os montantes são unidades da moeda, arredondados a duas casas para apresentação. O saldo inicial vem da última fotografia autorizada; somente parcelas futuras da versão atual do cronograma são usadas. `status=available` exige saldo e cronograma coerente; caso contrário `unavailable`, com motivos e sem saldo projetado. Um saldo zero não precisa de cronograma. Fluxos são contratuais/declarados; o saldo depois de cada pagamento é projeção condicional, não saldo observado. A API não calcula juros, não extrapola parcelas e não pressupõe quitação final. Exemplo sintético: saldo BRL 100, principal declarado 30 e 70 resulta em saldos projetados 70 e 0. A extensão é somente leitura, sem persistência, e sujeita aos mesmos filtros, autorização, limites e condições de consistência da rota de contexto. O cronograma pode ser incompleto mesmo quando os registros retornados estão integralmente cobertos; não há indicação de cobertura contratual completa. Cálculo em ponto flutuante JavaScript limitado a valores monetários seguros; não usar para liquidação.

A fotografia futura, sem data, ou anterior a parcelas já vencidas depois da fotografia torna a projeção indisponível; pagamentos nesse intervalo não são presumidos. Valores com mais de duas casas, negativos ou fora da faixa segura de centavos inteiros são recusados para este cálculo. Referências para evolução: a [metodologia DI da B3](https://www.b3.com.br/pt_br/market-data-e-indices/indices/indices-de-segmentos-e-setoriais/di/metodologia-de-apuracao-da-taxa/) usa taxa anual base 252 dias úteis em sua apuração específica; isso não autoriza aplicá-la indistintamente a contratos. A [Resolução CMN 4.881](https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?numero=4881&tipo=Resolu%C3%A7%C3%A3o+CMN) descreve CET para operações abrangidas e inclui encargos e despesas; este cronograma não é CET.
