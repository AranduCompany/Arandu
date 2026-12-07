# Demo: release coordenado e retorno (procedimento)

Complementa `docs/ops/DEMO_REMOTE_RELEASE.md` (política, fluxo e testes). Este
documento define **a ordem operacional**, o que é automático, o que é ato
administrativo do owner, critérios objetivos de parada e os parâmetros de
autorização. Escopo: a Demo canônica (`offgpyysgdhfemjlchod`) e o domínio
público de demonstração. Nada aqui altera Production, staging ou Pilot.

**Estado deste documento:** procedimento de desenho. Nenhum passo hospedado foi
executado: não houve apply, promoção, recuperação hospedada nem ensaio remoto
nesta entrega. Os números de tempo abaixo são **não medidos**.

## 1. Pré-condições (verificáveis antes da janela)

| Item | Como verificar | Quem |
| --- | --- | --- |
| `reviewed_sha` é a ponta da `main` e tem contextos `database`, `deploy-boundaries`, `validate`, `presentation` verdes | `git merge-base --is-ancestor <sha> origin/main` e checks do SHA | automático (workflow falha fechado) |
| Release candidate do SHA revisado passa `ARANDU_ENV=demo npm run release:candidate:doctor` | comando local ou doctor no runner | automático/owner |
| Secrets `ARANDU_DEMO_DATABASE_URL`, `ARANDU_DEMO_BACKUP_TOKEN` e variáveis `ARANDU_DEMO_BACKUP_RECIPIENT`, `ARANDU_DEMO_BACKUP_REPOSITORY` existem no ambiente `demo` | **não verificado aqui** (API de secrets retorna 403 pelo proxy) | administrativo: owner confere no GitHub |
| Chave privada `age` fica somente na máquina do owner | inspeção do owner | administrativo |
| Repositório de custódia é privado e o token tem escopo só nele | inspeção do owner | administrativo |
| Janela sem visitantes ativos ou com sessões expirando (inventário) | `plan` (somente leitura) | automático |

## 2. Os nove passos

Cada passo tem um critério de saída. Se o critério falhar, pare no passo
indicado (ver §4) e não avance.

| # | Passo | Tipo | Saída objetiva |
| --- | --- | --- | --- |
| 1 | **Preflight**: workflow `plan` com `reviewed_sha` | automático (somente leitura) | `result` sem `BLOCKED`; caminho `DEMO_PROPORTIONAL`; pendentes listados |
| 2 | **Janela exclusiva**: lease do pool obtido pelo mesmo controlador (`arandu-demo-pool`) | automático | `LOCK_NOT_HELD` ausente; lease liberado ao final |
| 3 | **Snapshot recuperável**: `pg_dump` público-schema com ACLs, cifrado com `age` (chave pública) e enviado ao repositório privado do owner | automático só no `apply` (o `rehearse` não preserva; ele restaura uma cópia local) | `PRESERVATION_*` sem NO-GO; `uploaded_sha256 = ciphertext_sha256`; `plaintext_sha256` confere. **Hoje bloqueado**: os parâmetros `ARANDU_DEMO_BACKUP_*` estão vazios no ambiente `demo` (ver §6) |
| 4 | **Ensaio na mesma execução**: `rehearse` restaura o snapshot numa cópia PostgreSQL 17 descartável e aplica as pendentes | automático | todos os checks `PASS`; `snapshot_state` (schema e contagens) registrado |
| 5 | **Apply**: `apply` com `authorization_reference` e ensaio aprovado **na mesma execução** | automático, com ato de autorização do owner | `result: applied`; `schema_version` = alvo; marcadores das migrations presentes |
| 6 | **Validação do candidato**: deployment candidato lê o banco aplicado | **administrativo/manual**: os checks de CI (`validate`, `presentation`) validam o código da `main`, não o deployment candidato contra o banco aplicado | `readiness` `ready` no candidato; RPCs críticas `PASS`; contagens inalteradas |
| 7 | **Promoção sem rebuild**: alias público passa a apontar para o deployment já validado, sem recompilar | administrativo (Vercel, owner) | alias aponta para o mesmo `dpl_…` validado no passo 6 |
| 8 | **Validação do domínio público**: `/api/health/ready` e amostragem de rotas da Demo | automático + observação | 200 sustentado; sem 503 persistente (ver §4) |
| 9 | **Retorno coordenado**: se qualquer passo 5–8 falhar, executar o retorno (§3) | **administrativo**: nenhum retorno é disparado automaticamente pelo workflow; o owner executa `recover` na própria máquina | banco reproduz o snapshot; alias volta ao deployment anterior (alias não é automatizado) |

