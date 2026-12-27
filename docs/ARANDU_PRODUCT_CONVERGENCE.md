# Arandu B+ Product Convergence

Registro vivo da convergência do produto para Autonomous Economic Intelligence &
Operations (guideline §46, aprovada em 08/12/2026). Este documento **não muda a
direção nem os limites de produto**: aplica §46 à arquitetura de informação, à
Central, à Demo e ao destino das capacidades anteriores. Boundaries continuam em
`FINANCIAL_PRODUCT_BOUNDARIES.md`; maturidade continua em `IMPLEMENTATION_MATRIX.md`.

## 1. Posicionamento

O Arandu é uma plataforma de inteligência econômica corporativa: monitora mudanças
na economia, entende seus impactos sobre a empresa e coordena ações supervisionadas
para proteger a saúde financeira e melhorar decisões.

- **Visão de longo prazo:** Autonomous Business Platform.
- **Especialização inicial:** Autonomous Economic Intelligence & Operations.
- **Primeiro domínio:** dívida corporativa, custos financeiros, exposições,
  compromissos, riscos e decisões de tesouraria.
- **Ciclo:** detectar → conectar → quantificar → simular → planejar → autorizar →
  executar → verificar (§46.5).
- **ICP (hipótese, §46.2):** empresas com dívida indexada, contratos longos e
  exposição externa. Validação comercial em ARA-42; nada aqui é claim de mercado.
- **Não é:** ERP, CRM, marketplace, terminal de mercado, chatbot genérico ou
  coleção de calculadoras. O agente é uma porta de acesso, não o produto.

## 2. Papéis das camadas

| Camada | Papel | Onde está no código |
| --- | --- | --- |
| Economic Digital Twin | Base computacional da empresa: entidades, contratos, facilities, saldos, cronogramas, indexadores, garantias, covenants | `lib/finance/economic-twin.mjs`, `lib/finance/di-impact.mjs`, `lib/finance/contract-terms.mjs`, portfólio e contratos |
| Economic Agent | Investigação e interpretação; não calcula valores materiais | `finance/src/views/economic-center.js`, `docs/ECONOMIC_AGENT.md` |
| Investigações | Trabalho econômico persistente, etapa por etapa, executado no servidor | `finance/src/views/economic-investigations.js`, API `economic-investigations` |
| Cenários | Exploração de alternativas com premissas declaradas | `finance/src/views/economic-impact.js`, `economic-scenario-journey.js` |
| Missões | Operação supervisionada: proposta, decisão humana, execução interna, verificação | `finance/src/views/economic-missions.js`, `docs/ECONOMIC_SUPERVISED_MISSION_CONTRACT.md` |
| Central econômica | Une tudo: o que mudou, por que importa, o que pede decisão | `finance/src/views/economic-center.js` |

## 3. Arquitetura de informação

Fonte única: `lib/finance/navigation.mjs` (teste: `scripts/test-finance-command-center.mjs`).
Seis áreas principais seguem o ciclo; uma sétima, secundária e recolhida por padrão,
guarda as ferramentas de procurement. Nenhuma rota mudou; deep links continuam.

| Área | Itens | Pergunta que responde |
| --- | --- | --- |
| Central econômica | Central econômica, Painel da equipe | O que mudou, o que importa, o que pede decisão |
| Digital Twin | Carteira de dívida, Contratos, Covenants, Contrapartes, Tarifas observadas, Custos financeiros | Como é a estrutura econômica da empresa |
| Investigações | Investigações, Sinais da empresa | O que estamos analisando e com que evidência |
| Cenários | Cenários e impacto | O que acontece se o CDI mudar |
| Missões | Missões, Aprovações, Tarefas | O que foi proposto, decidido, executado e verificado |
| Dados e governança | Documentos e fatos, Perfil financeiro, Configurações | De onde vêm os dados e quem pode o quê |
| Operações financeiras *(secundária)* | Solicitações, Propostas, Implantação, Qualificação, Performance, Valor e savings | Executar uma necessidade identificada junto a instituições |

Menu principal: 18 entradas, contando a Visão do Twin (antes, 23 em cinco áreas, com procurement no mesmo nível do núcleo).

