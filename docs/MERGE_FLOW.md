# Fluxo de merge (11/12/2026)

Decisão do proprietário: Native First, Minimum Governance, Autonomy by Default,
Human by Exception, Operational First.

## Como uma PR chega à `main`

1. A branch sai da ponta da `main` e a PR é aberta pronta para revisão.
2. **Alteração ordinária:** o agente liga o auto-merge nativo (squash). O
   GitHub integra sozinho quando `database`, `deploy-boundaries`, `validate` e
   `presentation` passam. Não há revisão obrigatória nem update manual de branch.
3. **Superfície crítica** (caminhos de `.github/CODEOWNERS`): sem auto-merge. O
   agente pede aprovação explícita do proprietário e só então integra.
4. O push na `main` roda o CI completo; se ele quebrar, a correção vem em PR
   nova e imediata (ou revert).

## Configuração nativa esperada

- Ruleset `main-required-gates` e proteção clássica da `main`: os quatro checks
  obrigatórios, **sem** "Require branches to be up to date" (strict). Exigir
  branch atualizada fazia cada merge reiniciar ~15 min de CI nas outras PRs.
- Auto-merge habilitado no repositório.
- Revisão por CODEOWNERS não é exigida pelo GitHub: todas as PRs saem da conta do
  proprietário, que não pode aprovar a própria PR. A exceção humana é aplicada
  pelo agente (regra no `CLAUDE.md`).

## Aposentado

Smart Branch Sync (ARA-45), PR Lifecycle/Conditional Auto-Merge (ARA-46) e a
preparação de merge queue com bloqueio Trust (ARA-49, PR #444). `trust.yml`
permanece como relatório (report-only), não como gate. Se a fila nativa do
GitHub vier a ser necessária, basta acrescentar `merge_group` ao `ci.yml` e
ativá-la no ruleset, sem controlador próprio.
