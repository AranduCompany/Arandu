# Lean Engineering — fluxo operacional

Decisão operacional de 30/11/2026. Desenvolvimento de novas funcionalidades suspenso até o aceite da Engineering Foundation pelo proprietário. As guidelines de produto e os gates de segurança permanecem válidos; prioridades de produto históricas não autorizam iniciar novas funcionalidades durante a suspensão.

## Fonte única de trabalho

Linear: projeto Arandu — Lean Engineering Foundation (P-ARA-2). GitHub: código, PRs, checks e evidências. Vercel: deployments. Não duplicar backlog em GitHub Issues, nem copiar instruções longas a cada prompt. IDs de trabalho:
- ARA-10: fluxo de agentes e worktrees.
- ARA-11: confiança, identidades e governança nativa.
- ARA-12: fixtures declarativas e preparação fria.
- ARA-13: grafo de tarefas e performance (após ARA-12).
- ARA-14: capacidade e budgets.
- ARA-15: promoção segura da Demo.
- ARA-16: operações e aceite final (após as demais).

Leia a issue atribuída e seus critérios. Se não houver acesso ao Linear, solicite o conteúdo da issue; não invente escopo. Atualize o estado da issue quando iniciar, enviar para revisão ou concluir. Não marque Done antes da evidência de aceite. Não coloque dados financeiros reais, PII ou credenciais nas issues, PRs ou logs.

## Um agente, uma tarefa, uma worktree

A partir de um checkout existente e limpo, com Git disponível:
```sh
git fetch origin main
git worktree list
git worktree add ../arandu-ARA-10 -b chore/ara-10-lean-engineering origin/main
cd ../arandu-ARA-10
git status --short
```
Exemplo: substitua ID e nome da branch pela tarefa real; se branch/worktree já existir, inspecione e reutilize apenas se for sua. Nunca sobrescreva trabalho de outro agente, faça force-push destrutivo ou remova worktree com alterações. Em ambiente que já fornece checkout isolado, use-o em vez de criar outro. Reserve superfícies compartilhadas antes de editar package.json, workflows, migrations, regras de segurança e budgets. Não paralelize alterações dependentes de forma artificial; implemente trabalho independente enquanto outro CI roda.

## Validação e integração

1. Planeje pelo aceite da issue. Consulte os comandos existentes e as instruções normativas; não crie um novo runner ou orquestrador por conveniência.
2. Durante a implementação execute testes direcionados, `npm run ci:preflight` e `npm run check:quick` conforme aplicável. Antes do push, cumpra as verificações locais exigidas por CLAUDE.md e pelo plano de risco. Registre o que não pôde rodar.
3. Revise o diff, incluindo dependências transitivas, impactos em dados/segurança e rollback. Faça checkpoints locais e um push consolidado. Evite iniciar CI para commits parciais sem necessidade.
4. Abra PR draft com ID ARA no título e vínculo à issue. Promova para revisão apenas com escopo e testes locais completos. Acompanhe o run do SHA exato, corrija a causa de falhas e revalide; não repita indefinidamente falhas determinísticas.
5. Enquanto o CI roda, prossiga com outra tarefa independente em outra worktree. Não cancele benchmarks intencionalmente.
6. Antes do merge, respeite `npm run merge:gates -- <número>`, os quatro checks obrigatórios, a base atual e a autorização do proprietário. A Foundation 01 ainda não está ativa como quinto gate: não confunda report-only com proteção. Auto-merge e merge queue são alternativas a habilitar somente após aceite da ARA-11; nenhum agente deve habilitar, aprovar ou efetuar merge por conta própria. Infraestrutura, segurança, dados, permissões e release exigem decisão explícita.
7. Confirme integração na main e, quando aplicável, publicação da Demo pelo SHA. Registre evidências, limitações e rollback. Não promova Production. Remova apenas branches/worktrees próprias concluídas após confirmação de merge e autorização aplicável.

## Demo

Dois ambientes hospedados permanentes: arandu-demo e arandu (Production). O build Git da main pode continuar; a atribuição do domínio público da Demo deve ser condicionada à validação. ARA-15 deve confirmar configuração do projeto, SHA, schema, gates, smoke, concorrência e rollback antes de ativar promoção automática. Até lá, não promova deployments sem autorização; READY não é prova de elegibilidade. Não altere vercel.json compartilhado para bloquear um único projeto.

## Definição de pronto

- Escopo da issue completo, diff revisado, testes pertinentes realmente executados.
- Gates obrigatórios do candidato aprovados e evidências vinculadas ao SHA.
- Segurança, isolamento, integridade financeira, recovery e budgets preservados.
- Limitações e alterações administrativas explícitas.
- Sem nova ferramenta paga ou infraestrutura própria se recurso nativo suficiente existir.
- Aceite final pelo proprietário; nenhuma funcionalidade nova até ARA-16 aprovada.

Prompt padrão: "Implemente ARA-XX. Leia AGENTS.md, CLAUDE.md e docs/LEAN_ENGINEERING.md. Siga a issue, valide o escopo e entregue PR draft com evidências. Não faça merge nem altere configurações administrativas."
