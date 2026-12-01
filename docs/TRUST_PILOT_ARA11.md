# ARA-11 — governança mínima para retomar o desenvolvimento

## Indispensável

- Manter o ruleset da `main` com os quatro checks `database`,
  `deploy-boundaries`, `validate`, `presentation`, vinculados ao GitHub Actions,
  base atualizada, pull request e sem bypass. Em 30/11/2026 esses requisitos
  estavam ativos, mas o ruleset exigia **zero aprovações**.
- Não usar `trust/verify (report-only)` como gate nem como autorização de
  auto-merge. O piloto da PR #383 e seus ajustes nesta PR continuam informativos;
  não comprovam identidade independente ou aprovação humana.
- Para impedir auto-merge de mudanças críticas com o controle nativo atual,
  desligar auto-merge globalmente até existir uma exceção por classe comprovada.
  O owner faz o merge manual depois dos quatro gates e da revisão. Sem isso,
  o requisito de proibição de auto-merge crítico não está garantido.
- Owner revisa o diff e o SHA exato, incluindo alterações em CI, dependências,
  testes, autenticação, isolamento, finanças, banco e deploy. Novo push exige
  nova revisão; ninguém executa merge ou libera deploy apenas por label.

## Configurações administrativas: proprietário

1. Antes de exigir aprovação no ruleset, comprovar uma segunda identidade
   elegível: as quatro PRs atuais têm autoria do owner, que não pode aprovar a
   própria PR. Não ativar revisão obrigatória enquanto isso não estiver provado.
   Depois do ensaio, o owner poderá exigir uma aprovação, descartar revisões
   obsoletas e exigir aprovação do último push. Preservar os quatro checks, base
   atualizada e zero bypasses. Avaliar CODEOWNERS para CI e riscos.
2. Desligar auto-merge do repositório até haver prova de que alterações críticas
   não podem ser incluídas. Não adicionar o piloto Trust como check obrigatório.
3. Conferir as Apps oficiais e seus tokens: `chatgpt-codex-connector` aparece
   instalado e tem escrita em contents, workflows, actions e pull requests. As
   PRs observadas foram atribuídas ao próprio owner; não está comprovado que
   os agentes operem sem suas credenciais. A App Claude não apareceu na listagem
   visível à sessão, o que não prova sua ausência. Consultar instalações e
   permissões no GitHub, e verificar se o fluxo oficial efetivamente cria PRs
   com identidade distinta capaz de receber aprovação do owner.
4. Antes de confiar nesse fluxo, testar em PR de baixo risco que o agente não
   altera ruleset, não acessa secrets privilegiados e não faz merge; verificar
   identidade das operações e invalidar aprovação com novo push. Permissões de
   escrita concedidas à App não provam essas restrições. Se a plataforma não as
   oferecer, o controle é manual e a limitação precisa ser aceita explicitamente
   pelo owner; **não** afirmar que há separação de identidade ou proteção técnica.
   Uma PR do próprio owner não pode receber sua autoaprovação no GitHub.

Essas mudanças não foram aplicadas. Não são necessários conta, fork ou App nova
para preparar este plano; sua suficiência depende da prova acima. Até lá não se
pode declarar ARA-11 concluída ou retomar merge automático de modo seguro.

## Backlog e escopo da PR

Investigar identidade específica do workflow/check, fechamento transitivo da
validação e eventual auto-merge para PRs não críticas depois do piloto nativo.
A PR apenas endurece o verificador report-only existente e seus testes; nenhuma
App adicional, novo gate ou serviço foi criado. A detecção de alterações
críticas e a autoria do owner no piloto não substituem os controles nativos.
