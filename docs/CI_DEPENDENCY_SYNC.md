# Dependências com arquivos auxiliares sincronizados

Este documento trata das atualizações do Dependabot que quebram o CI porque mudam uma dependência sem mudar os arquivos que a referenciam. Dois casos reais, ambos em 07/12/2026:

| PR | Atualização | Causa raiz | Falha |
|---|---|---|---|
| #414 | `@playwright/test` 1.65.1 → 1.65.2 | `ci-browser.yml` e `ci-full.yml` mantinham a imagem `v1.65.1-noble@sha256:…`; a guarda de versão exige igualdade com o lockfile | `check-governance` reprovou |
| #415 | `actions/setup-node` 7.1.0 → 7.2.0 (SHA `8fccf151…`) | o SHA não constava em `.github/approved-actions.json`, única fonte das Actions aprovadas | `check-supply-chain` reprovou em 13 workflows |

Nos dois casos o candidato era inválido por uma incompatibilidade estática, mas a falha só aparecia depois de jobs caros (ver [Medições](#medições)).

## 1. Inventário: o que precisa mudar junto

| Dependência | Arquivos auxiliares | Quem detecta | Como corrigir |
|---|---|---|---|
| `@playwright/test` (`package.json`, `package-lock.json`) | `.github/workflows/ci-browser.yml` (tag, digest e `PLAYWRIGHT_IMAGE_VERSION`), `.github/workflows/ci-full.yml` (job `presentation`, mesmos campos), `docs/CI_PLAYWRIGHT_IMAGE.md` (tag citada) | `scripts/sync-playwright-image.mjs --check`, chamado por `check-governance` e pelo gate `classify` | `npm run sync:playwright-image` (automático, lê o digest no MCR) |
| `@playwright/test` no teste de preparação | `scripts/test-ci-browser-preparation.mjs` | não é mais sincronizado à mão: a versão vem do lockfile | nenhuma |
| SHAs de GitHub Actions (`uses:`) | `.github/approved-actions.json` e todos os workflows (SHA único por Action, comentário com a versão) | `check-supply-chain` e o gate `classify` | procedimento manual da seção 4 (exige conferência de procedência) |
| `engines.node` | `.nvmrc` e `node-version` em todos os workflows | `check-supply-chain` (já existia) | alinhar a versão principal |
| versão do `package.json` | `package-lock.json` (raiz e pacote) | `check-governance` (já existia) | `npm install` |

Fora do inventário: `postgres:16` (serviço de banco) e a imagem `ubuntu-24.04` não têm um arquivo auxiliar com a mesma versão, então não há o que sincronizar.

## 2. Por que o Dependabot não resolve sozinho

A configuração atual (`.github/dependabot.yml`) cobre apenas os ecossistemas `npm` e `github-actions`. Nenhum deles atualiza `container.image` de workflow. Por isso a atualização do lockfile chega sem a tag e o digest da imagem.

Avaliamos as alternativas de automação sem conceder permissão administrativa:

| Opção | Resultado |
|---|---|
| Workflow disparado por PR do Dependabot que faz push na branch | **Descartada.** PRs do Dependabot recebem token somente leitura e sem secrets; `pull_request_target` é proibido por `check-supply-chain`. |
| Bot ou workflow agendado com `contents: write` que abre a PR de sincronização | Tecnicamente viável, mas cria uma identidade com escrita no repositório. Depende de decisão explícita do proprietário; **não implementada**. |
| Script versionado (`sync:playwright-image`) executado na branch da atualização, mais gate que reprova com o comando exato | **Implementada.** Sem token e sem permissão admin; o resultado é um diff comum, revisado em PR. |
| Tag única em `ops/*.json`, lida em runtime pelo job de preparação | Reduz quatro locais para um, mas exige passar a imagem entre jobs. **Adiada** até haver medição que justifique. |

## 3. Gate barato antes dos jobs caros

`scripts/ci/dependency-preflight.mjs` roda no job `classify` de `.github/workflows/ci.yml`, antes da classificação. Ele só lê arquivos (sem `npm ci`, navegador ou banco) e executa, nesta ordem:

1. `check-supply-chain.mjs`: allowlist de Actions, SHA único por Action, runtime Node.
2. `check-governance.mjs`: arquivos obrigatórios, imagem Playwright, workflows, docs.
3. `sync-playwright-image.mjs --check`: imagem × lockfile.

Ele executa as três verificações mesmo quando a primeira falha e reprova com a lista completa. Como `fast`, `backend`, `full` e `integration` dependem de `classify`, nenhum deles começa para um candidato inelegível. Os quatro agregadores (`database`, `deploy-boundaries`, `validate`, `presentation`) rodam com `if: always()` e chamam `scripts/ci/check-result.mjs`, que reprova se `classify` não terminar em `success`. O fail-closed continua valendo sem alteração nos agregadores; `test-dependency-sync.mjs` prova isso.

O gate não substitui as verificações completas: o `check:all` continua executando as mesmas checagens no caminho de validação. A duplicação é intencional e custa menos de 1 s.

## 4. Procedimento: atualizar uma Action (administrativo)

A allowlist exige procedência conferida. Não há atalho: o proprietário decide, e o Trust exige a atestação dele.

1. **Conferir o SHA na tag oficial.** `git ls-remote https://github.com/<owner>/<repo> 'refs/tags/<versão>*'`. Para tag anotada, use a linha com `^{}`: o SHA é o do commit. Confirme que é o SHA que vai para a allowlist.
2. **Revisar a mudança.** Release notes e diff entre a versão anterior e a nova: novas permissões, novos endpoints, dependências, mudanças em código que roda no runner.
3. **Editar `.github/approved-actions.json`.** Adicionar `"<SHA>": "v<versão exata>"` sem remover o SHA anterior até o merge, para rollback.
4. **Trocar o `uses:` em todos os workflows** para o mesmo SHA, com o comentário `# v<versão exata>`. Um único SHA por Action é exigido.
5. **Rodar** `node scripts/check-supply-chain.mjs` e `node scripts/test-supply-chain-actions.mjs`.
6. **Abrir a PR.** Ela toca `.github/` e `scripts/`, que são caminhos de confiança do Trust. O proprietário aplica `trust/infra-approved` depois do último push (ver `docs/TRUST_ARCHITECTURE.md`).

Estado da atualização `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` (`v7.2.0`): **passos 1 e 2 não foram executados a partir da sessão que preparou esta correção.** O acesso a `github.com` do repositório upstream foi recusado pelo proxy (HTTP 403), e esta sessão só tem acesso ao repositório do projeto. A entrada está na allowlist, mas a procedência precisa ser confirmada pelo proprietário antes da atestação.

## 5. Procedimento: atualizar o Playwright

Prepare a atualização em uma branch da `main`. O Dependabot ignora atualizações programadas de versão de `@playwright/test`; a regra por tipo semver preserva os alertas e atualizações de segurança. Se uma atualização de segurança chegar sem a imagem correspondente, sincronize na branch ou prepare uma PR substituta sobre a `main` quando o GitHub impedir edição da branch original.

```bash
npm install --save-dev @playwright/test@<versão>
npm run sync:playwright-image
npm run ci:preflight
npm run check:quick
npm run check:all
```

Use a versão de destino no primeiro comando. A sincronização consulta o digest oficial no MCR (`mcr.microsoft.com`). Aguarde a publicação da tag oficial caso ela ainda esteja indisponível. Inclua o lockfile, os workflows e a nota da imagem na mesma PR. Os caminhos críticos exigem aprovação explícita do proprietário conforme `docs/MERGE_FLOW.md`.

## 6. Medições

Dados dos runs reais de 07/12/2026 (horários UTC, da API de Actions) e medições locais.

**Candidatos inválidos (antes desta correção):**

| Run | PR | Criado | `validate-source` (reprovou) | `database` | `demo-integration` | Veredito final | Tempo de runner gasto nos jobs que não deviam começar |
|---|---|---|---|---|---|---|---|
| 47939041426 | #414 | 22:54:52 | 37 s (22:55:15 → 22:55:52) | 7 min 14 s | 15 min 27 s | 23:11:00 (16 min 08 s) | 22 min 41 s |
| 47939190852 | #415 | 22:55:44 | 36 s (22:56:07 → 22:56:43) | 8 min 28 s | 14 min 40 s | 23:11:08 (15 min 24 s) | 23 min 08 s |

A incompatibilidade estava decidida em ~37 s. Porém `database` e `demo-integration` não dependiam de `validate-source`, e os agregadores esperavam por eles. Os browsers já eram pulados; o custo estava em banco e Demo integrada.

**Candidatos válidos e inválidos depois desta correção:**

| Caso | Efeito esperado | Medição |
|---|---|---|
| Candidato válido | +1 passo no `classify`. Os jobs caros não mudam de duração | preflight local: 0,31 s (`check-supply-chain` + `check-governance` + sincronização). Duração de `classify` no run válido de referência: 18 s |
| Candidato inválido (Action fora da allowlist ou imagem divergente) | `classify` reprova; `fast`, `backend`, `full` e `integration` ficam `skipped`; agregadores reprovam fechados | estimativa a partir de 18 s do `classify` + 0,3 s do gate. **Ainda não medida em run real do GitHub**; confirmar no primeiro run desta PR com candidato inválido |
| Economia de runner por candidato inválido | não gasta `database` nem `demo-integration` | 22 a 23 min por run inválido (dados acima) |

**Cadeia `check:all`.** Antes, a expansão recursiva de `check:all:serial` tinha 147 invocações e 146 comandos únicos: `test-email-outbox.mjs` rodava duas vezes (no encadeamento direto e dentro de `check:platform`). A repetição direta foi retirada; `check:platform` mantém a cobertura. O teste de regressão novo entra no `check:governance` (+1), então a cadeia fica com 147 comandos únicos e nenhuma repetição. O runner paralelo já deduplicava, então o efeito no tempo é nulo: a mudança é de higiene e auditável. Medição local após a mudança: `check:all` 147/147 aprovados em 22,97 s (4 jobs em paralelo; `check:all` inteiro em 23,1 s de relógio).

Não encontramos mais de uma execução de `check:all` no mesmo run. Em `ci.yml`, `fast` (classes A/B/C) e `full` (classe D, que roda `ci-full.yml` com `validate-source`) são mutuamente exclusivos. A única sobreposição deliberada é a leitura dos mesmos arquivos de governança pelo gate do `classify` e pelo `check:all`.

## 7. Regressões

`scripts/test-dependency-sync.mjs` (no `check:governance`) cobre:

- o estado da PR #414 em fixture (lockfile 1.65.2, workflows em 1.65.1) reprova com arquivo, versões e comando de correção, e a mensagem antiga não volta;
- `--apply` sincroniza, é idempotente e recusa digest ou versão inválidos;
- o estado da PR #415 em fixture (SHA fora da allowlist) reprova com arquivo, linha e procedimento, e passa após a entrada revisada;
- o repositório real está sincronizado, com `check-supply-chain`, `check-governance` e o gate passando;
- o gate está no `classify` antes de `policy`, sem `continue-on-error`, e `fast`, `backend`, `full` e `integration` dependem de `classify`;
- os agregadores são `if: always()` e chamam `check-result.mjs`, que reprova para `failure` e `skipped` em `classify`;
- a cadeia `check:all:serial` não repete comandos e mantém `test-email-outbox` uma vez.

## 8. Ações administrativas pendentes

1. **Proprietário:** conferir a procedência do SHA `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` como `v7.2.0` (seção 4, passos 1 e 2).
2. **Proprietário:** aplicar `trust/infra-approved` no último SHA da nova PR, depois de revisar o diff de `.github/` e `scripts/`.
3. **Proprietário:** depois do merge da PR de correção, fechar #414 e #415 como substituídas. Elas estão em conflito com a nova versão e não devem ser reaplicadas.
