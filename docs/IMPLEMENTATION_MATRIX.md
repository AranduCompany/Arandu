# Implementation Matrix

Estado de cada capability do Arandu na escala M0–M6. É a fonte para dizer o que existe, em que nível e com qual evidência. Backlog e ordem de entrega ficam no Linear (P-ARA-1); evidência de uma PR fica na PR. Até 11/12/2026 este arquivo também guardava um diário datado de rodadas e PRs; esse histórico está no Git (`git show 282f838:docs/IMPLEMENTATION_MATRIX.md`).

## Como ler

| Estado | Entra quando | Não implica |
| --- | --- | --- |
| NOT_STARTED | só existe a definição normativa | — |
| M0 · DESIGNED | problema, persona, boundaries e fonte de verdade definidos | código |
| M1 · CODE_COMPLETE | código, migration com rollback quando houver SQL, testes locais (incluindo negativos) e doc técnica | CI verde, deploy |
| M2 · CI_VALIDATED | `database`, `deploy-boundaries`, `validate` e `presentation` verdes no HEAD exato que contém a capability | ambiente hospedado |
| M3 · HOSTED_VALIDATED | migration e configuração aplicadas no ambiente alvo; schema e deploy batem com o release; doctor, canário e probes passam | uso por pessoas |
| M4 · RELEASE_VALIDATED | jornada real ponta a ponta, recovery exercitado, runbook e observabilidade, `release:candidate:check` GO | produção |
| M5 · PRODUCTION_READY | Production dedicada, backup e restore provados, suporte e resposta a incidente definidos | cliente |
| M6 · CUSTOMER_VALIDATED | uso real por cliente no problema alvo, valor medido | fim da evolução |

Regras: um estado superior exige os anteriores; blocker externo não eleva estado; regressão rebaixa. A coluna Escopo mede completude (`implemented`, `partial`, `missing`, `blocked`), não maturidade. Para elevar um estado, edite a linha e cite a evidência (run dos quatro checks, doctor hospedado, jornada). Nível de evidência: E0 documento, E1 teste local, E2 CI no HEAD, E3 probe hospedado, E4 jornada com recovery, E5 produção, E6 cliente.

## Estado agregado (último registro)

| Frente | Estado | Evidência |
| --- | --- | --- |
| Código e CI | M2 nas capabilities registradas abaixo | quatro checks obrigatórios na main |
| Demo canônica hospedada | M3 não comprovado | banco da Demo atribuído em `lib/deployment-topology.mjs`; sem doctor, canário e jornada hospedados registrados |
| Release | M4 não atingido | `ops/release-evidence.json` |
| Production | M5 bloqueado | sem banco de Production atribuído; ações do proprietário em `docs/FINANCIAL_OWNER_ACTIONS.md` |
| Cliente | M6 não comprovado | nenhum cliente em operação |

## Capabilities registradas até 08/10/2026

`BL-799` = commit `296b0357383e09a49348307b2921b3cf496c589b`, quatro checks verdes (run `37677370704`).

