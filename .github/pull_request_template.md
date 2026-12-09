## Tarefa e evidências

- Linear (ARA-ID e link):
- Escopo e critérios de aceite:
- Se aplicável: contribuição à fatia econômica (§46), fonte/cobertura, cálculo reproduzível, política da ação e evidência; ou manutenção/segurança independente (não é gate novo).
- SHA candidato / run de CI (atualizar após novo push):
- Classe e verificações locais executadas / não executadas:
- Dependências, bloqueios e aprovação administrativa (se aplicável):

## Problema

Descreva o problema, a causa e por que esta mudança é necessária.

## Solução

Descreva o que foi alterado e o que ficou deliberadamente fora do escopo.

## Impacto

- Usuário:
- Operação:
- Segurança/privacidade:
- Banco/migrations:

## Validação

Marque somente o que foi realmente executado.

- [ ] `npm ci --include=optional`
- [ ] `npm run audit:ci`
- [ ] `npm run sbom:ci`
- [ ] `npm run check:all`
- [ ] `npm run build`
- [ ] `npm run check:dist-assets`
- [ ] `npm run check:build-size`
- [ ] `npm run check:seo:dist`
- [ ] `npm run test:e2e:list`
- [ ] `npm run test:e2e`
- [ ] `npm run test:e2e:presentation`
- [ ] `npm run test:database`
- [ ] `git diff --check`

## Evidências externas

- [ ] Não alterei gates externos.
- [ ] Alterei gates externos somente com responsável, data e referência verificável.
- [ ] Não confundi CI com staging ou produção.
- [ ] Aprovações humanas foram registradas por quem possui autoridade para decidir.

## Segurança

- [ ] Não incluí segredos, PII, e-mails reais ou strings de conexão.
- [ ] Adicionei testes negativos para autenticação, RLS ou autorização quando aplicável.
- [ ] Preços, comissões e privilégios continuam calculados ou validados no servidor.
- [ ] O rollback está documentado quando a mudança altera dados ou migrations.

## Risco e rollback

Explique o maior risco da mudança e como reverter com segurança.

## Merge (regra absoluta)

Nenhum merge enquanto qualquer gate obrigatório do **HEAD exato** da PR estiver
pending, in_progress, failed, cancelled, skipped ou stale. Run de commit anterior
não atesta o HEAD posterior.

- [ ] `npm run merge:gates -- <número>` aprovado no HEAD exato: `database`, `deploy-boundaries`, `validate` e `presentation` concluídos com sucesso, com a branch contendo a ponta atual da base.
- [ ] Nenhum push depois dessa verificação (um push novo exige verificar de novo).

## Checklist final

- [ ] A documentação canônica foi atualizada.
- [ ] A branch pode ser removida após o merge.
- [ ] A PR permanece draft enquanto houver validação obrigatória pendente.