## 4. Matriz de capacidades

Categorias: **CORE** núcleo; **ENABLER** necessária ao núcleo; **EXECUTION** acionada
por missão; **GOVERNANCE** segurança e administração; **SECONDARY** acessória;
**LEGACY** experiência desalinhada a reposicionar. A classificação **não** exclui
dados, APIs ou regras de domínio.

Maturidade usa os estados de §46.7/M0–M6. "Código+CI" = implementado e coberto pelos
gates. "Demo hospedada" = exercitado no domínio público da Demo em 21/12/2026
(navegação por persona e jornadas de escrita do roteiro `scripts/demo/interactive.mjs`).
Nada aqui é prontidão de produção ou validação com cliente.

| Capacidade | Categoria | Área | Conexão com o ciclo | Maturidade comprovada | Lacuna para integrar | Testes a preservar |
| --- | --- | --- | --- | --- | --- | --- |
| Central econômica (agente, briefing, decisões pendentes) | CORE | Central | Entrada do ciclo; abre investigações e missões | Código+CI; Demo hospedada (carrega, sem IA) | Fatia 3: blocos Situação, Pede atenção, Investigações e Decisões e missões antes do agente, montados sem modelo; "Precisa de ação" reúne no grupo as execuções interrompidas, aprovações vencidas ou perto de vencer e reavaliações devidas; cada evento do CDI mostra as operações atingidas; "O que ainda não sabemos" lista os dados que faltam; a fila diz quais parcelas venceram sem pagamento lançado e quais pagamentos esperam a conferência de quem lê, e abre a tela que resolve; falta ler o efeito sobre o Twin além do CDI | `tests/e2e/finance-economic-center.spec.js`, `tests/unit/procurement/resolution-queue.test.mjs`, `tests/unit/procurement/economic-operations-queue.test.mjs`, `finance-cfo-journey.spec.js` |
| Relatório executivo | CORE | Central | Leva o retrato para fora da tela, da entidade ou do grupo: dívida, garantias, vencimentos, limites, custo pago, mudanças, decisões, cenários e lacunas | Código+CI | Página própria aberta pela Central, sem item de menu. A pessoa escolhe modelo, seções, período e data de corte; compõe os motores das telas, sem modelo de IA; exporta texto, CSV e impressão | `lib/finance/executive-report.mjs`, `finance-economic-report.spec.js` |
| Investigações salvas | CORE | Investigações | Conectar/quantificar com etapas no servidor; originam missões | Código+CI | Página própria (fatia 1); a Central e as missões levam a ela (fatia 3); cada aba do Twin prepara a investigação do seu tema, criada só depois da confirmação da pessoa | `scripts/test-economic-investigations-api.mjs`, `finance-economic-center.spec.js` |
| Cenários e impacto na dívida | CORE | Cenários | Simular com premissas declaradas | Código+CI | Fatia 5: até três choques de CDI lado a lado na página Cenários, sem IA, uma leitura do servidor por choque; IPCA, câmbio, EBITDA em covenants, liquidez com caixa declarado, condições de crédito e um cenário combinado (juros, inflação, câmbio e EBITDA no mesmo quadro, com efeito por horizonte) calculam na mesma página, sem IA, e podem virar investigação; cenários guardados comparam lado a lado; a aba Alternativas compara a estrutura de hoje de uma operação em CDI, IPCA ou prefixada com até três mudanças (amortizar, prazo, sistema ou taxa) pelo motor de cada indexador; faltam operações em dólar | `scripts/test-economic-impact-api.mjs`, `finance-economic-impact.spec.js`, `finance-economic-scenario-journey.spec.js` |
| Missões econômicas (CDI, divergência de pagamento) | CORE | Missões | Planejar, autorizar, executar tarefa interna, verificar | Código+CI | Página própria (fatia 1); links canônicos da Central, tarefas, investigações e roteiro de cenário levam a ela (fatia 3); o endereço antigo em Cenários continua abrindo a missão | `scripts/test-economic-missions-api.mjs`, `finance-economic-missions.spec.js`, `finance-economic-divergence-mission.spec.js` |
| Monitor de eventos do CDI | CORE | Central / Cenários | Detectar | Código+CI | Fonte e replay identificados na Demo | `scripts/test-economic-twin-api.mjs` |
| Economic Digital Twin | ENABLER | Digital Twin | Base de todos os cálculos | Código+CI | Visão do Twin (`/finance/twin.html`) por grupo e entidade: composição da dívida com as operações de cada participação, vencimentos em 30/90/180/365 dias, covenants, custos pagos, cobertura dos dados e exposição ao CDI e ao IPCA, com o que falta em cada operação; o impacto de IPCA e câmbio é calculado em Cenários e nas investigações | `scripts/test-economic-twin-api.mjs`, `tests/unit/portfolio/debt-structure.test.mjs`, `economic-structure-api.test.mjs`, `economic-twin-copy.test.mjs`, `finance-economic-areas.spec.js` |
| Carteira: facilities, limites, garantias, indexadores | ENABLER | Digital Twin | Exposições computáveis | Código+CI; Demo hospedada | Ligar exposição a investigações e cenários | `finance-portfolio.spec.js`, `scripts/test-finance-portfolio.mjs` |
| Contratos, versões, termos e renovações | ENABLER | Digital Twin | Fonte do twin (termos DI) | Código+CI; Demo hospedada | O contrato mostra as operações ligadas, as diferenças entre os registros, o uso no twin e as divergências de pagamento; vínculo e cadastro da operação partem dele | `finance-contracts.spec.js`, `finance-contract-os.spec.js`, `finance-contract-operations.spec.js` |
| Covenants | ENABLER | Digital Twin | Restrição e sensibilidade a EBITDA | Código+CI | Sensibilidade em cenários | `finance-covenants.spec.js` |
| Contrapartes (instituições) | ENABLER | Digital Twin | Fonte de exposição e concentração | Código+CI; Demo hospedada | Visão por contraparte no twin | `finance-crm.spec.js` |
| Tarifas observadas (Fee Intelligence) | ENABLER | Digital Twin | Custos observados com fonte | Código+CI | Evidência em investigações de custo | `finance-fees.spec.js` |
| Financial Spend | ENABLER | Digital Twin | Custos financeiros por tipo | Código+CI | Idem | `finance-spend.spec.js`, `scripts/test-finance-spend.mjs` |
| Opportunity Engine (sinais por regra) | ENABLER | Investigações | Origem de investigações | Código+CI | Página com o mesmo nome do menu, "Sinais da empresa" (fatia 9); sinal de covenant, vencimento, repricing, concentração e tarifa prepara a investigação do tema | `finance-opportunities.spec.js`, `scripts/test-finance-opportunities.mjs` |
| Document Intelligence (documentos e fatos) | ENABLER | Dados e governança | Fatos verificáveis para o twin | Código+CI | Fato confirmado que difere dos termos aparece no contrato, ao lado da exposição (`GET contract-operations`) | `finance-extractions.spec.js`, `finance-contract-operations.spec.js` |
| Primeiros passos econômicos | ENABLER | Central | Leva uma empresa nova até a primeira leitura com dado suficiente | Código+CI (fatia 7) | Passos comprovados pelo servidor (operação, termos em CDI, monitor, investigação); o painel por objetivo do Painel continua com os objetivos de contratação | `tests/unit/portfolio/economic-first-steps.test.mjs`, `finance-cfo-journey.spec.js` |
| Contratos das operações em CDI e IPCA, em conjunto | ENABLER | Digital Twin (Carteira e aba CDI) | Carteira importada vira cálculo do índice sem um formulário por contrato | Código+CI | O que a operação informa vem dela; percentual, convenção, feriados e aviso prévio são declarados pela pessoa e conferidos antes de gravar. Usa o registro e o vínculo de contrato que já existiam, com a mesma chave no reenvio | `tests/unit/portfolio/contract-batch.test.mjs`, `finance-contract-batch.spec.js` |
| Cronogramas de várias operações, em conjunto | ENABLER | Digital Twin (Carteira, Calendário e Visão do Twin) | Saldo importado vira parcelas no calendário e no plano de caixa sem abrir operação por operação | Código+CI | Reparte o último saldo pelas condições copiadas do contrato, com a conta do formulário de uma operação; operação sem saldo fica de fora e é dita. Versão esperada impede gravar por cima do cronograma de outra pessoa | `tests/unit/portfolio/schedule-batch.test.mjs`, `finance-schedule-batch.spec.js` |
| Saldos de várias operações, em conjunto | ENABLER | Digital Twin (Carteira, Qualidade dos dados) | O saldo do mês entra pelos extratos, por instituição, sem abrir operação por operação | Código+CI | Data e origem valem para todas; o que fica em branco não muda. Antes de gravar, cada valor é comparado com o último saldo, o limite e o cronograma, e a pessoa decide. O cronograma só confere, nunca preenche | `tests/unit/portfolio/balance-batch.test.mjs`, `finance-balance-batch.spec.js` |
| Pagamentos de várias operações, em conjunto | ENABLER | Digital Twin (Carteira, Qualidade dos dados, Custos financeiros) | As parcelas que venceram sem lançamento entram pelo extrato, em uma tela, e o pago contra o cronograma passa a valer | Código+CI | Nada vem marcado: vencer não é ser paga. O principal vem sugerido do cronograma; juros e datas são da pessoa. Cada lançamento continua dependendo da conferência de outra pessoa. Moedas não se somam | `tests/unit/portfolio/payment-batch.test.mjs`, `finance-payment-batch.spec.js` |
| Conferência de vários pagamentos | ENABLER | Digital Twin (Carteira, Qualidade dos dados, Custos financeiros) | Quem gere confere em uma tela o que outras pessoas lançaram, agrupado pelo extrato ou planilha de origem | Código+CI | Nada vem marcado, e a pessoa registra com o que comparou. Quem lançou não confere o próprio lançamento: o banco impede. Recusar continua na operação, com o motivo. A tela aponta diferença contra o cronograma, juros que faltam e valor repetido no dia, sem concluir a causa | `tests/unit/portfolio/payment-review.test.mjs`, `finance-payment-review.spec.js` |
| Importação de dívidas por planilha | ENABLER | Digital Twin (Carteira) | Primeira carteira e saldos do mês sem digitar operação por operação | Código+CI | CSV/XLSX com prévia por linha; grava pelas funções do registro manual e não altera operação existente. Contrato e instituição são a chave contra duplicidade. Lê o arquivo como sai do Excel, do banco ou do ERP (codificação antiga, título acima do cabeçalho, coluna vazia, outro separador, "CDI + 2,5% a.a." na mesma célula) e diz o que ajustou; traço e célula com fórmula são recusados na linha, nunca lidos como zero. Cronogramas e pagamentos usam o mesmo leitor (`lib/finance/sheet-reading.mjs`) | `tests/unit/portfolio/facility-import.test.mjs`, `sheet-reading.test.mjs`, `finance-facility-import.spec.js` |
| Financial Passport | ENABLER | Dados e governança | Perfil e cobertura de dados | Código+CI; Demo hospedada | Cobertura no onboarding (fatia 7) | `finance-passport.spec.js`, `scripts/test-finance-passport.mjs` |
| Aprovações | GOVERNANCE | Missões | Autorizar | Código+CI; Demo hospedada (escrita) | Distinguir aprovação de missão e de contratação na fila | `demo-journeys.spec.js`, `scripts/test-approval-next-action.mjs` |
| Tarefas | EXECUTION | Missões | Executar etapa interna | Código+CI; Demo hospedada (escrita) | Mostrar missão de origem | `demo-entry-journeys.spec.js` |
| Painel da equipe | SECONDARY | Central | Fila operacional | Código+CI; Demo hospedada | Missão que espera a decisão de quem lê entra em "Precisa de você", com filtro próprio (fatia 9); dívida que termina sem substituta ou venceu e segue ativa, pagamentos por registrar ou conferir e missões paradas entram na mesma lista, numa leitura só (`attention`), para quem pode agir; resumo e etapas ainda contam solicitações de contratação | `demo-baseline.spec.js` |
| Solicitações, propostas, comparação, decisão | EXECUTION | Operações financeiras | Desdobramento de necessidade identificada (ex.: refinanciamento) | Código+CI; Demo hospedada (escrita) | Origem a partir de missão/investigação (já existe `negotiation-origin`) | `finance-procurement.spec.js`, `finance-external-proposals.spec.js` |
| Implantação pós-award | EXECUTION | Operações financeiras | Executar decisão tomada | Código+CI; Demo hospedada (escrita) | — | `finance-implementations.spec.js`, `scripts/test-finance-implementation.mjs` |
| Qualificação e performance de instituições | SECONDARY | Operações financeiras | Apoio a contratação | Código+CI | — | `finance-qualifications.spec.js`, `scripts/test-provider-qualification.mjs` |
| Value Realization | SECONDARY | Operações financeiras | Verificação de benefício (realizado ≠ estimado) | Código+CI | Ligar à verificação de missões | `finance-value.spec.js`, `scripts/test-finance-value.mjs` |
| Portal da instituição | EXECUTION | Portal próprio | Resposta da contraparte | Código+CI; Demo hospedada (escrita e isolamento) | — | `finance-provider-draft.spec.js`, `demo-entry-journeys.spec.js` |
| Configurações, equipe, políticas, auditoria, RLS | GOVERNANCE | Dados e governança | Limites de autorização do ciclo | Código+CI | — | `tests/database/` |
| Site público e entrada da Demo | GOVERNANCE | Site público / Demo | Primeiro contato; explica o ciclo e os limites | Código+CI (fatia 2) | Página inicial, Plataforma, imagem social, personas e roteiro da Demo já falam do ciclo econômico; o roteiro da Demo hospedada é o da entrada por persona (`financial-demo-entry.js`) | `finance-procurement.spec.js`, `demo-persona-entry.spec.js`, `scripts/check-financial-surface.mjs` |
| Visita guiada estática de procurement | LEGACY | Sandbox legado `/demo` | Mostra a jornada complementar | Só no build demonstrativo independente; a Demo hospedada e Production não a publicam (404 em 21/12/2026) | Não reescrever no sandbox legado (regra de não acrescentar a `/demo`); aposentar ou substituir pelo roteiro por persona é decisão do proprietário | `scripts/test-public-tour.mjs`, `public-tour.spec.js` |

