# Lean Engineering — fluxo operacional

> **Direção de produto:** `docs/ARANDU_PRODUCT_ENGINEERING_GUIDELINES.md` §46 rege evolução econômica; P-ARA-1 mantém backlog de produto, P-ARA-2 Foundation. Não introduzir gate global adicional, checklist universal ou revalidação desproporcional. Coordenar ARA-24/27/43/44 por contratos e ownership.

Decisão operacional atualizada em 02/12/2026: desenvolvimento de produto pode avançar em paralelo à Engineering Foundation. As pendências da Foundation continuam abertas até evidência de aceite; não bloqueiam toda funcionalidade automaticamente. Dependências reais, segurança, gates e controles de release continuam aplicáveis.

## Native First — decisão operacional de 10/12/2026

O proprietário decidiu priorizar recursos nativos do GitHub para integração contínua. ARA-49 / PR #444 é a trilha única para a Merge Queue. ARA-45 / ARA-46 / #448 são uma ponte de manutenção, não uma segunda autoridade permanente. Não construir outro controlador, App de merge, fila ou protocolo de autorização quando a proteção nativa atende ao requisito. Não ativar a escrita do piloto apenas por estar em main; aproveitar o que já existe somente se necessário, com merge vazio e sem risco de integração indireta.

- **Native First:** fila, concorrência, integração e revalidação da base delegadas ao GitHub; nenhuma atualização manual de branch como rotina depois da adoção.
- **Minimum Governance:** quatro gates existentes, evidência do SHA exato (HEAD da PR e candidato sintético do merge_group, com vínculo verificável entre eles), base efetiva atual e zero bypass. Não adicionar gate global, App de escrita ou cerimônia individual sem necessidade demonstrada e decisão explícita.
- **Autonomy by Default / Human by Exception:** após aceite operacional e autorização de política permanente, PR interna ordinária elegível segue automaticamente para a fila; alteração crítica continua exigindo decisão humana específica, verificável, no SHA autorizado. Nenhum agente aprova em nome do proprietário. Trust report-only não é enforcement. Não habilitar entrada automática ou fila de produto antes de provar que alterações críticas não podem contornar a autorização.
- **Operational First:** reaproveitar a evidência do sandbox AranduCompany/testes (runs 48442951076 positivo, 48443180122 negativo); não repetir o piloto básico. Reconciliar #444 com main atual, preservar CI pull_request e validar merge_group checks_requested no SHA sintético; provar composição, ordem, autorizações, identidade dos checks e bloqueios adversariais, sem reimplementar a fila. Começar com concorrência 1 e grupo de merge 1, somente checks verdes, mantendo cobertura. A fila nativa garante a base atual sem exigir que a branch do autor seja atualizada; qualquer ajuste da regra strict exige equivalência demonstrada e autorização administrativa, nunca intervalo desprotegido.
- **Entrega:** agentes concluem testes proporcionais, retiram suas PRs concluídas de draft, registram o SHA e evidências, e utilizam o caminho nativo autorizado (por exemplo gh pr merge em branch com fila exigida). Até o cutover, manter o fluxo seguro vigente; não armar merge nativo de PR crítica. Após canário do produto, desativar caminhos concorrentes de merge e retirar código transitório somente após comprovar substituição. Retentativa limitada de cancelamento/startup_failure pode permanecer como manutenção separada.
- **Métricas:** tempo de PR pronta até integração, CI repetido/cancelado, intervenções humanas e regressões; não criar outro dashboard para medir isso. Registrar links e evidências nas issues existentes. Não declarar operacional antes do canário protegido do produto. Não modificar Production, Demo hospedada, bancos ou deployments.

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
# tarefa nova: cria branch a partir da main
git worktree add ../arandu-ARA-NN -b chore/ara-nn-descricao origin/main
# tarefa com branch/PR já existente (ex.: ARA-10): sem -b
git worktree add ../arandu-ARA-10 chore/ara-10-lean-engineering
cd ../arandu-ARA-NN
git status --short
```
Exemplo: substitua ID e nome da branch pela tarefa real; se branch/worktree já existir, inspecione e reutilize apenas se for sua. Nunca sobrescreva trabalho de outro agente, faça force-push destrutivo ou remova worktree com alterações. Em ambiente que já fornece checkout isolado, use-o em vez de criar outro. Reserve superfícies compartilhadas antes de editar package.json, workflows, migrations, regras de segurança e budgets. Não paralelize alterações dependentes de forma artificial; implemente trabalho independente enquanto outro CI roda.

Ensaio de 30/11/2026 (ARA-10): duas worktrees criadas a partir de `origin/main`, cada uma com arquivo-sonda próprio; nenhuma enxergou o arquivo da outra, o checkout principal permaneceu limpo e ambas foram removidas depois (`git worktree remove`). Observação: `ci:preflight` classifica mudança só de documentação em `CLAUDE.md`/`AGENTS.md`/`docs/` desconhecido como classe D (política fechada); isso é esperado e não deve ser contornado.

## Linear ↔ GitHub (recurso nativo)

Usar a integração nativa do Linear com o GitHub, sem automação própria: ID `ARA-NN` no nome da branch ou no título da PR vincula a PR à issue; PR aberta/draft move a issue para In Progress, e merge move para Done somente se o fluxo do time estiver configurado assim — o proprietário deve revisar os estados automáticos em Linear Settings → Integrations → GitHub para que Done não ocorra antes da evidência de aceite. Esta sessão não tinha conector do Linear nem acesso administrativo, então a configuração efetiva não foi verificada aqui (a PR #384 não recebeu comentário do Linear).

## Validação e integração

1. Planeje pelo aceite da issue. Consulte os comandos existentes e as instruções normativas; não crie um novo runner ou orquestrador por conveniência.
2. Durante a implementação execute testes direcionados, `npm run ci:preflight` e `npm run check:quick` conforme aplicável. Antes do push, aplique a validação local proporcional de CLAUDE.md e registre o que não pôde rodar. O CI continua obrigatório no SHA candidato.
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
- Aceite da Foundation pelo proprietário após as evidências; funcionalidades independentes podem avançar em paralelo.

Prompt padrão: "Implemente ARA-XX. Leia AGENTS.md, CLAUDE.md e docs/LEAN_ENGINEERING.md. Siga a issue, valide o escopo e entregue PR draft com evidências. Não faça merge nem altere configurações administrativas."

## Responsabilidade pelo ciclo de PR

O agente responsável promove a PR de draft quando o trabalho estiver concluído e validado; draft intencional ou trabalho incompleto permanece. Um bloqueio externo não suspende etapas independentes. Automação de integração exige evidência operacional real e os gates do SHA exato; implementação e teste local são evidência parcial.
