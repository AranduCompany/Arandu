# Contribuindo com o Arandu

As regras de trabalho estão em [`CLAUDE.md`](CLAUDE.md) e valem para pessoas e agentes. Resumo:

1. Pegue ou crie a issue no Linear (projeto P-ARA-1 ou P-ARA-2).
2. Crie uma branch curta a partir da ponta da `main` (`feature/`, `fix/`, `chore/`, `docs/`, `agent/`, `claude/`, `codex/`), com `ARA-NN` no nome ou no título da PR.
3. Valide localmente o que for pertinente: `npm run ci:preflight`, `npm run check:quick` e, para mudanças maiores, `npm run check:all`, `npm run build` e `npm run test:database`.
4. Abra a PR pronta para revisão. PR ordinária usa auto-merge nativo depois dos quatro checks (`database`, `deploy-boundaries`, `validate`, `presentation`). PR em superfície crítica de `.github/CODEOWNERS` espera aprovação do proprietário (`docs/MERGE_FLOW.md`).
5. Se a `main` quebrar depois do merge, corrija em PR nova ou reverta.

## Segurança e dados

- Nunca registre segredos, tokens, strings de conexão, e-mails reais ou PII no Git, no Linear ou em logs.
- Autorização, preço e privilégio são calculados no servidor; não use `user_metadata` para conceder privilégio nem `service role` em cliente público.
- Mudança de autenticação, RLS, upload ou permissão traz teste negativo.
- Tabela nova entra em `lib/finance/data-governance.mjs`. Migration segue o procedimento do `CLAUDE.md`.
- Não alegue RPO, RTO, SLA, certificação ou compliance sem evidência. Backup não equivale a restore comprovado.

Vulnerabilidades: ver [`SECURITY.md`](SECURITY.md).
