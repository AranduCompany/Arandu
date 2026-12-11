# Lean Engineering — fluxo operacional

Princípios e regras: [`CLAUDE.md`](../CLAUDE.md). Merge: [`MERGE_FLOW.md`](MERGE_FLOW.md).

## Fontes únicas

- **Linear:** trabalho. P-ARA-1 é produto; P-ARA-2 é a Engineering Foundation. Não duplique backlog em GitHub Issues.
- **GitHub:** código, PRs e checks. A evidência de uma mudança fica na PR.
- **Vercel:** deployments. Demo (`arandu-demo`) e Production (`arandu`) publicam a mesma `main`.

A integração nativa Linear ↔ GitHub vincula a PR pela chave `ARA-NN` no título ou na branch e move a issue sozinha.

## Um agente, uma tarefa, uma worktree

Em checkout compartilhado, cada tarefa usa sua própria worktree:

```sh
git fetch origin main
git worktree add ../arandu-ARA-NN -b chore/ara-nn-descricao origin/main
```

Em ambiente que já dá checkout isolado, use-o. Não sobrescreva trabalho de outro agente nem remova worktree com alterações. Enquanto um CI roda, siga com outra tarefa independente.

## Do prompt ao merge

1. Leia a issue e seus critérios de aceite.
2. Implemente, rode testes direcionados, `npm run ci:preflight` e `npm run check:quick`.
3. Revise o diff e faça um push consolidado.
4. Abra a PR pronta com `ARA-NN` no título. PR ordinária: auto-merge nativo. Superfície crítica: aprovação do proprietário.
5. Se o CI falhar, corrija a causa; não repita indefinidamente uma falha determinística.
6. Depois do merge, a issue vai para Done pela integração. Promoção da Demo hospedada e qualquer mudança em Production seguem a lista de exceções do `CLAUDE.md`.

Prompt padrão: "Implemente ARA-XX seguindo CLAUDE.md. Abra a PR pronta e ligue o auto-merge se não for superfície crítica."
