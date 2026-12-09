# Arandu Smart Branch Sync (ARA-45 / ARA-11)

O ruleset observado na main exige atualização da branch e os quatro checks
`database`, `deploy-boundaries`, `validate` e `presentation`, com origem
GitHub Actions e lista de bypass vazia. O Trust exige CI `pull_request`
do SHA candidato. No piloto ARA-46, o controlador coordena atualização e merge condicionado via
API oficial, com as proteções existentes. O auto-merge nativo persistente
não é usado: ele poderia integrar uma alteração crítica antes da verificação
do Trust, hoje informativa.

O workflow consulta a main e o estado das PRs a cada dez minutos. Espera
três minutos desde o commit da main para agrupar mudanças próximas. Atende
uma mutação por execução, priorizando PRs prontas e depois as mais antigas.
Exige aprovação explícita do fingerprint SHA-256 do diff via configuração
do environment protegido. Exclui drafts, forks, auto-merge nativo armado,
branches em `sync:hold`, riscos C/D e caminhos protegidos pelo Trust. Essas exclusões
preservam o fluxo de atestação por SHA, inclusive quando alterações em testes
são parte da PR. A classe de risco vigente do CI continua independente
da decisão de sincronização.

Só atualiza com os quatro checks verdes na última tentativa do CI
`pull_request` para aquele head. Reconfere o head, a main e a elegibilidade
antes de pedir `PUT /pulls/{number}/update-branch` com `expected_head_sha`.
Se houver uma corrida na base após a última leitura, o GitHub ainda integra a
base efetiva segundo sua API e aplica o ruleset ao candidato resultante.
Conflito: resumo em Actions e, em apply, aviso ao primeiro responsável da PR
(autor quando sem atribuição), uma vez por head quando o histórico é verificável.
Erros transitórios HTTP 5xx em leitura têm mais uma tentativa. Escritas
ambíguas ou rejeitadas não são repetidas no mesmo run. O workflow serializa
execuções e observa o CI correspondente por até seis consultas espaçadas.

## Piloto e desativação

1. Depois da integração desta PR pelo processo Trust, criar o environment
   `smart-branch-sync` com política de branches limitada **exatamente a main**.
   Para a etapa de leitura, rodar manualmente o workflow ou definir a variável
   de repositório `ARANDU_BRANCH_SYNC_MODE=dry-run`. Rodadas manuais sempre
   simulam, inclusive se o agendamento estiver escrevendo. O passo de dry-run
   não recebe a chave privada nem os identificadores da App de escrita; o passo
   apply é separado e só executa na agenda com modo `apply` explícito.
2. Instalar uma GitHub App dedicada só neste repositório, sem webhooks,
   sem bypass e apenas com Contents e Pull requests em escrita. No
   environment protegido, preencher as variáveis `SYNC_APP_ID` e
   `SYNC_APP_INSTALLATION_ID` e o secret `SYNC_APP_PRIVATE_KEY`. Após a
   autorização inicial do piloto, configurar o environment sem aprovação
   por execução. O token de instalação é emitido só na primeira escrita,
   limitado ao repo e revogado ao fim. O token padrão só consulta a API.
3. Antes de qualquer apply, concluir a revisão/atestações da ARA-46 e
   confirmar administrativamente o ruleset sem bypass e o environment
   restrito a main; desativar Allow auto-merge nativo no repositório para
   impedir um segundo caminho de merge. Confirmar o ID da integração
   GitHub Actions dos quatro checks e configurar `SYNC_CI_INTEGRATION_ID`
   no environment. A API verifica regra de PR, base estrita e os quatro checks
   associados à integração; a ausência de bypass e a proteção do environment
   precisam de confirmação administrativa (não inferidas do dry-run).
   Revisar o diff do canário A/B, copiar seu fingerprint do dry-run para a
   variável do environment `SYNC_APPROVALS`, JSON no formato
   `{"123":"<sha256 de 64 caracteres>"}`. Não usar labels como autorização.
   A mesma autorização sobrevive a sync apenas se o diff inteiro continuar
   idêntico; novo fingerprint exige nova decisão. O controlador só faz squash
   via API com SHA exato, nunca arma auto-merge nativo.
   Definir `ARANDU_BRANCH_SYNC_MODE=apply`. Conferir o evento `pull_request` no
   novo SHA, a origem do run, os quatro agregadores e a decisão do Trust.
   Se a execução não aparecer no período de observação, o workflow registra
   falha para investigação. O piloto só conta como comprovado após essa
   verificação real.
4. Para parar escritas, mudar a variável para `dry-run` ou removê-la e
   cancelar qualquer execução em andamento. Para bloqueio imediato de
   novas credenciais, suspender a instalação da App. Um update que o GitHub
   já aceitou pode terminar e seu CI continua sujeito às proteções.

Em Apply, registrar período e amostra de observação na ARA-45. Comparar,
antes/depois, tempo desde prontidão até merge, sincronizações por merge,
CI cancelado por atualização e conflitos. A política atual pode deixar muitas
PRs fora do piloto, inclusive as que tocam testes. Medir essa cobertura antes
de propor qualquer mudança de elegibilidade. O agendamento do GitHub é
best effort. O limite do piloto é 150 PRs abertas por inspeção e 100 arquivos
por PR.

## Merge Queue nativa

Viável depois de transferir este repositório público para uma organização.
Avaliar em repositório descartável primeiro. Implementar `merge_group` em
CI com quatro checks do SHA sintético e adaptar o Trust para validar o grupo
e a atestação correspondente às PRs, mantendo verificação em `pull_request`.
Medir fila, concorrência, reexecuções e builds antes de substituir o piloto.
Inventariar integrações GitHub App, Linear, Vercel e permissões antes de
propor transferência. Esta entrega usa a topologia atual.

Referências: [Update a pull request branch](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request-branch),
[disparo de workflows](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
e [Merge Queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue).

## Limites do Conditional Auto-Merge (ARA-46)

A autorização de 09/12/2026 permite implementar o piloto, não aprova todos os
diffs. Não auto-integrar alterações em testes, scripts, workflows, migrations,
autenticação, infraestrutura, release ou riscos C/D. A classificação é
conservadora; não ampliar a allowlist para obter cobertura artificial. O
fingerprint inclui identidade da PR, arquivos, status, blobs e patches
completos; uma atualização que altera o diff exige autorização nova. O
controlador usa somente código da main, não executa código da PR em contexto
privilegiado, verifica a última execução CI pull_request do HEAD, os quatro
jobs, regra de base estrita e SHA no merge. A proteção independente Trust
continua pendente; nenhuma alegação de isolamento de identidades ou aceite
ARA-11 até o canário e comprovação administrativa. Não configurar secrets
neste repositório por commit. Não tocar Production ou deploys.