## 5. Jornadas canônicas

1. **O que acontece com a dívida quando o CDI muda?** Gerente de tesouraria:
   contexto → exposição ao CDI → investigação → impacto no serviço da dívida →
   cenários → evidências → missão → aprovação humana.
2. **Quais são nossos compromissos dos próximos 12 meses?** Analista: estrutura da
   dívida → exposições → principal a vencer → serviço projetado nos limites da
   cobertura → concentrações → lacunas.
3. **Por que existe uma divergência financeira?** Analista ou gerente: divergência
   sintética de pagamento → metodologia → registros de origem → investigação →
   missão → acompanhamento.
4. **Complementar — renegociação:** procurement como desdobramento de uma
   necessidade econômica, nunca como finalidade principal.

## 6. Critérios de prioridade

P0 convergência (IA, Central, identidade, roteiro da Demo) e continuidade
(Central ↔ Investigações ↔ Cenários ↔ Missões, verificação). P1 compreensão e
ativação (twin, cobertura, onboarding, evidências, experiência sem IA) e evolução
da autonomia. Não expandir adquirência, CRM, portal, negociação ou novas
categorias financeiras sem ligação direta a uma jornada econômica prioritária.

## 7. Critérios de aceite da iniciativa

Identidade, usabilidade, honestidade econômica, governança e Demo, conforme a
missão B+ Product Convergence e §46.7. Metas de compreensão (1 min) e de primeiro
resultado (5 min) são hipóteses: só viram claim com sessões observadas.