| ID | Capability | Escopo | Maturidade | Evidência | Bloqueio externo | Próximo gate |
| --- | --- | --- | --- | --- | --- | --- |
| P0.1-01 | Demo/Production por configuração; Pilot transitório | partial | M2 | E2 · CI (`deploy-boundaries`) · BL-799 (08/10) | conversão dos dois bancos com recovery; build oficial e settings | M3: banco isolado + doctor/canário |
| P0.1-02 | Manifesto de migrations, clean/upgrade/reapply/rollback | implemented | M2 | E2 · CI (`database`) · BL-799 (08/10) | — | manter por migration |
| P0.1-03 | Migrations aplicadas no banco hospedado | partial | M2 (ferramenta) · hospedado sem M3 | E2 · CI; em 09/11 o Supabase da Demo recebeu 51 migrations (`docs/CANONICAL_DEMO_CUTOVER_2026-11-09.md`) | backup/restore externo sem prova; doctor hospedado | M3: doctor, canário e jornada no release |
| P0.1-04 | Ruleset da main | implemented | M2 | ruleset `main-required-gates` com os quatro checks obrigatórios, sem strict (11/12); `pilot` congelada | — | manter |
| ST0-ID | Identidade aprovada dos bancos Demo/Production | implemented | M1 | E1: tests finance-env/doctor/consolidation · local, sem escrita hospedada · PR desta rodada (08/10) | atribuições ativas vazias; recovery e cutover pendentes | quatro gates no HEAD; depois conversão comprovada e ativação por PR |
| P0.1-05 | Restore drill local + procedimento hospedado | partial | M2 (mecanismo) | E1/E2 · local + CI (preflight) · BL-799 (08/10) | Docker/PG17 e conexão administrativa segura (DNS failure na rodada histórica) | M4: drill hospedado PASS |
| P0.1-06 | Doctor, canary, env check | implemented | M2 (ferramentas) | E2 · CI · BL-799 (08/10) | credencial operacional, schema atrasado e conversão | M3: doctor/canário no marker final e SHA correto |
| P0.1-07 | Severidade, runbook, postmortem | partial | M1 | E0 · documento (08/10) | responsáveis nomeados | M4: exercício de resposta |
| P0.2-01..08 | Multi-entity (grupo, escopo, RLS, guardas, consolidado, moeda, trilha, UI) | implemented | M2 | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P0.2-09 | Aprovação cruzada / tesouraria por policy | partial | M2 | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P0.3-01 | Passport com proveniência por campo | implemented | M2 | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P0.3-02 | Passport por entidade legal | partial | M2 | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P0.3-03 | Financial Graph consultável | partial | M2 | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P0.4-01..05 | Contract & Renewal Center v2 | implemented | M2 | E2 · CI · BL-799 (08/10) | rollout; provedor de e-mail | M3 |
| P0.5-01..06 | Provider / Bank Relationship | implemented | M2 | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P0.6-01..04 | Debt / Facilities / Limits / Guarantees | implemented | M2 | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P0.7-01 | Aprovação sequencial com snapshot e SoD | implemented | M2 | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P0.7-02..03 | Policy engine v2, prazos, escalonamento, exceção | partial | M2 | E2 · CI · BL-799 (08/10) | rollout; agendador em minutos | M3 |
| P0.8-01..02 | API v1 e webhooks | partial | M2 | E2 · CI · BL-799 (08/10) | rollout; chave de cifragem por ambiente; agendador | M3 |
| P0.8-03 | Docs/versioning/deprecation da API | implemented | M2 | E2 · CI (paridade OpenAPI) · BL-799 (08/10) | — | manter |
| P0.9-01 | MFA do operador da plataforma | implemented | M2 | E2 · CI · BL-799 (08/10) | cadastro de MFA do `finance_ops` (O3) | M3 |
| P0.9-02..03 | SSO SAML/OIDC fail-closed | partial | M2 | E2 · CI (IdP de teste) · BL-799 (08/10) | SSO no Supabase, IdP real, DNS, segredos | M3: login real com IdP |
| P0.10-01 | Backup preflight / restore drill | partial | M2 (mecanismo) | E1/E2 · local + CI · BL-799 (08/10) | conexão administrativa do Pilot | M4 |
| P0.10-02 | Incident/DR/RPO-RTO honestos | partial | M1 | E0 · documento (08/10) | responsáveis; ensaio DR hospedado | M4 |
| P0.10-03 | Health, request IDs, job runs, outbox | implemented | M2 | E2 · CI · BL-799 (08/10) | — | M3 |
| P0.11-01 | Classificação, minimização, SoR | implemented | M2 | E2 · CI · BL-799 (08/10) | — | M3 |
| P0.11-02 | Retenção, hold, export, offboarding | partial | M2 | E2 · CI · BL-799 (08/10) | jurídico (exclusão física); decisão de produto (offboarding de provedor) | M3 |
| P0.11-03 | Subprocessadores / readiness jurídica | blocked | M0 | E0 · documento (08/10) | parecer jurídico | decisão jurídica |
| LEG-01..02 | Runtime e artefatos de arte fora do tree | implemented | M2 | E2 · CI (`check:legacy-art`, superfície) · BL-799 (08/10) | deploy de produção antigo ainda serve API legada | M3 após deploy |
| LEG-03 | Objetos de banco/storage da arte | partial | M2 (migration) | E2 · CI · BL-799 (08/10) | backup/restore + export + decisão do owner | M3 |
| P1.1 | Savings & Value Realization Ledger | implemented | M2 | E2 · CI · BL-799 (primeira: `189bc9d`) (08/10) | rollout hospedado | M3 |
| P1.2 | Bank Fee Intelligence | implemented | M2 | E2 · CI · BL-799 (primeira: `e889aff`) (08/10) | rollout hospedado | M3 |
| P1.3 | Opportunity Engine determinístico | implemented | M2 | E2 · CI · BL-799 (primeira: `70df5d3`) (08/10) | rollout; cadência do cron | M3 |
| P1.4 | Proposal & Document Intelligence | partial (foundation completa) | M2 | E2 · CI (DB, domínio, UI com fixtures) · BL-799 (08/10) | OCR/modelo externo (contrato de dados); Stage 0 hospedado | M3: rollout isolado + doctor/canário/jornada real |
| PQ-01 | Provider Qualification & Due Diligence (v3 §11) | partial (core completo; vencimento integrado na cron) | M2 core; M1 integração cron | E2 core; E1 jobs · CI core; local cron · BL-799 core; PR de integração cron pendente (08/10) | Stage 0; schema antigo não contém RPC | M2 cron: quatro gates; M3: rollout isolado + doctor/canário/jornada real |
| PA-01 | Post-Award Implementation & Transition | partial (core implementado) | M2 | E2 · CI (DB, domínio, UI com fixtures) · BL-799 (08/10) | Stage 0 | M3: rollout isolado + doctor/canário/jornada real |
| CO-01 | Covenant & Obligation Monitor | partial (core implementado) | M2 | E2 · CI (DB, domínio, UI com fixtures) · BL-799 (08/10) | Stage 0 | M3: rollout isolado + doctor/canário/jornada real |
| P1.5 | SCIM / JIT / access reviews | missing | NOT_STARTED | — | — | — |
| P1.6 | Executive Portfolio | partial | M2 (fatia executiva) | E2 · CI · BL-799 (08/10) | rollout hospedado | M3 |
| P1.7 / SI-01 | Financial Spend Intelligence | partial (reconciled evidence slice) | M2 | E2 · CI (DB, domínio, UI com fixtures) · BL-799 (08/10) | Stage 0; allocation/wallet/Opportunity/tasks depth | M3: rollout isolado + doctor/canário/jornada real |
| PP-01 | Provider Performance | partial (core implementado) | M2 | E2 · CI (DB, domínio, UI com fixtures) · BL-799 (08/10) | Stage 0 | M3: rollout isolado + doctor/canário/jornada real |
| P1.10 | Enterprise Search | partial | M2 (escopo limitado) | E2 · CI · BL-799 (08/10) | — | — |
| P1.11–P1.12 | Enterprise Intake, Scenario Builder | missing | NOT_STARTED | — | — | — |
| P2.1–P2.4, P2.6, P2.8 | Product Packs e integrações | missing | NOT_STARTED | — | gate §43.1 / Stage 4 | — |
| P2.5 | Acquiring Intelligence (v1 existente) | partial | M2 (v1) | E2 · CI · BL-799 (08/10) | — | — |
| P2.7 | Open Finance | blocked | NOT_STARTED | — | consentimento/parceiro | — |
| P3.1–P3.3 | Network, benchmarks | missing/blocked | NOT_STARTED | — | maturidade buyer-side; jurídico | não iniciar |
| AI-01 | Assistente factual | missing | NOT_STARTED | — | provedor de modelo; revisão de dados | — |

