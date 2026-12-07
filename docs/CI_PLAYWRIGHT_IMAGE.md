# Imagem oficial do Playwright nos jobs de navegador

Os grupos de navegador (`chromium`, `firefox`, `webkit`, `safari`) rodam em `ci-browser.yml`, job `browser`, dentro da imagem oficial do Playwright, em vez de instalar dependências do sistema por apt a cada job.

## Por que

O passo apt levava de 17 s a 519 s por job e causava timeouts do espelho, sem relação com o código (ver `docs/perf/ci-baseline-2026-12-01.md`).

## Como está fixado

- Imagem: `mcr.microsoft.com/playwright:v<versão>-noble@sha256:<digest>`.
- A versão da tag é a versão de `@playwright/test` no `package-lock.json`. O passo "Playwright version" falha se forem diferentes (`PLAYWRIGHT_IMAGE_VERSION`).
- O digest foi lido do registro do MCR (`Docker-Content-Digest`) para a tag `v1.65.2-noble`.
- `scripts/check-governance.mjs` exige digest de 64 caracteres e versão igual à do lockfile, via `scripts/sync-playwright-image.mjs`, que nomeia arquivo, versões e a correção.
- O gate `classify` (`scripts/ci/dependency-preflight.mjs`) executa essa conferência antes de qualquer job caro.
- `scripts/test-ci-browser-preparation.mjs` deriva a versão do lockfile; não há mais versão escrita à mão no teste.

## Como atualizar (sempre tag e digest juntos)

Quando o Dependabot abrir a atualização de `@playwright/test` (só o lockfile muda), o gate reprova com a correção exata. Na branch da atualização:

```bash
npm run sync:playwright-image
```

O comando lê o `Docker-Content-Digest` da tag `v<versão>-noble` no MCR (leitura pública, sem token) e reescreve, de uma vez, a tag, o digest e `PLAYWRIGHT_IMAGE_VERSION` em `ci-browser.yml` e `ci-full.yml`, além da nota deste arquivo. Depois rode `npm run check:all` localmente e revise o diff.

Verificação offline, sem rede: `node scripts/sync-playwright-image.mjs --check`.

Referência de leitura manual do digest: `curl -sD - -o /dev/null -H "Accept: application/vnd.oci.image.index.v1+json" https://mcr.microsoft.com/v2/playwright/manifests/v<versão>-noble` e copie `docker-content-digest`. O procedimento e o inventário completo das dependências sincronizadas estão em `docs/CI_DEPENDENCY_SYNC.md`.

## O que não mudou

Os grupos de navegador, os recibos por SHA, run e tentativa, a verificação de lançamento dos navegadores (`scripts/verify-ci-browsers.mjs`) e os testes continuam os mesmos.

## Presentation

O job `presentation` (em `ci-full.yml`, duas partes por motor) usa a mesma imagem fixada por digest, com a mesma guarda de versão e o mesmo passo de verificação de motores (`npx playwright install` + `scripts/verify-ci-browsers.mjs`, obrigatórios). Saíram do job o cache de binários do Playwright, o `apt` de dependências do sistema e o salvamento do cache. `scripts/test-ci-browser-preparation.mjs` e `scripts/check-governance.mjs` impedem a volta dessas etapas.

O caminho rápido (`ci.yml`, job `validate` para as classes A/B/C) ainda instala Chromium com cache próprio. Ele não recebe a imagem por enquanto: a imagem é pesada e PRs apenas passivas não precisam de navegador. Uma troca exigiria `container:` condicional, o que só se justifica com medição de execuções desse caminho.
