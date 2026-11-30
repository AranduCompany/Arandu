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