## Capabilities posteriores a 08/10/2026

Maturidade como registrada na entrega. Código na main não eleva o estado sozinho: para M2, cite o run dos quatro checks.

| ID | Capability | Escopo | Maturidade registrada | Evidência / documento | Próximo gate |
| --- | --- | --- | --- | --- | --- |
| D33-03..05 | Design Constitution, identidade e menu de cinco áreas | implemented | M2 | CI da #159 (run `38138747566`); `docs/ARANDU_DESIGN_CONSTITUTION.md`, `lib/finance/navigation.mjs` | validação com usuários (D33-16) |
| D33-06, D33-13 | Início sem vazamento técnico; site com capturas reais | implemented | M2 | #159/#160 | M3 |
| D33-09, D33-14 | Intake por objetivo e primeiro valor sem RFQ | partial | M2 | #160, #164; `lib/finance/intents.mjs`, `lib/finance/first-value.mjs` | métricas de ativação sem PII |
| D33-10 | Comparação contextual | partial | M2 | #163 (run `38155196792`) | M3 |
| D33-11 | Relacionamento por instituição | partial | M2 | lotes 2–3 de 11/10 | M3 |
| D33-12 | Portal do provedor de baixo atrito | partial | M1 | `docs/FINANCIAL_INSTITUTIONAL_DECLINE_V2.md`, `docs/FINANCIAL_NEGOTIATION_CONTINUITY_V2.md` | M2 com run citado |
| D33-16 | Validação com usuários reais | blocked | NOT_STARTED | ação do proprietário (recrutamento) | sessões registradas |
| DEMO-01 | Demo canônica: seed, isolamento de visitantes, visita pública | implemented | M2 (código) · M3 não comprovado | `scripts/demo/seed.mjs`, `docs/PUBLIC_TOUR.md`, `docs/CANONICAL_HOSTED_DEMO_RELEASE.md` | doctor e jornada hospedados |
| V8-01 | Contract 360, carteira contratual paginada, Portfolio com drilldown | implemented | M1 | `docs/FINANCIAL_BACKEND_V8_INTEROPERABILITY.md`, `docs/CONTRACT_PORTFOLIO_SCALE.md` | M2 com run citado |
| V91-01 | RFQs e oportunidades paginadas no servidor | implemented | M1 | `lib/api/domains/finance-institutional-pages.mjs` | M2 com run citado |
| PI-CRM | CRM financeiro (backend e workspace) | partial | M1 | `docs/FINANCIAL_CRM_V1.md`, `docs/FINANCIAL_CRM_WORKSPACE_UI.md` | M2; validação canônica |
| PI-COP | Copilot com ferramentas tipadas | partial | M1 · chamada a modelo externo NOT_RUN | `lib/finance/copilot.mjs`, `docs/PLATFORM_INTELLIGENCE_BACKEND_CONTRACTS_2026_11.md` | provedor de modelo autorizado |
| PI-REG | Registry de produtos (fiança, spot, forward, NDF, swap) | implemented | M1 | `docs/FINANCIAL_PRODUCT_REGISTRY_V1.md` | M2 com run citado |
| PI-ING | Importação de tarifas CSV/XLSX e adapter Business Central | partial | M1 · ERP real NOT_RUN | `docs/PLATFORM_INGESTION_BACKEND_CONTRACTS_2026_11.md` | credencial ERP autorizada |
| LAB-01 | Cenários do Financial Lab persistidos e versionados | implemented | M1 · na main | #425, #428 (ARA-21) | M2 com run citado |
| ECO-01 | Economic Digital Twin: projeção DI e impacto no serviço da dívida | partial | M2 · CI_VALIDATED | E2 · run `48697604541` (`database`, `deploy-boundaries`, `validate`, `presentation` verdes) em `32972a2`; #447 (ARA-44), #452 (ARA-24), #453 (ARA-27); `docs/ECONOMIC_TWIN_DI_ADR.md`, `docs/ECONOMIC_DI_SERVICE_IMPACT.md`, `docs/ECONOMIC_INTEGRATED_READING.md` | ciclo completo do §46 |
| ECO-02 | Tela Impacto econômico da dívida (v0): cenários de CDI, totais, cobertura e premissas declaradas | partial | M2 · CI_VALIDATED (PR #458, squash `4e1c15e1`, run 48704521461 no head `ae03e80a`: database, deploy-boundaries, validate, presentation verdes) | `finance/src/views/economic-impact.js`, `lib/finance/economic-impact-copy.mjs`, `tests/e2e/finance-economic-impact.spec.js`, `tests/unit/procurement/economic-impact-copy.test.mjs`; `docs/ECONOMIC_INTEGRATED_READING.md` (seção Tela) | M2 com run citado; Demo com roteiro (Onda 2) |
| ECO-03 | Monitoramento contínuo de CDI por entidade e eventos materiais | partial | M2 · CI_VALIDATED | #461, run `49155557801` (quatro gates e Demo integration) | Replay sintético e validação hospedada |
| ECO-04 | Missão econômica persistente e proposta automática a partir de evento material | partial | M2 · CI_VALIDATED | #460, run `49145399681`; #462, run `49169235281` (quatro gates e Demo integration). CI do push de #460 falhou em `49153919114`; CI da main em `56c50d56` passou em `49288915068`. | Replay autenticado, rollout e verificação hospedada |