## 8. Fatias e estado

| Fatia | Entrega | Estado |
| --- | --- | --- |
| 1 | Este registro, seis áreas, páginas Investigações e Missões | Integrada (PR 557) |
| 2 | Identidade pública, personas e roteiro da Demo econômico | Integrada (PR 558) |
| 3 | Central como Economic Command Center e continuidade de links | Integrada (PR 558) |
| 4 | Experiência do Digital Twin | Integrada (PR 558) |
| 5 | Workspace de cenários | Integrada (PR 558) |
| 6 | Demo canônica econômica (seed e narrativa) | Pendente |
| 7 | Onboarding econômico e validação de produto | Primeiros passos integrados (PR 558); validação com pessoas pendente |
| 8 | Correções da validação da Demo hospedada (21/12/2026) | Integrada (PR 559) e promovida à Demo em 21/12/2026 |
| 9 | Painel da equipe com decisões de missão, Sinais da empresa e Twin → Missões | Integrada (PR 560) |
| 10 | Contrato de reavaliação de missões e replay histórico do CDI em Cenários | Integrada (PR 561) |
| 11 | Jornada completa: replay → investigação → missão → aviso → reavaliação | Em PR |

### Validação da Demo hospedada (fatia 8)

A jornada completa no domínio da Demo (persona, Central, Twin, Cenários, Investigações, Missões) chamou os motores
reais em cada tela. Problemas encontrados e tratados na fatia 8:

- A janela de 21 dias úteis atravessou o feriado de 20/11 sem declaração e a leitura de impacto parou com
  "linha de base indisponível" sem dizer o motivo; a tela ainda dizia "nenhuma exposição elegível". Agora a resposta
  nomeia o dia útil sem CDI (`baseline_gap`) e as operações que esperam a linha de base (`awaiting_baseline`), fora da
  leitura (o hash das etapas não muda). A pessoa declara o feriado com um botão e o servidor recalcula; o calendário
  bancário nacional (`lib/finance/brazil-bank-holidays.mjs`) só entra por ação dela. A Central passa o calendário
  declarado também para a janela do CDI.
- O roteiro guiado não passava pela Visão do Twin; ganhou o passo "Onde a dívida está exposta ao CDI".
- Mês em formato técnico nos fatos da Central e choque com zeros técnicos ("1.0000 p.p.") saíram da tela.
- A origem da missão mostrava o identificador técnico da metodologia e chamava o objetivo "Serviço da dívida" de
  "Compromissos futuros"; agora usa o nome legível e o mesmo vocabulário da página de Investigações.

### Auditoria como visitante sem contexto (fatia 9)

Percorrendo a Demo hospedada a partir da Central, as cinco áreas econômicas já levam umas às outras com a entidade e o
registro (Central → Twin, Cenários, investigação e missão; Cenários e Missões → investigação de origem). Lacunas
tratadas na fatia 9:

