# Arandu — Instruções para Codex e agentes de código

> **Direção vigente (08/12/2026, v4.0):** Arandu Autonomous Economic Intelligence & Operations, com Economic Digital Twin no núcleo; Autonomous Business Platform (B+) é visão de longo prazo. Financial Procurement é uma competência existente, não a categoria final. Ciclo prioritário: evento → exposição → impacto → cenário → missão autorizada → verificação. A `docs/ARANDU_PRODUCT_ENGINEERING_GUIDELINES.md` §46 prevalece sobre orientações estratégicas anteriores; segurança, boundaries, M0–M6, gates, recovery e autorização de release permanecem íntegros. Leia `docs/ARANDU_AUTONOMOUS_ECONOMIC_INTELLIGENCE.md`. Nenhuma capacidade planejada é declarada disponível.

**Obrigação:** observar §46 para trabalho econômico; respeitar Linear ARA-24/27/42/43/44, reutilizar a base, manter validação proporcional; não criar gates adicionais nem simular capacidades.

**Prioridade operacional (02/12/2026):** o desenvolvimento de produto pode avançar em paralelo à Lean Engineering Foundation, sem declarar concluídas as pendências ARA-10 a ARA-16. Priorize bloqueios comprovados e evite dependências ou edição simultânea das mesmas superfícies. Use Linear como backlog e siga `docs/LEAN_ENGINEERING.md`; preserve segurança, gates e requisitos de release.

Antes de planejar ou modificar qualquer arquivo, leia:
1. `CLAUDE.md` (instruções comuns, inclusive política de branches e gates).
2. `docs/ARANDU_PRODUCT_ENGINEERING_GUIDELINES.md` (autoridade normativa atual).
3. `docs/IMPLEMENTATION_MATRIX.md` (evidências e maturidade reais).
4. `docs/FINANCIAL_PRODUCT_BOUNDARIES.md` (limites de produto e dados).
5. Para mudanças de interface: `docs/ARANDU_DESIGN_CONSTITUTION.md` e `docs/FRONTEND_AGENT_TOOLKIT.md`.

**Prioridade P0 — 19/10/2026, preservada na v3.6:** guideline §37 e docs/PUBLIC_DEMO_2026-10-29_PRIORITY.md. Entregar URL pública do arandu-demo fiel à interface atual e navegável sem conta/instalação, mesmo se for visita M2 honesta; em paralelo estação local canônica validada no computador de apresentação. Não confundir link público com M3 hospedado, não adicionar novas capacidades ao sandbox, manter cutover/recovery e gates. Claude Code prioriza UX e visita; Codex prioriza deploy, URL, smoke externo e infraestrutura; evitar arquivos concorrentes.

**Referência histórica do núcleo Finance v3.7 (§§39–44) — norma nova, sem sprint automática:** uma plataforma B2B e três ofertas por complexidade (**Arandu Essencial, Gestão, Enterprise**), com portal **Arandu Instituições** e Central de Relacionamentos Financeiros como composição do core. O comprador deve obter valor sem adesão bancária; o banco só deve ganhar trabalho se houver benefício próprio e acesso autorizado. Não construir três backends, comercializar tiers não validados, vender posição em ranking ou introduzir conectores por efeito de demo. Direção e QA em `docs/ARANDU_SEGMENTED_PRODUCT_OPERATING_MODEL_V37.md`; decisão/evidência em `docs/ARANDU_V37_EVIDENCE_AND_DECISION_GATES.md`. ICP Gestão, receita buyer-paid e três ofertas são hipóteses comerciais a pesquisar, sem deslocar P0 de 29/10.

**Sequência histórica Finance (v3.6 §38, subordinada ao §46):** após provar P0-A/P0-B, priorizar adoção bilateral (portal provider, primeiro valor, propostas externas com proveniência, pesquisa real), em paralelo à preparação independente da Demo M3 com recovery/cutover autorizados; em seguida piloto seguro, integrações baseadas em evidência e, somente depois, expansão. Ver `docs/FINANCIAL_COMPETITIVE_EXECUTION_PLAN_2026-10-20.md`; metas de latência/escala são hipóteses e não SLAs/claims. Não reclassificar M2/M3 ou adiar 29/10 por esse backlog.

O Arandu tem direção econômica B2B; Financial Procurement é competência existente, não a categoria final. Não é marketplace de arte, ERP genérico, banco ou sistema de execução financeira. Preserve autorizações, isolamento entre tenants, trilha de auditoria, provenance, decisões humanas e funcionamento Demo/Production. Não invente dados, claims, testes, capturas ou maturidade.

**Trabalho paralelo:** branch nova da `main` atual; ownership de arquivos/superfícies sem sobreposição; não modificar branches, worktrees, serviços de Demo ou artefatos de outro agente. Se um arquivo compartilhado estiver reservado, não editar: fornecer proposta para o integrador. Nunca fazer merge direto, alterar secrets/configuração hospedada ou desabilitar gates para obter verde.

**Frontend:** ferramentas externas de estética/design são orientação consultiva e **não** substituem a Design Constitution, os tokens, o Playwright existente ou os testes E2E. Antes/depois em Demo canônica se disponível. Execute validações locais proporcionais à alteração e registre limitações; o CI no HEAD exato continua obrigatório. Sem alegar PASS quando não rodou.

Este arquivo **não** autoriza instalar pacotes de terceiros sem revisar conteúdo, proveniência e efeitos da instalação. Consulte `docs/FRONTEND_AGENT_TOOLKIT.md` para a sequência e fronteiras de cada ferramenta.
**Economia de builds e PRs documentais:** para uma alteração exclusivamente documental, acumular, revisar e validar todas as edições e preferir um push consolidado por lote, permitindo correções e novos pushes quando necessários. `vercel.json` define `git.deploymentEnabled`: `main=true`, `docs/**=false`, `**=false` — só a `main` gera deployment automático; branches de trabalho não geram preview (ver `docs/VERCEL_PREVIEW_POLICY.md`, inclusive reversão e exceções autorizadas). Valide localmente conforme o escopo e publique a branch quando o lote estiver pronto. A Vercel pode continuar limitando builds globalmente; isto reduz builds desnecessários sem alterar a publicação da `main`.

**Validação local rápida:** siga o item "Validação local rápida (Velocity 10.1)" do `CLAUDE.md` (`ci:preflight`, `check:quick`, `check:all` paralelo, envelope de bundle).

**Confiança do CI:** veja o item "Confiança do CI (Foundation 01)" do `CLAUDE.md`. Agentes não fabricam atestação, review ou assinatura; o mecanismo de autorização exige uma decisão humana específica e verificável.

**Ciclo de integração:** o agente responsável deve retirar sua PR de draft quando o trabalho estiver efetivamente concluído e validado proporcionalmente; manter draft quando houver trabalho real pendente. Pendências independentes não bloqueiam trabalho que não dependa delas. Infraestrutura de automação só é declarada operacional com evidência de execução real, gates no SHA exato e proteção preservada.

**Native First (decisão de 10/12/2026):** seguir a seção Native First de `docs/LEAN_ENGINEERING.md`. ARA-49 / #444 é a trilha única da Merge Queue nativa; ARA-45/46 são ponte, não autoridade permanente. Não duplicar controladores ou repetir piloto básico já comprovado. Quatro gates, SHA exato, base efetiva atual, zero bypass e autorização humana crítica permanecem. Só automatizar entrada/merge ordinário após política autorizada e canário protegido do produto; pendência administrativa não impede trabalho independente. Não alterar Production ou ambientes hospedados.