### 2.1 Quem faz cada coisa

- **Automático (workflow `demo-release.yml`):** passos 1, 2, 3 (só no apply), 4 e 5.
  Não há rollback automático: se o apply falhar depois de aplicar migrations, o
  workflow para e a Demo fica no estado parcial até o owner agir.
- **Administrativo (owner):** autorizar a janela e o `authorization_reference`
  (passo 5); validar o candidato (passo 6); promover o alias (passo 7);
  conferir secrets/variáveis; executar o retorno pela máquina própria (passo 9);
  decidir sobre perda de dados novos.

## 3. Retorno

Ordem de preferência, sempre sem perda de dado novo sem aceite explícito:

1. **Cadeia de rollbacks** (`lib/release-rollback-chain.mjs`): desfaz as
   migrations pendentes na ordem inversa, conferindo marcador e estado canônico
   após cada uma. Só é elegível quando nenhuma tabela pré-existente recebeu
   escrita pós-apply. Coberto por `tests/database/demo-recovery-rollback.mjs`
   (PostgreSQL 16 local).
2. **Recuperação a partir do snapshot** (`node scripts/demo/remote-release.mjs
   recover`). **Fato verificado no código:** o `recover` **não substitui a Demo
   pelo snapshot**. Ele confere a custódia (ciphertext, plaintext, `pg_restore
   --list`), ensaia o snapshot e a cadeia de rollbacks numa cópia, decide,
   executa a cadeia de rollbacks no hospedado e compara o estado canônico com o
   custodiado. Se diferir, para com `RECOVERY_STATE_MISMATCH` e não substitui nada:
   a substituição pelo snapshot é último recurso manual, sem automação. Exige:
   - `ARANDU_RECOVERY_SCHEMA_VERSION`, `ARANDU_RECOVERY_AFTER_SCHEMA`;
   - hashes de custódia `ARANDU_RECOVERY_PLAINTEXT_SHA256`,
     `ARANDU_RECOVERY_CIPHERTEXT_SHA256`, `ARANDU_RECOVERY_SCHEMA_SHA256`,
     `ARANDU_RECOVERY_COUNTS_SHA256`;
   - `ARANDU_RECOVERY_CUSTODY_REFERENCE` (referência operacional, não sensível);
   - `ARANDU_RECOVERY_CIPHERTEXT_FILE` e `ARANDU_RECOVERY_IDENTITY_FILE`;
   - `ARANDU_RECOVERY_AUTHORIZATION`;
   - `ARANDU_RECOVERY_ACCEPT_NEW_DATA_LOSS` somente se o owner aceitar, por
     escrito, perder dados criados após o apply.
   Todos os checks de `RECOVERY_CHECKS` precisam ser `PASS`; o relatório
   `reports/demo-recovery.json` é sanitizado e sai com modo 0600.

### 3.1 Limite conhecido do `recover`

O workflow manual **não expõe o modo `recover`**: aceita só `plan`, `rehearse` e
`apply`, e repassa `MODE` ao executor. Além disso, o `recover` decifra com
`age --identity` a partir de um arquivo local. Por isso, nesta versão, o
retorno por snapshot é **executado pelo owner na própria máquina**, nunca no
runner. Torná-lo disparável pelo GitHub exigiria a chave privada no runner, o
que contraria a política de custódia. Uma mudança desse tipo é decisão do
owner e fica fora desta entrega.

## 4. Critérios objetivos de parada

Parar no passo indicado e não avançar quando ocorrer qualquer item:

