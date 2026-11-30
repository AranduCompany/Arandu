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
