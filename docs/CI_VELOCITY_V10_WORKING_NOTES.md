# Velocity 10 — alterações e evidência parcial

Estado: trabalho incompleto; não há evidência de redução de 80% nem autorização para declarar a missão concluída. Base inicial `8492b5a602898a9391bd25f763bd6bae81957237`; PR concorrente #374. Não altera quotas, rulesets, ambientes, release ou migrations.

## Baseline consultada em 2026-11-30

As 15 PRs integradas mais recentes eram #375, #372, #371, #370, #369, #368, #367, #365, #364, #363, #362, #361, #360, #359 e #358. A mediana entre abertura e merge foi 5.170 s (86 min 10 s); p95 empírico por nearest-rank, 327.091 s. Amostra pequena, misturando escopos e incluindo espera de revisão/fins de semana: **não é tempo de CI**. A #374 permanecia aberta. Dados: `gh pr list --state merged --limit 15 --json number,createdAt,mergedAt`.

O run [46423266540](https://github.com/lucasweber1202/Arandu/actions/runs/46423266540) teve reexecução parcial: a listagem de jobs da última tentativa inclui tempos anteriores à criação dos jobs herdados. Não subtrair esses horários como fila da mesma tentativa. A integração executada das 13:12:27 às 13:29:12 UTC levou 1.005 s. O diagnóstico anterior registra 529 s de backpressure e ~621 s de seed; esses dados ainda não foram reproduzidos nesta branch. `scripts/ci/velocity-report.mjs` trata jobs herdados e deve ser usado por tentativa.

## Implementação neste lote

- `package.json` só deixa de ser crítico quando uma comparação JSON do conteúdo da base e do candidato comprova que a única mudança é inserir, sem alterar ou reordenar comandos anteriores, chamadas exatas `node scripts/test-*.mjs` para arquivos adicionados no mesmo diff. Cada teste é classificado por sua própria regra; remoções, renomes, shell, dependências e scripts modificados continuam D. Falta de conteúdo da base falha fechado. Isso não altera a política do restante do diff.
- Descoberta aditiva em `tests/unit/<domínio>/*.test.mjs`: ordem determinística, domínios fechados, recusa entradas inesperadas e symlinks, exige um teste conhecido e falha em seleção vazia. `npm run test:unit`, `npm run test:unit:domain -- portfolio` e `npm run check:quick`. O gate `check:finance` executa a descoberta; a cadeia histórica permanece intacta. Exclusão de testes existentes, seleção automática por grafo e migração da cadeia ainda não foram implementadas.
- A integração efêmera verifica o SHA de merge candidate (`github.sha`) como as demais verificações. O resultado rejeita SHA testado distinto do esperado. Não confundir essa integração com evidência hospedada.

## Reprodução de classificação

Diffs históricos reais analisados com a política candidata: #370 D (migração/release, limpeza e testes); #371 D (registro de crescimento); #374 D (matriz, registro de crescimento e novo teste de interface ainda sem pureza comprovada); #375 D (contrato de integração). Na #374 o registro aditivo em `package.json` isoladamente deixa de forçar D; os demais motivos continuam. O resultado antigo era D nos quatro casos. Nenhuma destas reproduções é uma medição de tempo pós-mudança.

| Métrica | Antes | Depois medido | Redução | Evidência |
|---|---:|---:|---:|---|
| Abertura até merge, 15 PRs | mediana 5.170 s | não medido | não comprovada | GitHub PR metadata |
| Integração #374, tentativa final | 1.005 s | não medido | não comprovada | jobs do run acima |
| Documentação, frontend, cálculo, backend e publicação Demo | sem amostra comparável por classe | não medido | não comprovada | pendente execução do CI no SHA candidato |

## Limites de coordenação

Claude continua responsável por UI, estilos e testes de interface; este lote altera CI, scripts de teste, `package.json` e documentação de CI. `package.json` também é alterado pela #374: resolver o conflito preservando ambas as inclusões em `check:finance`; executar discovery, teste de refinanciamento e gate completo após integração. Worktrees/branches separadas; não usar force push; não alterar branch do outro agente. Não habilitar auto-merge ignorando revisão ou proteção. Antes de publicar usar `npm run ci:preflight` com árvore limpa e base atualizada; é plano, não autorização de merge.

## Restante

A separação PR/main/release, eliminação do gargalo de seed, seleção por impacto de domínios, fixtures efêmeras, métricas comparáveis, classificação estrutural mais ampla e validação integral do SHA final seguem pendentes. O caminho rápido ainda executa `check:all`, build e navegador; logo não se deve projetar o objetivo de 80% a partir deste lote. Não afrouxar o orçamento de bundle nem tornar a matriz normativa passiva apenas pela extensão do arquivo.

## Continuidade — classificação e main

Reprodução local sobre `main@8492b5a6` e #374 `f0c579be`: #370 permanece D; #371 passa de D para C; #374 passa de D para B, com 5 de 33 suítes financeiras Chromium selecionadas (central, external-proposals, negotiation-board, portfolio e procurement); #375 permanece D porque o contrato introduz semântica de API e permissões. A diferença é seleção, não uma duração medida. O grafo foi construído sobre a árvore real da #374. Uma nova alteração nessa PR exige nova reprodução.

A main é reclassificada no diff integrado e executa os gates aplicáveis no próprio SHA; exige execução anterior da mesma CI, evento push na main, bem-sucedida no SHA anterior. Ausência de evidência, API indisponível, histórico inconsistente e outros casos não comprovados retornam D. Pushes da main não cancelam outros pushes; release manual e agenda continuam D. Sem alterações em rulesets ou hospedagem.

Limitações: o caminho rápido continua executando `check:all` e builds; a descoberta unitária permanece conservadora em C; a regra histórica para scripts puros ainda precisa de análise transitiva mais forte. Não foram implementadas fixtures para substituir seed nem executado benchmark pós-mudança comparável. Os resultados da [execução integral anterior da PR #376](https://github.com/lucasweber1202/Arandu/actions/runs/46432626922) referem-se ao commit anterior, não comprovam o novo commit.

O relatório `node scripts/ci/velocity-report.mjs lucasweber1202/Arandu 46432626922 ...` mediu 1.026 s de duração da tentativa e estimou 77 runner-minutes no run integral do commit anterior; 0 reruns. A classificação e o caminho crítico ficaram `null` no relatório por ausência de recibo/topologia suficiente: não inferir esses campos. Ainda não há medição equivalente do novo caminho rápido.

## Velocity 10.1 — evidência local limitada

No mesmo ambiente local, `npm run check:all` anterior ao caminho passivo levou 79,920 s; a verificação de um commit sintético contendo apenas alteração de README levou 0,059 s antes da inclusão obrigatória da verificação de governança; essa medida não representa o caminho final para README. As medições cobrem etapas diferentes: a antiga também cobre todo o código e os gates locais; a nova valida somente o diff passivo. Não incluem inicialização de runner, checkout, navegador, fila ou custo de Actions e não são uma comparação de wall-clock do CI. O teste sintético é repetível com `scripts/ci/test-passive.mjs`, mas esse harness inclui também casos negativos e preparação Git. Não há medição pós-mudança da integração, seed, publicação Demo ou runner-minutes.

A revisão constatou que `accepted` do registro de crescimento afeta o agregado aceito no gate de tamanho; essa alteração passou de A para D. Imports dinâmicos nos testes históricos da #314 e uma dependência financeira transitiva do presenter de tarifas também escalam para D até que a análise possa prová-los seguros. Estas mudanças intencionalmente limitam os ganhos anteriores da Velocity 10. A fixtures de seed, seleção de testes de produto, builds e publicação da Demo após gates permanecem pendentes.

Após preservar a verificação de governança para README, a validação inicial do diff passivo de um commit sintético contendo só `CHANGELOG.md` levou 0,052 s localmente, antes de incluir o scanner de credenciais. O antigo `check:all` local levou 79,920 s, mas esses tempos representam trabalhos diferentes e excluem setup/filas/navegador; não são comparação de CI nem comprovam redução percentual de wall-clock. README também executa `scripts/check-governance.mjs` e não está representado nessa medida.

Risco residual de confiança: o classificador e o workflow são carregados do candidato e não constituem por si só uma âncora independente contra alteração maliciosa da própria política. Requer revisão protegida e, para garantia técnica independente, um workflow confiável obrigatório fora do controle da PR e configuração administrativa autorizada. A publicação automática da Demo também não foi condicionada a gates neste lote; a integração Git/configuração do projeto teria de ser inspecionada e uma alteração administrativa específica aprovada antes de ativar um caminho de publicação controlado.

Medição adicional local do caminho final para um commit sintético de README, em worktree do repositório com o gate de governança real: 0,153 s. Não inclui checkout, fila, instalação de runner nem os quatro contextos no Actions; não é benchmark de CI completo.

Após incluir o scanner de credenciais, a medição local final em worktree do repositório foi de 0,363 s para README (inclui governança e scanner) e 0,234 s para CHANGELOG (inclui scanner). São medições de uma etapa, não duração total do Actions nem garantia de redução percentual.