| Passo | Critério de parada | Consequência |
| --- | --- | --- |
| 1 | `BLOCKED` ou NO-GO no `plan` (`DATA_UNCLASSIFIED_*`, `PRESERVATION_DESTINATION_MISSING`, `FULL_RECOVERY_REQUIRED`) | Não apply. Corrigir a causa; nunca forçar. |
| 2 | `LOCK_NOT_HELD` | Outro controlador ou release ativo. Esperar; não remover lease alheio. |
| 3 | `PRESERVATION_TRANSFER_UNVERIFIED` ou `PRESERVATION_SNAPSHOT_MISMATCH` | Sem apply. Snapshot não confere com o que será aplicado. |
| 4 | Qualquer check do ensaio diferente de `PASS` ou `REHEARSAL_INCOMPLETE` | Sem apply. |
| 5 | `AUTHORIZATION_MISSING`, `authorization_reference` inválida, SHA diferente do revisado | Sem apply. |
| 6 | Readiness não `ready` após o apply, RPCs críticas `incompatible`, contagens alteradas | Retorno (§3). |
| 8 | 503 em `/api/health/ready` persistente na amostragem pública | Retorno de alias (passo 7 revertido). A causa do 503 atual ainda não está confirmada (§5). |

Limites de tempo e taxas de erro para estes critérios **não estão fixados**: são
parâmetros a definir pelo owner com base em medição, não estimados aqui.

## 5. Disponibilidade e janela

- **Downtime esperado:** **não medido**. Não declarar como SLA nem como RTO.
  O tempo real de cada passo deve ser extraído do relatório da execução
  (`reports/demo-release.json`) e anotado em `ARA-15` antes de qualquer nova janela.
- **Durante o apply** a Demo pode responder com readiness não pronta. Visitantes
  devem ser informados pelo canal de demonstração, não pela API.
- **Causa do 503 público atual** (`/api/health/ready`): ainda **não confirmada**.
  Hipóteses registradas: timeout da probe de catálogo (`supabase_rest_timeout`) ou
  bloqueio de marcador (`environment_marker_access_blocked`). A confirmação exige
  os logs de runtime da Vercel do deployment público; não foi possível obtê-los
  nesta entrega.

## 6. Parâmetros de autorização do owner

Para a janela de apply, o owner informa (todos obrigatórios):

1. `reviewed_sha` (40 caracteres hexadecimais; ponta da `main` no momento da janela);
2. `authorization_reference` (`^[A-Za-z0-9][A-Za-z0-9._:/#-]{7,119}$`, sem `eyJ`,
   `postgres` ou `@`; ex.: `issue-366-comment-<id>`);
3. Janela: data e hora de início e fim, com a condição de que nenhuma outra
   manutenção do pool esteja agendada;
4. Confirmação de que a janela aceita indisponibilidade de readiness durante o apply.

Para a **promoção** (passo 7) é uma autorização **separada**, com seu próprio
registro. A autorização do apply não cobre a promoção pública.

Para o **retorno por snapshot** (§3, opção 2), o owner informa os valores de
`ARANDU_RECOVERY_*` listados acima e, se aceitar perda de dados criados após o
apply, `ARANDU_RECOVERY_ACCEPT_NEW_DATA_LOSS` com referência escrita.

## 7. O que não foi validado nesta entrega

- Ensaio real com Docker e PostgreSQL 17 (`scripts/test-demo-remote-release-real.mjs`):
  **não executado**; o ambiente não tem Docker. O teste está desatualizado em
  pontos do desenho anterior (nomes dos checks do ensaio, trilha de rollback de
  sete entradas, fluxo de preservação) e precisa de revisão antes de ser tomado
  como evidência.
- Recuperação hospedada: **não executada**.
- Presença dos secrets e variáveis de backup no ambiente `demo`: **não verificada**.
- Causa do 503 público: **não confirmada**.
- Testes de banco locais cobrem a cadeia de rollback e o caso de escrita
  pós-apply em tabela pré-existente; não cobrem a Demo hospedada.
- **O lease do pool não impede reivindicações de visitante.** Nenhum trigger ou RPC
  de claim consulta `fin_demo_pool_leases`. A linha de base do visitante (lida antes
  do dump) detecta qualquer mudança até a decisão (`VISITOR_STATE_CHANGED_SINCE_SNAPSHOT`),
  mas **não cobre uma reivindicação durante a aplicação das migrations**. Mitigação
  operacional: janela com `claimed_valid = 0` e nenhum evento de visitante, confirmada
  no `plan` imediatamente antes do dispatch.
- A linha de base cobre só o estado medido (`visitor_state` e status dos workspaces).
  Escrita de visitante em tabela pré-existente que não altere essas medidas não é detectada.