- O Painel da equipe só listava pendências de contratação, tarifas e relacionamentos. Agora a fila de decisões de
  missões (`economic-missions?queue=decisions`) entra em "Precisa de você" para quem pode decidir, pela mesma regra
  de segregação da tela de Missões (`missionActions`); quem propôs ou só acompanha não recebe o item. Se a fila não
  carregar, o Painel avisa em vez de dizer que nada espera decisão.
- O menu chamava a página de "Sinais da empresa" e a página se chamava "Oportunidades".
- A Visão do Twin levava a Cenários e Investigações, mas não às missões da entidade.

Continuam de contratação: o resumo e as etapas do Painel, e os avisos de Notificações. Avisos econômicos dependem de
migration (os avisos nascem de gatilhos SQL), por isso pedem aprovação específica do proprietário.


### Reavaliação de missões concluídas (contrato `mission-reevaluation-v1`)

`lib/finance/economic-mission-reevaluation.mjs` decide quando uma missão concluída deve ser relida, nunca o que ela
produziu. Usa os limites de `mission-outcome-v2` (PR 534) e a comparação de divergências de
`payment-divergence-followup-v1` (PR 553) sem redefini-los.

- Âncora: aprovação (serviço da dívida, a mesma de `comparisonWindows`) ou conclusão da revisão (divergência).
- Marcos: 30, 60, 90 e 180 dias. O primeiro é o mínimo da comparação e o último, o máximo.
- Serviço da dívida: a leitura é refeita a cada abertura e nada é gravado; a agenda diz o marco atingido e o
  próximo. Como não há observação que encerre um marco, ele não fica "devido": durante 14 dias a missão volta à fila
  como "Já dá para comparar" (Missões, Central e agente) e depois o aviso some. Ele diz o que a missão compara em cada
  indicador e que a diferença não prova efeito.
