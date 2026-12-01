# Contratação fracionada (split award)

**Estado:** incremento 1 — regra de domínio puro, M1 local. Sem migration, sem tela, sem integração à aprovação nem a contratos neste incremento.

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
