# Bundle headroom — previews financeiros

> **Política vigente (ARA-14, decisão do proprietário em 30/11/2026).** Tamanho de
> build e de bundle não é condição de reprovação. Todos os limites e indicadores
> abaixo (JS total e agregado, arquivo/chunk, rota, CSS, imagem, total e peso por
> jornada, envelope de capacidade) são **referências históricas**: excedê-los gera
> **AVISO** em `npm run check:build-size` e em `npm run check:perf-journeys -- --check`,
> sem falhar o CI. Os números desta página são preservados como histórico para
> otimização posterior; não são novos tetos.
>
> Continuam reprovando: build inválido ou ausente (`dist`, `reports/bundle-profile.json`),
> evidência obrigatória ausente (jornada sem medição ou sem baseline), cache quente
> que baixa JS da rede, erros funcionais, segurança, integridade de artefatos e os
> quatro gates. Limites de plataforma, quotas, banco, upload e rate limit não mudam.
> Não há refatoração destinada apenas a reduzir bundle nesta etapa.

Medição local em 04/10/2026, baseline `pilot` `7a0a839776bdaf1e95e6a67505f5f49289c51a59`.

O preview financeiro deixa de habilitar implicitamente o sandbox. O projeto
independente `arandu-demo`, `build:demo`, os previews com `ARANDU_DEMO_MODE=true`
e a apresentação com `ARANDU_PRESENTATION_MODE=true` continuam habilitando a
demonstração. Ambientes com Supabase próprio continuam recusando o sandbox.
Nenhuma rota financeira, transporte, renderer ou função de domínio foi removida.

| Build | JS total | Maior chunk | Margem até 800.000 |
| --- | ---: | ---: | ---: |
| Preview anterior, sandbox implícito | 798.135 | 88.484 | 1.865 |
| Preview financeiro, sandbox explícito | 426.007 | 82.324 | 373.993 |
| Demo independente / preview demonstrativo explícito | 798.135 | 88.484 | 1.865 |

**A demo ainda precisa de headroom próprio.** Esta mudança separa superfícies;
não reduz os 798.135 bytes do build demonstrativo. A meta de 750 KB é atendida
pelo preview financeiro. Não se deve acrescentar P1.4 ao sandbox legado para
consumir sua margem residual; ele já não é a demonstração canônica.

Os limites de JS total (800.000) e maior chunk (100.000), module semantics,
preload, thresholds de desempenho, retries e browsers permanecem iguais.
O CI mantém a verificação de preview demonstrativo explícito e acrescenta a
verificação de preview financeiro sem páginas ou motor fictício.

## Reprodução

```bash
VERCEL_ENV=preview npm run build
npm run check:build-size
node scripts/test-demo-mode.mjs --dist
npm run check:dist-assets

ARANDU_DEMO_MODE=true VERCEL_ENV=preview npm run build
npm run check:build-size
node scripts/test-demo-mode.mjs --dist --expect-demo

npm run build:demo
npm run check:build-size
```

Cada build escreve `reports/bundle-profile.json`, fora de `dist`, com bytes
reais dos chunks publicados, imports estáticos/dinâmicos, entrypoints, closure
estática sem contagem dupla, módulos duplicados e grupos demo/terceiros/virtuais.
`renderedLength` é um sinal de atribuição do bundler, não um tamanho minificado
exato por módulo. O `check:build-size` segue sendo a medição autoritativa: ele
inclui também os assets copiados depois do Vite. O perfil é diagnóstico e não
altera chunking ou execução.

O maior chunk anterior (`workspace`, 88.484 bytes) pertence à demo. `company`
(~82 KB) agrega contratos, relacionamento, integrações e SSO. `rfq` (~80 KB)
agrega RFQ e policy. O chunk chamado `preload-helper` contém também `products`
e `core`; seu nome não implica que todo seu tamanho seja runtime de preload.
Os módulos de demo desaparecem do preview financeiro e já estavam ausentes
da produção financeira. Esses são os próximos candidatos a divisão por
capability para reduzir downloads por rota, independentemente do teto total.

Desempenho WebKit p95, mobile startup e E2E precisam ser verificados pelos
jobs `validate` e `presentation` no HEAD da PR. Build e testes de fronteira
locais não substituem esses resultados.

