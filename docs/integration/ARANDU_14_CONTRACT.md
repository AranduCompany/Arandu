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
