# ARA-11: limites do piloto Trust

O resultado `trust/verify (report-only)` continua informativo: o GitHub Actions
emite os quatro checks existentes e o mesmo emissor não distingue um workflow
confiável de um workflow alterado pelo candidato. Não adicionar este status ao
ruleset como controle independente. O ruleset atual mantém os quatro gates,
base atualizada e zero bypasses; não foi modificado.

O piloto fixa a revisão do código de política à revisão do workflow, exige que
essa revisão coincida com a base da PR, compara a execução mais recente e suas
tentativas, e rejeita conteúdos indisponíveis. `package.json` pertence à
fronteira de confiança. Alterações críticas exigem a última revisão efetiva do
proprietário com aprovação para o SHA exato. Labels e datas de commit não são
aprovação. Não há habilitação automática de auto-merge neste piloto; o campo
`auto_merge_eligible` é sempre falso e é apenas informativo, não uma trava do
GitHub. O auto-merge nativo já habilitado pode ser acionado fora deste piloto;
assim, a proibição de auto-merge crítico ainda não está garantida.

O proprietário e os agentes usam a mesma conta neste ambiente. Uma revisão sob
essa conta não prova que foi dada pelo proprietário humano; além disso o GitHub
não permite aprovar a própria PR. Para proteção efetiva, separar as credenciais
ou identidades dos agentes e do proprietário, impedir que agentes configurem
rulesets ou acionem auto-merge, e validar o piloto antes de exigir qualquer novo
check. A capacidade nativa de restringir o emissor de um check ao workflow
específico, e não apenas ao GitHub Actions, deve ser demonstrada antes de confiar
nela; se indisponível, considerar identidade independente com escopo mínimo.
O código atual não demonstra que uma App seja indispensável.

A API de permissões de Actions e a API de branch protection retornaram 403 na
inspeção; configuração global e proteções adicionais não foram verificadas.
A revisão exata não resolve sozinha corridas entre verificação e merge; cabe ao
ruleset e a controles de identidade garantir a aplicação da política.

## Ações administrativas necessárias: identidade antes da automação

1. Criar identidades GitHub separadas para cada agente, em contas que não sejam
   controladas por credenciais do proprietário. Executar os agentes em forks
   próprios e remover qualquer acesso de escrita, manutenção ou administração
   deles ao repositório principal; revogar tokens e sessões do proprietário em
   ferramentas dos agentes. Confirmar o acesso efetivo, inclusive instalações de
   apps e tokens já concedidos. Não expor secrets de ambientes a PRs de forks.
2. No ruleset da main, preservar os quatro checks atuais e a base atualizada;
   exigir ao menos uma aprovação, descartar aprovações obsoletas e exigir a
   aprovação do último push. Avaliar a proteção de CODEOWNERS pelo proprietário e
   exigir aprovação do code owner; testar na conta/plano antes de depender dela.
   Somente o proprietário deve ser elegível como revisor de arquivos críticos.
3. Desabilitar globalmente auto-merge enquanto não houver controle por classe
   que prove que PRs críticas não podem habilitá-lo. A alternativa com agentes
   sem escrita impede que eles acionem auto-merge, mas não impede o proprietário
   de o acionar numa PR crítica; portanto isoladamente não cumpre a proibição.
   O owner realiza merge manual após revisão e gates. Não alteramos a configuração.
4. Confirmar em Actions permissões padrão somente leitura, desabilitar a criação
   e aprovação de PR por Actions, exigir autorização para workflows de forks e
   restringir environments privilegiados à main e ao owner. A API retornou 403
   ao consultar as permissões globais, que continuam sem verificação.
5. Testar com uma PR de fork de cada agente: sem acesso a secrets ou escrita no
   principal, impossível habilitar auto-merge/merge ou alterar ruleset; owner
   aprova o SHA exato, novo push invalida aprovação e quatro gates permanecem.
   Uma PR do próprio owner exige outra identidade humana independente se a
   política requer revisão; o GitHub não permite autoaprovação de PR própria.

Nenhum destes passos foi executado. Identidade distinta precisa existir fora do
verificador; um login compartilhado não demonstra quem aprovou. Sem o controle
nativo, não ativar o status report-only como gate. A integridade transitiva dos
helpers e alterações que removem assertions continuam abertas para o piloto.

O piloto passa a tratar alterações em `scripts/`, `tests/`, `vite.config.js` e
`vercel.json` como críticas (incluindo remoção de assertions). Isso é
conservador para esses caminhos, mas ainda não prova o fechamento transitivo
completo de dependências executadas pelo CI; a separação de identidades e a
revisão nativa de todas as PRs continuam necessárias.
