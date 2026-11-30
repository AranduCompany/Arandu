# ARA-15 — inspeção e promoção da Demo

`demo-promotion-inspect.yml` executa `operate.mjs inspect` somente por dispatch
na main, com concorrência serializada e sem alterar domínio. Reusa o deployment
production já construído do projeto `arandu-demo`; verifica SHA atual da main,
run oficial `push` de `ci.yml`, jobs e check-runs exatos (IDs, origem Actions,
SHA e conclusão), dados do deployment e alias pela API autenticada do Vercel,
liveness/readiness do URL imutável e preflight real somente leitura da Demo
(schema e dados). Não instala dependências nem cria build.

O environment `demo` já existe e tem secrets da Demo; para a inspeção completa,
o proprietário deverá configurar nele `VERCEL_DEMO_TOKEN` com acesso apenas ao
projeto Demo, se o plano permitir. Não copiar o token para o chat. O token e o
acesso de leitura ao banco são privilegiados: usar somente código revisado na
main. Se a plataforma não fornecer escopo por projeto, registrar o risco e não
conceder token com acesso a Production ao processo. Nenhuma credencial foi criada.

`operate.mjs promote` contém chamadas à API nativa de promoção e rollback e
revalida candidato, gates, schema, smoke, SHA e alias antes da escrita. O comando
está **bloqueado no código**, independentemente de entradas e variáveis. Uma
mudança revisada é necessária para desbloqueá-lo, após demonstrar que a proteção
contra auto-atribuição continua eficaz durante e após a promoção e estabelecer
um mecanismo de exclusão mútua também contra operadores externos. A concorrência
do Actions só serializa este workflow; não impede um push à main, outro workflow
ou ação no dashboard entre a última leitura e a promoção. Também falta provar a
operação de rollback no plano, e uma aprovação do owner para a execução real.
O código não é garantia transacional: o Vercel não oferece aqui CAS do alias.

A chamada nativa de promoção pode reativar a autoatribuição; há um [relato aberto
no projeto Vercel](https://github.com/vercel/vercel/issues/15095). Não foi
reproduzido no projeto Demo. Aplicar PATCH depois da promoção deixaria uma janela
de publicação e alteraria configuração administrativa, por isso não foi feito.
A resposta resumida do conector não expõe `autoAssignCustomDomains`; confirmar
no dashboard e em um deployment posterior, sem alterar o alias. Não foi possível
acessar o dashboard nesta sessão. Até provar o comportamento, não promover nem
considerar o release automatizado seguro.

Evidência de 30/11: o alias público aponta a `dpl_4DT1aWK2mE7Q1fjWqGrgcKrYqapN`,
SHA `ffbfe7f7e57b5e7addfce6172266e78a91b5ea3e`. CI `46514256221` terminou
com sucesso e os quatro checks foram correlacionados com seus jobs. O endpoint
imutável `/api/health` respondeu 200 com identidade Demo e SHA correto, mas
`/api/health?probe=ready` respondeu 503: candidato não elegível. Não houve teste
de promoção ou rollback hospedado. Production e alias não foram alterados.
O log de runtime da própria Demo atribuiu o 503 a
`supabase_rest:access_blocked,critical_rpcs:not_run`. Isso identifica a etapa
bloqueada, não sua causa de configuração; nenhuma alteração foi feita no banco.

## Investigação do readiness e Deployment Checks (30/11)

O readiness do mesmo deployment e do domínio público voltou a HTTP 200, com
`ready`, ambiente `demo` e o mesmo SHA `ffbfe7f7e57b5e7addfce6172266e78a91b5ea3e`,
sem mudança feita nesta investigação. Os logs de gateway do projeto Demo
registraram um `GET /rest/v1/` HTTP 401 com `PostgREST; error=PGRST303` e outro
HTTP 200 para essa rota. A comparação no próprio serviço de logs indicou a mesma
chave nas duas requisições e em leituras `fin_settings` bem-sucedidas; apenas o
tipo `sb_secret_` e o resultado da comparação foram consultados, não o valor ou
hash da chave. [PGRST303](https://supabase.com/docs/guides/api/rest/postgrest-error-codes)
significa falha de parsing ou validação de claims JWT. Não há evidência suficiente
para atribuir a causa exata ao gateway, PostgREST, cache ou credencial. É uma
observação pontual, não prova de estabilidade; manter monitoramento e coletar o
`sb-request-id`, horário e erro sanitizado se ocorrer novamente.

O código publicado já chama `supabaseApiKeyHeaders`: para `sb_secret_` envia
`apikey` e não envia a chave opaca como Bearer; para JWT legado envia ambos. Isso
segue a [documentação de chaves](https://supabase.com/docs/guides/getting-started/api-keys).
A [mudança de OpenAPI](https://supabase.com/changelog/42949-breaking-change-removing-access-to-openapi-spec-via-the-anon-key)
restringiu o catálogo para `anon`/publishable e preserva secret/service role; o
401 observado com `sb_secret_` não comprova que essa mudança seja a causa. Não
foram alterados headers, banco, credenciais ou critérios de readiness. O teste
adversarial novo verifica que 401 no catálogo continua bloqueando o readiness e
as RPCs, mesmo quando schema/marker respondem.

A alternativa preferencial a investigar é [Vercel Deployment Checks](https://vercel.com/docs/deployment-checks):
Vercel constrói uma vez, aguarda os GitHub Checks do SHA e atribui o domínio
quando os checks obrigatórios passam. Isso pode eliminar o orquestrador de
promoção, **mas ainda não cobre automaticamente** o smoke do deployment imutável,
compatibilidade real de schema, bloqueio de commit obsoleto, identidade das
evidências e rollback. Para o smoke/schema, um workflow confiável na main deve
correlacionar por API autenticada o deployment e o SHA, executar probes somente
leitura e emitir um status exclusivo do projeto/ambiente; o disparo de evento
não é evidência por si. Avaliar colisões de checks, múltiplos deployments por SHA,
forged statuses, force-promote/bypass e como Vercel trata candidatos antigos
antes de ativar. A documentação Vercel exige auto-aliasing ligado para GitHub
Checks, enquanto a Demo teve autoatribuição desligada: não mudar essa configuração
antes de preparar e provar os checks, para evitar janela sem proteção.

Administração mínima proposta: verificar disponibilidade dos GitHub Deployment
Checks no plano e na integração GitHub atual; verificar no painel somente da
Demo o estado real de autoatribuição, checks e quem pode fazer force-promote;
revisar o teste de SHA/schema/smoke e seu vínculo ao deployment; depois executar
um piloto controlado com candidato válido, falho e obsoleto e ensaio de rollback
sem atingir Production. Eventual ativação de checks/autoalias exige procedimento
administrativo autorizado e prova de que o deployment público permanece seguro.
O conector disponível não expôs a configuração de checks nem a flag; nenhuma
alteração administrativa ou de alias foi feita.
