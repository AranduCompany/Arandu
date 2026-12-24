# ARA-15 — publicação controlada da Demo

## Estado e pré-requisitos

A Demo é o projeto Vercel `arandu-demo` (`prj_gNlaSRgQ7p6x6518q1fUmfzKNi6U`),
e seu domínio público é `arandu-demo.vercel.app`. Não usar o projeto Production
`arandu`. Em 21/12/2026 o projeto da Demo tinha `autoAssignCustomDomains=false`
(lido pela API) e os builds de production de 1f30fc58 e 6c7f9204 ficaram READY
sem assumir o domínio até a promoção explícita. Reler a
flag antes de cada publicação continua obrigatório (issue vercel 15095).

## Build automático da Demo (sem promoção)

Desde 10/12/2026 a Vercel não constrói a `main` sozinha. O repositório passou
para a organização AranduCompany e o app do GitHub da Vercel não está instalado
nela. Instalar o app religaria também os builds de Production.

`.github/workflows/demo-build.yml` religa só a Demo. Depois do "Arandu CI" de
push na `main`, com os quatro gates verdes no mesmo SHA e a `main` ainda nele,
chama o Deploy Hook do projeto `arandu-demo`. O hook só constrói esse projeto e
essa branch. O build não assume o domínio; a promoção segue o procedimento
abaixo.

O workflow não tem token da Vercel, porque um token de equipe alcançaria também
Production. Por isso `autoAssignCustomDomains=false` é conferido fora dele, com
`scripts/demo/verify-build-target.mjs`. O script faz só dois GET: o projeto
`arandu-demo` e o alias `arandu-demo.vercel.app`. Não imprime id ou URL de hook.

Ativação (proprietário; nenhum passo é feito por agente sem autorização):

1. `node scripts/demo/verify-build-target.mjs --phase=before-hook` → `PASS`.
   Em 21/12/2026 deu PASS: flag `false`, nenhum hook, alias em
   `dpl_62BQ3w7YYBb51N6wAVh74HcNSYDX`.
2. No projeto `arandu-demo` da Vercel: Settings → Git → Deploy Hooks, criar um
   hook para a branch `main`.
3. `node scripts/demo/verify-build-target.mjs --phase=activation` → `PASS`
   (exatamente um hook, na `main`, e a flag ainda `false`).
4. No GitHub: no ambiente `demo-build`, guardar a URL do hook no secret
   `ARANDU_DEMO_DEPLOY_HOOK`. O ambiente não recebe nenhuma credencial de banco
   nem token da Vercel.

Sem o secret, o workflow termina como inativo, sem disparar nada. Com o secret
fora do formato ou de outro projeto, ele falha sem disparar.

Manutenção: depois de cada promoção ou rollback manual, rodar de novo a fase
`activation`, por causa da regressão relatada em que a promoção religa a
autoatribuição. Se der `FAIL`, primeiro remover o secret (isso desativa o
workflow) e depois investigar.

Alarme por execução: antes do disparo, o workflow lê o commit servido em
`/api/health` no domínio público. Durante 15 minutos depois (um build leva
cerca de 6), confere que esse commit não mudou. Se mudou sem promoção manual,
o job falha e indica o caminho de contenção. O alarme não distingue um rebuild
do mesmo commit já publicado.

Janela de corrida: o Deploy Hook constrói a ponta da `main` no momento do clone,
não um SHA fixo. Se outro merge entrar entre a verificação e o clone, o
candidato é um commit cujo CI de push ainda roda. Os checks de PR desse commit
já passaram pelo ruleset. Isso muda só qual SHA vira candidato, nunca o que é
publicado: a promoção (passos 3–4 abaixo) confere o `githubCommitSha` do
deployment, os quatro gates de push desse SHA e que ele está na `main`. O CI do
commit novo dispara o próprio build. `cancel-in-progress` descarta execuções
antigas, e o workflow avisa quando a `main` andou logo após o disparo.

## Procedimento manual, sem rebuild redundante

Este é um procedimento de operação do owner, não uma garantia automática nem
uma autorização para este agente publicar. Ele depende de controle exclusivo do
owner sobre a janela de publicação e de comprovação prévia de que novos builds
não recebem o domínio automaticamente. Se qualquer evidência faltar, parar.

