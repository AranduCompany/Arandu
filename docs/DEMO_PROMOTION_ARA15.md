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
