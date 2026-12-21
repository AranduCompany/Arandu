# ARA-15 — publicação controlada da Demo

## Estado e pré-requisitos

A Demo é o projeto Vercel `arandu-demo` (`prj_gNlaSRgQ7p6x6518q1fUmfzKNi6U`),
e seu domínio público é `arandu-demo.vercel.app`. Não usar o projeto Production
`arandu`. Em 30/11/2026 o alias apontava para
`dpl_4DT1aWK2mE7Q1fjWqGrgcKrYqapN`, SHA
`ffbfe7f7e57b5e7addfce6172266e78a91b5ea3e`. O conector não expõe a flag
`autoAssignCustomDomains`; sua configuração e eficácia **não foram comprovadas**.
Não presumir que um novo build não assumirá o domínio. Até confirmar a proteção,
o owner preserva o deployment atual e não inicia publicação.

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
Readiness, pool e `hosted-preflight --phase=status` aceitam então o marcador
anterior, e só com a última migration pendente. O doctor e o executor de
release continuam exatos. Um teste exige que a tolerância seja `null` ou o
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
