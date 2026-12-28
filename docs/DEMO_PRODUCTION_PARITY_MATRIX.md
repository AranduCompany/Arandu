# Matriz de paridade Demo × Oficial

> Gerado por `node scripts/check-demo-parity.mjs --write` a partir de `lib/finance/parity-manifest.mjs`. Não edite à mão: `npm run check:demo-parity` falha se este arquivo divergir.

A Demo canônica (`ARANDU_ENV=demo`) é o mesmo build da `main` ligado a um Supabase DEMO dedicado: as rotas abaixo são as mesmas nos dois ambientes. O estado **local** é calculado (rota canônica + recurso real da API + check de sanidade do seed). Ele **não** prova publicação: o eixo hospedado é separado.

**Estado hospedado da Demo canônica:** `ASSIGNED_PENDING_EVIDENCE` — atribuição ativa registrada; falta evidência hospedada (deploy, seed, doctor, canary).

**Denominador:** 47 capacidades. Verificadas localmente: 31. Parciais: 16. Limitadas pelo ambiente: 0. Não representadas: 0. Bloqueadas: 0.

| ID | Capacidade | Rotas (Oficial = Demo) | Recursos da API | Cobertura do dataset | Estado local | Lacuna / limitação |
| --- | --- | --- | --- | --- | --- | --- |
| PLT-ENV | Ambiente identificado (selo e marcador do banco) | — | `organizations` | “Aplicação em ARANDU_ENV=demo”; “Banco marcado como demonstração” | `PARITY_VERIFIED` | — |
| PLT-ORG | Organização, membros e papéis | `/finance/settings.html`<br>`/finance/invite.html` | `organizations`, `members`, `approval-policy` | “Organização Vitta Foods visível para a tesouraria” | `PARITY_VERIFIED` | — |
| PLT-PERSONA | Entrada por persona (sessão real do Supabase DEMO) | — | `auth/demo-personas`, `auth/demo-login` | Sem dado próprio: autentica contas sintéticas criadas pelo seed; coberto por scripts/test-demo-personas.mjs | `PARITY_VERIFIED` | — |
| WRK-DASH | Início: pendências, prazos e atividade | `/finance/index.html`<br>`/finance/dashboard.html` | `overview`, `dashboard` | “Aprovação pendente na etapa da CFO”; “Contrato de crédito em janela de renovação” | `PARITY_VERIFIED` | — |
| WRK-TASKS | Tarefas | `/finance/tasks.html` | `tasks` | “Tarefas abertas” | `PARITY_VERIFIED` | — |
| WRK-APPROVALS | Aprovações sequenciais | `/finance/approvals.html` | `approvals`, `approvals/request` | “Aprovação pendente na etapa da CFO”; “Aprovações concluídas” | `PARITY_VERIFIED` | — |
| WRK-NOTIFY | Notificações | `/finance/notifications.html` | `notifications` | “CFO com aprovação pendente nos avisos”; “Tesouraria com avisos não lidos” | `PARITY_VERIFIED` | — |
| SRC-RFQS | Solicitações (lista e estados) | `/finance/rfqs.html` | `rfqs` | “RFQ ” | `PARITY_VERIFIED` | — |
| SRC-NEW | Nova solicitação por objetivo, com perfil financeiro | `/finance/new-rfq.html` | `rfqs`, `rfq-passport` | “RFQ de crédito com fotografia do Passport” | `PARITY_VERIFIED` | — |
| SRC-RFQ | Detalhe da solicitação: convites, propostas, comentários | `/finance/rfq.html` | `rfqs`, `invites/send`, `comments` | “RFQ ”; “Comentários na negociação de crédito” | `PARITY_VERIFIED` | — |
| SRC-COMPARE | Comparação financeira com pesos do comprador | `/finance/rfq.html` | `comparison` | “Comparação ponderada da adquirência”; “Comparação de crédito com CET ausente, premissas distintas e estimativa recusada” | `PARITY_VERIFIED` | — |
| SRC-DECISION | Decisão registrada com justificativa | `/finance/rfq.html` | `decisions` | “Decisões com justificativa” | `PARITY_VERIFIED` | — |
| SRC-PROPOSALS | Propostas recebidas e versões | `/finance/proposals.html` | `proposals` | “RFQ ”; “Portal do provedor (Lumina Pay) com histórico” | `PARITY_VERIFIED` | — |
| SRC-EXTRACT | Documentos e fatos extraídos com proveniência | `/finance/extractions.html` | `extractions/start`, `extractions/review` | “Documento lido com fatos e proveniência” | `PARITY_VERIFIED` | — |
| SRC-IMPL | Implantação dos contratos | `/finance/implementations.html` | `implementations/open`, `implementations/milestone` | “Implantação pós-award em andamento com bloqueio” | `PARITY_VERIFIED` | — |
| PRT-CONTRACTS | Contratos e renovações | `/finance/contracts.html` | `contracts`, `contract-terms`, `contract-fact-suggestions`, `contract-operations` | “Contrato de adquirência vigente”; “Contrato de crédito em janela de renovação”; “Marco de renovação D-90 registrado pelo cron” | `PARITY_VERIFIED` | — |
| PRT-DEBT | Dívida, limites, garantias e saldos | `/finance/portfolio.html` | `facilities`, `facility-balances`, `facility-imports`, `facility-payments`, `payment-imports`, `portfolio`, `schedule-imports` | “Portfolio com limite, uso e saldo documentados” | `PARITY_VERIFIED` | — |
| PRT-COVENANTS | Covenants e obrigações | `/finance/covenants.html` | `covenants/open` | “Covenants: conforme, aguardando dados e waiver” | `PARITY_VERIFIED` | — |
| PRT-ECO-TWIN | Visão do Digital Twin: estrutura da dívida, vencimentos, covenants, custos pagos, cobertura e exposição ao CDI por grupo e entidade | `/finance/twin.html` | `economic-twin` | — | `PARITY_PARTIAL` | A tela lê os registros criados pelo seed (economic-twin/structure e di-exposures); nenhuma sessão na Demo hospedada observou esta tela |
| PRT-ECO-CALENDAR | Calendário financeiro: principal, vencimentos, covenants, contratos, garantias e prazos da equipe por mês | `/finance/calendar.html` | `economic-twin` | — | `PARITY_PARTIAL` | A tela lê os registros criados pelo seed (economic-twin/calendar); nenhuma sessão na Demo hospedada observou esta tela |
| PRT-DATA-QUALITY | Qualidade dos dados: o que falta por operação, o efeito e o formulário que resolve | `/finance/data-quality.html` | `data-quality` | — | `PARITY_PARTIAL` | A tela lê os registros criados pelo seed (data-quality); nenhuma sessão na Demo hospedada observou esta tela |
| PRT-RECORD-AGREEMENT | Documento, contrato e cadastro lado a lado: o que não concorda, quanto a diferença de juros representa e onde conferir | `/finance/data-quality.html`<br>`/finance/economic-center.html`<br>`/finance/contracts.html` | `record-agreement` | “Documento lido com fatos e proveniência” | `PARITY_PARTIAL` | O seed já traz a diferença de spread entre a cédula lida e o cadastro da linha vigente; nenhuma sessão na Demo hospedada observou esta tela |
| PRT-BALANCE-RECONCILIATION | Saldos e pagamentos: do saldo anterior ao novo, contra o principal lançado e o cronograma, com o período e o mês em que a conta não fecha | `/finance/data-quality.html`<br>`/finance/economic-center.html`<br>`/finance/portfolio.html` | `balance-reconciliation` | — | `PARITY_PARTIAL` | O seed já traz a operação de equipamentos em que o saldo acompanha o cronograma e não os lançamentos; nenhuma sessão na Demo hospedada observou esta tela |
| PRT-ECO-REPORT | Relatório executivo configurável, da entidade ou do grupo, sem modelo de IA | `/finance/executive-report.html` | `economic-report` | — | `PARITY_PARTIAL` | A tela lê os registros criados pelo seed; nenhuma sessão na Demo hospedada observou esta tela |
| PRT-ECO-MONITOR | Eventos materiais do CDI por entidade | `/finance/economic-impact.html` | `economic-twin` | — | `PARITY_PARTIAL` | O seed verifica a política pausada. O replay material sintético requer duas capturas e exposição elegível. |
| PRT-ECO-EVENTS | Acontecimentos econômicos (IPCA, dólar, Meta Selic e CDI) ligados às operações registradas, com o efeito estimado e a investigação | `/finance/economic-center.html` | `economic-twin`, `economic-investigations` | — | `PARITY_PARTIAL` | As operações em dólar, IPCA e CDI vêm do seed; as leituras vêm das capturas diárias do Banco Central feitas pelo cron, não do seed. Nenhuma sessão na Demo hospedada observou esta tela |
| PRT-ECO-CHANGES | O que mudou no Digital Twin entre dois momentos: saldos, condições, cronogramas, covenants, pagamentos e referências de mercado | `/finance/twin.html` | `economic-twin` | — | `PARITY_PARTIAL` | O seed registra saldo no início e na data de corte, então a comparação por data tem o que mostrar; a partir da última análise, só depois de novas capturas ou registros. Nenhuma sessão na Demo hospedada observou esta tela |
| PRT-ECO-TRANSMISSION | Transmissão do impacto: do acontecimento econômico à exposição, contrato, operação, parcelas, risco, alternativas e decisão, por entidade | `/finance/twin.html` | `economic-twin`, `economic-investigations` | — | `PARITY_PARTIAL` | As operações, contratos e cronogramas vêm do seed; o acontecimento vem das capturas diárias do Banco Central. Os covenants financeiros do seed estão num contrato do grupo, então a leitura por entidade não mostra covenant ligado. Nenhuma sessão na Demo hospedada observou esta tela |
| PRT-ECO-EXPECTATIONS | Expectativas de mercado (Focus): resultado contra o esperado, o que se espera para dólar, IPCA e Selic, efeito nas parcelas como hipótese e cenário preenchido | `/finance/twin.html`<br>`/finance/economic-center.html`<br>`/finance/economic-impact.html` | `economic-twin` | — | `PARITY_PARTIAL` | As operações em dólar e IPCA vêm do seed; a pesquisa é lida na hora na API do Banco Central, então depende de a rede do ambiente alcançar olinda.bcb.gov.br. Nenhuma sessão na Demo hospedada observou esta tela |
| PRT-ECO-IMPACT | Impacto econômico da dívida: cenários de CDI, IPCA, câmbio, EBITDA, liquidez e condições de crédito com premissas declaradas | `/finance/economic-impact.html` | `economic-twin`, `economic-scenarios` | — | `PARITY_PARTIAL` | Dataset de impacto (facilities em CDI com termos, série SGS capturada e premissas) entra no seed da Demo canônica (Onda 2) |
| PRT-ECO-MISSION | Missão econômica supervisionada, de um cenário de CDI, de mudança do dólar, do IPCA ou do CDI ou de divergência de pagamento: proposta, aprovação, tarefa interna verificada e hipótese conferida com a leitura publicada depois | `/finance/economic-impact.html`<br>`/finance/missions.html` | `economic-missions` | — | `PARITY_PARTIAL` | Depende do dataset de impacto da Demo canônica (Onda 2); a migration fin_economic_missions também não está aplicada na Demo hospedada. As missões do seed nascem na data de corte: estimado e observado só compara depois de uma captura nova do Banco Central |
| PRT-ECO-MISSION-ENGINE | Missões propostas automaticamente a partir de eventos materiais do CDI, para decisão humana | `/finance/economic-impact.html` | `economic-missions` | — | `PARITY_PARTIAL` | Depende do replay material sintético do monitor de DI (PRT-ECO-MONITOR) e das migrations de missões, que não estão aplicadas na Demo hospedada |
| PRT-ECO-INVESTIGATIONS | Investigações econômicas persistentes: etapas executadas pelo servidor, premissas versionadas, retomada, reprodução e exportação | `/finance/economic-center.html`<br>`/finance/investigations.html` | `economic-investigations` | “Investigações salvas coerentes com a carteira (custos consolidada, compromissos em aberto)” | `PARITY_PARTIAL` | A Demo canônica semeia duas investigações salvas (ARA-53), validadas no seed real da Demo local da CI (baseline e quatro sementes, 49 checagens cada) e em banco local descartável; sem evidência de que a migration esteja aplicada na Demo hospedada, e nada foi validado no ambiente hospedado |
| PRT-ECO-AGENT | Central econômica: agente de IA com ferramentas determinísticas, fontes e missões preparadas para revisão humana | `/finance/economic-center.html` | `economic-agent` | — | `PARITY_PARTIAL` | Depende de modelo habilitado só para dados sintéticos na Demo (decisão do proprietário) e do dataset de impacto da Demo canônica |
| PRT-FEES | Tarifas bancárias contratadas × observadas | `/finance/fees.html` | `fees/schedules`, `fees/observe`, `fees/verify` | “Fee Intelligence com observação e referência contratada” | `PARITY_VERIFIED` | — |
| PRT-SPEND | Custos pagos, cronograma e gasto por tipo | `/finance/spend.html` | `spend` | “Spend por moeda/tipo, com e sem reconciliação”; “Spend preserva USD estimado sem conversão” | `PARITY_VERIFIED` | — |
| PRT-VALUE | Valor e savings com metodologia | `/finance/value.html` | `value` | “Valor de procurement com metodologia e registro sem cálculo” | `PARITY_VERIFIED` | — |
| PRT-OPPS | Oportunidades por regra da empresa | `/finance/opportunities.html` | `opportunities/rules`, `signals` | “Oportunidades detectadas pelas regras da empresa” | `PARITY_VERIFIED` | — |
| REL-INSTITUTIONS | Instituições e relacionamento contextual (#161, #164) | `/finance/providers.html` | `providers`, `provider-relationship` | “Relacionamento do Atlas com contrato, facility e saldo”; “Instituição sem contrato com histórico de convites” | `PARITY_VERIFIED` | — |
| REL-QUALIFY | Qualificação de instituições | `/finance/qualifications.html` | `qualifications/open`, `qualifications/requirement`, `qualifications/transition` | “Qualificação do Atlas aguardando decisão humana” | `PARITY_VERIFIED` | — |
| REL-PERF | Performance da instituição | `/finance/performance.html` | `performance/open`, `performance/dimension` | “Performance do provedor com período aberto” | `PARITY_VERIFIED` | — |
| GOV-PASSPORT | Perfil financeiro (Financial Passport) | `/finance/passport.html` | `profile`, `profile/confirm` | “Passport com cobertura e campo a revisar” | `PARITY_VERIFIED` | — |
| GOV-OPS | Console operacional | `/finance/ops.html` | `ops` | Mostra a saúde real de jobs e outbox do próprio ambiente; não há dado de negócio a semear | `PARITY_VERIFIED` | — |
| GOV-BOUNDS | Limites do produto | `/finance/boundaries.html` | — | Página estática e idêntica nos dois ambientes | `PARITY_VERIFIED` | — |
| PRV-HOME | Portal do provedor: início e oportunidades | `/provider/index.html`<br>`/provider/rfqs.html` | `assignments` | “Portal do provedor (Lumina Pay) com histórico”; “Provedor não vê concorrentes” | `PARITY_VERIFIED` | — |
| PRV-PROPOSAL | Rascunho, envio e versões da proposta | `/provider/proposal.html` | `proposal-draft` | “Portal do provedor (Lumina Pay) com histórico” | `PARITY_VERIFIED` | — |
| PRV-INVITE | Aceite de convite | `/provider/invite.html` | `invites/send`, `members/accept` | “Provedor não vê concorrentes” | `PARITY_VERIFIED` | — |

## Telas exclusivas do sandbox legado (`/demo`)

Não fazem parte da Demo canônica. Cada uma tem decisão registrada; saem junto com o sandbox, depois da Demo canônica hospedada e validada.

| View | Decisão |
| --- | --- |
| `workIntake` | Promovida ao produto: botão "Começar" do Início (lib/finance/intents.mjs, #160). A tela do sandbox é retirada com o sandbox. |
| `workPolicies` | Equivalente canônico: política de aprovação em Configurações (approval-policy). Retirar com o sandbox. |
| `workIntegrations` | Conectores simulados: não promover. O produto mostra integrações reais (finance-integrations) e estado honesto quando não há fornecedor. |
| `workUsage` | Telemetria local da sessão de demonstração: não é capacidade do produto. Retirar com o sandbox. |

## Itens abertos fora do gate local

- **OPS-CONCURRENCY** — Isolamento por visitante implementado e validado localmente (pool de workspaces montados pelo seed real, docs/demo/VISITOR_ISOLATION.md); falta reabastecimento automático do pool e validação hospedada.
- **OPS-PERSONA-RATE** — Resolvido localmente: cada workspace tem contas próprias, então limites por conta e por usuário deixam de ser compartilhados entre visitantes; a criação de workspace é limitada por origem.
- **OPS-HOSTED** — Supabase DEMO sem atribuição ativa aprovada (lib/deployment-topology.mjs): a Demo canônica não pode ser publicada até o cutover com recuperação comprovada.
- **OPS-SANDBOX** — arandu-demo ainda publica o sandbox legado (ARANDU_DEPLOYMENT_KIND=demo); retirar só depois da Demo canônica hospedada e validada.

## O que o gate verifica

`npm run check:demo-parity` (parte de `check:all`) falha quando: uma tela ou item de menu não pertence a nenhuma capacidade; uma capacidade aponta para view, recurso de API ou check do seed inexistente; falta cobertura de dataset sem lacuna declarada; a casca canônica carrega o sandbox ou o sandbox ganha acoplamento; o frontend ou o servidor ramificam pelo ambiente demo fora do selo e do login por persona; uma persona usa papel fora do modelo canônico (ou um papel fica sem persona); `vercel.json` desvia rota financeira para `/demo`; segredo ou leitura de `process.env` aparece no código do navegador; ou esta matriz diverge do manifesto.
