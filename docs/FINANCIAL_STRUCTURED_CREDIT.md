# Estruturação prefixada de crédito — metodologia v1

`simulateStructuredCredit` compõe o motor `amortization.mjs`; não depende da PR #417. A UI está junto dos simuladores na comparação de crédito. Simulação temporária, BRL, até 600 períodos mensais abstratos, principal/dívida inicial até R$ 1 trilhão e limites de centavos apresentáveis do motor. Não calcula calendários, juros entre datas, indexadores, tributos presumidos, CET ou decisão de contratação.

## Entradas e convenções

- `principal`: valor liberado antes de custos à vista. `monthlyRatePct`: taxa efetiva mensal. `termMonths`: prazo total, incluindo `graceMonths`.
- Carência total: a cada mês, o motor de pagamento único de um período apura juros com BigInt e arredonda meio para cima para centavos. Esses juros aumentam o saldo do mês seguinte. É uma convenção explícita de capitalização monetária mensal, diferente de capitalização com arredondamento só no fim.
- `system`: PRICE, SAC ou `custom`. Após a carência, PRICE/SAC reutilizam integralmente o cronograma existente por segmento. Amortização extraordinária ocorre após a prestação regular e recalcula o segmento restante, reduzindo parcelas e mantendo vencimento. Não suporta redução de prazo neste incremento.
- `amortizations`: tabela personalizada `{period, amount}` da amortização da dívida, não da parcela. Períodos omitidos pagam apenas juros. `extras` adiciona amortização ao período. No personalizado não modifica eventos futuros; resíduo ou excesso é recusado sem ajuste silencioso. Duplicidades por período são recusadas em cada lista.
- `costs`: identificador único, valor fixo e pagamento `upfront`, `financed` ou `periodic` com período. Recorrência é uma lista explícita de eventos, sem regras implícitas. Custos financiados aumentam dívida, não caixa recebido; custos à vista reduzem caixa líquido; custos por período aumentam desembolso. Nenhum custo é presumido.

A amortização da dívida inclui custos financiados e juros capitalizados. Os juros capitalizados não entram novamente como juros pagos no período de amortização. O cronograma separa juros apurados, capitalizados, amortização da dívida, extraordinária, custos e pagamento. Sem carência, custos ou extras, PRICE/SAC reproduzem o motor anterior.

## Reconciliação

Internamente todo agregado monetário usa centavos BigInt, saída somente se representável em reais com centavos exatos. Juros e parcelas de cada segmento seguem as verificações e tolerâncias já existentes. Na tabela personalizada, juros do período são sobre o saldo monetário inicial.

- Saldo final = saldo inicial + juros capitalizados − amortização da dívida − extraordinária.
- Dívida amortizada = principal liberado + custos financiados + juros capitalizados.
- Pagamentos = dívida amortizada + juros pagos + custos por período.
- Pagamentos + custos à vista − principal liberado = juros totais + custos adicionais.

Os fluxos da empresa são positivos no recebimento inicial e negativos nos pagamentos. Custos à vista devem ser inferiores ao principal liberado. Não persiste cenários, não altera propostas nem contratos, não acessa dados organizacionais.

## Referências independentes

Casos analíticos com aritmética decimal: R$ 1.000, 1% a.m., dois meses de capitalização e dois SAC: saldos R$ 1.010 e R$ 1.020,10, pagamentos R$ 520,25 e R$ 515,15; juros totais R$ 35,40. Personalizada de R$ 1.000 a 1% com amortizações 200/0/700 e extra 100 no mês 2: pagamentos 210/108/707; juros 25. Taxa zero com custo financiado 100, custo à vista 20 e dois custos de 5: dívida 1.100, líquido 980, pagamentos 1.110, custo financeiro 130.

## Cenários portáteis e refinanciamento

O arquivo `arandu-structured-scenario-v1` preserva entradas e hipóteses por versão, com metodologia `structured-credit-v1`; a leitura recalcula cada versão e recusa metodologia desconhecida. Revisão cria cópia independente, com até 20 versões. Exportação/importação são ações humanas, até 100 KB. Não há persistência no servidor, identificação verificada de autor, vínculo organizacional ou aprovação. O arquivo contém hipóteses declaradas pelo usuário e não é prova de autoria ou resultado certificado.

A comparação de refinanciamento usa o saldo logo após um pagamento, mais custo de liquidação informado, como valor a financiar. O motor estruturado calcula a nova dívida, incluindo seus custos financiados; custos à vista são desembolsados pela empresa. Compara pagamentos futuros da estrutura atual com pagamentos e custos à vista da nova. Valores são nominais, prazos podem diferir; custos futuros da dívida antiga são considerados encerrados como hipótese explícita. Não inclui juros entre datas, valor do dinheiro no tempo, garantia de crédito ou criação de RFQ. O cenário original permanece intacto.

O calendário prospectivo deriva os pagamentos do mesmo cenário, com primeiro vencimento informado (dia de 1 a 28) e antecedência de 0 a 365 dias corridos. Apresenta fonte `simulated_scenario` e classificação `projection`. Não calcula contratos ou obrigações existentes; a integração com essas fontes da carteira permanece pendente. O período zero de liberação/custos à vista não é vencimento mensal. Não ajusta feriados, dispara RFQs ou garante financiamento.