1. Owner confirma no painel da Demo, e em teste controlado sem afetar o domínio,
   que o novo deployment ficará sem o alias; identifica o deployment público e
   verifica que ele está READY e disponível para rollback. Registra IDs e URLs.
   Um teste pendente ou um conflito de alias é NO-GO; não remover o alias público.
2. Owner combina uma janela única, suspende merges/pushes na `main` e outras
   promoções/rollbacks até terminar, inclusive operações manuais no dashboard.
   Sem capacidade de assegurar exclusividade, não publicar: a releitura não é
   uma operação atômica e não impede mudanças externas.
3. Consulta o SHA completo atual da `main`; seleciona no projeto Demo um
   deployment **production** já construído, READY, originado do repositório e
   desse SHA e da branch `main`. Compara com a API/painel, não só com o nome da
   URL. Preview promovido pode gerar outro build e não é o artefato testado.
4. No GitHub, verifica a execução oficial `push` de `Arandu CI` (`ci.yml`) para
   o mesmo SHA integrado, última execução e resultado, e os quatro jobs exigidos
   concluídos com sucesso na execução correspondente. Verifica aprovação e base
   atuais da PR integrada. Evidências de outra PR/SHA ou falha/cancelamento = NO-GO.
5. Faz smoke na URL imutável: `/api/health` e `/api/health?probe=ready` devem
   responder 200 e identificar `demo`, Supabase, branch `main` e o mesmo SHA.
   Executa o preflight **somente leitura** existente
   `scripts/demo/hosted-preflight.mjs --expected-sha=<SHA> --phase=status`
   usando credenciais Demo já disponíveis em ambiente confiável e
   `ARANDU_DEMO_APP_URL` apontando para a URL imutável validada. Exige READY,
   schema compatible e sem migrations pendentes; sem credenciais/evidência,
   NO-GO. Não imprimir secrets ou alterar schema. O catálogo não comprova corpos
   ou grants de todas as RPCs; alterações de schema/RLS/finanças exigem também
   evidências apropriadas dos gates de banco para o mesmo SHA.
