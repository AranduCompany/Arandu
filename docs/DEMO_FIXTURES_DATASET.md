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

## Importador controlado (ARA-12)

- `lib/demo/dataset-importer.mjs` (puro): recusa destino que não seja Supabase local descartável
  (`ARANDU_DEMO_IMPORT_TARGET=disposable-local`, `ARANDU_ENV=demo`, `ARANDU_DEMO_CONFIRM=local`), dataset
  com violações do validador, ou insumo/binário divergente do manifesto. Gera snapshot JSON canônico com digest.
- `scripts/demo/dataset-import.mjs`: planeja por padrão; `--out <caminho absoluto novo>` grava o snapshot.
  Não executa SQL. A escrita no banco continua sendo do seed real pela API.
- `scripts/demo/seed.mjs`: `main()` valida o dataset antes de qualquer leitura ou escrita e falha fechado.
  Com o dataset atual, o comportamento não muda.

## Medição e pendências

A medição histórica fria do seed foi cerca de 651 s; o perfil anterior atribuiu
aproximadamente 534 s à espera por rate limit. A meta de 120 s não foi atingida.
O cache v2 de snapshot foi desativado porque o manifesto junto do SQL não
comprova sua origem. O workflow executa cinco seeds oficiais e não baixa nem
captura esse cache; antigos cache hits tornam-se seed integral. Uma restauração
histórica em 8,03 s não mede o caminho atual nem equivale a uma preparação fria.

Permanecem pendentes materialização financeira, equivalência semântica,
benchmark e eventual cache de dados não executáveis. O dataset declarativo e o
protótipo ficam disponíveis para pesquisa, sem substituição das jornadas.