## Hard limit × healthy operating envelope (Guideline v3 §24) — 05/10/2026

Medição local da baseline de reconciliação v3 (`pilot@d828a44` + Vite 8.3.2), com
`ARANDU_SITE_URL` igual ao CI. O **hard limit** é o que `check:build-size` aplica e
**não foi alterado**. O **healthy operating envelope** proposto aqui é ≥ 10% de margem
sobre cada hard limit (JS total ≤ 720.000; maior chunk ≤ 90.000): abaixo dele, nova
capability de peso material precisa trazer modularização, lazy loading, split de
superfície ou remoção de duplicação (v3 §24.2).

| Build | JS total | Margem até 800.000 | Margem % | Maior chunk | Margem até 100.000 | Dentro do envelope? |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Produção/preview financeiro (`npm run build`) | 426.174 | 373.826 | 46,7% | 82.324 (`company`) | 17.676 (17,7%) | sim |
| Demo independente (`npm run build:demo`) | 799.005 | **995** | **0,12%** | 89.125 | 10.875 (10,9%) | **não** |

Variação frente à medição da #125 (05/10, Vite 8.3.1): financeiro 426.007 → 426.174
(+167); demo 798.838 → 799.005 (+167) — o delta é do Vite 8.3.2, não de código do produto.

**Technical capacity risk (demo).** A demo independente está 995 bytes abaixo do hard
limit de JS total. Qualquer acréscimo ao sandbox legado ou à demo — inclusive P1.4 — falha o
CI. Ação recomendada, fora desta rodada: dividir `workspace`/central de comando por rota ou
aposentar o sandbox legado quando a demo canônica (Supabase DEMO) existir. **Não** aumentar o
limite para fazer CI passar. O build financeiro, que é o que vai para Pilot/Produção, tem
folga confortável.

## Consolidação `main` canônica — 06/10/2026 (modelo vigente)

