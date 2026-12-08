# Quadro de respostas da negociação

Estado: **M1 + testes com API simulada** (Node e Playwright Chromium desktop/mobile). Não validado contra Supabase real nem hospedado.

## O que resolve
Na solicitação, convite, proposta do portal e proposta externa ficavam em abas e seções separadas. Agora a visão geral mostra **uma linha por instituição** e a comparação abre com **"Antes de comparar"**.

| Pergunta | Fonte | Regra |
|---|---|---|
| Quem foi convidado / respondeu | `rfq.invites`, `rfq.proposals` (overview ou `rfq/:id`) | ordem do convite; sem ranking |
| Proposta fora do portal | `GET external-proposals?rfq_id=` (mesmo contrato da seção de propostas) | "Registrada pela empresa (fonte externa, não autenticada pela instituição)"; versões substituídas não entram |
| Entra na comparação? | estado da externa (`reviewed` + revisão atual) | `pending_review`/`preparing`/`withdrawn` ficam fora, com o motivo |
| De quem é a vez | convite vivo + coleta aberta + prazo; revisão desatualizada; conferência pendente; coleta encerrada | "Aguardando a instituição" / "Aguardando a empresa" / "Sem pendência nesta etapa" |
| O que falta | condições `comparable` do catálogo do produto em branco; validade vencida | só rótulos; sem chaves internas |

Navegação: "Ver proposta" abre a aba Propostas e foca o cartão (`#proposal-…`/`#external-…`); "Relacionamento" abre a instituição. Falha da lista externa vira aviso ("não significa que não existam"); 503 é "indisponível neste ambiente".

Lógica: `lib/finance/negotiation-board.mjs` (teste `scripts/test-finance-negotiation-board.mjs`). Tela: `finance/src/views/negotiation-board.js`, carregada sob demanda e fora do build de demonstração. Sem nova API, tabela ou migration.

## Handoff (backend)
1. **Lista de propostas externas por organização** — `GET external-proposals?organization_id=&state=pending_review&limit=&after=` (RLS do chamador, BUYER, paginação por `id`). Hoje exige `rfq_id`; sem isto a Central não mostra "conferências pendentes" sem fan-out por solicitação. Aceite: lista só da organização, 403 para PROVIDER, mesma forma de linha da listagem atual.
2. **Contagem de externas no resumo da RFQ** — `external_proposal_count` já é lido pela aba; incluir `external_pending_review_count` evitaria a segunda chamada do quadro.

## Próximo passo canônico (lote V6.0)
`lib/finance/negotiation-next-step.mjs` — regra única do próximo passo em rascunho e coleta, usada na lista de Solicitações, no cartão "Próximo passo" da solicitação e no "Aguardando instituições" do Painel.

| Situação (só dados que a lista carrega) | Próximo passo | Quem age |
|---|---|---|
| Aprovação pendente | Aguardando aprovação | Aprovadores |
| Rascunho | Convidar instituições e abrir / Abrir para propostas | Empresa |
| Coleta sem convite | Convidar instituições | Empresa |
| Coleta, prazo vencido | Prazo encerrado: encerrar a coleta e avaliar | Empresa |
| Coleta, convites vivos sem resposta | Aguardando N de M instituições (+ respostas de revisão anterior) | Instituições |
| Coleta, todos responderam a revisões anteriores | Aguardando nova versão de N instituições | Instituições |
| Coleta, todos responderam | Todas responderam: encerrar a coleta e avaliar | Empresa |
| Em avaliação / decidida | Comparar, pedir aprovação e decidir / Registrar o contrato | Empresa |

Convite recusado, revogado ou expirado não conta como espera (o "Aguardando instituições" do Painel contava; corrigido). Propostas externas não entram nesta regra porque a lista não as carrega — o Quadro de respostas continua sendo a visão completa (handoff 2 abaixo reduziria essa diferença).

A lista ganhou o filtro "De quem é a vez" (`?vez=company|institution|approver`).

## Segregação de funções na decisão (ARA-40, fatia 1)

Quando a decisão exige aprovação (`approval_required` ou política vigente), três papéis são pessoas distintas:

| Papel | Quem é | Regra no banco (`docs/supabase-financial-negotiation-sod.sql`) |
|---|---|---|
| Solicitante | quem criou a rodada (`created_by`) | não aprova a própria rodada; não decide rodada que exige aprovação |
| Aprovador | quem registrou a aprovação (`created_by` da aprovação) | não decide a rodada que aprovou |
| Decisor | quem chama a decisão | distinto dos dois anteriores |