- Divergência: um marco vencido sem observação registrada desde a data dele fica "devido", com chave de
  idempotência estável (missão, contrato e marco).
- Evidência nova: pagamento, estorno, conferência ou cronograma das mesmas competências, gravado depois da leitura de
  origem (ou da última observação), torna a reavaliação devida sem esperar o marco. `lib/finance/divergence-evidence.mjs`
  decide o que conta. Pagamento feito depois do corte e registro de outra competência não contam. A fila e o detalhe da
  missão leem esses registros; se a leitura falhar ou vier truncada, a fila diz que não pôde verificar.
- A releitura do acompanhamento usa o corte e a janela da investigação, com os registros que existem hoje: a correção
  lançada depois do corte aparece, e o estorno segue o pagamento que desfaz. Pagamento feito depois do corte é contado à
  parte, nunca comparado. A etapa original da investigação continua lendo só o que se sabia no corte.
  A releitura usa a versão da comparação com que a etapa foi gravada; versões diferentes não se comparam.
- Observação gravada antes desta regra só considerava registros feitos até o corte. Ela não é reescrita: o histórico
  diz isso ao lado dela, e a comparação com a seguinte mostra a troca de alcance.
- O contrato não grava, não agenda job, não muda estado, não carrega valor econômico e não muda a atribuição
  ("benefício não comprovado"). Observações anteriores nunca são reescritas; a nova é acrescentada por uma pessoa.
- A resposta do detalhe da missão traz `reevaluation`. A tela mostra a linha "Agenda de reavaliação" e, quando há
  reavaliação devida, ela abre o andamento da missão com o caminho para a releitura.

### Replay histórico do CDI (`historical-cdi-replay-v1`)

Cenários ganhou o cartão "Replay de um ciclo histórico do CDI". Ele mostra o ciclo do Arandu com um evento que
aconteceu, sem fabricar captura nem ligar o monitor.

- Episódios (`lib/finance/economic-replay.mjs`): só datas escolhidas, alta de 2021 e 2022, queda de 2023 e 2024,
  alta de 2024 e 2025. As taxas vêm da série oficial SGS 12 a cada consulta (`GET economic-twin/di-replay`), com a
  mesma regra da linha de base: 21 datas publicadas compostas e anualizadas a 252. Série incompleta ou defasada
  devolve erro e nenhum número.
- O replay não grava: não cria captura de mercado, evento do monitor, investigação nem missão.
- A tela separa quatro camadas: evento observado (histórico), cenário declarado (o choque somado ao CDI de hoje,
  na dívida de hoje), resultado simulado (o mesmo motor `di-impact`) e resultado realizado ("Nenhum").
- Aplicar só preenche o choque e calcula. O resultado leva o aviso de simulação a partir do episódio; outro choque
  digitado retira o aviso. Propor missão continua sendo o botão humano de sempre, que leva à decisão em Missões e à
  agenda de reavaliação.

### Jornada completa a partir do replay (fatia 11)

O roteiro do cenário em Cenários liga as áreas sem objeto novo nem segunda base:

1. **Replay → investigação.** Quando o choque calculado é o do episódio, o roteiro diz isso, e "Registrar como
   investigação" grava o título "Replay do <episódio>: CDI X p.p. em <entidade>". Sem replay, o título continua
   "Cenário: …". A etapa gravada é a mesma `calculate_cdi_impact`, refeita pelo servidor.
2. **Investigação → missão.** A proposta nasce da etapa atestada, como sempre. A proveniência da missão mostra o
   título da investigação; assim, o episódio fica visível em Missões sem campo novo.
3. **Missão → aviso.** Com os avisos econômicos (PR 562, depois de aplicada a migration na Demo), quem decide recebe
   o aviso, e o link abre a missão na entidade dela.
4. **Missão concluída → reavaliação.** O estágio "Acompanhar execução e resultado" mostra a agenda do contrato
   `mission-reevaluation-v1` (a mesma frase da missão), só depois da conclusão.

As camadas continuam separadas: a variação é observada no passado; aplicá-la hoje é hipótese declarada; o cálculo é
simulado; o resultado realizado só existe pela metodologia de resultado da missão.

