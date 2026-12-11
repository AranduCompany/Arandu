# Instruções para agentes

Vale para Claude Code, Codex e qualquer agente. `AGENTS.md` aponta para cá.

## Princípios (11/12/2026)

1. **Native First.** Use o que GitHub, Linear, Vercel e Supabase já fazem. Não crie controlador, fila, bot ou processo próprio quando existir recurso nativo.
2. **Minimum Governance.** Só existe regra que protege algo crítico. Não crie gate, checklist, leitura obrigatória ou documento de evidência novo.
3. **Autonomy by Default.** O agente decide e executa o que pode ser desfeito: branch, código, testes, docs, PR pronta, auto-merge de PR ordinária, atualização de issue no Linear.
4. **Human by Exception.** Só a lista abaixo espera o proprietário.
5. **Operational First.** Documente o que opera hoje. Histórico fica no Git, não em `docs/`.

## Só com aprovação explícita do proprietário

- Production (Vercel `arandu`, Supabase de Production), dados de cliente, segredos e credenciais.
- Migration aplicada em ambiente hospedado, reset/seed/cutover da Demo hospedada, mudança de alias.
- PR que toca superfície crítica de `.github/CODEOWNERS`.
- Ruleset, permissões do repositório, integrações pagas.
- Mudança de boundary de produto (`docs/FINANCIAL_PRODUCT_BOUNDARIES.md`) ou da direção §46.
- Envio de comunicação externa em nome da empresa.

## Fluxo de trabalho

- Issue no Linear (`ARA-NN` no título da PR ou no nome da branch). Branch curta a partir da ponta da `main`, a única branch longa. `pilot` está congelada.
- Antes do push: `npm run ci:preflight` (mostra a classe de risco) e `npm run check:quick`; para mudança maior, `npm run check:all`. Registre na PR o que não rodou.
- **Fluxo de merge (`docs/MERGE_FLOW.md`).** Os quatro checks obrigatórios (`database`, `deploy-boundaries`, `validate`, `presentation`) são a única barreira automática. PR ordinária: abra pronta, ligue o auto-merge nativo (squash) e siga; não espere update de branch nem revisão. PR que toca superfície crítica de `.github/CODEOWNERS`: sem auto-merge; peça aprovação explícita do proprietário e só então integre. `trust.yml` é report-only. Não fabrique atestação, review ou assinatura. Não recrie controladores próprios de fila, sync ou merge.
- Confirme integração com `git merge-base --is-ancestor <sha> origin/main`, não pelo rótulo "merged".
- Não faça push vazio, não feche/reabra PR para disparar CI, não desative checks nem use `|| true`.
- Mudança só de Markdown é classe A no CI (rápida). Evidência de uma PR fica na PR, não em arquivo novo em `docs/`.

## Direção de produto

Arandu Autonomous Economic Intelligence & Operations, com Economic Digital Twin no núcleo (guideline `docs/ARANDU_PRODUCT_ENGINEERING_GUIDELINES.md` §46 e `docs/ARANDU_AUTONOMOUS_ECONOMIC_INTELLIGENCE.md`). Financial Procurement é competência existente. Backlog e ordem de entrega: Linear, projeto P-ARA-1. Leia a guideline quando a tarefa mexer em direção, boundaries ou maturidade, não a cada PR.

Invariantes de produto:
- Decisão material é humana. Sem ranking default de instituição, "melhor proposta", savings sem metodologia, dado financeiro inventado ou ação material tomada por IA.
- Cálculo material é determinístico e rastreável; ausência de dado nunca vira zero.
- B2B. Não é banco, ERP, TMS, terminal ou marketplace. O marketplace de arte foi aposentado (`npm run check:legacy-art`).
- Maturidade M0–M6 são estados distintos (código, CI, hospedado, release, produção, cliente). Não eleve sem evidência. Nada planejado é anunciado como disponível.
- Financial Graph é conceito: sem graph DB, GraphQL ou vector DB sem necessidade medida.

## Regras técnicas que os checks cobram

- Ambientes: Demo e Production publicam a mesma `main`. Diferença de comportamento só via `lib/runtime-mode.mjs` e `lib/deployment-topology.mjs`; não espalhe `if (demo)`. Nunca compartilhe banco, Auth, Storage ou segredos entre eles.
- Demo canônica: `ARANDU_ENV=demo` + `scripts/demo/seed.mjs`. Capability nova entra no seed. Não acrescente nada ao sandbox legado `/demo` (`finance/demo/`).
- Tabela nova: registre em `lib/finance/data-governance.mjs`.
- Migration nova: SQL aditivo em `docs/`, rollback em `docs/rollback/`, registro em `docs/supabase-migrations.json`, `scripts/check-migrations.mjs` e `scripts/test-database.sh`, teste em `tests/database/`.
- Interface: `docs/ARANDU_DESIGN_CONSTITUTION.md` (tokens, menu de cinco áreas em `lib/finance/navigation.mjs`, nada de UUID/enum/ISO na tela). `npm run check:design` falha fora dos tokens. Mudança visual relevante traz antes/depois (`npm run design:capture`). Ferramentas externas de design são consultivas (`docs/FRONTEND_AGENT_TOOLKIT.md`).
- Tamanho de bundle é informativo; só build inválido reprova.
- Teste unitário novo em `tests/unit/<domínio>/` entra sozinho no `check:quick`.

## Onde está cada coisa

`docs/OPERATIONS_INDEX.md` lista os documentos vigentes. Código e testes são a fonte de verdade técnica; Linear é a de trabalho.