6. Imediatamente antes da ação, relê `main`, deployment, CI e alias público;
   se algum mudou, cancela e reinicia. Owner autoriza a publicação explícita.
   Usa o mecanismo nativo de promoção Vercel do **deployment production já
   testado**, sem rebuild, somente após comprovar que a atribuição automática
   permanecerá segura após a ação. Há [relato de regressão](https://github.com/vercel/vercel/issues/15095)
   em que promoção reativa autoatribuição; não foi reproduzido aqui. Se não for
   possível comprovar essa condição, manter o alias atual e parar. Não usar
   Force Promote para contornar checks; não alterar settings como parte do fluxo.
7. Confirma que o alias público aponta ao ID escolhido e repete health/readiness
   no domínio com SHA exato. Se falhar, verifica primeiro que o alias ainda aponta
   ao candidato; só então o owner usa o rollback nativo para o ID previamente
   registrado e confirma alias e health. Se o alias mudou por outro operador,
   interrompe e investiga; não sobrescrever. Registrar evidências e resultado.

Rollback e promoção não foram ensaiados nesta sessão. O procedimento fica
bloqueado se a garantia de autoatribuição, exclusividade ou rollback não puder
ser demonstrada. Sem CAS no alias, a janela exclusiva é essencial.

## Deployment Checks: otimização nativa

[Deployment Checks](https://vercel.com/docs/deployment-checks) podem aguardar
GitHub Checks do commit e publicar o build existente, evitando orquestrador
próprio. Sua disponibilidade/configuração no plano atual não foi confirmada.
Antes de adotá-los: verificar no painel da Demo, associar os quatro gates e um
smoke/schema do deployment com identidade e SHA comprovados, testar candidato
falho e obsoleto, bypass, concorrência e rollback. GitHub Checks exigem
atribuição automática ativa; não ativá-la até provar os checks e ausência de
janela insegura. Caso indisponíveis, seguir o procedimento manual acima após seus
pré-requisitos. A integração automática fica no backlog, não é requisito para
preparar o procedimento manual nem deve ser declarada concluída sem o piloto.

## Incidente de readiness

O readiness respondeu 503 em 30/11 com `supabase_rest:access_blocked` e
`critical_rpcs:not_run`, depois voltou a 200 no mesmo deployment/SHA sem mudança
nesta sessão. Gateway registrou 401 `PGRST303` no catálogo e 200 posterior com
a mesma chave do tipo `sb_secret_`; causa exata não determinada. O helper já usa
`apikey` para chave opaca, conforme documentação. O readiness permanece
fail-closed; se reincidir, registrar hora e `sb-request-id` para investigação,
sem expor ou rotacionar chaves. A mudança Supabase para OpenAPI anônima não
explica por si só este evento com chave secret.

Reincidiu em 23/12/2026 às 22:35 UTC, depois de 30 min sem acesso: um 503 com
`environment_marker:access_blocked`, 200 na consulta seguinte. A leitura do
schema, simultânea, na mesma tabela e com a mesma chave, passou; logo, não é
credencial, grant nem isolamento. O log não guarda o corpo da recusa: o código
`PGRST303` é o do registro de 30/11. O servidor passou a repetir só essa recusa
(401 `PGRST303`, token emitido no futuro), até três vezes e dentro de 6 s
(`lib/supabase-clock-skew.mjs`), e registra `supabase.clock_skew` no log, o que
confirma ou descarta a hipótese na próxima ocorrência. Toda outra recusa continua
valendo na primeira resposta. Há relatos públicos do mesmo erro com chave
`sb_secret_`; a versão do PostgREST do projeto só o proprietário pode atualizar.

A camada experimental de promoção automática criada nesta PR foi retirada do
escopo: não é necessária para esse fluxo e não foi validada em ambiente real.

## Ensaio de leitura do deployment atual

Em 30/11/2026, sem promoção ou alteração de banco, foram conferidos: alias e
metadata Vercel no mesmo deployment e SHA da main; os quatro jobs concluídos
com sucesso no CI push `46514256221` para esse SHA; health/readiness 200 no
domínio público; e leitura SQL dos marcadores `deployment_environment=demo` e
`schema_version=financial-demo-pool-integrity-1`, correspondente à versão
esperada no código. Esses dados demonstram partes do fluxo sobre o deployment
atual, **não** comprovam o inventário completo de schema, um novo candidato,
bloqueio de atribuição automática, promoção ou rollback. Não houve exercício
de escrita no domínio. A janela manual permanece bloqueada até essas provas.

## Migration sem janela de incompatibilidade

Readiness (`/api/health?probe=ready`) e o pool (`demo-pool.yml`, código da
`main`) exigem que o marcador hospedado seja o esperado pelo código. Com
igualdade exata, qualquer ordem abre uma janela:

- **merge antes da migration**: o pool da `main` falha com `pool_schema_mismatch`
  até a migration ser aplicada;
- **migration antes da promoção**: o deployment público, com o código antigo,
  responde readiness 503 até a promoção.

Quando a migration é só aditiva e o código novo funciona sem ela, o código
declara `TOLERATED_PREDECESSOR_SCHEMA` (`lib/finance/pilot-doctor.mjs`).
**Só a Demo** aceita então o marcador anterior: o readiness com
`runtime.isDemo` (decidido por `resolveRuntime`), o pool e
`hosted-preflight --phase=status`, sempre com só a última migration pendente.
Production, staging e qualquer outro ambiente continuam exigindo igualdade
exata, assim como o doctor e o executor de release. Um teste exige que a tolerância seja `null` ou o
marcador anterior à última migration do manifesto. Assim, a próxima migration
obriga a revê-la.

Ordem, com cada passo hospedado autorizado à parte pelo proprietário:

1. Merge da PR da migration. Nada hospedado muda. O pool segue no marcador
   anterior.
2. CI de push verde no SHA da `main`. Build da Demo desse SHA, sem promoção.
3. Smoke na URL imutável: SHA certo, readiness 200 e preflight de status
   `READY` com "marcador anterior tolerado; pendente: <migration>".
4. **Promoção** do candidato (mudança de alias). A Demo pública passa a rodar o
   código novo sobre o schema antigo.
5. **Migration** pelo `demo-release.yml` (`plan` → `rehearse` → `apply`). O
   guard transacional confirma o marcador anterior. Readiness e pool continuam
   verdes antes, durante e depois.
6. Doctor GO no marcador novo, preflight `READY` sem pendência, jornada real da
   capability nova e verificação do alias (fase `activation` ou `before-hook`).

Rollback sem janela: se o `apply` falhar, a transação não grava nada e o código
publicado tolera o marcador. Se a capability falhar depois, o rollback SQL volta
ao marcador anterior, que o código publicado aceita. Voltar o alias para o
deployment anterior só depois do rollback SQL, porque o código antigo exige o
marcador antigo.
