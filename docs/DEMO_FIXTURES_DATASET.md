# Fixtures da demonstração: dataset declarativo (ARA-12)

Escopo: separa a **preparação de dados** (o que a história da Vitta Foods contém) da
**comprovação operacional** (o seed real pela API, com Auth, RLS, rate limit, auditoria,
Storage e jornadas). Nada aqui escreve no banco.

## Componentes

| Arquivo | Papel |
|---|---|
| `scripts/demo/dataset.mjs` | Dado sintético da história (RFQs, propostas, tarefas, documentos, ciclo de vida). |
| `lib/finance/demo-personas.mjs` | Personas (e-mails em domínio `.example`, RFC 2606). |
| `lib/demo/dataset-validator.mjs` | Validador puro: sintéticos, FKs, invariantes. Sem I/O. |
| `scripts/demo/dataset-manifest.mjs` | Confere (ou regrava com `--write`) o manifesto de hashes. |
| `tests/fixtures/demo-dataset/manifest.json` | SHA-256 das fontes e do PDF golden (binário determinístico). |
| `tests/unit/infrastructure/demo-dataset.test.mjs` | Dataset real válido, manifesto, determinismo e casos adversariais. |

## O que o validador garante

- Sintéticos: nenhum e-mail fora de `.example`/`.invalid`/`.test`; nenhum padrão CPF ou CNPJ.
- Personas e instituições referenciadas (tarefas, documentos, comentários, menções, facilities, fichas) existem.
- RFQs: chave única; proposta só de instituição convidada; vencedor convidado, com proposta e valor
  ao menos igual à demanda; pesos não negativos e com soma positiva; datas inteiras.
- Ciclo de vida: contratos referenciados (`acquiring`, `creditCurrent`) são chaves de RFQs decididas.

## Como validar

```sh
node --test tests/unit/infrastructure/demo-dataset.test.mjs
node scripts/demo/dataset-manifest.mjs            # confere o manifesto
```

Se um insumo mudar de propósito, rode `node scripts/demo/dataset-manifest.mjs --write` e revise
o diff do manifesto no PR. Mudança silenciosa de fixture falha o teste.

## Medição

- Carregar e validar o dataset: cerca de 5 ms + 3 ms nesta máquina (medição única, sem repetição estatística).
- Preparação fria do seed real (Supabase local + API + sanidade): **não medida** nesta rodada, porque o
  ambiente não tinha Docker. A meta de 120 s continua sem evidência até uma medição com `ARANDU_SEED_PROFILE_DIR`.

## Pendências (não feitas aqui)

- Chamar `validateDataset` no início de `scripts/demo/seed.mjs`, antes de qualquer escrita (exige rodar o seed).
- Importador controlado e cache declarativo: fora desta rodada. O cache existente de CI
  (`scripts/ci-demo/fixture.mjs`) é snapshot de banco e não foi alterado.
- `package.json` e `scripts/ci/discover-tests.mjs` não foram editados. O teste novo entra por `tests/unit/infrastructure/`.