Sem exigência de aprovação, o caminho anterior permanece. Erros de segregação voltam como `403` com código `negotiation_segregation_of_duties`. Espelho executável: `lib/finance/negotiation-rounds.mjs` (`createdBy`, `actorId`, `approved_by`). Testes: `tests/database/financial-negotiation-sod.sql` e `tests/unit/procurement/negotiation-rounds.test.mjs`.

## Decisão corporativa da mesa (ARA-40, fatia 2)

A decisão da mesa agora usa o motor corporativo existente. Migration aditiva `docs/supabase-financial-negotiation-corporate-decision.sql` (rollback em `docs/rollback/`), marcador `financial-negotiation-corporate-decision-1`. Não aplicada em hospedagem.

**Fluxo (rodada encerrada)**

1. **Preparar decisão** (`link_proposals`, `fin_negotiation_link_proposals`): a oferta final de cada instituição vira UMA nova versão da proposta dela, em transação única, com autoria de quem enviou a oferta. Os termos negociados são aplicados sobre os termos anteriores (garantias e aceite parcial que a mesa não negocia permanecem). O vínculo rodada → oferta → versão é imutável e acontece uma vez por rodada.
2. **Aprovação** pelo fluxo corporativo já existente (`fin_request_approval` ou `fin_request_policy_approval`, e `fin_act_on_approval_v2`), sobre a proposta vinculada. Nova versão da proposta ou mudança da solicitação invalida a aprovação (`approval stale`) e o vínculo (`proposal_current = false`).
3. **Decidir** (`decide_corporate`, `fin_negotiation_decide_corporate`): confere vínculo vigente e, quando a rodada ou a política exige, aprovação concedida sobre a versão exata; chama `fin_record_decision_v2`, que grava `fin_decisions` e move a solicitação para decidida; fecha a rodada. O contrato nasce da decisão, pelo fluxo de contratos existente.

**Segregação de funções.** Solicitante da rodada, solicitante do pedido de aprovação e quem votou não decidem (além das regras do motor de política).

**Compatibilidade.** Rodadas sem vínculo seguem no fluxo legado (`approval`/`decide`). Depois do vínculo, os comandos legados recusam (`round is under corporate approval`): o único caminho é o corporativo. A tela não oferece mais "Registrar aprovação" nem "Registrar decisão" na rodada; oferece "Preparar decisão" e "Decidir por <instituição>".

**Isolamento.** O estado da decisão (`GET negotiation?round_id=…&view=decision`) é só da empresa. A instituição vê apenas o próprio resultado (`your_decision`: instituição, versão da oferta e origem), sem ids de decisão, pedido de aprovação ou vínculo; o evento de vínculo não aparece no histórico dela.

**Testes.** `tests/database/financial-negotiation-corporate-decision.sql` (fluxo completo, invalidação por nova versão e por mudança da solicitação, SoD, idempotência, bloqueio do legado, contrato, isolamento), `tests/database/financial-negotiation-decision.sql` (regressão do legado) e os unitários de API e visão.

**Ainda não coberto** (ARA-40, próximas entregas): obrigações e carteira a partir da decisão negociada; compatibilidade com split award (ARA-20); exportação de governança; E2E de navegador com duas instituições e uma empresa. Chamada de pedido de aprovação direto da tela da mesa (hoje a tela aponta para a aba Decisão).

### Guarda da decisão convencional (ARA-40, revisão independente)

`fin_record_decision_v2` chamada direto (RPC, API ou outro cliente) não contorna a mesa: o gatilho `fin_negotiation_decision_guard` em `fin_decisions` aplica no banco as mesmas regras de `fin_negotiation_decide_corporate`. Com rodada rascunho/aberta/BAFO a decisão é recusada; com rodada encerrada exige vínculo e proposta vinculada na versão vigente, e, se a rodada ou a política exige aprovação, pedido aprovado sobre essa versão, sem que o criador da rodada, o solicitante ou quem votou decida. O gatilho `fin_negotiation_decision_settle` leva a rodada a `decided` com o evento, em qualquer caminho. RFQ sem mesa ou só com mesa cancelada segue o fluxo convencional. Rodadas já "decididas" pelo fluxo legado sem vínculo não são afetadas. A trava das rodadas é `nowait`: decisões concorrentes recebem "tente novamente", sem deadlock. Provas: `tests/database/financial-negotiation-decision-bypass.sql` e `financial-negotiation-decision-race.mjs`. `fin_record_decision` (v1) já não é executável por usuários autenticados.

`fin_record_split_award` também não contorna a mesa: o gatilho `fin_negotiation_award_guard` em `fin_award_groups` recusa a contratação fracionada enquanto a RFQ tem rodada rascunho, aberta, em BAFO ou encerrada (ela não passa pela aprovação da rodada nem a assenta). Com a mesa cancelada, segue normal. A decisão fracionada com aprovação por grupo é a etapa ARA-20.
