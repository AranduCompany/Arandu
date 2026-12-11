# Arquitetura de confiança do CI (Foundation 01 — Trust)

> Histórico da PR #383: a descrição de labels e ativação abaixo está desatualizada. O estado e os limites do piloto ARA-11 estão em [TRUST_PILOT_ARA11.md](TRUST_PILOT_ARA11.md). Não executar a ativação descrita abaixo.

Documento canônico. Código: `scripts/trust/policy.mjs`, `scripts/trust/verify.mjs`,
`.github/workflows/trust.yml`. Testes: `tests/unit/infrastructure/trust-policy.test.mjs`.

## 1. Problema

Num `pull_request` de branch do próprio repositório, o workflow que produz os
quatro checks obrigatórios (`database`, `deploy-boundaries`, `validate`,
`presentation`) vem **da própria PR**. O candidato pode editar `ci.yml`,
o classificador (`scripts/ci/risk-policy.mjs`) ou os verificadores, e o
`GITHUB_TOKEN` dele pode publicar status com qualquer nome. Checks verdes não
provam, sozinhos, que a validação exigida rodou.

## 2. Modelo de ameaças (resumo)

| Ataque do candidato | Antes | Depois (verificador ativo) |
|---|---|---|
| Classificador devolve A | aceito | classe vem da política da main; `under_validated` |
| Workflow omite/renomeia jobs | aceito | `job_missing` contra a lista confiável |
| Verificador aceita skip/cancelamento | aceito | só `success` conta |
| Receipt/execução de outro SHA ou PR | parcial | `stale_or_foreign_run`, `job_foreign_sha` |
| Execução falsa (outro workflow/evento) | aceito | exige `Arandu CI`, `ci.yml`, `pull_request` |
| Doc crítica disfarçada | já D | segue D pela política da main |
| Dependência sensível transitiva | já D/C | segue, pela política da main |
| Remoção de teste, `skip/only/fixme` novo | aceito | `attestation_required` |
| Mudança em CI/verificadores/fixture/lockfile | aceito | força D + `attestation_required` |
| Status forjado com o nome do check | aceito | check da GitHub App (identidade não forjável) |
| Cache de fixture envenenado | escopo por ref e hashes não autenticam o SQL | restore v2 desativado; seed oficial integral, sem cache de fixture no workflow |
| Código do candidato em contexto privilegiado | não havia | `workflow_run`/`workflow_dispatch` da main, sem checkout do head; `pull_request_target` proibido |

## 3. Arquitetura

1. **Política confiável**: `trust.yml` dispara em `workflow_run` (fim do `Arandu CI`)
   e em `workflow_dispatch`; ambos executam a definição **da branch padrão**.
   Faz checkout só da `main`, sem instalar dependências.
2. **Fatos, não declarações**: pela API, lê a PR (head, base, estado), a execução
   do CI no head exato (última tentativa), seus jobs, o diff real e o conteúdo dos
   arquivos alterados como **texto**. Arquivos não alterados vêm do checkout da
   main (o ruleset exige branch atualizada, então coincidem no merge).
3. **Decisão** (`evaluate`): classe confiável = política da main sobre o diff
   real; caminho de confiança força D. Reprova se a classe do candidato for menor,
   se algum job exigido pela classe executada não terminou em `success`, se a
   execução não for do head atual, se o diff não puder ser lido, ou se faltar
   atestação.
4. **Atestação**: label `trust/infra-approved` aplicada **depois** do último
   push, exigida para mudanças em `TRUST_PATHS`, remoção de teste ou novo
   `skip/only/fixme`. Reavaliar com *Actions → Arandu trust verify → Run
   workflow (pr)*.
5. **Publicação**: com a GitHub App configurada, check run `trust / verify`
   emitido pela App; sem ela, status `trust/verify (report-only)` — informativo,
   forjável, **não deve ser exigido**.