Medição local (`ARANDU_SITE_URL` como no CI, Vite 8.3.2) da árvore consolidada
(`pilot@2241d3b` + #135). Antes = árvore consolidada sem as mudanças desta rodada.

**Causa do problema.** `check:build-size` somava todo JS do `dist` contra um único
teto de 800.000 bytes. No build do sandbox legado esse total é o **produto**
(o mesmo publicado em Oficial, Staging e Demo canônica) **mais** a camada do
sandbox (`finance/demo/**`, nunca carregada fora de `/demo`). Com 331 bytes de
margem, as capabilities novas eram retiradas do build demonstrativo
(`productionOnly` e `...(__ARANDU_DEMO__ ? {} : {...})` em `finance/app.js`) —
o teto agregado produzia divergência de produto. E o total não media o que o
usuário baixa: abrir Tarefas carregava 292 KB porque `company.js` importava
estaticamente contratos, relacionamento, policy, integrações e SSO.

**Correção arquitetural (sem relaxar o hard limit do produto):**

1. Code splitting por capability em `finance/src/views/company.js`: cada tela
   carrega sob demanda só o módulo que usa; `lazyDocuments` saiu de `rfq.js`
   (que puxava RFQ + policy) para `shared.js`.
2. As seis telas pós-contrato existem em **todo** build (não há mais exclusão por
   modo de build).
3. `scripts/build-size.mjs` mede duas superfícies e as rotas:

| Métrica | Hard limit | Mudança |
| --- | ---: | --- |
| `javascript` — superfície de **produto**, em todo build | 800.000 | **inalterado** (agora também no build do sandbox) |
| `sandboxJavascript` — chunks 100% `finance/demo/**` | 330.000 | **novo, congelado** no medido (327.597): o sandbox não cresce; sai inteiro quando `arandu-demo` migrar |
| `largestRouteJavascript` — união do fechamento estático do app + tela | 250.000 | **novo**; a baseline (294.754, `company`) teria falhado |
| `largestJavascript`, `css`, `largestCss`, `total`, `largestImage` | iguais | inalterados |
| aviso acima de 90% de qualquer limite | — | novo (envelope saudável, §24.1) |

Justificativa da separação: o teto agregado misturava duas superfícies com
ciclos de vida opostos (produto, que cresce com o roadmap; sandbox legado,
congelado e com aposentadoria decidida). Nenhum byte de produto ganhou folga:
o produto continua com 800.000, agora verificado inclusive no build do sandbox,
e o sandbox perdeu a capacidade de crescer. O total do build do sandbox passa a
ser ≤ 800.000 + 330.000 por construção — declarado aqui, não silencioso.

| Build | Produto JS (antes → depois) | Sandbox JS | Maior rota (antes → depois) |
| --- | ---: | ---: | ---: |
| Produto (`npm run build`: Oficial, Staging, Demo canônica) | 429.626 → 434.083 (54% do limite) | 0 | 294.754 `company` → 212.021 `rfq` |
| Sandbox legado (`npm run build:demo`) | 472.072 → 478.349 | 327.597 (99% do congelado, aviso esperado) | 294.754 → 212.021 |

Rotas (build de produto, depois): `rfq` 208.624 · `company` 152.730 (era 292.000) ·
`provider` 151.272 · `passport` 142.223 (era 220.000) · `dashboard` 129.072 ·
telas pós-contrato ≈ 88.300 cada. Teste: `scripts/test-build-size.mjs`
(em `check:platform`).

Próximos candidatos: `rfq.js` importa `policy.js` (48 KB) estaticamente; a
demo canônica (`ARANDU_ENV=demo`) já usa o build de produto, com 366 KB de margem.

## 2026-11-03 — rotas de negociação e portal (perfil de `reports/bundle-profile.json`)

Diagnóstico: nenhum módulo duplicado entre chunks; o peso é texto de interface. Os ganhos vieram de **acoplamento estático indevido** entre rotas.

| Medida (build de produto) | Antes (`main@82270d4`) | Depois | Causa |
|---|---|---|---|
| Maior rota (`rfq`) | 230.598 | 208.424 | `passport.mjs` (fotografia do Passport, cartão secundário) e `policy.mjs` (um rótulo do modo policy) passaram a carregar sob demanda |
| Rota do portal da instituição (`provider`) | 203.841 | 162.397 | `greeting` movido para `core.js`: o portal deixou de importar o Painel do comprador e `entities` |
| JavaScript total do produto | 774.162 | 775.907 | +1,7 KB: fronteiras de chunk novas e o atalho do Copilot no quadro (código deslocado não é redução) |
| JavaScript total (build de demonstração) | 793.771 | 794.624 | idem; sandbox inalterado |

Também: `brDay` (`lib/finance/format.mjs`) substitui seis formatadores de data idênticos; código morto removido (`frag`, `slugKey`, `unitSuffix`, `providerFeeFacts`); a negociação lê a lista de propostas externas **uma vez** ao abrir (antes: até três leituras).

Não avaliado por falta de benefício demonstrado: `company.js` (já dividido por tela), presenters do servidor além do formatador e `rfq.js` como um todo (67 KB renderizados, mas coeso por abas; dividir sem mudança funcional só deslocaria bytes).

## Correção de 04/11/2026 — motor do sandbox contado como produto

**Sintoma.** Depois da #323, o build demonstrativo (`ARANDU_DEMO_MODE=true npm run build`)
falhou com `javascript: 803721 > 800000`, enquanto o build regular ficou em 777.284.
Antes da #323, a Demo estava em 798.352 (99,8% do teto).

**Causa medida.** No navegador, `lib/finance/workflow.mjs` (1.763 B) só é importado por
`finance/demo/engine.js`. O Rollup embutia o módulo no chunk do motor (55.418 B), e
`sandboxChunk()` só classifica como sandbox os chunks 100% `finance/demo/**`. Com isso,
o motor inteiro contava como **produto** no build Demo. Esse era o grosso da diferença
de ~26 KB entre os dois builds. Os +5.344 B do Radar de Prazos (#323) apenas
ultrapassaram o teto.

**Correção.** `vite.config.js` coloca `workflow.mjs` em chunk próprio (`manualChunks`).
O algoritmo de medição não mudou e o teto de produto (800.000) também não. O teto do
sandbox foi corrigido para o tamanho real medido do sandbox com o motor: 382.400.

| Build | Produto antes | Produto depois | Sandbox antes | Sandbox depois |
|---|---:|---:|---:|---:|
| Demo (`ARANDU_DEMO_MODE=true`) | 803.721 (FALHA) | 749.336 | 327.941 / 330.000 | 382.389 / 382.400 |
| Regular (`npm run build`) | 777.284 | 777.284 | 0 | 0 |

A soma produto+sandbox da Demo passou de 1.131.662 para 1.131.725 (+63 B de cabeçalho
do chunk novo). Nenhum byte de produto foi removido nem escondido. O sandbox continua
congelado e sai inteiro com a migração de `arandu-demo`.

**Lacuna de detecção (handoff para o dono dos workflows).** O job `fast` de
`.github/workflows/ci.yml` (riscos A/B/C) roda só `npm run build && npm run
check:build-size`. O orçamento do build demonstrativo só é medido no caminho `full`
(risco D). Proposta proporcional: no `fast`, quando o diff tocar `finance/**`,
`lib/finance/**`, `demo/**` ou `vite.config.js`, rodar também
`ARANDU_DEMO_MODE=true npm run build && npm run check:build-size`. Isso custa um build
Vite (~2 s local) e não exige Playwright extra.

## 2026-11-05 — Auditoria Arandu 8.0 (meta 650 KB)
Medido sobre `main@8837d8f` (795.004 bytes):
- **Alcançabilidade**: a partir de todos os `<script>` dos HTML de `dist` e seguindo imports estáticos e dinâmicos, os 84 chunks são alcançáveis — **0 byte morto**.
- **Duplicação**: nenhum módulo em mais de um chunk (perfil); nenhum literal ≥ 50 caracteres repetido entre chunks; nenhuma janela de 4 linhas idênticas entre arquivos de `finance/src`.
- **Minificação**: terser (`passes=2`) sobre o output atual reduz 422 bytes (0,05%) — sem ganho de configuração.
Conclusão: o JS é código de funcionalidade alcançável, majoritariamente texto de interface. **650 KB não é atingível sem remover capacidades**, o que a missão proíbe. Este lote adicionou ~1,7 KB (paginação da carteira e obrigações abertas): 796.721 / 800.000.

## 2026-11-05 — Proposta de reavaliação do orçamento (histórico; aplicada com condições na seção seguinte)
Situação após integrar sinais v8 no Contract 360 e obrigações no Relationship 360: **798.706 / 800.000** (1,3 KB livres).

- **Motivo**: a auditoria Arandu 8.0 mostrou 0 byte morto, 0 duplicação e ganho desprezível de minificação; o total é a soma de todos os chunks, inclusive os carregados só sob demanda (Copilot, policy, SSO, governança), enquanto a experiência depende do que cada rota carrega (maior rota 155 KB de 250 KB).
- **Impacto de manter 800 KB total**: nenhuma capability nova de frontend cabe sem remover outra; missões de produto (portal institucional, renovação, documentos) ficam bloqueadas por número, não por desempenho.
- **Alternativas**: (1) manter e exigir remoção compensatória por capability; (2) orçamento por rota/carregamento inicial (já medido: `largestRouteJavascript`) como hard limit e o total como alerta; (3) elevar o total para 900 KB mantendo a maior rota em 250 KB e o sandbox congelado.
- **Proposta**: (2) — o que afeta o usuário é o JS da rota visitada; o total vira sinal de crescimento a revisar a cada PR. Métricas atuais: maior rota 155.301; total 798.706.
- **Decisão**: do proprietário. Este documento não altera `scripts/build-size.mjs`.

## 2026-11-05 — Política vigente: agregado como indicador de capacidade + peso real por jornada

Aprovada pelo proprietário com condições (não é desabilitar a verificação). Três
coisas diferentes, medidas separadamente:

| O que | Natureza | Onde | Regra |
| --- | --- | --- | --- |
| Agregado de JS do produto (800.000 B) | **Indicador de capacidade** do catálogo | `CAPACITY` em `scripts/build-size.mjs` | Acima de 800.000 só passa com entrada em `docs/perf/bundle-growth-log.json` (valor aceito ≥ medido, justificativa ≥ 40 caracteres, data de uma baseline de jornadas registrada). Crescer além do último aceito exige nova entrada. Segue como AVISO visível em todo build. |
| Rota, arquivo, CSS, imagem, total | **Hard limits** de performance | `LIMITS` | Inalterados: rota 250.000, arquivo JS 100.000, CSS 650.000, maior CSS 170.000, maior imagem 750.000, total 3.000.000. |
| Sandbox legado | **Hard limit** congelado | `LIMITS.sandboxJavascript` | 382.400, inalterado. |
| Peso real por jornada | **Baseline com tolerância proporcional** | `scripts/perf/measure-journeys.mjs`, `docs/perf/journey-js-baseline.json` | Ver abaixo. |

### Por que medir jornadas

`largestRouteJavascript` é o fecho **estático** de imports; não vê `import()`
disparado pela tela. A medição real mostrou a diferença: o fecho estático maior
é 155.301 B (rfq), mas Relationship 360° carrega **237.964 B** numa única tela
(painéis carregados sob demanda). Code splitting pode, portanto, esconder peso
do check estático; o check por jornada fecha essa porta.

### Medição (`npm run perf:journeys`, `npm run check:perf-journeys`)

Chromium sobre `dist/`, servidor local com o cache de produção de `vercel.json`
(`/assets` imutável por 1 ano, HTML revalidado por ETag, gzip). API simulada no
próprio servidor (sem `page.route`, que desligaria o cache HTTP). Cada jornada
roda com contexto limpo (**cache frio**) e repete no mesmo contexto (**cache
quente**). Registramos, sem misturar:

- **decodedBytes** — JS descomprimido único que a jornada carrega (tamanho em `dist/`);
- **transferBytes** — bytes na rede (gzip + cabeçalhos); 0 quando veio do cache;
- **executedBytes** — JS coberto por execução (cobertura V8 por bloco);
- requisições, tempo de script (CDP `ScriptDuration`: parse + compilação + execução), `TaskDuration`, LCP, CLS e DCL.

Bytes publicados (build-size) ≠ bytes transferidos ≠ bytes executados.

Proteções (falham o check e o E2E `tests/e2e/perf-journey-weight.spec.js`, só Chromium desktop):

1. JS inicial e acumulado de cada jornada ≤ baseline + 5% (ruído de build).
2. Requisições de JS ≤ baseline + 10% (mínimo +1).
3. Cada tela da jornada carrega ≤ 250.000 B de JS **real** (o limite por rota existente, agora também sobre imports dinâmicos).
4. Cache quente baixa 0 B de JS (cache imutável preservado).
5. Jornada nova ou removida exige baseline; baseline só muda com `--update --reason "…"` (≥ 20 caracteres), que acumula histórico.

Tempo de script e métricas de experiência são registrados, não bloqueiam
(laboratório, ruidosos); não são SLA.

### Medições de 05/11/2026 (Chromium 1243, laboratório local, API simulada)

| Jornada | JS inicial | JS acumulado | Req. | Rede (frio) | Executado | Rede (quente) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Comprador: painel → tarefas | 151.904 | 179.973 | 29 | 73.814 | 46.353 | 0 |
| Instituição: portal → proposta | 130.466 | 137.261 → 138.474 | 25 | 53.680 → 54.164 | 54.764 | 0 |
| Portfolio | 135.277 | 135.277 | 14 | 54.109 | 51.102 | 0 |
| Contract 360 | 193.190 | 193.190 | 25 | 81.937 | 77.749 | 0 |
| Relationship 360° | 237.964 | 237.964 | 26 | 96.027 | 79.248 | 0 |
| Obrigações: radar → covenants | 110.642 | 117.628 | 21 | 48.482 | 37.629 | 0 |
| Renovação: contrato → negociações | 193.190 | 243.754 | 36 | 100.870 | 44.725 | 0 |

Antes → depois do lote (onboarding pela renegociação, histórico documental,
roteiro guiado): agregado 798.706 → 804.677 B (+5.971, registrado no log de
crescimento); jornadas iguais, exceto Instituição +1.213 B (+0,9%), dentro da baseline.
Relationship 360° (95% do limite por tela) e Renovação acumulada são os pontos
de atenção para o próximo lote.
