# Contratação fracionada (split award)

**Estado:** incremento 1 (regra de domínio, PR #392, na main) e incremento 2 (persistência e invariantes no banco, ARA-20, M1 em banco descartável). Sem tela, sem integração à aprovação nem a contratos neste incremento.

## Problema

Uma empresa pode querer distribuir a mesma demanda financeira (por exemplo, R$ 300.000 de crédito) entre duas ou mais instituições, por limite, risco ou relacionamento, com rastreabilidade de quem decidiu e por quê.

## Modelo escolhido

Comparei três opções:

| Opção | Descrição | Decisão |
| --- | --- | --- |
| Alocação parcial por proposta | Cada linha é uma proposta já existente da RFQ, com um valor alocado. | **Escolhida.** Reaproveita proposta, versão, decisão e contrato atuais. |
| Lote formal | Cada demanda é dividida em lotes com propostas próprias por lote. | Descartada neste incremento: exige novo modelo de RFQ (lotes, itens, propostas por lote). Só se justifica se a empresa precisar de condições diferentes por parcela da mesma demanda. |
| Híbrido | Alocação parcial, com lotes quando necessário. | Adiada. Sem demanda demonstrada no produto. |

Justificativa: o modelo atual já tem uma decisão por proposta e um contrato por decisão. A alocação parcial acrescenta valor e critério sem reescrever esse núcleo.

## O que o incremento 1 faz

`lib/finance/split-award.mjs`, função `splitAward(demand, lines, proposals)`:

- Valida cada linha: valor em centavos (mínimo R$ 0,01, máximo R$ 1 trilhão, até 2 casas; frações são recusadas, não arredondadas).
- Impede alocação acima da demanda (`exceeds_demand`) e acima da disponibilidade declarada (`exceeds_availability`, com `offered_amount`).
- Exige disponibilidade declarada (`availability_unknown`): sem ela, a linha não é confirmada.
- Respeita mínimo informado pela empresa na linha e mínimo/máximo declarados na proposta (`min_award_amount`, `max_award_amount`).
- Só aceita propostas enviadas ou revisadas (`proposal_not_eligible`).
- Exige moeda conhecida e igual à da demanda (`currency_unknown`, `currency_mismatch`). Nenhuma conversão.
- Recusa linha duplicada, proposta inexistente, lista vazia e mais de 10 linhas.
- Mostra saldo não alocado. Saldo é estado, não erro: a contratação só fica `complete` quando não há problemas e o saldo é zero.
- Concentração por instituição: valor e fração da demanda e do alocado.
- Custo consolidado: soma dos custos de cada linha (taxa e prazo da própria proposta), apenas quando todas as linhas são calculáveis e não há nenhum problema. Nunca apresenta total parcial.
- **Taxa média não é apresentada.** Não equivale a CET nem a custo total. O campo `weighted_rate` é sempre `null`, com a justificativa.
- `recommendation` é sempre `null`. Nenhuma linha é "vencedora".

## Lacunas conhecidas

1. **Mínimo por instituição não está no esquema da proposta.** Hoje o mínimo entra pela linha da alocação ou pelos campos `min_award_amount`/`max_award_amount` do termo, que a interface ainda não coleta. Próximo incremento.
2. **Persistência:** `fin_decisions` tem o índice único `fin_decisions_one_per_rfq`, que impede mais de uma decisão por RFQ. A contratação fracionada exige um grupo de contratação e essa mudança de índice, em migration versionada, com rollback, RLS, auditoria e testes de banco. Próximo incremento, a validar no CI.
3. **Aprovação:** a alocação ainda não passa pelo fluxo de aprovação. Próximo incremento.
4. **Contratos e obrigações:** um contrato por instituição, vinculado ao grupo. Próximo incremento.
5. **Interface:** ainda não há tela. O painel de cenário comum (ARA-18) continua sendo o único cálculo visível na aba de comparação.
6. **Pesquisa externa:** este incremento não incluiu nova pesquisa de referências de strategic sourcing ou tesouraria. Fica pendente antes de qualquer decisão de produto sobre lotes.

## Limites da simulação

- O custo consolidado usa a fórmula PRICE, taxa pré-fixada, sem carência e sem tributos, como o motor atual. Para linhas com indexador, o total não é apresentado.
- A alocação não calcula o efeito de a instituição aceitar menos que a demanda em outras condições, nem negocia.

## Persistência (incremento 2, ARA-20)

Migration aditiva `docs/supabase-financial-split-award.sql`, rollback em `docs/rollback/supabase-financial-split-award.rollback.sql`, registro em `docs/supabase-migrations.json`, classificação em `lib/finance/data-governance.mjs` (`fin_award_groups`, `fin_award_lines`, imutáveis), teste em `tests/database/financial-split-award.sql`.

### Decisões de desenho

- **Aceite explícito:** a instituição declara `accepts_partial_award: true` na própria versão da proposta. A alocação lê essa versão do banco. O valor ofertado não basta.
- **Limites da instituição:** `min_award_amount` e `max_award_amount` na versão. A empresa não informa limites; a regra é lida da versão e não pode ser reduzida pela compradora.
- **Versão exata:** cada linha grava `proposal_version` e `terms_snapshot`. Versão diferente da corrente é recusada (`proposal version changed`).
- **Vencedor único preservado:** `fin_decisions`, `fin_record_decision`, `fin_record_decision_v2` e o índice `fin_decisions_one_per_rfq` não foram alterados.
- **Exclusividade:** triggers impedem grupo em RFQ com decisão e decisão em RFQ com grupo (`decision already recorded for rfq` / `award group already recorded for rfq`), além do limite de um grupo por RFQ.
- **Aprovação:** se a política da RFQ exige aprovação, a gravação do grupo é recusada (fail-closed). Aprovação por grupo é o próximo incremento.
- **Precisão:** valores em centavos; mais de duas casas é recusado (nunca arredondado), inclusive nos limites da instituição.
- **Atomicidade e idempotência:** uma função grava grupo e linhas juntos; a chave de idempotência é única por organização e replay idêntico devolve o mesmo grupo; chave com pedido diferente é recusada.
- **Concorrência:** a função trava a RFQ (`for update`, mesma ordem de `fin_record_decision`) e as propostas envolvidas, em ordem fixa.
- **Histórico:** `fin_award_groups` e `fin_award_lines` são append-only (update e delete recusados por trigger).
- **RLS e isolamento:** leitura só para membros da organização; escrita só pela função, com `admin` ou `finance_manager`.

### Evidência

- Migração completa de instalação limpa (90 arquivos do manifesto) e teste aplicados em PostgreSQL 16 descartável, sem erro; teste passa em execução do zero e em reexecução no mesmo banco.
- Rollback remove os objetos; reaplicação restaura; teste passa de novo.
- Casos cobertos: acesso negado a analista; alocação diferente da demanda; chave curta; versão obsoleta; valor de 0,001 e com mais de duas casas; abaixo do mínimo; acima do máximo; acima da oferta; lista vazia e acima de 10 linhas; linha duplicada; instituição sem aceite parcial; sucesso com duas instituições; replay e chave reutilizada; decisão tradicional recusada na RFQ com grupo; alteração e remoção de registros recusadas; outra organização sem gravação nem leitura.

### Limites desta etapa

- Sem API HTTP nem tela: a função é o backend de gravação; a interface de alocação é o próximo incremento.
- Sem integração à aprovação, contratos e obrigações (incrementos 3 a 5 da ARA-20).
- Concorrência coberta pela ordem de locks; ainda não há teste de corrida com duas sessões (padrão `financial-decision-race.sh`).
- Validação em PostgreSQL 16 local; o CI roda em PostgreSQL 17, onde a execução definitiva acontece.