Custo medido (API real, PRs #374/#380/#382): 3,6–6,9 s de coleta e decisão, mais
~15–20 s de setup do runner, **depois** do CI (não está no caminho do CI;
acrescenta essa latência ao momento em que a PR fica mergeável).

## 4. Estado de ativação

| Item | Estado |
|---|---|
| Política, verificador, workflow e testes | implementados no repositório |
| Execução em PRs | começa quando `trust.yml` estiver na `main` |
| Identidade não forjável (GitHub App) | **pendente — ação administrativa** |
| Check exigido no ruleset | **pendente — ação administrativa** |

Sem os dois itens administrativos, a proteção **não está ativa**: o verificador
relata, mas um candidato ainda pode forjar status.

## 5. Ativação (ordem segura; nenhum intervalo sem proteção)

Os quatro checks atuais continuam exigidos durante todo o processo.

1. **GitHub App** (Settings → Developer settings → GitHub Apps → New, conta do
   proprietário; gratuita). Sem webhook. Permissões de repositório: Checks
   *write*; Actions, Contents, Pull requests, Metadata *read*. Instalar só em
   `lucasweber1202/Arandu`.
2. **Environment `trust`** (repo → Settings → Environments → New): *Deployment
   branches and tags* = *Selected* → só `main`. Secrets: `TRUST_APP_PRIVATE_KEY`
   (PEM da App); variable: `TRUST_APP_ID`. PRs não acessam (rodam em
   `refs/pull/*`).
3. **PR de infraestrutura** (atestada) acrescentando ao job `verify` de
   `trust.yml`: `environment: trust` e, no passo de verificação,
   `TRUST_APP_ID: ${{ vars.TRUST_APP_ID }}` e
   `TRUST_APP_PRIVATE_KEY: ${{ secrets.TRUST_APP_PRIVATE_KEY }}`. Só depois dos
   passos 1–2 (referenciar environment inexistente o cria sem proteção).
4. Confirmar numa PR comum que o check `trust / verify` aparece, emitido pela App.
5. **Ruleset `main-required-gates`** (repo → Settings → Rules → Rulesets):
   acrescentar o status check `trust / verify` com *source* = a App. Manter os
   quatro atuais.
6. **Actions** (repo → Settings → Actions → General): *Workflow permissions* =
   *Read repository contents*; desmarcar *Allow GitHub Actions to create and
   approve pull requests*.

**Rollback**: remover `trust / verify` do ruleset (os quatro checks seguem
exigidos); opcionalmente reverter o passo 3 por PR. Nenhum dado é afetado.

## 6. Riscos residuais

- **Identidade única**: proprietário, Claude e Codex agem pela mesma conta; a
  label de atestação pode ser aplicada por um agente. Ela registra a decisão
  (evento com autor e hora, posterior ao último push), mas não é uma revisão
  independente. Independência real exige uma segunda identidade (revisor humano
  ou App que só o proprietário aciona).
- PRs que não tocam `TRUST_PATHS` confiam no CI da main porque o código de CI é
  idêntico; módulos de produto continuam sendo julgados pela política de risco.
- Classe do candidato lida do log do job `classify`; só é confiável quando
  `scripts/ci/**` não mudou (caso contrário, atestação).
- Merge queue não usado; com ele, o verificador precisaria cobrir `merge_group`.

## 7. Manutenção

Mudou o nome de um job, um grupo de navegador ou a matriz de apresentação?
O teste de deriva falha até `EXPECTED_JOBS` (em `scripts/trust/policy.mjs`)
ser atualizado — numa PR atestada. Novos workflows não podem usar
`pull_request_target` e toda action externa precisa de SHA fixo (testado).

## 8. Procedimento de revisão por SHA (operacional)

Quando `trust/verify` reprova com `attestation_required:trust_path:<arquivo>`, o
bloqueio é de governança, não de código. Qualquer arquivo em `TRUST_PATHS`
(`tests/`, `scripts/`, `.github/`, `package*.json`, `vercel.json`, configs de
Playwright) e qualquer teste removido ou `skip/only/fixme` novo exigem decisão
explícita do proprietário.

1. Confirmar que os quatro gates e os jobs `full / …` do **SHA atual** da PR estão
   em `success` (`gh api repos/<owner>/<repo>/commits/<sha>/check-runs`).
2. Revisar o diff do arquivo de confiança no SHA atual, não em um SHA anterior.
3. Decidir: aprovar a PR nesse SHA (review `APPROVED` do proprietário) **ou**
   aplicar `trust/infra-approved` **depois** do último push. Qualquer novo push
   invalida a decisão e exige nova revisão.
4. Reavaliar: *Actions → Arandu trust verify → Run workflow (pr)*.

Não se deve reduzir `TRUST_PATHS`, remover o arquivo do diff para passar nem
tornar o status verde por flexibilização. Um teste novo em `tests/` é, por
política, caminho de confiança: a forma correta é atestá-lo, não movê-lo para
outro diretório confiável.

## Transição proposta após migração para AranduCompany

A versão candidata associa a chave ao ID estável do proprietário; o nome
da organização não identifica uma pessoa e GitHub não permite autoaprovação.
Reviews de identidade compartilhada não substituem a assinatura independente.
O mecanismo candidato de assinatura Ed25519 vincula repositório, PR, HEAD e SHA
 da política. Sua lista inicial de chaves é vazia. Uma chave pública só pode ser
introduzida por decisão humana específica independente da política candidata;
o signatário mantém a chave privada fora do alcance dos agentes. Até o bootstrap
ser aprovado e verificado, não há autorização por assinatura operacional. O antigo
procedimento conjunto (Smart Branch Sync/PR Lifecycle) foi aposentado; veja
`docs/MERGE_FLOW.md`. Não usar status
report-only como fonte independente de autorização.
