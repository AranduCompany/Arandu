# ARA-45 / ARA-46 — PR lifecycle recovery
Status: candidate code, not operational evidence. Includes proposed Trust changes; does not change #443, required gates, deployments or rulesets.

- A scheduled inventory uses the main policy only. Manual dispatch is always report-only, without App credentials.
- After authorized merge, review and exact-head CI, configure `ARANDU_BRANCH_SYNC_MODE=pilot` and protected environment variable `LIFECYCLE_PILOT` as JSON, for example `{ "update": [123], "retry": [124], "merge": [] }`. Each list independently authorizes at most 20 specific PR numbers; empty or missing lists perform no writes. The legacy controller is read-only. Both workflows share a non-canceling concurrency group. Unset mode reports only.
- The maintenance phase uses GitHub update-branch with expected_head_sha for internal, non-draft, unheld PRs, regardless of merge risk, since it grants no integration authority. It inventories CI for the entire head branch, including earlier SHAs, and fails closed when the inventory is incomplete. It waits for active CI, refuses conflicts, and processes at most one mutation per window. It preserves armed native auto-merge PRs. A stale canceled candidate is updated before any retry; a current canceled or GitHub startup_failure CI can be recovered at most once per run after ten minutes; ordinary failures are not retried.
- No automatic draft promotion, owner review, trust label, or conflict resolution. Agents must mark their own finished work ready after proportional local checks; intentional drafts remain drafts. A branch update may invalidate an approval; the owner must re-attest critical changes on the new head.
- Merge delegates to ARA-46 only if native auto-merge is disabled. It retains protected diff fingerprints, A/B only, strict ruleset checks, exact SHA, four gates, and additionally recomputes Trust from trusted main and current API evidence. Report-only is not a new required check and is not independent enforcement. Native auto-merge enabled is an explicit merge blocker, not a branch maintenance blocker.
- App must be installed exclusively for this repository with contents/pull_requests write, no bypass; environment must allow main only. Scheduled recovery needs actions:write on the workflow token. Verify GitHub produces a genuine pull_request CI on App update. No credentials in report.
- Canary: select internal non-draft stale PR, observe dry report, configure `pilot` with only the selected PR in `update`, observe exactly one accepted update and new SHA, confirm pull_request run and four gates, clear `update`, place the disposable PR in `retry`, simulate cancellation and observe one retry, prove no action on active/draft/fork/hold/conflict or wrong SHA. For merge canary, clear maintenance lists, disable native auto-merge after inventory and owner-approved plan for #443, verify strict ruleset and App identity, authorize the selected PR in `merge` and configure its A/B diff fingerprint, observe exact-head Trust/CI and merge. Never use a critical PR or hosted environments as a canary.
- Rollback: set mode to an unused value to return to report-only; revert code through normal gates if needed. Do not disable rulesets. A canceled retry or conflict remains visible in run summary.

## Transição proposta — pendente de revisão e autorização

O controlador candidato recalcula Trust usando a política da main e fatos da API,
sem confiar no nome de um status report-only. A autorização assinada candidata
vincula ID do repositório, PR, HEAD e SHA da política. A lista de chaves começa
vazia: nenhuma assinatura é aceita até uma transição independente e específica
aprovada pelo proprietário. A política candidata não pode autorizar seu próprio
bootstrap. Uma chave privada pertence exclusivamente ao proprietário, fora do
ambiente dos agentes; nunca colocá-la em secrets acessíveis a workflows ou chats.
A opção de política ordinária proposta permanece desativada em código; só uma mudança separadamente autorizada da política confiável pode ativá-la após validação. Até então o fingerprint continua obrigatório.

### Procedimento administrativo único (não ativar antes dos gates e revisão)

1. No GitHub confira a PR #448 e seu SHA exato, os quatro gates da integração
   15368 e o ruleset 25102965: PR, base estrita e zero bypass. Revise a mudança
   crítica e decida explicitamente sobre o bootstrap por canal independente.
2. Gere e mantenha uma chave Ed25519 privada fora da infraestrutura dos agentes.
   Faça revisar a chave pública e o identificador estável do responsável em uma
   mudança da política confiável. Não aceite uma aprovação produzida pela própria
   versão candidata como evidência de bootstrap; registre a decisão humana.
3. Instale uma GitHub App dedicada somente no repositório, com Contents e Pull
   requests write, sem bypass. Crie o environment `smart-branch-sync` restrito
   exclusivamente à main; configure `SYNC_APP_ID`, `SYNC_APP_INSTALLATION_ID`,
   `SYNC_CI_INTEGRATION_ID=15368` e o secret `SYNC_APP_PRIVATE_KEY` por meio do
   GitHub, sem compartilhar valores. Confira as permissões efetivas e a restrição
   do environment; não sobrescreva configurações existentes sem compará-las.
4. Mantenha `ARANDU_BRANCH_SYNC_MODE` fora de `lifecycle` durante a revisão.
   Inventarie auto-merges armados e comunique a transição. Só desligue o nativo
   quando existir autoridade substituta revisada e um plano para as PRs armadas;
   nunca deixe duas autoridades capazes de integrar alterações críticas.
5. Após merge autorizado da infraestrutura e validação da política ordinária,
   execute canários internos descartáveis: atualização de branch e CI do novo SHA;
   cancelamento e uma única recuperação; integração condicionada de PR ordinária.
   Registre SHA, run, tentativa, gates, identidade e resultado. Demonstre que
   draft, conflito, mudança crítica sem autorização, CI ativo e SHA alterado não
   produzem merge. Habilite `pilot` com listas vazias antes dos canários e preencha apenas a operação e PR autorizadas para cada etapa; não é necessário validar canários antes de habilitar esse piloto restrito. Após cada etapa limpe a lista. Repetir verificações não deve
   criar Apps, secrets ou mutações duplicadas. Em anomalia volte a report-only.

O formato de assinatura proposto é Ed25519 puro sobre UTF-8, com quebras de linha
LF e uma quebra final: `arandu-critical-v1`, ID decimal `1262323860`, número da
PR, SHA completo do HEAD e SHA completo da política confiável, nessa ordem, uma
linha por campo. O proprietário publica somente a assinatura codificada em
base64url sem padding como comentário `<!-- arandu-critical-v1 KEY_ID SIGNATURE -->`.
O verificador ignora o autor do comentário: a autenticidade vem da chave privada
mantida pelo proprietário. Mudanças no HEAD ou na política invalidam a assinatura.
Esta descrição não constitui autorização nem instala chave alguma.
