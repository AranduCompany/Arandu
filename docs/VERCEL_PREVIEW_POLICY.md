# Política de deployments automáticos da Vercel (v3.8, 21/10/2026)

## Regra

`vercel.json` → `git.deploymentEnabled`:

```json
{ "main": true, "docs/**": false, "**": false }
```

Semântica documentada pela Vercel (`git.deploymentEnabled`, consultada em 21/10/2026):
- os padrões usam minimatch;
- uma branch sem regra casada **é publicada** (default `true`);
- se a branch casa várias regras e **ao menos uma é `true`**, há deployment.

Efeito:
- `main` casa `main: true` e `**: false`, portanto continua publicando os releases.
- Qualquer outra branch (`claude/*`, `codex/*`, `feature/*`, `fix/*`, `chore/*`,
  `agent/*`, `integration/*`, `docs/*`, `dependabot/*`, `pilot`) casa apenas regras
  `false` e não gera preview automático. Isso vale nos três projetos ligados ao
  repositório (`arandu`, `arandu-demo`, `arandu-pilot`), que leem o mesmo `vercel.json`.

O que não muda:
- os quatro checks obrigatórios do GitHub (`database`, `deploy-boundaries`,
  `validate`, `presentation`), que não dependem de preview Vercel;
- rewrites, cron, headers, CSP e funções;
- a proteção da `main`.

Não usamos `ignoreCommand`: um build cancelado nessa etapa ainda pode contar na quota.

## Teste

`npm run check:vercel-routing` (`scripts/check-vercel-api-routing.mjs`) avalia as
regras com a semântica acima e cobre:
- `main` publica;
- nomes reais de branches não publicam;
- política antiga (sem `**`) falha;
- `main: false` falha;
- `deploymentEnabled: false` global é proibido;
- padrão fora do subconjunto avaliado (literal, `x/**`, `**`) falha até o avaliador
  ser estendido.

O teste não substitui observação: a efetividade deve ser registrada pelo
comportamento real da Vercel no primeiro push após a integração.

## Quando um preview for necessário

Preview passa a ser exceção. Opções, em ordem:
1. Validar localmente (`npm run build`, E2E, `npm run design:capture`).
2. Deploy manual autorizado pelo owner, fora do fluxo automático.
3. Liberar temporariamente uma branch específica numa PR própria (`"feature/x": true`),
   removendo a regra antes do merge.

Nenhum agente libera branch ou faz deploy manual sem autorização.

## Reversão

Remover a linha `"**": false` de `vercel.json` restaura a política anterior
(`main` publica, `docs/**` bloqueado, demais branches com preview) e ajustar o
teste correspondente. É uma reversão só de configuração, sem efeito em dados,
banco ou segredos.

## Production manual (19/11/2026)

O texto acima rege a política compartilhada de branches no `vercel.json`, especialmente a Demo. A exceção operacional **por projeto** é o Vercel `arandu` (produção), agora configurado para ignorar builds automáticos com `commandForIgnoringBuildStep = "exit 0"` e `autoAssignCustomDomains = false`. A Demo `arandu-demo` mantém o build automático da `main`.

O projeto `arandu-pilot` foi excluído; referências antigas a três projetos neste documento são históricas. Não edite o `git.deploymentEnabled.main` compartilhado para bloquear Production, porque isso bloquearia também a Demo. A publicação para clientes é manual, em dois passos (stage protegido, depois promoção com aprovação separada), conforme [PRODUCTION_MANUAL_RELEASE.md](PRODUCTION_MANUAL_RELEASE.md).

## Smoke da Demo pública (pós-promoção)

O job `Demo pública / smoke pós-promoção (manual)` de `ci.yml` **não roda em push
para `main`**. Um merge não publica a Demo; o domínio `arandu-demo` só passa a
servir um SHA depois de promoção autorizada. Para validar o domínio público,
execute `workflow_dispatch` com `public_demo_smoke=true` e `expected_sha` igual ao
SHA promovido de 40 caracteres. O smoke continua exigindo identidade do release
(`commit == expected_sha`), `environment=demo`, `datasource=supabase`, ausência de
`misconfigured`, nove personas e a página de login. Não há `continue-on-error`.
